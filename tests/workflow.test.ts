import { legacyPractice } from './helpers.ts';
let practiceChoice: {workflowTemplateId:string;expectedTemplateHash:string};
// B02 acceptance: the transactional lifecycle, inquiry → close (GOLDEN-02, -03, -09, -15),
// duplicate request = one matter, conflicts on the exact party list (nicknames, restricted
// hits), evidence-revision invalidation, mock signing outside demo firms, deadline
// confirmation against its source revision, closeout blockers, the stage guard, and the
// HTTP command path (CSRF, idempotency keys, panel on the matter page).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as O from '../src/workflow/ops.ts';
import type { Q, Row } from '../src/db/client.ts';
import * as R from '../src/workspaces/read.ts';
import { firm, matter, person, sess, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world(); practiceChoice = await legacyPractice(w);
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const one = async (sql: string, p: unknown[] = []) => (await w.db.admin.query(sql, p))[0];
const count = async (sql: string, p: unknown[] = []) => Number((await one(sql, p)).n);
const stage = async (id: string) => (await one(`select stage from matters where id = $1`, [id])).stage as string;
const run = <T>(p: string, fn: (q: Q, a: any) => Promise<T>) => W.inCommand(w.db, sess(p), async q => fn(q, (await R.loadActor(q, person(p)))!));
const status = (n: number) => (e: any) => e?.status === n;

/** Inquiry → routed → cleared → agreement signed (mock) → submitted. Returns ids. */
async function toSubmitted(key: string, client: string, reviewer = 'sam') {
  const { matterId } = await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, requestKey: key, clientName: client, parties: [], adverse: [], notes: 'SAMPLE inquiry (fictional).' }));
  await run('priya', (q, a) => W.routeInquiry(q, a, matterId, person('ortega'), person(reviewer)));
  const c = await one(`select id, party_hash from conflict_checks where matter_id = $1 and status = 'pending_decision'`, [matterId]);
  await run('ortega', (q, a) => W.decideConflict(q, a, c.id, 'cleared', 'No hits (sample).', c.party_hash));
  await run('ortega', (q, a) => W.reviseEngagement(q, w.blobs, a, matterId, `SAMPLE ENGAGEMENT AGREEMENT (fictional)\nClient: ${client}`, 'Draft'));
  const env = await run('ortega', (q, a) => W.sendForSignature(q, a, matterId, [client]));
  await run('ortega', (q, a) => W.completeEnvelopeMock(q, a, env));
  const actionId = await run('ortega', (q, a) => W.submitOpening(q, a, matterId));
  return { matterId, actionId };
}
async function toApproved(key: string, client: string, reviewer = 'sam') {
  const r = await toSubmitted(key, client, reviewer);
  const x = await one(`select evidence_hash from actions where id = $1`, [r.actionId]);
  await run(reviewer, (q, a) => W.decideAction(q, a, r.actionId, 'approve', x.evidence_hash, 'Reviewed.'));
  return r;
}

test('GOLDEN-02: inquiry to open matter with owner/manager/lawyer handoffs; duplicate request = one matter', async () => {
  const input = { requestKey: 'web-form:golden-02', clientName: 'Nora Quinn (sample)', parties: ['Owen Quinn (sample)'], adverse: [], notes: 'SAMPLE: wills for two.' };
  const first = await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, ...input }));
  const again = await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, ...input }));
  assert.equal(again.matterId, first.matterId);
  assert.equal(again.duplicate, true);
  assert.equal(await count(`select count(*) n from intake_requests where request_key = 'web-form:golden-02'`), 1);
  const id = first.matterId;
  assert.equal(await stage(id), 'inquiry');
  assert.match((await one(`select number from matters where id = $1`, [id])).number, /^M-\d{4}$/);
  // Paralegals do not record inquiries; intake does not route.
  await assert.rejects(run('ava', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, ...input, requestKey: 'web-form:golden-02b' })), status(403));
  await assert.rejects(run('jordan', (q, a) => W.routeInquiry(q, a, id, person('ortega'), person('sam'))), status(403));
  await assert.rejects(run('priya', (q, a) => W.routeInquiry(q, a, id, person('ortega'), person('ortega'))), status(400));
  // Manager → lawyer handoff.
  const routed = await run('priya', (q, a) => W.routeInquiry(q, a, id, person('ortega'), person('sam')));
  assert.equal(routed.hits, 0);
  assert.equal(await stage(id), 'conflict_review');
  const next = await one(`select assignee_id, title from tasks where matter_id = $1 and is_next and status = 'open'`, [id]);
  assert.equal(next.assignee_id, person('ortega'));
  const c = await one(`select id, party_hash from conflict_checks where matter_id = $1`, [id]);
  await assert.rejects(run('ortega', (q, a) => W.decideConflict(q, a, c.id, 'cleared', 'ok', 'not-the-hash')), status(409));
  await assert.rejects(run('ortega', (q, a) => W.decideConflict(q, a, c.id, 'cleared', '', c.party_hash)), status(400));
  await run('ortega', (q, a) => W.decideConflict(q, a, c.id, 'cleared', 'No hits on the current party list.', c.party_hash));
  assert.equal(await stage(id), 'engagement');
  // Opening needs a signed agreement first.
  await run('ortega', (q, a) => W.reviseEngagement(q, w.blobs, a, id, 'SAMPLE ENGAGEMENT AGREEMENT (fictional)', 'Draft'));
  const env = await run('ava', (q, a) => W.sendForSignature(q, a, id, ['Nora Quinn (sample)'])).catch(e => e);
  assert.equal(env.status, 403, 'a paralegal not on the matter cannot send');
  const envId = await run('ortega', (q, a) => W.sendForSignature(q, a, id, ['Nora Quinn (sample)', 'Owen Quinn (sample)']));
  await run('ortega', (q, a) => W.completeEnvelopeMock(q, a, envId));
  assert.equal((await one(`select mode from provider_calls where provider = 'signing' and idempotency_key = (select provider_ref from signing_envelopes where id = $1)`, [envId])).mode, 'mock');
  const actionId = await run('ortega', (q, a) => W.submitOpening(q, a, id));
  await assert.rejects(run('ortega', (q, a) => W.submitOpening(q, a, id)), status(409));
  const x = await one(`select evidence_hash from actions where id = $1`, [actionId]);
  // Independence by person: the submitter cannot approve; the owner is not an approver by default.
  await assert.rejects(run('ortega', (q, a) => W.decideAction(q, a, actionId, 'approve', x.evidence_hash, '')), status(403));
  await assert.rejects(run('dana', (q, a) => W.decideAction(q, a, actionId, 'approve', x.evidence_hash, '')), status(403));
  await assert.rejects(run('ortega', (q, a) => W.executeOpening(q, a, actionId)), status(409));
  await run('sam', (q, a) => W.decideAction(q, a, actionId, 'approve', x.evidence_hash, 'Agreement signed by both clients.'));
  await assert.rejects(run('sam', (q, a) => W.executeOpening(q, a, actionId)), status(403), 'only the responsible lawyer executes');
  assert.deepEqual(await run('ortega', (q, a) => W.executeOpening(q, a, actionId)), { executed: true, already: false });
  assert.deepEqual(await run('ortega', (q, a) => W.executeOpening(q, a, actionId)), { executed: false, already: true });
  assert.equal(await stage(id), 'active');
  assert.equal(await count(`select count(*) n from audit_events where matter_id = $1 and action = 'matter.opened'`, [id]), 1);
  assert.equal(await count(`select count(*) n from matter_assignments where matter_id = $1 and kind = 'intake' and ended_at is null`, [id]), 0);
  assert.equal(await count(`select count(*) n from tasks where matter_id = $1 and is_next and status = 'open'`, [id]), 1, 'BR1: one next action');
  const trail = (await w.db.admin.query(`select action from audit_events where matter_id = $1 order by at, id`, [id])).map(r => r.action);
  for (const a of ['inquiry.created', 'matter.routed', 'conflict.searched', 'conflict.cleared', 'document.revised', 'envelope.sent', 'envelope.completed', 'action.proposed', 'approval.approve', 'matter.opened'])
    assert.ok(trail.includes(a), `audit has ${a}`);
});

test('stage guard: stages change only through commands', async () => {
  const { matterId } = await toApproved('web-form:guard-001', 'Gita Guard (sample)');
  await assert.rejects(w.db.admin.query(`update matters set stage = 'active' where id = $1`, [matterId]), /reached only through its command/);
  await assert.rejects(w.db.admin.query(`update matters set stage = 'closed' where id = $1`, [matterId]), /not allowed/);
  await assert.rejects(run('ortega', q => q.query(`update matters set stage = 'active' where id = $1`, [matterId])), /reached only through its command/);
  assert.equal(await stage(matterId), 'engagement');
});

test('evidence revision after approval invalidates the action and supersedes the approval (kept in audit)', async () => {
  const { matterId, actionId } = await toApproved('web-form:revise-001', 'Ruth Revise (sample)');
  const r = await run('ortega', (q, a) => W.reviseEngagement(q, w.blobs, a, matterId, 'SAMPLE AGREEMENT revision 2 (fictional)', 'Fee clause changed'));
  assert.equal(r.revision, 2);
  assert.equal(r.invalidated, 1);
  assert.equal((await one(`select status from actions where id = $1`, [actionId])).status, 'invalidated');
  const ap = await one(`select superseded_at, superseded_reason from approvals where action_id = $1`, [actionId]);
  assert.ok(ap.superseded_at, 'superseded approval kept, not deleted');
  assert.match(ap.superseded_reason, /revision 2 replaced revision 1/);
  await assert.rejects(run('ortega', (q, a) => W.executeOpening(q, a, actionId)), /status: invalidated/);
  // Resubmission against revision 2 needs a signature on revision 2.
  const x2 = await run('ortega', (q, a) => W.submitOpening(q, a, matterId));
  const h2 = (await one(`select evidence_hash from actions where id = $1`, [x2])).evidence_hash;
  await run('sam', (q, a) => W.decideAction(q, a, x2, 'approve', h2, 'Rev 2.'));
  await assert.rejects(run('ortega', (q, a) => W.executeOpening(q, a, x2)), /no completed signature/);
  assert.equal(await stage(matterId), 'engagement');
});

test('review against stale evidence is refused and invalidates the request', async () => {
  const { matterId, actionId } = await toSubmitted('web-form:stale-001', 'Stan Stale (sample)');
  const h = (await one(`select evidence_hash from actions where id = $1`, [actionId])).evidence_hash;
  await assert.rejects(run('sam', (q, a) => W.decideAction(q, a, actionId, 'approve', 'deadbeef', '')), status(409));
  assert.equal((await one(`select status from actions where id = $1`, [actionId])).status, 'invalidated');
  await assert.rejects(run('sam', (q, a) => W.decideAction(q, a, actionId, 'approve', h, '')), /not awaiting review/);
  assert.equal(await count(`select count(*) n from approvals where action_id = $1`, [actionId]), 0);
  assert.equal(await stage(matterId), 'engagement');
});

test('GOLDEN-09: approver loses the lawyer role after approving → execution refused at effect time', async () => {
  const { matterId, actionId } = await toApproved('web-form:revoke-001', 'Vera Revoke (sample)', 'lee');
  await w.db.admin.query(`update role_grants set revoked_at = now() where person_id = $1 and role = 'lawyer'`, [person('lee')]);
  try {
    await assert.rejects(run('ortega', (q, a) => W.executeOpening(q, a, actionId)), /no longer eligible/);
    assert.equal((await one(`select status from actions where id = $1`, [actionId])).status, 'invalidated');
    assert.ok((await one(`select superseded_at from approvals where action_id = $1`, [actionId])).superseded_at);
    assert.equal(await stage(matterId), 'engagement');
  } finally {
    await w.db.admin.query(`update role_grants set revoked_at = null where person_id = $1 and role = 'lawyer'`, [person('lee')]);
  }
});

test('added party invalidates the conflict decision and pending opening; matter returns to conflict review', async () => {
  const { matterId, actionId } = await toApproved('web-form:party-001', 'Pia Party (sample)');
  const r = await run('ortega', (q, a) => W.updateParties(q, a, matterId, ['Pia Party (sample)', 'Paul Party (sample)'], []));
  assert.equal(r.changed, true);
  assert.equal(await stage(matterId), 'conflict_review');
  assert.equal((await one(`select status from actions where id = $1`, [actionId])).status, 'invalidated');
  assert.equal(await count(`select count(*) n from conflict_checks where matter_id = $1 and status = 'cleared'`, [matterId]), 0);
  assert.equal(await count(`select count(*) n from conflict_checks where matter_id = $1 and status = 'pending_decision'`, [matterId]), 1);
  await assert.rejects(run('ortega', (q, a) => W.executeOpening(q, a, actionId)), status(409));
  const same = await run('ortega', (q, a) => W.updateParties(q, a, matterId, ['Paul Party (sample)', 'Pia Party (sample)'], []));
  assert.equal(same.changed, false, 'same list in another order is not a change');
});

test('conflict search: nickname match across party, adverse and client; restricted hit withheld and owner notified', async () => {
  const { matterId } = await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, requestKey: 'web-form:conflict-001', clientName: 'Benjamin Rivera', parties: ['R. Whitaker'], adverse: [], notes: 'SAMPLE.' }));
  const before = await count(`select count(*) n from notifications where recipient_id = $1 and urgent`, [person('sam')]);
  await run('priya', (q, a) => W.routeInquiry(q, a, matterId, person('ortega'), null));
  const hits = (await one(`select hits from conflict_checks where matter_id = $1`, [matterId])).hits as any[];
  assert.ok(hits.some(h => h.matter === 'M-1002' && h.matched === 'Ben Rivera'), 'Ben ↔ Benjamin on M-1002');
  assert.ok(hits.some(h => h.matter === 'M-1008' && /adverse party \(closed matter\)/.test(h.role)), 'adverse party on a closed matter');
  assert.ok(!hits.some(h => h.matter === 'C-2001'), 'no cross-firm hits');
  const withheld = hits.filter(h => h.matter === null);
  assert.equal(withheld.length, 1);
  assert.match(withheld[0].role, /restricted matter: details withheld/);
  assert.ok(!JSON.stringify(hits).includes('M-1007'));
  assert.equal(await count(`select count(*) n from notifications where recipient_id = $1 and urgent`, [person('sam')]), before + 1);
  // Aliases extend matching.
  await run('ortega', (q, a) => W.addAlias(q, a, 'Harold Brooks', 'Hal Brooks'));
  const m2 = await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, requestKey: 'web-form:conflict-002', clientName: 'Hal Brooks', parties: [], adverse: [], notes: 'SAMPLE.' }));
  await run('priya', (q, a) => W.routeInquiry(q, a, m2.matterId, person('ortega'), null));
  const h2 = (await one(`select hits from conflict_checks where matter_id = $1`, [m2.matterId])).hits as any[];
  assert.ok(h2.some(h => h.matter === 'M-1008' && h.matched === 'Harold Brooks'));
});

test('declined conflict ends the matter as declined', async () => {
  const { matterId } = await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, requestKey: 'web-form:decline-001', clientName: 'Dora Decline (sample)', parties: [], adverse: [], notes: 'SAMPLE.' }));
  await run('priya', (q, a) => W.routeInquiry(q, a, matterId, person('ortega'), null));
  const c = await one(`select id, party_hash from conflict_checks where matter_id = $1`, [matterId]);
  await run('ortega', (q, a) => W.decideConflict(q, a, c.id, 'declined', 'Prior representation of the other side (sample).', c.party_hash));
  assert.equal(await stage(matterId), 'declined');
});

test('mock signing evidence does not count outside demo firms', async () => {
  const { actionId, matterId } = await toApproved('web-form:staging-001', 'Stella Staging (sample)');
  await w.db.admin.query(`update firms set environment = 'staging' where id = $1`, [firm('juniper')]);
  try {
    await assert.rejects(run('ortega', (q, a) => W.executeOpening(q, a, actionId)), /Mock signing evidence is not confirmation outside demo firms/);
    assert.equal(await stage(matterId), 'engagement');
  } finally {
    await w.db.admin.query(`update firms set environment = 'demo' where id = $1`, [firm('juniper')]);
  }
  process.env.FIDO_SIGNING_MODE = 'live';
  try { await assert.rejects(run('ortega', (q, a) => W.sendForSignature(q, a, matterId, ['X Y'])), /not in the engagement stage|Live e-signature provider is not configured/i); }
  finally { delete process.env.FIDO_SIGNING_MODE; }
});

test('candidate deadline: only a lawyer on the matter confirms, against the cited source revision', async () => {
  const m = matter('m1004');
  const d = await one(`select id, source_revision from deadlines where matter_id = $1 and status = 'candidate'`, [m]);
  await assert.rejects(run('ava', (q, a) => W.confirmDeadline(q, a, d.id, 'verified', d.source_revision)), status(403));
  await assert.rejects(run('priya', (q, a) => W.confirmDeadline(q, a, d.id, 'verified', d.source_revision)), status(403));
  await assert.rejects(run('dana', (q, a) => W.confirmDeadline(q, a, d.id, 'verified', d.source_revision + 1)), /source document changed/);
  assert.equal((await one(`select status from deadlines where id = $1`, [d.id])).status, 'invalidated');
  // A fresh candidate on the current revision is confirmed by the assigned lawyer.
  await w.db.admin.query(`insert into deadlines(id, firm_id, matter_id, title, due_on, timezone, status, source, source_document_id, source_revision, source_location, evidence_excerpt)
    select gen_random_uuid(), firm_id, matter_id, 'Re-derived: return form', due_on, timezone, 'candidate', source, source_document_id, source_revision, source_location, evidence_excerpt from deadlines where id = $1`, [d.id]);
  const d2 = await one(`select id, source_revision from deadlines where matter_id = $1 and status = 'candidate'`, [m]);
  await run('lee', (q, a) => W.confirmDeadline(q, a, d2.id, 'verified', d2.source_revision));
  const v = await one(`select status, verified_by from deadlines where id = $1`, [d2.id]);
  assert.equal(v.status, 'verified');
  assert.equal(v.verified_by, person('lee'));
});

test('deadline completion requires verification, current lawyer assignment, scope, source revision and a note', async () => {
  const mid = matter('m1004');
  const source = await one(`select id, current_revision from documents where matter_id = $1 order by created_at limit 1`, [mid]);
  const id = await run('lee', (q, a) => O.proposeDeadline(q, a, mid, { title: 'Complete beneficiary return (sample)', dueOn: '2099-07-01',
    documentId: source.id, revision: source.current_revision, location: 'page 1', excerpt: 'Return the designation form (sample).' }));
  const finish = (p: string, revision = source.current_revision, note = 'The signed designation was returned to the synthetic administrator.') =>
    run(p, (q, a) => W.completeDeadline(q, a, id, revision, note));
  await assert.rejects(finish('lee'), status(409));
  await assert.rejects(run('lee', (q, a) => W.confirmDeadline(q, a, id, 'done' as any, source.current_revision)), status(400));
  assert.equal((await one(`select status from deadlines where id = $1`, [id])).status, 'candidate');
  await run('lee', (q, a) => W.confirmDeadline(q, a, id, 'verified', source.current_revision));
  for (const p of ['ava', 'rosa', 'priya', 'jordan', 'ortega']) await assert.rejects(finish(p), status(403));
  await assert.rejects(W.inCommand(w.db, sess('ines', 'cedar'), async q => W.completeDeadline(q, (await R.loadActor(q, person('ines')))!, id, source.current_revision, 'Completed (sample) by foreign firm.')), status(403));
  await assert.rejects(finish('lee', source.current_revision, ''), status(400));
  await assert.rejects(finish('lee', source.current_revision + 1), status(409));
  await w.db.admin.query(`update matter_assignments set ended_at = now() where matter_id = $1 and person_id = $2 and kind = 'assigned'`, [mid, person('lee')]);
  try { await assert.rejects(finish('lee'), status(403)); }
  finally { await w.db.admin.query(`update matter_assignments set ended_at = null where matter_id = $1 and person_id = $2 and kind = 'assigned'`, [mid, person('lee')]); }
  assert.equal((await one(`select status from deadlines where id = $1`, [id])).status, 'verified', 'denied requests never complete the deadline');
  assert.equal(await count(`select count(*) n from audit_events where action = 'deadline.completed' and subject_id = $1`, [id]), 0);
  await finish('lee');
  await assert.rejects(finish('lee'), status(409));
  assert.equal(await count(`select count(*) n from audit_events where action = 'deadline.completed' and subject_id = $1`, [id]), 1);
  const restricted = randomUUID();
  await w.db.admin.query(`insert into deadlines(id, firm_id, matter_id, title, due_on, timezone, status, source)
    values ($1, $2, $3, 'Restricted completion fixture', '2099-07-01', 'America/Chicago', 'verified', 'manual')`, [restricted, firm('juniper'), matter('m1007')]);
  await assert.rejects(run('dana', (q, a) => W.completeDeadline(q, a, restricted, 0, 'Not permitted despite the owner role.')), status(403));
});

test('stale verified deadlines persist invalidation, cancel reminders and permit explicit re-review instead of false completion', async () => {
  const { matterId, actionId } = await toApproved('web-form:deadline-stale-review', 'Renee Re-review (sample)');
  await run('ortega', (q, a) => W.executeOpening(q, a, actionId));
  const upload = (text: string, documentId?: string) => run('ortega', (q, a) => O.uploadDocument(q, w.blobs, a, matterId,
    { filename: 'delivery-notice.txt', contentType: 'text/plain', bytes: Buffer.from(text) }, { documentId, title: 'Delivery notice (sample)' }));
  const source = await upload('SAMPLE notice: deliver the draft estate plan.');
  const propose = (revision: number) => run('ortega', (q, a) => O.proposeDeadline(q, a, matterId, { title: 'Delivery re-review (sample)', dueOn: '2099-07-02',
    documentId: source.documentId, revision, location: 'page 1', excerpt: 'Delivery notice (sample).' }));
  const old = await propose(1);
  await run('ortega', (q, a) => W.confirmDeadline(q, a, old, 'verified', 1));
  await run('ortega', (q, a) => W.beginClosing(q, a, matterId));
  await upload('SAMPLE revised notice: deliver the completed estate plan.', source.documentId);
  await assert.rejects(run('ortega', (q, a) => W.completeDeadline(q, a, old, 1, 'Attempted delivery against the earlier notice.')), /invalidated, not completed.*fresh candidate/);
  assert.equal((await one(`select status from deadlines where id = $1`, [old])).status, 'invalidated');
  assert.equal(await count(`select count(*) n from audit_events where action = 'deadline.invalidated' and subject_id = $1`, [old]), 1);
  assert.equal(await count(`select count(*) n from audit_events where action = 'deadline.completed' and subject_id = $1`, [old]), 0);
  assert.equal(await count(`select count(*) n from deadline_reminders where deadline_id = $1 and status = 'scheduled'`, [old]), 0);
  const current = await propose(2);
  await assert.rejects(run('ortega', (q, a) => W.completeDeadline(q, a, current, 2, 'Candidate still needs human verification.')), status(409));
  await run('ortega', (q, a) => W.confirmDeadline(q, a, current, 'verified', 2));
  await run('ortega', (q, a) => W.completeDeadline(q, a, current, 2, 'Completed delivery according to the reviewed current notice.'));
  const removed = await propose(2);
  await run('ortega', (q, a) => W.confirmDeadline(q, a, removed, 'verified', 2));
  await w.db.admin.query(`update documents set purged_at = now() where id = $1`, [source.documentId]);
  await assert.rejects(run('ortega', (q, a) => W.completeDeadline(q, a, removed, 2, 'The source is unavailable during the completion review.')), /invalidated, not completed/);
  assert.equal((await one(`select status from deadlines where id = $1`, [removed])).status, 'invalidated');
  assert.equal(await count(`select count(*) n from audit_events where action = 'deadline.invalidated' and subject_id = $1`, [removed]), 1);
  assert.equal(await count(`select count(*) n from deadline_reminders where deadline_id = $1 and status = 'scheduled'`, [removed]), 0);
  assert.deepEqual(await run('ortega', q => W.closeoutBlockers(q, matterId)), []);
  await run('ortega', (q, a) => W.closeMatter(q, a, matterId, 'Current delivery completed; superseded deadlines retain their invalidation history.'));
  await run('ortega', (q, a) => W.toRetention(q, a, matterId));
  assert.equal(await stage(matterId), 'retention');
});

test('GOLDEN-15: closeout blockers, close, reopen, close again, retention', async () => {
  const { matterId, actionId } = await toApproved('web-form:close-001', 'Cleo Close (sample)');
  await run('ortega', (q, a) => W.executeOpening(q, a, actionId));
  const t = await run('ortega', (q, a) => W.createTask(q, a, matterId, 'Deliver signed will (sample)', person('ava'), null, false));
  await run('ortega', (q, a) => W.beginClosing(q, a, matterId));
  await assert.rejects(run('ortega', (q, a) => W.closeMatter(q, a, matterId, '')), /Cannot close: 1 open task/);
  await assert.rejects(run('sam', (q, a) => W.closeMatter(q, a, matterId, '')), status(403));
  await assert.rejects(run('ortega', (q, a) => W.completeTask(q, a, randomUUID())), status(409));
  await run('ava', (q, a) => W.completeTask(q, a, t));
  assert.deepEqual(await run('ortega', q => W.closeoutBlockers(q, matterId)), []);
  await run('ortega', (q, a) => W.closeMatter(q, a, matterId, 'Delivered (sample).'));
  assert.equal(await stage(matterId), 'closed');
  assert.equal(await count(`select count(*) n from tasks where matter_id = $1 and status = 'open'`, [matterId]), 0);
  await assert.rejects(run('ortega', (q, a) => W.reopenMatter(q, a, matterId, '')), status(400));
  await run('ortega', (q, a) => W.reopenMatter(q, a, matterId, 'Client asked for a codicil (sample).'));
  assert.equal(await stage(matterId), 'reopened');
  await assert.rejects(run('ortega', (q, a) => W.toRetention(q, a, matterId)), status(409));
  await run('ortega', (q, a) => W.beginClosing(q, a, matterId));
  await run('ortega', (q, a) => W.closeMatter(q, a, matterId, 'Codicil delivered (sample).'));
  await run('ortega', (q, a) => W.toRetention(q, a, matterId));
  assert.equal(await stage(matterId), 'retention');
  const trail = (await w.db.admin.query(`select action from audit_events where matter_id = $1 and action like 'matter.%' order by at, id`, [matterId])).map(r => r.action);
  assert.deepEqual(trail.filter(a => a !== 'matter.routed'), ['matter.opened', 'matter.closing', 'matter.closed', 'matter.reopened', 'matter.closing', 'matter.closed', 'matter.retention']);
});

test('closeout blockers include unverified payments, unpaid invoices and trust balances', async () => {
  const b = await run('ortega', q => W.closeoutBlockers(q, matter('m1005')));
  assert.ok(b.some(x => /payment awaits finance verification/.test(x)), b.join('; '));
});

// ---------- HTTP command path ----------
const form = 'application/x-www-form-urlencoded';
const sid = (cookie: string) => cookie.split('=')[1].split('.')[0];
function post(path: string, fields: Record<string, string>, cookie: string, csrf = true) {
  const body = new URLSearchParams(fields);
  if (csrf) body.set('_csrf', csrfFor(sid(cookie)));
  return fetch(base + path, { method: 'POST', redirect: 'manual', body, headers: { 'content-type': form, origin: base, cookie } });
}
const get = (path: string, cookie: string) => fetch(base + path, { redirect: 'manual', headers: { cookie } });
const msgOf = (r: Response) => { const u = new URL(r.headers.get('location') ?? '/', base); return u.searchParams.get('err') ?? u.searchParams.get('ok') ?? ''; };
async function signIn(p: string) {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: firm('juniper') }), headers: { 'content-type': form, origin: base } });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie')!.split(';')[0];
}

test('HTTP: a lawyer completes a verified deadline before closing and retention, with one audit effect', async () => {
  const { matterId, actionId } = await toApproved('web-form:deadline-complete-http', 'Della Deadline (sample)');
  await run('ortega', (q, a) => W.executeOpening(q, a, actionId));
  const doc = await one(`select id, current_revision from documents where matter_id = $1 and kind = 'engagement_agreement'`, [matterId]);
  const deadline = await run('ortega', (q, a) => O.proposeDeadline(q, a, matterId, { title: 'Deliver signed estate plan (sample)',
    dueOn: '2099-06-30', documentId: doc.id, revision: doc.current_revision, location: 'page 1', excerpt: 'Delivery required (sample).' }));
  await run('ortega', (q, a) => W.confirmDeadline(q, a, deadline, 'verified', doc.current_revision));
  await run('ortega', (q, a) => W.beginClosing(q, a, matterId));
  await assert.rejects(run('ortega', (q, a) => W.closeMatter(q, a, matterId, 'Ready (sample).')), /deadline.*not done or rejected/);
  const ortega = await signIn('ortega'), endpoint = `/app/matters/${matterId}/deadline/complete`;
  const fields = { deadline, revision: String(doc.current_revision), note: 'Delivered the signed estate plan to the synthetic client.', _idem: randomUUID() };
  const page = await (await get(`/app/matters/${matterId}`, ortega)).text();
  assert.match(page, new RegExp(`action="${endpoint}"`));
  assert.match(page, /Completion note/);
  const unassigned = await (await get(`/app/matters/${matterId}`, await signIn('lee'))).text();
  assert.equal(unassigned.includes(`action="${endpoint}"`), false, 'unassigned lawyers are not offered completion');
  assert.equal((await post(endpoint, fields, ortega, false)).status, 403, 'the command requires session CSRF');
  const wrongMatter = await post(`/app/matters/${matter('m1004')}/deadline/complete`, { ...fields, _idem: randomUUID() }, ortega);
  assert.match(msgOf(wrongMatter), /not available on this matter/);
  const finance = await post(endpoint, { ...fields, _idem: randomUUID() }, await signIn('rosa'));
  assert.match(msgOf(finance), /assigned lawyer|not available/);
  const candidateBypass = await post(`/app/matters/${matterId}/deadline`, { deadline, decision: 'done', revision: String(doc.current_revision) }, ortega);
  assert.match(msgOf(candidateBypass), /verify or reject/);
  const completed = await post(endpoint, fields, ortega);
  assert.equal(completed.status, 303, 'verified deadlines need an authorized human completion route');
  assert.match(msgOf(completed), /Deadline completed/);
  assert.equal((await one(`select status from deadlines where id = $1`, [deadline])).status, 'done');
  assert.equal(await count(`select count(*) n from deadline_reminders where deadline_id = $1 and status = 'scheduled'`, [deadline]), 0);
  const reminders = await count(`select count(*) n from notifications where matter_id = $1 and body like 'Reminder:%'`, [matterId]);
  await run('ortega', q => O.sendDueReminders(q, '2099-06-30'));
  assert.equal(await count(`select count(*) n from notifications where matter_id = $1 and body like 'Reminder:%'`, [matterId]), reminders, 'completed deadlines emit no more reminders');
  const replay = await post(endpoint, fields, ortega);
  assert.equal(replay.status, 303); assert.match(msgOf(replay), /Deadline completed/);
  assert.equal(await count(`select count(*) n from audit_events where action = 'deadline.completed' and subject_id = $1`, [deadline]), 1);
  const audit = await one(`select actor_person, data from audit_events where action = 'deadline.completed' and subject_id = $1`, [deadline]);
  assert.equal(audit.actor_person, person('ortega')); assert.equal(audit.data.note, fields.note);
  const duplicate = await post(endpoint, { ...fields, _idem: randomUUID() }, ortega);
  assert.match(msgOf(duplicate), /Only a verified deadline/);
  await run('ortega', (q, a) => W.closeMatter(q, a, matterId, 'Deadline completed and delivery recorded (sample).'));
  await run('ortega', (q, a) => W.toRetention(q, a, matterId));
  assert.equal(await stage(matterId), 'retention');
});

async function concurrentDeadline(title: string) {
  const mid = matter('m1004');
  const source = await one(`select id, current_revision from documents where matter_id = $1 order by created_at limit 1`, [mid]);
  const id = await run('lee', (q, a) => O.proposeDeadline(q, a, mid, { title, dueOn: '2099-08-01',
    documentId: source.id, revision: source.current_revision, location: 'page 1', excerpt: 'Synthetic concurrency notice.' }));
  return { id, revision: source.current_revision };
}
async function blockedQuery(pid: () => number | undefined) {
  const deadline = performance.now() + 5000;
  while (performance.now() < deadline) {
    if (pid()) {
      const [waiting] = await w.db.admin.query(`select query from pg_stat_activity where pid = $1 and wait_event_type = 'Lock'`, [pid()]);
      if (waiting) return String(waiting.query);
    }
    await new Promise(r => setTimeout(r, 20));
  }
  return '';
}

test('PostgreSQL: concurrent deadline verification and completion serialize without a lock inversion', async t => {
  if (w.db.kind !== 'pg') { t.skip('requires independent PostgreSQL transactions'); return; }
  const d = await concurrentDeadline('Concurrent verification and completion (sample)');
  let entered!: () => void, release!: () => void, completionPid: number | undefined;
  const paused = new Promise<void>(resolve => { entered = resolve; });
  const resume = new Promise<void>(resolve => { release = resolve; });
  const confirming = W.inCommand(w.db, sess('lee'), async q => W.confirmDeadline({ query: async <T extends Row = Row>(sql: string, params?: unknown[]) => {
    const rows = await q.query<T>(sql, params);
    if (sql.includes('update deadlines set status = $2, verified_by')) { entered(); await resume; }
    return rows;
  } }, (await R.loadActor(q, person('lee')))!, d.id, 'verified', d.revision));
  await Promise.race([paused, confirming.then(() => { throw new Error('Verification missed its concurrency boundary.'); })]);
  const completing = W.inCommand(w.db, sess('lee'), async q => {
    completionPid = Number((await q.query(`select pg_backend_pid() pid`))[0].pid);
    return W.completeDeadline(q, (await R.loadActor(q, person('lee')))!, d.id, d.revision, 'The synthetic required work has been performed.');
  });
  const settled = Promise.allSettled([confirming, completing]);
  let waiting = '';
  try { waiting = await blockedQuery(() => completionPid); }
  finally { release(); }
  const results = await settled;
  assert.match(waiting, /from matters m/, 'completion waits at the matter boundary, before locking its deadline');
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'fulfilled'], 'verification and completion both commit without deadlock');
  assert.equal((await one(`select status from deadlines where id = $1`, [d.id])).status, 'done');
  assert.equal(await count(`select count(*) n from audit_events where action = 'deadline.completed' and subject_id = $1`, [d.id]), 1);
});

test('PostgreSQL: in-flight reminder delivery and deadline completion both commit without deadlock', async t => {
  if (w.db.kind !== 'pg') { t.skip('requires independent PostgreSQL transactions'); return; }
  const d = await concurrentDeadline('Concurrent reminder and completion (sample)');
  await run('lee', (q, a) => W.confirmDeadline(q, a, d.id, 'verified', d.revision));
  let entered!: () => void, release!: () => void, completionPid: number | undefined;
  const paused = new Promise<void>(resolve => { entered = resolve; });
  const resume = new Promise<void>(resolve => { release = resolve; });
  const sending = w.db.tx({ firmId: firm('juniper'), system: true }, q => O.sendDueReminders({ query: async <T extends Row = Row>(sql: string, params?: unknown[]) => {
    const rows = await q.query<T>(sql, params);
    if (sql.includes("update deadline_reminders r set status = 'sent'")) { entered(); await resume; }
    return rows;
  } }, '2099-09-01'));
  await Promise.race([paused, sending.then(() => { throw new Error('Reminder delivery missed its concurrency boundary.'); })]);
  const completing = W.inCommand(w.db, sess('lee'), async q => {
    completionPid = Number((await q.query(`select pg_backend_pid() pid`))[0].pid);
    return W.completeDeadline(q, (await R.loadActor(q, person('lee')))!, d.id, d.revision, 'The synthetic required work has been performed.');
  });
  const settled = Promise.allSettled([sending, completing]);
  let waiting = '';
  try { waiting = await blockedQuery(() => completionPid); }
  finally { release(); }
  const results = await settled;
  assert.match(waiting, /update deadline_reminders/, 'the test overlaps completion with reminder rows already held by delivery');
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'fulfilled'], 'notification foreign-key checks must not invert the completion lock order');
  assert.equal((await one(`select status from deadlines where id = $1`, [d.id])).status, 'done');
  assert.equal(await count(`select count(*) n from deadline_reminders where deadline_id = $1 and status = 'scheduled'`, [d.id]), 0);
  assert.equal(await run('lee', q => O.sendDueReminders(q, '2099-09-01')), 0, 'completed work creates no further reminders');
});

test('HTTP: inquiry form, CSRF, duplicate submission lands on the same matter', async () => {
  const jordan = await signIn('jordan');
  const page = await get('/app/intake/new', jordan);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /name=["']request_key["']/);
  const ava = await signIn('ava');
  assert.equal((await get('/app/intake/new', ava)).status, 403);
  const f = { workflow_template_id: practiceChoice.workflowTemplateId, expected_template_hash: practiceChoice.expectedTemplateHash,
    request_key: 'web-form:http-001', client: 'Hana Http (sample)', parties: '', adverse: '', notes: 'SAMPLE', title: '' };
  assert.equal((await post('/app/intake', f, jordan, false)).status, 403);
  const r1 = await post('/app/intake', f, jordan);
  assert.equal(r1.status, 303);
  assert.match(msgOf(r1), /Inquiry recorded/);
  const r2 = await post('/app/intake', f, jordan);
  assert.equal(r2.headers.get('location')!.split('?')[0], r1.headers.get('location')!.split('?')[0]);
  assert.match(msgOf(r2), /already recorded/);
  assert.equal(await count(`select count(*) n from intake_requests where request_key = 'web-form:http-001'`), 1);
});

test('GOLDEN-03 (M-1003) over HTTP: Sam approves revision 2, Ortega opens once; Lee’s superseded approval stays in history', async () => {
  const id = matter('m1003');
  const x = await one(`select id, evidence_hash from actions where matter_id = $1 and status = 'proposed'`, [id]);
  const ortega = await signIn('ortega');
  const page = await (await get(`/app/matters/${id}`, ortega)).text();
  assert.match(page, /id="workflow"/);
  // Lee's review assignment ended (handoff): the matter is behind the wall for Lee now.
  const lee = await signIn('lee');
  const leeTry = await post(`/app/matters/${id}/opening/decide`, { action: x.id, decision: 'approve', evidence_hash: x.evidence_hash, _idem: 'lee-1' }, lee);
  assert.match(msgOf(leeTry), /not available/);
  // The owner can see the matter but is not an approver by default.
  const dana = await signIn('dana');
  const danaTry = await post(`/app/matters/${id}/opening/decide`, { action: x.id, decision: 'approve', evidence_hash: x.evidence_hash, _idem: 'dana-1' }, dana);
  assert.match(msgOf(danaTry), /not an eligible reviewer/);
  const sam = await signIn('sam');
  const ok = await post(`/app/matters/${id}/opening/decide`, { action: x.id, decision: 'approve', evidence_hash: x.evidence_hash, _idem: 'sam-1' }, sam);
  assert.match(msgOf(ok), /Review recorded/);
  assert.equal((await post(`/app/matters/${id}/opening/execute`, { action: x.id, _idem: 'open-1' }, ortega, false)).status, 403, 'CSRF required');
  const e1 = await post(`/app/matters/${id}/opening/execute`, { action: x.id, _idem: 'open-1' }, ortega);
  const e2 = await post(`/app/matters/${id}/opening/execute`, { action: x.id, _idem: 'open-1' }, ortega);
  assert.match(msgOf(e1), /Matter opened/);
  assert.match(msgOf(e2), /Matter opened/);
  assert.equal(await stage(id), 'active');
  assert.equal(await count(`select count(*) n from audit_events where matter_id = $1 and action = 'matter.opened'`, [id]), 1);
  assert.equal(await count(`select count(*) n from command_log where idempotency_key = 'opening.execute:open-1'`), 1);
  const hist = await w.db.admin.query(`select p.key, ap.decision, ap.superseded_at is not null superseded from approvals ap join actions a on a.id = ap.action_id
    join persons pe on pe.id = ap.approver_id cross join lateral (select case when pe.id = $2 then 'lee' when pe.id = $3 then 'sam' end key) p where a.matter_id = $1 order by ap.created_at`, [id, person('lee'), person('sam')]);
  assert.deepEqual(hist.map(h => [h.key, h.decision, h.superseded]), [['lee', 'approve', true], ['sam', 'approve', false]]);
});

test('HTTP trust workspace: trust approvers only; configure, propose, post, export; amounts refused unless exact cents', async () => {
  const ortega = await signIn('ortega'), dana = await signIn('dana'), rosa = await signIn('rosa');
  assert.equal((await get('/app/trust', ortega)).status, 403);
  assert.doesNotMatch(await (await get(`/app/matters/${matter('m1004')}`, ortega)).text(), /href="\/app\/trust"/);
  assert.match(await (await get('/app/trust', dana)).text(), /Not configured/);
  const conf = await post('/app/trust/configure', { jurisdiction: 'US-IL (sample policy)', name: 'Sample IOLTA (synthetic)', ref: 'SAMPLE-****-0001', _idem: 'cfg-1' }, dana);
  assert.match(msgOf(conf), /configured/);
  const bank = (await one(`select id from trust_bank_accounts where authority = 'native'`)).id;
  const p = { account: bank, kind: 'deposit', matter: matter('m1004'), effective_on: '2026-12-01', memo: 'Retainer (sample)', payee: '', invoice: '', reference: '' };
  assert.match(msgOf(await post('/app/trust/propose', { ...p, amount: '10.5', _idem: 'p-0' }, rosa)), /Enter an amount/);
  assert.match(msgOf(await post('/app/trust/propose', { ...p, amount: '1,000.00', _idem: 'p-1' }, rosa)), /Proposed/);
  await post('/app/trust/propose', { ...p, amount: '1,000.00', _idem: 'p-1' }, rosa);
  assert.equal(await count(`select count(*) n from trust_transactions`), 1, 'same form submission twice = one proposal');
  const tx = (await one(`select id from trust_transactions`)).id;
  assert.match(msgOf(await post('/app/trust/post', { tx, _idem: 'post-1' }, rosa)), /Posted one balanced entry/);
  const page = await (await get('/app/trust', rosa)).text();
  assert.match(page, /\$1,000\.00/);
  assert.match(page, /Control ledger equals the sum of client ledgers/);
  assert.match(page, /synthetic funds only/);
  const csv = await get(`/app/trust/export.csv?account=${bank}`, rosa);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type')!, /text\/csv/);
  assert.match(await csv.text(), /M-1004,deposit,Retainer \(sample\),100000/);
  assert.equal((await get(`/app/trust/export.csv?account=${bank}`, ortega)).status, 403);
  assert.equal((await post('/app/trust/post', { tx, _idem: 'post-2' }, rosa, false)).status, 403, 'CSRF');
});
