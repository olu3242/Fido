// Step 2 acceptance: seeded workspaces, enforced by RLS on embedded PostgreSQL.
// Covers: restricted matter, cross-firm, grant revocation, role-combination independence,
// owner/manager/lawyer workspaces, candidate deadline, billing-only finance access, BR1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { as, doc, firm, matter, person, visibleNumbers, world, type World } from './helpers.ts';
import { seed } from '../src/seed/seed.ts';
import { eligibleReviewers } from '../src/domain/policy.ts';
import { localEncryptedStore } from '../src/storage/blob.ts';
import * as R from '../src/workspaces/read.ts';

let w: World;
before(async () => { w = await world(); });
after(async () => { await w.db.close(); });

const TENANT_TABLES = ['memberships', 'role_grants', 'profiles', 'practice_groups', 'practice_templates', 'clients', 'matters',
  'matter_assignments', 'tasks', 'intake_requests', 'conflict_checks', 'documents', 'document_revisions', 'deadlines', 'actions',
  'approvals', 'invoices', 'payments', 'trust_snapshots', 'audit_events', 'jobs', 'command_log', 'notifications'];

test('seed is deterministic and idempotent', async () => {
  const before = await w.db.admin.query(`select count(*)::int n from audit_events`);
  const again = await seed(w.db, w.blobs);
  assert.equal(again.seeded, false);
  assert.deepEqual(await w.db.admin.query(`select count(*)::int n from audit_events`), before);
  const [m] = await w.db.admin.query(`select number from matters where id = $1`, [matter('m1003')]);
  assert.equal(m.number, 'M-1003');
});

test('audit history is append-only, even for the owner connection', async () => {
  await assert.rejects(w.db.admin.query(`update audit_events set action = 'x' where id = (select min(id) from audit_events)`), /append-only/);
  await assert.rejects(w.db.admin.query(`delete from audit_events`), /append-only/);
});

test('cross-firm: no Cedar Point row is visible to Juniper Row on any tenant table', async () => {
  for (const t of TENANT_TABLES) {
    const rows = await as(w, 'dana', q => q.query(`select count(*)::int n from ${t} where firm_id <> $1`, [firm('juniper')]));
    assert.equal(rows[0].n, 0, t);
  }
  assert.deepEqual(await visibleNumbers(w, 'hank', 'cedar'), ['C-2001']);
  const s = await as(w, 'dana', q => R.search(q, 'Rivera'));
  assert.deepEqual(s.matters.map(m => m.number), ['M-1002']);
  assert.equal(await as(w, 'dana', q => R.matterWorkspace(q, matter('m2001'))), null);
  assert.equal(await as(w, 'dana', (q, a) => R.documentRevisionForDownload(q, a, doc('m2001', 'notes'), 1)), null);
  // writes are tenant-checked too
  await assert.rejects(as(w, 'dana', q => q.query(`insert into clients(id,firm_id,name) values (gen_random_uuid(), $1, 'x')`, [firm('cedar')])), /row-level security/);
});

test('a person who is not a member of the firm in their session sees nothing', async () => {
  assert.deepEqual(await visibleNumbers(w, 'hank', 'juniper'), []);
  assert.equal(await as(w, 'hank', q => R.loadActor(q, person('hank')), 'juniper'), null);
});

test('restricted matter: only assignees see it; owner and manager get a count only', async () => {
  for (const p of ['dana', 'priya', 'rosa', 'lee', 'ortega', 'jordan']) {
    assert.ok(!(await visibleNumbers(w, p)).includes('M-1007'), `${p} must not see M-1007`);
    assert.equal(await as(w, p, q => R.matterWorkspace(q, matter('m1007'))), null);
    const leaks = await as(w, p, q => q.query(`select
        (select count(*) from audit_events where matter_id = $1) + (select count(*) from tasks where matter_id = $1) +
        (select count(*) from documents where matter_id = $1) + (select count(*) from document_revisions where document_id = $2) n`, [matter('m1007'), doc('m1007', 'memo')]));
    assert.equal(Number(leaks[0].n), 0, `${p} leaks restricted rows`);
  }
  for (const p of ['sam', 'ava']) assert.ok((await visibleNumbers(w, p)).includes('M-1007'));
  assert.equal((await as(w, 'dana', (q, a) => R.ownerDashboard(q, a))).restrictedHidden, 1);
  assert.equal((await as(w, 'priya', (q, a) => R.managerDashboard(q, a))).restrictedHidden, 1);
  assert.equal(await as(w, 'dana', (q, a) => R.documentRevisionForDownload(q, a, doc('m1007', 'memo'), 1)), null);
});

test('explicit grant opens a restricted matter; revocation closes it immediately', async () => {
  const grantId = '00000000-0000-4000-8000-000000000001';
  await w.db.tx({ firmId: firm('juniper'), personId: person('sam'), system: true }, q => q.query(
    `insert into matter_grants(id,firm_id,matter_id,person_id,granted_by,reason) values ($1,$2,$3,$4,$5,'Owner review (test)')`,
    [grantId, firm('juniper'), matter('m1007'), person('dana'), person('sam')]));
  assert.ok((await visibleNumbers(w, 'dana')).includes('M-1007'));
  assert.ok(await as(w, 'dana', (q, a) => R.documentRevisionForDownload(q, a, doc('m1007', 'memo'), 1)));
  assert.equal((await as(w, 'dana', (q, a) => R.ownerDashboard(q, a))).restrictedHidden, 0);
  await w.db.tx({ firmId: firm('juniper'), personId: person('sam'), system: true }, q => q.query(
    `update matter_grants set revoked_at = now(), revoked_by = $2 where id = $1`, [grantId, person('sam')]));
  assert.ok(!(await visibleNumbers(w, 'dana')).includes('M-1007'));
  assert.equal(await as(w, 'dana', (q, a) => R.documentRevisionForDownload(q, a, doc('m1007', 'memo'), 1)), null);
});

test('deactivated membership removes all access at once', async () => {
  await w.db.admin.query(`update memberships set status = 'deactivated' where person_id = $1`, [person('jordan')]);
  try {
    assert.deepEqual(await visibleNumbers(w, 'jordan'), []);
    assert.equal(await as(w, 'jordan', q => R.loadActor(q, person('jordan'))), null);
  } finally { await w.db.admin.query(`update memberships set status = 'active' where person_id = $1`, [person('jordan')]); }
});

test('workspaces follow roles; one person may hold several', async () => {
  const roles = async (p: string) => (await as(w, p, async (_q, a) => a)).workspaces;
  assert.deepEqual(await roles('dana'), ['owner', 'lawyer']);
  assert.deepEqual(await roles('priya'), ['manager']);
  assert.deepEqual(await roles('rosa'), ['finance']);
  await assert.rejects(as(w, 'ortega', (q, a) => R.managerDashboard(q, a)), R.Forbidden);
  await assert.rejects(as(w, 'priya', (q, a) => R.ownerDashboard(q, a)), R.Forbidden);
});

test('PRD §7 state: stale approval blocks opening; only an independent reviewer can decide revision 2', async () => {
  const queue = async (p: string) => (await as(w, p, (q, a) => R.reviewQueue(q, a))).map(r => `${r.number}:${r.kind}`);
  assert.deepEqual(await queue('sam'), ['M-1003:open_matter']);
  assert.deepEqual(await queue('ortega'), [], 'submitter is never the reviewer');
  assert.deepEqual(await queue('lee'), [], 'ended assignment loses review rights');
  assert.deepEqual(await queue('dana'), [], 'owner role grants no legal approval');
  const ws = (await as(w, 'sam', q => R.matterWorkspace(q, matter('m1003'))))!;
  assert.deepEqual(ws.summary.blockers.map(b => [b.code, b.clearedBy]), [['stale_approval', 'Sam Okafor']]);
  assert.deepEqual(ws.summary.evidence, ['Signed engagement agreement r2', 'Signer log r2']);
  const old = ws.actions.find((a: any) => a.status === 'invalidated')!;
  assert.equal(old.approvals[0].approver, 'Lee Tanaka');
  assert.ok(old.approvals[0].superseded_at, 'superseded decision is kept');
  assert.deepEqual(old.approvals[0].evidence.map((e: any) => e.revision), [1, 1]);
  assert.ok(ws.timeline.some((e: any) => e.action === 'approval.approve' && e.actor === 'Lee Tanaka'), 'history survives assignment change');
  assert.ok(!(await visibleNumbers(w, 'lee')).includes('M-1003'));
});

test('independence is by person ID, whatever roles the submitter also holds', () => {
  const roles = new Map([['p1', ['owner', 'lawyer'] as any], ['p2', ['lawyer'] as any]]);
  const assigns = [{ person_id: 'p1', kind: 'reviewing', ended_at: null }, { person_id: 'p2', kind: 'reviewing', ended_at: null }];
  const a = { kind: 'open_matter', submitted_by: 'p1', proposed_by_agent: null, status: 'proposed' };
  assert.deepEqual(eligibleReviewers(a, assigns, roles), ['p2']);
  assert.deepEqual(eligibleReviewers({ ...a, submitted_by: 'p2' }, assigns, roles), ['p1']);
  assert.deepEqual(eligibleReviewers(a, [assigns[0]], roles), [], 'sole reviewer who submitted cannot approve');
  const noRole = new Map([['p2', ['manager'] as any]]);
  assert.deepEqual(eligibleReviewers(a, assigns, noRole), [], 'reviewer must currently hold the lawyer role');
});

test('candidate deadline stays candidate and cites its source', async () => {
  const lw = await as(w, 'dana', (q, a) => R.lawyerWorkspace(q, a));
  assert.equal(lw.deadlines.length, 1);
  const d = lw.deadlines[0];
  assert.equal(d.number, 'M-1004');
  assert.equal(d.due_on, '2027-01-18');
  assert.equal(d.source_location, 'p. 1, para. 2');
  assert.match(d.evidence_excerpt, /January 18, 2027/);
  const ws = (await as(w, 'dana', q => R.matterWorkspace(q, matter('m1004'))))!;
  assert.ok(ws.summary.blockers.some(b => b.code === 'candidate_deadline'));
  assert.equal(ws.deadlines.find((x: any) => x.source === 'agent')!.status, 'candidate');
  assert.equal((await as(w, 'lee', (q, a) => R.lawyerWorkspace(q, a))).deadlines.length, 1, 'assigned lawyer sees it too');
});

test('finance gets billing access only: invoices and own tasks, no matter detail or documents', async () => {
  const ws = (await as(w, 'rosa', q => R.matterWorkspace(q, matter('m1005'))))!;
  assert.equal(ws.summary.access, 'billing');
  assert.deepEqual([ws.documents.length, ws.timeline.length, ws.team.length], [0, 0, 0]);
  assert.equal(ws.invoices[0].number, 'INV-0005');
  assert.equal(await as(w, 'rosa', (q, a) => R.documentRevisionForDownload(q, a, doc('m1005', 'agreement'), 1)), null);
  const fq = await as(w, 'rosa', (q, a) => R.financeQueue(q, a));
  assert.deepEqual(fq.verify.map(i => i.number), ['INV-0005']);
  assert.deepEqual(fq.tasks.map(t => t.number), ['M-1005', 'M-1006']);
  assert.ok(!fq.invoices.some(i => i.matter_number === 'M-1007'));
});

test('mock payments are never shown as confirmation', async () => {
  const s = (await as(w, 'dana', q => R.matterSummaries(q, { ids: [matter('m1005'), matter('m1006')] })));
  assert.equal(s[0].blockers.find(b => b.code === 'payment_unverified')?.severity, 'block');
  const sim = s[1].blockers.find(b => b.code === 'payment_simulated')!;
  assert.match(sim.text, /mock mode; not provider confirmation/);
  assert.equal(sim.severity, 'warn', 'demo firm: labeled warning');
  await assert.rejects(w.db.admin.query(`update firms set environment = 'production' where id = $1`, [firm('juniper')]),
    /production firms are disabled until release certification/, 'live client onboarding stays gated');
  await w.db.admin.query(`update firms set environment = 'staging' where id = $1`, [firm('juniper')]);
  try {
    const p = await as(w, 'dana', q => R.matterSummaries(q, { ids: [matter('m1006')] }));
    assert.equal(p[0].blockers.find(b => b.code === 'payment_simulated')!.severity, 'block', 'any non-demo firm: hard blocker');
  } finally { await w.db.admin.query(`update firms set environment = 'demo' where id = $1`, [firm('juniper')]); }
});

test('BR1: every open matter has an owner and a next action', async () => {
  assert.deepEqual((await as(w, 'dana', (q, a) => R.ownerDashboard(q, a))).br1, []);
  assert.deepEqual((await as(w, 'priya', (q, a) => R.managerDashboard(q, a))).br1, []);
  const routing = (await as(w, 'priya', (q, a) => R.managerDashboard(q, a))).routing.map(m => m.number);
  assert.deepEqual(routing, ['M-1001']);
});

test('profile preferences never change permissions', async () => {
  const before = await visibleNumbers(w, 'priya');
  await w.db.admin.query(`update profiles set routine_notifications = 'minimal', language = 'es' where person_id = $1`, [person('priya')]);
  assert.deepEqual(await visibleNumbers(w, 'priya'), before);
});

test('documents are encrypted at rest and bound to their tenant', async () => {
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d, { withFileTypes: true }).forEach(e => e.isDirectory() ? walk(join(d, e.name)) : files.push(join(d, e.name)));
  walk(w.storageDir);
  assert.equal(files.length, 11);
  for (const f of files) assert.ok(!readFileSync(f).toString('latin1').includes('SAMPLE'), 'plaintext found on disk');
  const [r] = await w.db.admin.query(`select storage_key from document_revisions where document_id = $1`, [doc('m1007', 'memo')]);
  assert.match((await w.blobs.get(firm('juniper'), r.storage_key)).toString(), /SAMPLE RESTRICTED MEMO/);
  const other = localEncryptedStore(w.storageDir);
  await assert.rejects(other.get(firm('cedar'), r.storage_key)); // wrong tenant path
});
