import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { commandControls, commandOptions, performCommand } from '../src/http/command_actions.ts';
import { commandWork, type WorkItem } from '../src/workspaces/command.ts';
import { Forbidden } from '../src/workspaces/read.ts';
import * as W from '../src/workflow/commands.ts';
import { addDependency } from '../src/workflow/ops.ts';
import { as, firm, matter, person, world, type World } from './helpers.ts';

let w: World;
before(async () => { w = await world(); });
after(async () => { await w?.db.close(); });

const newTask = (title: string, assignee: string | null = null) =>
  as(w, 'dana', (q, a) => W.createTask(q, a, matter('m1004'), title, assignee && person(assignee), null, false));
async function card(p: string, match: (i: WorkItem) => boolean) {
  return as(w, p, async (q, a) => {
    const item = (await commandWork(q, a)).priorities.find(match);
    assert.ok(item, 'card visible');
    const options = (await commandOptions(q, a, [item])).get(item.id);
    return { item, options, html: commandControls(item, options, 'test-csrf').__html };
  });
}
const task = (id: string, p = 'dana') => card(p, i => i.kind === 'task' && i.id === id);
const submit = (p: string, item: WorkItem, intent: string, fields: Record<string, string> = {}, company = 'juniper') =>
  as(w, p, (q, a) => performCommand(q, a, new URLSearchParams({ _idem: randomUUID(), id: item.id, version: item.version, intent, ...fields })), company);
const auditCount = async (action: string, id: string) => (await w.db.admin.query(`select count(*)::int n from audit_events where action=$1 and subject_id=$2`, [action,id]))[0].n;

test('assignment requires current scope, survives a simultaneous replay and produces one generic inbox alert', async () => {
  const id = await newTask('Synthetic <assignment> only');
  const { item, html } = await task(id);
  assert.match(html, /Assign task/);
  assert.doesNotMatch(html, /<assignment>/);
  const data = { assignee: person('ava'), _idem: randomUUID() };
  await assert.rejects(submit('lee', item, 'assign', data), Forbidden);
  const manager = await as(w, 'priya', async (_q, a) => a);
  const supplied = new URLSearchParams({ id, version: item.version, intent: 'assign', ...data });
  await assert.rejects(as(w, 'lee', q => performCommand(q, manager, supplied)), Forbidden);
  await w.db.admin.query(`update role_grants set revoked_at=now() where person_id=$1 and role='manager'`, [manager.id]);
  try {
    await assert.rejects(as(w, 'priya', q => performCommand(q, manager, supplied)), Forbidden);
  } finally {
    await w.db.admin.query(`update role_grants set revoked_at=null where person_id=$1 and role='manager'`, [manager.id]);
  }
  await assert.rejects(submit('dana', item, 'assign', { assignee: person('hank') }), W.Invalid);
  await assert.rejects(submit('hank', item, 'assign', data, 'cedar'), W.Conflict);
  const assign = () => submit('priya', item, 'assign', data);
  assert.deepEqual(await Promise.all([assign(), assign()]), ['Task assigned.', 'Task assigned.']);
  assert.equal(await auditCount('task.assigned', id), 1);
  const alerts = await as(w, 'ava', q => q.query(`select body from notifications where status='pending'
    and matter_id=$1 and body='A task was assigned to you.'`, [item.matterId]));
  assert.deepEqual(alerts, [{ body: 'A task was assigned to you.' }]);
  await assert.rejects(submit('priya', item, 'assign', { ...data, assignee: person('lee') }), /Idempotency/);
  await assert.rejects(submit('dana', item, 'assign', { assignee: person('lee') }), /changed/);
  const updated = (await task(id)).item;
  assert.equal(updated.assigneeId, person('ava'));
  const results = await Promise.allSettled(['lee', 'priya'].map(p => submit('dana', updated, 'assign', { assignee: person(p) })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.ok(results.some(r => r.status === 'rejected' && r.reason instanceof W.Conflict));
  assert.equal(await auditCount('task.assigned', id), 2);
});

test('restricted access, delegated work, guarded next steps and template responsibilities stay separate', async () => {
  const restricted = await card('sam', i => i.kind === 'task' && i.matterId === matter('m1007'));
  assert.doesNotMatch(restricted.html, /Dana Whitfield/);
  await assert.rejects(submit('sam', restricted.item, 'assign', { assignee: person('dana') }), W.Invalid);
  await assert.rejects(submit('priya', restricted.item, 'assign', { assignee: person('ava') }), W.Conflict);
  const delegated = await card('rosa', i => i.kind === 'task' && i.isNext);
  assert.equal(delegated.item.matterId, null);
  assert.ok(!delegated.html.includes(matter('m1005')));
  await assert.rejects(submit('rosa', delegated.item, 'assign', { assignee: person('dana') }), Forbidden);
  await submit('rosa', delegated.item, 'complete');
  assert.equal(await auditCount('task.completed', delegated.item.id), 1);
  const conflict = await card('ortega', i => i.kind === 'task' && i.matterId === matter('m1002') && i.isNext);
  assert.match(conflict.html, /matter workflow/);
  await assert.rejects(submit('ortega', conflict.item, 'complete'), Forbidden);
  const id = await newTask('Required review', 'dana');
  await w.db.admin.query(`update tasks set required=true where id=$1`, [id]);
  await assert.rejects(submit('priya', (await task(id)).item, 'assign', { assignee: person('ava') }), Forbidden);
});

test('only confirmed, open, linked prerequisites can be resolved and no dependency is removed', async () => {
  const pre = await newTask('Collect evidence', 'ava'), id = await newTask('Prepare packet', 'ava');
  await as(w, 'ava', (q, a) => addDependency(q, a, id, pre));
  const { item, html, options } = await task(id, 'ava');
  assert.match(html, /Resolve prerequisite/);
  const fields = { prerequisite: pre, prerequisite_version: options!.task!.prerequisites[0].version };
  await assert.rejects(submit('ava', item, 'complete'), /prerequisite/);
  await assert.rejects(submit('ava', item, 'resolve', fields), W.Invalid);
  await assert.rejects(submit('ava', item, 'resolve', { ...fields, confirmed: 'yes', prerequisite: randomUUID() }), W.Conflict);
  await assert.rejects(submit('lee', item, 'resolve', { ...fields, confirmed: 'yes' }), Forbidden);
  await submit('ava', item, 'resolve', { ...fields, confirmed: 'yes' });
  assert.equal(await auditCount('task.completed', pre), 1);
  assert.equal((await task(id, 'ava')).item.dependencyCount, 0);
  assert.equal((await w.db.admin.query(`select 1 from task_dependencies where task_id=$1 and depends_on=$2`, [id, pre])).length, 1);
  await submit('ava', item, 'complete');
  assert.equal(await auditCount('task.completed', id), 1);
});

test('review binds to the displayed evidence and independent approval leaves execution to a separate human step', async () => {
  const match = (i: WorkItem) => i.kind === 'approval' && i.matterId === matter('m1003');
  const original = await card('sam', match);
  const fields = { decision: 'return', reviewed: 'yes', evidence_hash: original.options!.decisionHash!, note: 'Check scope.' };
  await assert.rejects(submit('ortega', original.item, 'decide', fields), Forbidden);
  await assert.rejects(submit('sam', original.item, 'decide', { ...fields, evidence_hash: 'changed' }), W.Conflict);
  await assert.rejects(submit('sam', original.item, 'decide', { ...fields, reviewed: '' }), W.Invalid);
  await submit('sam', original.item, 'decide', fields);
  const request = await card('ortega', i => i.kind === 'task' && i.isNext && i.matterId === matter('m1003'));
  const evidence_hash = request.options!.task!.opening!.hash;
  await assert.rejects(submit('ortega', request.item, 'request', { evidence_hash: 'stale' }), W.Conflict);
  await submit('ortega', request.item, 'request', { evidence_hash });
  const fresh = await card('sam', match);
  assert.notEqual(fresh.item.id, original.item.id);
  await submit('sam', fresh.item, 'decide', { ...fields, decision: 'approve', evidence_hash: fresh.options!.decisionHash! });
  assert.equal(await auditCount('approval.approve', fresh.item.id), 1);
  assert.equal((await w.db.admin.query(`select stage from matters where id=$1`, [matter('m1003')]))[0].stage, 'engagement');
});

test('a candidate is never completed and a verified date needs a current version, lawyer and note', async () => {
  const candidate = await card('dana', i => i.kind === 'candidate');
  assert.doesNotMatch(candidate.html, /Record deadline completion/);
  const fields = { note: 'Completed per the checked source.', revision: '0' };
  await assert.rejects(submit('dana', candidate.item, 'deadline', { ...fields, revision: '1' }), /verified/);
  const { item } = await card('dana', i => i.kind === 'verified');
  await assert.rejects(submit('ava', item, 'deadline', fields), Forbidden);
  await assert.rejects(submit('dana', item, 'deadline', { ...fields, note: '' }), W.Invalid);
  await w.db.admin.query(`update deadlines set due_on=due_on+1,verified_at=null where id=$1`, [item.id]);
  await assert.rejects(submit('dana', item, 'deadline', fields), W.Conflict);
  const stale = await card('dana', i => i.id === item.id);
  assert.doesNotMatch(stale.html, /Record deadline completion/);
  await assert.rejects(submit('dana', stale.item, 'deadline', fields), /verification/);
  await w.db.admin.query(`update deadlines set verified_at=now() where id=$1`, [item.id]);
  await submit('dana', (await card('dana', i => i.id === item.id)).item, 'deadline', fields);
  assert.equal(await auditCount('deadline.completed', item.id), 1);
});

test('the rendered form enforces CSRF and idempotency, then updates Command Center and Task Overview', async () => {
  const { createApp } = await import('../src/http/server.ts');
  const id = await newTask('Check an intake packet', 'dana');
  const server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const login = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual',
      headers: { origin: base }, body: new URLSearchParams({ person: person('dana'), firm: firm('juniper') }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const page = async (path: string) => (await fetch(base + path, { headers: { cookie } })).text();
    const html = await page('/app/command');
    const form = [...html.matchAll(/<form\b[^>]*action="\/app\/command\/action"[^>]*>([\s\S]*?)<\/form>/g)]
      .find(m => m[1].includes(`value="${id}"`) && m[1].includes('value="complete"'));
    assert.ok(form, 'completion form on the task card');
    const data = Object.fromEntries([...form[1].matchAll(/name="(\w+)" value="([^"]+)"/g)].map(m => [m[1], m[2]]));
    const post = (fields: Record<string, string>) => fetch(base + '/app/command/action', {
      method: 'POST', redirect: 'manual', headers: { cookie, origin: base }, body: new URLSearchParams(fields),
    });
    assert.equal((await post({ ...data, _csrf: '' })).status, 403);
    assert.match((await post({ ...data, _idem: '' })).headers.get('location')!, /err=/);
    assert.equal(await auditCount('task.completed', id), 0);
    for (let i=0; i<2; i++) assert.match((await post(data)).headers.get('location')!, /\/app\/command\?.*ok=/);
    assert.equal(await auditCount('task.completed', id), 1);
    assert.ok(!(await page('/app/command')).includes(`name="id" value="${id}"`));
    assert.doesNotMatch(await page('/app/tasks'), /Check an intake packet/);
  } finally { server.close(); }
});
