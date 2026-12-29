import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { as, doc, firm, matter, person, world, type World } from './helpers.ts';
import { commandWork, type WorkItem } from '../src/workspaces/command.ts';
import { Forbidden } from '../src/workspaces/read.ts';
import * as W from '../src/workflow/commands.ts';
import * as Ops from '../src/workflow/ops.ts';
import * as WT from '../src/workflow/templates.ts';
import * as Practice from '../src/practice/data.ts';
import * as E from '../src/ops/escalations.ts';
import { installStarterDrafts } from '../src/practice/starters.ts';
import { inviteClient } from '../src/portal/portal.ts';

let w: World;
before(async () => { w = await world(); });
after(async () => { await w.db.close(); });
const read = (who: string, days = 7, tenant = 'juniper') => as(w, who, (q, a) => commandWork(q, a, days), tenant);
function item(rows: WorkItem[], id: string) {
  const found = rows.find(x => x.id === id);
  assert.ok(found, `Missing work record ${id}`);
  return found;
}

test('eight staff personas receive only authorized work, decisions, sources and records', async () => {
  for (const who of ['dana', 'priya', 'ortega', 'sam', 'lee', 'ava', 'jordan', 'rosa']) {
    const data = await read(who, 30);
    assert.equal(data.scope, ['dana', 'priya'].includes(who) ? 'firm' : 'mine');
    assert.ok(data.priorities.length);
    assert.equal(data.priorities.some(x => x.matterId === matter('m1007')), ['sam', 'ava'].includes(who), who);
    if (!['sam', 'ava'].includes(who)) assert.doesNotMatch(JSON.stringify(data), /M-1007|Draft trust provisions|Whitaker/);
    assert.doesNotMatch(JSON.stringify(data), /C-2001|M-1008/);
    for (const x of data.priorities) {
      assert.ok(x.reasons.length && x.source && x.verification);
      if (x.kind === 'approval' && x.number === 'M-1003') {
        assert.equal(x.canDecide, who === 'sam');
        assert.equal(x.document?.revision, 2);
        assert.deepEqual(x.evidence, ['Signed engagement agreement r2', 'Signer log r2']);
      }
      if (x.kind === 'candidate') {
        assert.equal(x.canDecide, ['dana', 'lee'].includes(who));
        assert.equal(x.document?.id, doc('m1004', 'letter'));
        assert.match(x.source, /p\. 1, para\. 2/);
      }
      if (who === 'rosa') {
        assert.equal(x.kind, 'task');
        assert.equal(x.assigneeId, person('rosa'));
        assert.equal(x.matterId, null); assert.equal(x.number, null);
        assert.deepEqual(x.evidence, []); assert.deepEqual(x.blockers, []);
      }
    }
  }
  assert.doesNotMatch(JSON.stringify(await read('hank', 30, 'cedar')), /M-100/);
  const owner = await as(w, 'dana', async (_, a) => a);
  await assert.rejects(as(w, 'lee', q => commandWork(q, owner)), Forbidden);
  await assert.rejects(as(w, 'dana', (q, a) => commandWork(q, { ...a, roles: [] })), Forbidden);
  await assert.rejects(as(w, 'dana', (q, a) => commandWork(q, { ...a, firmId: firm('cedar') })), Forbidden);
});

test('restricted access follows the current grant and delegated work never grants matter details', async () => {
  const restricted = matter('m1007');
  const [grant] = await w.db.admin.query(`insert into matter_grants(id,firm_id,matter_id,person_id,granted_by,reason)
    values(gen_random_uuid(),$1,$2,$3,$4,'Synthetic review') returning id`, [firm('juniper'), restricted, person('dana'), person('sam')]);
  assert.ok((await read('dana')).priorities.some(r => r.matterId === restricted));
  await w.db.admin.query('update matter_grants set revoked_at=now(), revoked_by=$2 where id=$1', [grant.id, person('sam')]);
  assert.doesNotMatch(JSON.stringify(await read('dana')), /M-1007|Draft trust provisions/);
  const task = await as(w, 'ortega', (q, a) => W.createTask(q, a, matter('m1002'), 'Delegated review', person('ava'), null, false));
  const delegated = item((await read('ava')).priorities, task);
  assert.equal(delegated.matterId, null); assert.equal(delegated.responsible, null);
  assert.deepEqual(delegated.context, []); assert.deepEqual(delegated.blockers, []);
  assert.doesNotMatch(JSON.stringify(delegated), /M-1002|Rivera|conflict/);
  await as(w, 'ava', (q, a) => W.completeTask(q, a, task));
  assert.ok(!(await read('ava')).priorities.some(x => x.id === task));
});

test('only a current, lawyer-confirmed date can be Critical, with stable ordering and firm escalation reasons', async () => {
  const mid = matter('m1004');
  const [{ past }] = await w.db.admin.query('select (current_date - 4)::text past');
  const proposed = await as(w, 'lee', (q, a) => Ops.proposeDeadline(q, a, mid, { title: 'Source date', dueOn: past,
    timezone: 'America/Chicago', documentId: doc('m1004', 'letter'), revision: 1, location: 'Sample page', excerpt: 'Synthetic source' }));
  await w.db.admin.query("update deadlines set created_at = now() - interval '3 days' where id = $1", [proposed]);
  const policy = await as(w, 'priya', (q, a) => E.add(q, a, { trigger: 'deadline_unverified', afterHours: 12, notify: 'owner' }));
  const candidate = item((await read('dana')).priorities, proposed);
  assert.equal(candidate.band, 'Informational');
  assert.equal(candidate.calendarChange, undefined);
  assert.match(candidate.reasons.join(' '), /12h/);
  assert.doesNotMatch(candidate.reasons.join(' '), /overdue/i);
  await as(w, 'priya', (q, a) => E.setActive(q, a, policy, false));
  assert.doesNotMatch(item((await read('dana')).priorities, proposed).reasons.join(' '), /12h/);
  await assert.rejects(as(w, 'ava', (q, a) => W.confirmDeadline(q, a, proposed, 'verified', 1)), Forbidden);
  await as(w, 'lee', (q, a) => W.confirmDeadline(q, a, proposed, 'verified', 1));
  const first = await read('dana');
  assert.deepEqual(first, await read('dana'));
  assert.equal(first.priorities[0].id, proposed);
  assert.equal(first.priorities[0].band, 'Critical');
  assert.match(first.priorities[0].reasons[0], /Verified deadline overdue/);
  assert.ok(!first.upcoming.some(x => x.id === proposed));
  await as(w, 'lee', (q, a) => W.completeDeadline(q, a, proposed, 1, 'Synthetic date resolved by the assigned lawyer.'));
  assert.ok(!(await read('dana')).priorities.some(x => x.id === proposed));

  const [stale] = await w.db.admin.query(`insert into deadlines(id,firm_id,matter_id,title,due_on,timezone,status,source,
      source_document_id,source_revision,verified_by,verified_at)
    values(gen_random_uuid(),$1,$2,'Stale source date',current_date - 3,'UTC','verified','manual',$3,1,$4,now()) returning id`,
  [firm('juniper'), matter('m1003'), doc('m1003', 'agreement'), person('sam')]);
  const old = item((await read('sam')).priorities, stale.id);
  assert.equal(old.stale, true); assert.equal(old.canDecide, false); assert.equal(old.band, 'Informational');
  assert.match(old.verification, /fresh review/);
});

test('upcoming coverage is inclusive, chronological and distinguishes reviewed, operational and portal dates', async () => {
  const mid = matter('m1004');
  const tasks = await w.db.admin.query(`insert into tasks(id,firm_id,matter_id,title,due_on)
    select gen_random_uuid(), $1, $2, 'Window ' || n, current_date + n from unnest(array[0,7,8,14,15,30,31]) n
    returning id, title`, [firm('juniper'), mid]);
  const portal = await as(w, 'lee', (q, a) => inviteClient(q, a, mid,
    { email: 'daily-work@example.test', scopes: ['tasks', 'scheduling'] }, 'https://example.com'));
  const [client] = await w.db.admin.query(`insert into portal_client_tasks(id,firm_id,matter_id,account_id,title,due_on,created_by)
    values(gen_random_uuid(),$1,$2,$3,'Client signature packet',current_date+2,$4) returning id`,
  [firm('juniper'), mid, portal.accountId, person('lee')]);
  await w.db.admin.query(`insert into portal_appointments(id,firm_id,matter_id,account_id,requested_for,status)
    select gen_random_uuid(), $1, $2, $3, now() + interval '3 days', v from unnest(array['requested','confirmed','declined']) v`,
  [firm('juniper'), mid, portal.accountId]);
  for (const horizon of [7, 14, 30, 600]) {
    const { days, upcoming, priorities } = await read('dana', horizon);
    assert.equal(days, horizon === 600 ? 7 : horizon);
    assert.deepEqual(upcoming.map(x => x.dueOn), upcoming.map(x => x.dueOn).sort());
    for (const task of tasks) {
      assert.equal(upcoming.some(x => x.id === task.id), Number(task.title.slice(7)) <= days);
      const card = item(priorities, task.id);
      assert.equal(card.category, 'Operational task'); assert.notEqual(card.band, 'Critical');
      assert.ok(card.reasons.includes('Unassigned work'));
      if (task.title === 'Window 0') assert.match(card.calendarChange ?? '', /one day earlier.*Normal/);
    }
    assert.ok(upcoming.some(x => x.category === 'Scheduled review'));
    assert.equal(item(upcoming, client.id).category, 'Client commitment');
    assert.equal(upcoming.filter(x => x.verification === 'Confirmed appointment').length, 1);
    assert.ok(priorities.some(x => x.category === 'Client request' && !x.dueOn));
    assert.ok(!upcoming.some(x => x.category === 'Client request'));
  }
});

test('an open prerequisite blocks completion and clearing it changes the supported next step', async () => {
  const mid = matter('m1004');
  const task = (title: string) => as(w, 'dana', (q, a) => W.createTask(q, a, mid, title, person('ava'), null, false));
  const first = await task('Collect supporting documents'), last = await task('Prepare summary');
  await as(w, 'ava', (q, a) => Ops.addDependency(q, a, last, first));
  const before = (await read('ava')).priorities;
  assert.match(item(before, first).reasons.join(' '), /Unblocks 1 other task/);
  assert.equal(item(before, last).dependencyCount, 1);
  assert.deepEqual(item(before, last).blockers, ['Requires Collect supporting documents']);
  await assert.rejects(as(w, 'ava', (q, a) => W.completeTask(q, a, last)), /prerequisite/);
  await as(w, 'ava', (q, a) => W.completeTask(q, a, first));
  assert.equal(item((await read('ava')).priorities, last).dependencyCount, 0);
});

test('three published configurations drive task phases, evidence and visible related records', async () => {
  const drafts = await as(w, 'priya', (q, a) => installStarterDrafts(q, a));
  const scenarios: Record<string, { values: Record<string, unknown>; phase: string; object: string; label: string }> = {
    estate_flat_fee: { values: { testator: 'Estate sample', planning_goal: 'probate', probate_court: 'Sample' }, phase: 'Drafting', object: 'assets', label: 'Assets' },
    immigration: { values: { petitioner: 'Sample', beneficiary: 'Sample' }, phase: 'Evidence', object: 'notices', label: 'Agency notices' },
    civil_litigation: { values: { plaintiff: 'Sample', defendant: 'Sample' }, phase: 'Pleadings', object: 'discovery', label: 'Discovery' },
  };
  assert.equal(drafts.length, 8, 'all practice starter drafts are available');
  const selected = drafts.filter(draft => Object.hasOwn(scenarios, draft.key));
  assert.equal(selected.length, 3, 'the original three scenarios remain covered');
  for (const draft of selected) {
    const scenario = scenarios[draft.key];
    await as(w, 'dana', async (q, a) => {
      await WT.review(q, a, draft.id, draft.hash);
      await WT.publish(q, a, draft.id, draft.hash);
      await Practice.setEnabled(q, a, draft.key, true);
    });
    const name = `B27 sample ${draft.key}`;
    const { matterId } = await as(w, 'jordan', (q, a) => W.createInquiry(q, w.blobs, a, {
      requestKey: 'daily:' + draft.key, clientName: name, parties: [name], adverse: [], notes: 'Synthetic priority test',
      workflowTemplateId: draft.id, expectedTemplateHash: draft.hash, practiceValues: scenario.values,
    }));
    const conflict = await as(w, 'priya', (q, a) => W.routeInquiry(q, a, matterId, person('ortega'), person('sam')));
    const opening = await as(w, 'ortega', async (q, a) => {
      const [check] = await q.query('select party_hash from conflict_checks where id=$1', [conflict.id]);
      await W.decideConflict(q, a, conflict.id, 'cleared', 'Synthetic conflicts reviewed.', check.party_hash);
      await W.reviseEngagement(q, w.blobs, a, matterId, 'Synthetic terms for a workflow test.', 'Draft');
      const envelope = await W.sendForSignature(q, a, matterId, [name]);
      await W.completeEnvelopeMock(q, a, envelope);
      return W.submitOpening(q, a, matterId);
    });
    await as(w, 'sam', async (q, a) => {
      const [action] = await q.query('select evidence_hash from actions where id=$1', [opening]);
      await W.decideAction(q, a, opening, 'approve', action.evidence_hash, 'Synthetic review.');
    });
    await as(w, 'ortega', async (q, a) => {
      await W.executeOpening(q, a, opening);
      await Practice.createRecord(q, a, matterId, scenario.object, { name: 'Record detail stays in the matter' });
    });
    const rows = (await read('ortega')).priorities.filter(x => x.matterId === matterId);
    const collect = rows.find(x => x.source.includes('collect information'));
    assert.ok(collect?.required); assert.equal(collect.phase, scenario.phase);
    assert.ok(collect.context.includes(scenario.label + ' · 1'));
    assert.doesNotMatch(JSON.stringify(rows), /Record detail stays in the matter/);
    assert.ok(rows.some(x => x.source.includes('draft work') && x.dependencyCount > 0));
    assert.ok(rows.some(x => x.evidence.includes('Document checklist pending')));
    assert.ok(rows.some(x => x.category === 'Scheduled review'));
  }
});
