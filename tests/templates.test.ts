// B11 (G28): versioned practice-area workflow templates — strict validation, two-person publishing,
// immutability, per-matter version binding, stage application (tasks, roles, dependencies, document
// checklist, candidate deadlines), billing and approval rules, permitted agents, recorded exceptions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as WT from '../src/workflow/templates.ts';
import * as Practice from '../src/practice/data.ts';
import { installStarterDrafts } from '../src/practice/starters.ts';
import * as B from '../src/billing/billing.ts';
import * as AR from '../src/agents/runtime.ts';
import * as R from '../src/workspaces/read.ts';
import type { Q } from '../src/db/client.ts';
import { person, sess, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  await run('priya', (q, a) => installStarterDrafts(q, a));
  await run('dana', (q, a) => Practice.setEnabled(q, a, 'estate_flat_fee', true));
  await AR.evaluateAll(w.db);
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const run = <T>(p: string, fn: (q: Q, a: any) => Promise<T>) => W.inCommand(w.db, sess(p), async q => fn(q, (await R.loadActor(q, person(p)))!));
const one = async (sql: string, p: unknown[] = []) => (await w.db.admin.query(sql, p))[0];
const status = (n: number) => (e: any) => e?.status === n;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
let n = 0;

/** priya (manager) authors; dana (owner, not the author) publishes. */
async function published(def = WT.STARTER, key = 'estate_plan') {
  const d = await run('priya', (q, a) => WT.createDraft(q, a, { key, name: 'Estate planning workflow (sample)', practiceArea: 'estate_flat_fee', jurisdiction: 'US-TX', definition: def }));
  await run('dana', (q, a) => WT.publish(q, a, d.id, d.hash));
  return d;
}
async function inquiry() {
  const chosen = await one(`select id,definition_hash from workflow_templates where key='estate_plan' and status='published'`);
  const { matterId } = await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { workflowTemplateId: chosen.id, expectedTemplateHash: chosen.definition_hash, requestKey: `tpl-test-${++n}-0000`, clientName: `Template Client ${n} (sample)`, parties: [], adverse: [], notes: 'SAMPLE.' }));
  return matterId;
}
/** inquiry → routed (ortega responsible, sam reviewing) → cleared → engagement → mock signed → opened. */
async function opened(id: string) {
  await run('priya', (q, a) => W.routeInquiry(q, a, id, person('ortega'), person('sam')));
  const c = await one(`select id, party_hash from conflict_checks where matter_id = $1`, [id]);
  await run('ortega', (q, a) => W.decideConflict(q, a, c.id, 'cleared', 'No hits (sample).', c.party_hash));
  await run('ortega', (q, a) => W.reviseEngagement(q, w.blobs, a, id, 'SAMPLE ENGAGEMENT (fictional)', 'Draft'));
  const env = await run('ortega', (q, a) => W.sendForSignature(q, a, id, ['Signer (sample)']));
  await run('ortega', (q, a) => W.completeEnvelopeMock(q, a, env));
  const act = await run('ortega', (q, a) => W.submitOpening(q, a, id));
  const x = await one(`select evidence_hash from actions where id = $1`, [act]);
  await run('sam', (q, a) => W.decideAction(q, a, act, 'approve', x.evidence_hash, 'ok (sample)'));
  await run('ortega', (q, a) => W.executeOpening(q, a, act));
}
const tasksOf = (id: string) => w.db.admin.query(`select id, title, template_task_key, required, assignee_id, status from tasks where matter_id = $1 and template_task_key is not null order by template_task_key`, [id]).then(r => r.map((t: any) => ({ ...t, key: t.template_task_key as string }) as any));
const tkey = async (id: string, key: string) => (await one(`select id from tasks where matter_id = $1 and template_task_key = $2`, [id, key])).id;

test('validation is strict: unknown fields, roles, agents, cross-stage dependencies, cycles, billing and review notes', () => {
  const bad: [string, (d: any) => void, RegExp][] = [
    ['unknown field', d => { d.surprise = 1; }, /unknown field "surprise"/],
    ['unknown role', d => { d.stages[1].tasks[0].role = 'owner_of_everything'; }, /role must be one of/],
    ['unknown agent', d => { d.ai_agents = ['autopilot']; }, /unknown agent/],
    ['cross-stage dependency', d => { d.stages[1].tasks[0].depends_on = ['deliver_originals']; }, /not a task in the same stage/],
    ['cycle', d => { d.stages[1].tasks[0].depends_on = ['signing_meeting']; }, /cycle/],
    ['flat without amount', d => { delete d.billing.flat_cents; }, /flat_cents/],
    ['unknown stage', d => { d.stages[0].stage = 'teleport'; }, /stage must be one of/],
    ['duplicate key', d => { d.stages[2].tasks[0].key = 'questionnaire'; }, /must be unique/],
    ['reviewed without a real note', d => { d.jurisdiction_policy = { legal_review: 'reviewed', note: 'ok' }; }, /note must be 20/],
    ['exception role', d => { d.exceptions[0].roles = ['finance']; }, /roles must be from/],
  ];
  for (const [label, mutate, re] of bad) { const d = clone(WT.STARTER); mutate(d); assert.throws(() => WT.validateDefinition(d), re, label); }
  assert.doesNotThrow(() => WT.validateDefinition(clone(WT.STARTER)));
});

test('publishing: owners and managers draft; a different owner publishes the exact reviewed version; published versions are immutable', async () => {
  await assert.rejects(run('lee', (q, a) => WT.createDraft(q, a, { key: 'not_mine', name: 'Nope (sample)', practiceArea: 'estate_flat_fee', jurisdiction: 'US-TX', definition: WT.STARTER })), status(403));
  await assert.rejects(run('lee', q => q.query(`insert into workflow_templates(firm_id, key, version, name, practice_area, jurisdiction, definition, definition_hash, created_by) values (app_firm(), 'sneaky', 1, 'Sneaky', 'estate_flat_fee', 'US', '{}', 'x', $1)`, [person('lee')])), /row-level security/);
  const own = await run('dana', (q, a) => WT.createDraft(q, a, { key: 'owner_authored', name: 'Owner authored (sample)', practiceArea: 'estate_flat_fee', jurisdiction: 'US-TX', definition: WT.STARTER }));
  await assert.rejects(run('dana', (q, a) => WT.publish(q, a, own.id, own.hash)), status(403), 'author cannot publish');
  await assert.rejects(run('dana', q => q.query(`update workflow_templates set status = 'published', published_by = $2, published_at = now() where id = $1`, [own.id, person('dana')])), /other than the author/, 'database guard');
  const d = await run('priya', (q, a) => WT.createDraft(q, a, { key: 'reviewed_one', name: 'Reviewed (sample)', practiceArea: 'estate_flat_fee', jurisdiction: 'US-TX', definition: WT.STARTER }));
  await assert.rejects(run('priya', (q, a) => WT.publish(q, a, d.id, d.hash)), status(403), 'managers do not publish');
  const changed = clone(WT.STARTER); changed.billing.flat_cents = 175000;
  await run('priya', (q, a) => WT.updateDraft(q, a, d.id, changed));
  await assert.rejects(run('dana', (q, a) => WT.publish(q, a, d.id, d.hash)), status(409), 'the reviewed hash is stale');
  await run('dana', (q, a) => WT.publish(q, a, d.id, WT.definitionHash(changed)));
  await assert.rejects(run('priya', (q, a) => WT.updateDraft(q, a, d.id, WT.STARTER)), status(409));
  await assert.rejects(w.db.admin.query(`update workflow_templates set definition = '{}' where id = $1`, [d.id]), /immutable/, 'even the owner connection');
  assert.ok(await one(`select 1 from audit_events where action = 'workflow.published' and subject_id = $1`, [d.id]));
});

test('stage application: tasks with roles and dependencies, document checklist, candidate deadlines — once per stage', async () => {
  const v1 = await published();
  const id = await inquiry();
  assert.equal((await one(`select workflow_template_id t from matters where id = $1`, [id])).t, v1.id);
  await opened(id);
  const ts = await tasksOf(id);
  assert.deepEqual(ts.map(t => t.key), ['doc_engagement_letter', 'draft_documents', 'questionnaire', 'signing_meeting']);
  assert.equal(ts.find(t => t.key === 'questionnaire')!.assignee_id, person('ortega'), 'paralegal role falls back to the responsible lawyer when none is assigned');
  assert.equal(ts.find(t => t.key === 'draft_documents')!.assignee_id, person('ortega'));
  assert.ok(ts.find(t => t.key === 'draft_documents')!.required);
  await assert.rejects(run('ortega', (q, a) => W.completeTask(q, a, ts.find(t => t.key === 'draft_documents')!.id)), /prerequisite/);
  const dl = await one(`select status, source, evidence_excerpt from deadlines where matter_id = $1`, [id]);
  assert.deepEqual([dl.status, dl.source], ['candidate', 'template']);
  assert.match(dl.evidence_excerpt, /estate_plan v1, stage active/);
  // Re-entering a stage (closing → reopened → active is not a new entry of 'active' for the template) never duplicates.
  assert.equal(Number((await one(`select count(*) n from workflow_stage_runs where matter_id = $1`, [id])).n), 2);
  await w.db.admin.query(`select workflow_apply_stage($1, 'active')`, [id]);
  assert.equal((await tasksOf(id)).length, 4);
});

test('versions: matters keep the version they started on; new matters take the newly published one', async () => {
  const a = await inquiry();
  const vA = (await one(`select workflow_template_id t from matters where id = $1`, [a])).t;
  const v2def = clone(WT.STARTER);
  v2def.stages[1].tasks!.push({ key: 'funding_review', title: 'Review funding plan (v2)', role: 'responsible_lawyer', due_days: 10 });
  const cur = await one(`select id from workflow_templates where key = 'estate_plan' and status = 'published'`);
  const d2 = await run('priya', (q, x) => WT.newVersionFrom(q, x, cur.id));
  await run('priya', (q, x) => WT.updateDraft(q, x, d2.id, v2def));
  await run('dana', (q, x) => WT.publish(q, x, d2.id, WT.definitionHash(v2def)));
  assert.equal((await one(`select status from workflow_templates where id = $1`, [vA])).status, 'retired');
  const b = await inquiry();
  assert.equal((await one(`select workflow_template_id t from matters where id = $1`, [b])).t, d2.id);
  await opened(a); await opened(b);
  assert.ok(!(await tasksOf(a)).some(t => t.key === 'funding_review'), 'matter A still follows v1');
  assert.ok((await tasksOf(b)).some(t => t.key === 'funding_review'), 'matter B follows v2');
});

test('billing and approval rules come from the matter\'s version; required tasks are waived only by a recorded exception', async () => {
  const def = clone(WT.STARTER);
  def.approvals = { invoice_owner_over_cents: 100000 };
  const cur = await one(`select id from workflow_templates where key = 'estate_plan' and status = 'published'`);
  const d3 = await run('priya', (q, x) => WT.newVersionFrom(q, x, cur.id));
  await run('priya', (q, x) => WT.updateDraft(q, x, d3.id, def));
  await run('dana', (q, x) => WT.publish(q, x, d3.id, WT.definitionHash(def)));
  const id = await inquiry();
  await opened(id);
  const inv = await run('rosa', (q, a) => B.draftInvoice(q, a, id, {}));
  assert.equal(inv.totalCents, 150000, 'flat fee from the workflow version');
  await assert.rejects(run('ortega', (q, a) => B.approveInvoice(q, a, inv.id, inv.hash)), (e: any) => e.status === 403 && /owner to approve/.test(e.message));
  await run('dana', (q, a) => B.approveInvoice(q, a, inv.id, inv.hash));
  // Required task: not cancellable directly; the exception needs a permitted role, a reason, and is recorded.
  const q1 = await tkey(id, 'questionnaire');
  await assert.rejects(run('ortega', q => q.query(`update tasks set status = 'cancelled' where id = $1`, [q1])), /recorded exception/);
  await assert.rejects(run('priya', (q, a) => WT.waiveTask(q, a, q1, 'client_declined_step', 'Client declined in writing (sample).')), status(403), 'managers are not in this exception\'s roles');
  await assert.rejects(run('ortega', (q, a) => WT.waiveTask(q, a, q1, 'client_declined_step', 'short')), status(400));
  await assert.rejects(run('ortega', (q, a) => WT.waiveTask(q, a, q1, 'made_up', 'Client declined in writing (sample).')), status(400));
  await run('ortega', (q, a) => WT.waiveTask(q, a, q1, 'client_declined_step', 'Client declined the questionnaire in writing (sample).'));
  assert.equal((await one(`select status from tasks where id = $1`, [q1])).status, 'cancelled');
  assert.ok(await one(`select 1 from audit_events where action = 'workflow.exception' and subject_id = $1`, [q1]));
  // The waived prerequisite no longer blocks the dependent task.
  const dd = await tkey(id, 'draft_documents');
  await run('ortega', (q, a) => W.completeTask(q, a, dd));
  // Closing applies the closing stage; its required task blocks closure until done.
  for (const t of ['doc_engagement_letter', 'signing_meeting']) { const tid = await tkey(id, t); await run('ortega', (q, a) => W.completeTask(q, a, tid)); }
  await w.db.admin.query(`update deadlines set status = 'rejected' where matter_id = $1`, [id]);
  await run('ortega', (q, a) => W.beginClosing(q, a, id));
  assert.ok((await tasksOf(id)).some(t => t.key === 'deliver_originals'));
  await assert.rejects(run('ortega', (q, a) => W.closeMatter(q, a, id, 'done (sample)')), /open task/);
});

test('permitted agents: a workflow version limits which agents act on its matters', async () => {
  const def = clone(WT.STARTER);
  def.ai_agents = ['intake'];  // the conflict agent is not permitted on these matters
  const cur = await one(`select id from workflow_templates where key = 'estate_plan' and status = 'published'`);
  const d = await run('priya', (q, x) => WT.newVersionFrom(q, x, cur.id));
  await run('priya', (q, x) => WT.updateDraft(q, x, d.id, def));
  await run('dana', (q, x) => WT.publish(q, x, d.id, WT.definitionHash(def)));
  const id = await inquiry();
  await run('priya', (q, a) => W.routeInquiry(q, a, id, person('ortega'), person('sam')));
  await AR.dispatch(w.db);
  const keys = (await w.db.admin.query(`select agent_key from jobs where matter_id = $1`, [id])).map(r => r.agent_key);
  assert.ok(keys.includes('intake'));
  assert.ok(!keys.includes('conflict'), JSON.stringify(keys));
});

test('HTTP: workflow administration for owners and managers; invalid JSON is refused; others get 403', async () => {
  const signIn = async (p: string) => (await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: (await one(`select firm_id from memberships where person_id = $1`, [person(p)])).firm_id }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } })).headers.get('set-cookie')!.split(';')[0];
  const priya = await signIn('priya');
  const page = await (await fetch(base + '/app/admin/workflows', { headers: { cookie: priya } })).text();
  assert.match(page, /Workflow templates/);
  assert.match(page, /estate_plan/);
  assert.equal((await fetch(base + '/app/admin/workflows', { headers: { cookie: await signIn('lee') }, redirect: 'manual' })).status, 403);
  const sid = priya.split('=')[1].split('.')[0];
  const r = await fetch(base + '/app/admin/workflows/create', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie: priya },
    body: new URLSearchParams({ _csrf: csrfFor(sid), _idem: crypto.randomUUID(), key: 'bad_json', name: 'Bad JSON (sample)', area: 'estate_flat_fee', jurisdiction: 'US-TX', definition: '{not json' }) });
  assert.equal(r.status, 303);
  assert.match(new URL(r.headers.get('location')!, base).searchParams.get('err')!, /not valid JSON/);
});
