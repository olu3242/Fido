import { legacyPractice } from './helpers.ts';
let practiceChoice: {workflowTemplateId:string;expectedTemplateHash:string};
// End-to-end, one new matter through the whole lifecycle, on the same services the routes use:
// Inquiry → Intake → Conflict → Engagement → Signing → Funding → Opening → Legal work → Billing →
// Payment → Reconciliation → Closure → Retention. Runs on embedded PostgreSQL and on PostgreSQL 16.
// Providers are mock: signing, card payment and email are simulated and never count as confirmation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as W from '../src/workflow/commands.ts';
import * as O from '../src/workflow/ops.ts';
import * as P from '../src/portal/portal.ts';
import * as B from '../src/billing/billing.ts';
import * as T from '../src/trust/ledger.ts';
import * as R from '../src/workspaces/read.ts';
import { signWebhook } from '../src/billing/provider.ts';
import { verifyIntegrity } from '../src/ops/health.ts';
import type { Q } from '../src/db/client.ts';
import { person, sess, world, type World } from './helpers.ts';

let w: World;
before(async () => { w = await world(); practiceChoice = await legacyPractice(w); });
after(async () => { await w.db.close(); });

const run = <T>(p: string, fn: (q: Q, a: any) => Promise<T>) => W.inCommand(w.db, sess(p), async q => fn(q, (await R.loadActor(q, person(p)))!));
const one = async (sql: string, p: unknown[] = []) => (await w.db.admin.query(sql, p))[0];
const stage = async (id: string) => (await one(`select stage from matters where id = $1`, [id])).stage;
let ev = 0;
const hook = (type: string, data: object) => { const body = JSON.stringify({ id: `evt_e2e_${++ev}`, type, data }); return B.handleWebhook(w.db, body, signWebhook(body)); };

test('E2E: inquiry to retention on one matter, every hand-off by the right person, money reconciled', async () => {
  // 1 Inquiry (intake coordinator) — a duplicate submission lands on the same matter.
  const input = { requestKey: 'web-form:e2e-0001', clientName: 'Elena Marsh (sample)', parties: ['Elena Marsh (sample)'], adverse: ['Northwind Lettings (sample)'], notes: 'SAMPLE: lease dispute.' };
  const { matterId: id } = await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, ...input }));
  assert.equal((await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, ...input }))).matterId, id);
  assert.equal(await stage(id), 'inquiry');

  // 2 Intake routing (manager) → 3 Conflict decision (responsible lawyer) against the exact party list.
  await run('priya', (q, a) => W.routeInquiry(q, a, id, person('ortega'), person('sam')));
  assert.equal(await stage(id), 'conflict_review');
  const c = await one(`select id, party_hash from conflict_checks where matter_id = $1`, [id]);
  await run('ortega', (q, a) => W.decideConflict(q, a, c.id, 'cleared', 'No hits on parties or adverse parties (sample).', c.party_hash));
  assert.equal(await stage(id), 'engagement');

  // 4 Engagement document → 5 Signing (mock provider; recorded as mock).
  await run('ortega', (q, a) => W.reviseEngagement(q, w.blobs, a, id, 'SAMPLE ENGAGEMENT AGREEMENT (fictional)', 'Draft'));
  const envId = await run('ortega', (q, a) => W.sendForSignature(q, a, id, ['Elena Marsh (sample)']));
  await run('ortega', (q, a) => W.completeEnvelopeMock(q, a, envId));
  assert.equal((await one(`select mode from provider_calls where provider = 'signing' and idempotency_key = (select provider_ref from signing_envelopes where id = $1)`, [envId])).mode, 'mock');

  // 6 Funding: retainer into the native trust ledger (finance), before opening.
  const bank = await run('dana', async (q, a) => {
    await T.configureTrust(q, a, { jurisdiction: 'US-TX (sample policy, not legal advice)' });
    return T.openBankAccount(q, a, { name: 'Sample IOLTA (synthetic)', institutionRef: 'SAMPLE-****-0042', authority: 'native' });
  });
  const dep = await run('rosa', (q, a) => T.propose(q, { person: a }, { bankAccountId: bank, kind: 'deposit', matterId: id, amountCents: 300000, effectiveOn: '2026-11-03', memo: 'Retainer (sample)', idempotencyKey: 'e2e-dep', reference: 'DEP-E2E' }));
  await run('rosa', (q, a) => T.post(q, a, dep.id));

  // 7 Opening: proposed by the responsible lawyer, approved by a different lawyer, executed once.
  const actionId = await run('ortega', (q, a) => W.submitOpening(q, a, id));
  const x = await one(`select evidence_hash from actions where id = $1`, [actionId]);
  await assert.rejects(run('ortega', (q, a) => W.decideAction(q, a, actionId, 'approve', x.evidence_hash, '')), (e: any) => e.status === 403);
  await run('sam', (q, a) => W.decideAction(q, a, actionId, 'approve', x.evidence_hash, 'Agreement signed; retainer received (sample).'));
  await run('ortega', (q, a) => W.executeOpening(q, a, actionId));
  assert.equal(await stage(id), 'active');

  // 8 Legal work: a task done by the team, time recorded at the rate in force.
  await run('rosa', (q, a) => B.setRate(q, a, { rateCents: 30000, effectiveFrom: '2026-01-01' }));
  const task = await run('ortega', (q, a) => W.createTask(q, a, id, 'Send demand letter (sample)', person('ortega'), null, false));
  await run('ortega', (q, a) => W.completeTask(q, a, task));

  // B21: complete the positive document → verified deadline → client collaboration handoff
  // before billing, rather than certifying these stages only in separate scenarios.
  const noticeText = 'SAMPLE notice (fictional): response due 2027-01-20.';
  const notice = await run('ortega', (q, a) => O.uploadDocument(q, w.blobs, a, id,
    { filename: 'notice-sample.txt', contentType: 'text/plain', bytes: Buffer.from(noticeText) },
    { title: 'Response notice (sample)', kind: 'correspondence' }));
  const deadline = await run('ortega', (q, a) => O.proposeDeadline(q, a, id, {
    title: 'File response (sample)', dueOn: '2027-01-20', documentId: notice.documentId,
    revision: notice.revision, location: 'p. 1', excerpt: 'response due 2027-01-20',
  }));
  await assert.rejects(run('rosa', (q, a) => W.confirmDeadline(q, a, deadline, 'verified', notice.revision)), (e: any) => e.status === 403);
  await run('ortega', (q, a) => W.confirmDeadline(q, a, deadline, 'verified', notice.revision));
  assert.equal((await one('select status from deadlines where id = $1', [deadline])).status, 'verified');

  const invite = await run('ortega', (q, a) => P.inviteClient(q, a, id,
    { email: 'elena.marsh@example.test', scopes: ['progress', 'documents', 'messages', 'tasks'] },
    'https://fido-certification.example.test'));
  const inviteToken = invite.message.text.match(/token=([\w-]+)/)?.[1];
  assert.ok(inviteToken, 'the synthetic mock invitation supplies a local test token');
  const accepted = await P.acceptToken(w.db, inviteToken, true);
  if (typeof accepted !== 'object') throw new Error('Synthetic portal invitation was not accepted');
  const portal = await P.loadSession(w.db, accepted.sid);
  assert.ok(portal);
  assert.deepEqual((await P.inPortal(w.db, portal, q => P.home(q))).matters.map(m => m.id), [id]);
  const share = await run('ortega', (q, a) => P.shareDocument(q, a, id, invite.accountId, notice.documentId));
  const shared = await P.inPortal(w.db, portal, q => P.documentBlob(q, share));
  assert.ok(shared);
  assert.equal((await w.blobs.get(portal.firmId, shared.storage_key)).toString('utf8'), noticeText);
  const clientTask = await run('ortega', (q, a) => P.addClientTask(q, a, id, invite.accountId, 'Confirm receipt (sample)', null));
  await P.inPortal(w.db, portal, q => P.clientCompleteTask(q, clientTask));
  await P.inPortal(w.db, portal, q => P.clientMessage(q, id, 'SAMPLE: I received the notice.'));
  assert.ok((await run('ortega', q => W.closeoutBlockers(q, id))).some(b => /unread client message/.test(b)));
  await run('ortega', (q, a) => P.markClientRead(q, a, id));
  const notification = await run('ortega', (q, a) => P.messageClient(q, a, id, invite.accountId, 'SAMPLE: Receipt reviewed by the firm.'));
  assert.ok(notification, 'current electronic-communications consent allows a mock notification');
  assert.doesNotMatch(notification.text, /Receipt reviewed by the firm/);
  await run('ortega', (q, a) => B.recordTime(q, a, id, { workDate: '2026-11-05', minutes: 240, description: 'Lease review and demand letter (sample)' }));
  await run('ortega', (q, a) => B.addExpense(q, a, id, { incurredOn: '2026-11-06', amountCents: 5000, description: 'Certified mail (sample)' }));

  // 9 Billing: finance drafts; the responsible lawyer approves the exact version; finance sends (mock email).
  const inv = await run('rosa', (q, a) => B.draftInvoice(q, a, id, { type: 'hourly' }));
  assert.equal(inv.totalCents, 125000);
  await run('ortega', (q, a) => B.approveInvoice(q, a, inv.id, inv.hash));
  await w.db.admin.query(`update clients set email = 'elena.marsh@example.test' where id = (select client_id from matters where id = $1)`, [id]);  // captured at intake follow-up (sample)
  const msg = await run('rosa', (q, a) => B.sendInvoice(q, a, inv.id, '2026-12-31'));
  assert.match(msg!.text, /mock email/);

  // 10 Payment: part from trust (independently approved earned-fee transfer), rest by card (signed webhook, verified by finance).
  const t = await run('ortega', (q, a) => B.payFromTrust(q, a, inv.id, bank, 100000));
  await run('rosa', (q, a) => T.decide(q, a, t.id, { decision: 'approve', expectedHash: t.txHash }));
  await run('rosa', (q, a) => T.post(q, a, t.id));
  const intent = await run('rosa', (q, a) => B.createIntent(q, a, inv.id, 25000, 'e2e-card'));
  const payRef = 'mock_py_e2e_card';
  await hook('payment.succeeded', { intent_ref: intent.providerRef, payment_ref: payRef, amount_cents: 25000, currency: 'usd' });
  const retry = await hook('payment.succeeded', { intent_ref: intent.providerRef, payment_ref: payRef, amount_cents: 25000, currency: 'usd' });  // same payment, new event id
  assert.equal((retry as any).result.status, 'duplicate');
  assert.equal(Number((await one(`select count(*) n from payments where external_ref = $1`, [payRef])).n), 1);
  const card = await one(`select id from payments where external_ref = $1`, [payRef]);
  await run('rosa', (q, a) => B.verifyPayment(q, a, card.id));
  assert.equal((await run('rosa', q => B.balance(q, inv.id))).dueCents, 0);
  assert.equal((await one(`select status from invoices where id = $1`, [inv.id])).status, 'paid_simulated', 'mock money is never "paid"');
  assert.equal(Number((await one(`select count(*) n from payments where status = 'verified'`)).n), 0);

  // Unused retainer goes back to the client (lawyer proposes, finance approves), leaving trust at zero.
  const refund = await run('ortega', (q, a) => T.propose(q, { person: a }, { bankAccountId: bank, kind: 'refund', matterId: id, amountCents: 200000, effectiveOn: '2026-11-25', memo: 'Unused retainer (sample)', payee: 'Elena Marsh (sample)', idempotencyKey: 'e2e-refund', reference: 'REF-E2E' }));
  await run('rosa', (q, a) => T.decide(q, a, refund.id, { decision: 'approve', expectedHash: refund.txHash }));
  await run('rosa', (q, a) => T.post(q, a, refund.id));

  // 11 Reconciliation: card payout matched to payments minus fees; trust three-way reconciliation balances.
  const po = await hook('payout.paid', { payout_ref: 'po_e2e', paid_on: '2026-11-30', amount_cents: 24250, fees_cents: 750, payment_refs: [payRef] });
  assert.equal((po as any).result.status, 'matched');
  const rep = await run('rosa', (q, a) => T.ledgerReport(q, a, bank));
  assert.equal(rep.controlCents, 0);
  assert.equal(rep.controlCents, rep.clientSumCents);
  const lines = await w.db.admin.query(`select t.kind, t.amount_cents, t.effective_on::text d, t.reference from trust_transactions t where t.bank_account_id = $1 and t.status = 'posted' order by t.effective_on, t.kind`, [bank]);
  const last = new Date(lines.at(-1)!.d + 'T00:00:00Z');  // the earned-fee transfer is dated the day it is posted
  const endsOn = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const period = await run('rosa', (q, a) => T.openPeriod(q, a, { bankAccountId: bank, startsOn: '2026-11-01', endsOn }));
  const stmt = await run('rosa', (q, a) => T.importStatement(q, a, { bankAccountId: bank, periodEnd: endsOn, closingBalanceCents: 0,
    lines: lines.map((l: any, i: number) => ({ postedOn: l.d, amountCents: (l.kind === 'deposit' ? 1 : -1) * Number(l.amount_cents), description: `${l.kind} (sample)`, externalRef: l.reference ?? `E2E-${i}` })) }));
  const rec = await run('rosa', (q, a) => T.reconcile(q, a, stmt));
  assert.equal(rec.status, 'balanced', JSON.stringify(rec));
  await run('rosa', (q, a) => T.closePeriod(q, a, period, rec.id));

  // 12 Closure: blockers checked, then closed by the responsible lawyer → 13 Retention.
  await run('ortega', (q, a) => W.beginClosing(q, a, id));
  assert.ok((await run('ortega', q => W.closeoutBlockers(q, id))).some(b => /deadline/.test(b)), 'a verified but unfinished deadline blocks closure');
  await run('ortega', (q, a) => W.completeDeadline(q, a, deadline, notice.revision, 'SAMPLE response filed; completion reviewed against the notice.'));
  assert.deepEqual(await run('ortega', q => W.closeoutBlockers(q, id)), []);
  await run('ortega', (q, a) => W.closeMatter(q, a, id, 'Dispute settled; file delivered (sample).'));
  await run('ortega', (q, a) => W.toRetention(q, a, id));
  assert.equal(await stage(id), 'retention');
  await run('ortega', (q, a) => P.revokeGrant(q, a, invite.grantId));
  assert.equal(await P.inPortal(w.db, portal, q => P.documentBlob(q, share)), null, 'revocation still applies after closure/retention');
  await assert.rejects(P.inPortal(w.db, portal, q => P.clientMessage(q, id, 'SAMPLE: revoked request')), (e: any) => e.status === 403);

  // Evidence: one audit trail across the whole life of the matter; invariants hold.
  const trail = new Set((await w.db.admin.query(`select action from audit_events where matter_id = $1`, [id])).map(r => r.action));
  for (const a of ['inquiry.created', 'matter.routed', 'conflict.cleared', 'envelope.completed', 'approval.approve', 'matter.opened',
    'document.uploaded', 'deadline.proposed', 'deadline.verified', 'deadline.completed', 'portal.granted', 'portal.document_shared',
    'portal.message_received', 'portal.message_sent', 'portal.revoked', 'matter.closed', 'matter.retention'])
    assert.ok(trail.has(a), `audit has ${a}`);
  const integrity = await verifyIntegrity(w.db, w.blobs);
  assert.deepEqual(integrity.failures, []);
});
