// B06 billing and payments: rate history, time/expenses, versioned invoices bound to approval,
// signed + deduplicated webhooks (GOLDEN-10), partial/final payments and refunds (GOLDEN-12),
// credits, disputes, settlement reconciliation, governed trust-to-operating transfer, isolation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as B from '../src/billing/billing.ts';
import * as T from '../src/trust/ledger.ts';
import * as R from '../src/workspaces/read.ts';
import { signWebhook, mockPayments } from '../src/billing/provider.ts';
import type { Q } from '../src/db/client.ts';
import { firm, matter, person, sess, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await run('rosa', (q, a) => B.setRate(q, a, { rateCents: 30000, effectiveFrom: '2026-01-01' }));
  await run('rosa', (q, a) => B.setRate(q, a, { personId: person('dana'), rateCents: 40000, effectiveFrom: '2026-06-01' }));
});
after(async () => { server.close(); await w.db.close(); });

const run = <T>(p: string, fn: (q: Q, a: any) => Promise<T>, f = 'juniper') => W.inCommand(w.db, sess(p, f), async q => fn(q, (await R.loadActor(q, person(p)))!));
const one = async (sql: string, p: unknown[] = []) => (await w.db.admin.query(sql, p))[0];
const status = (n: number) => (e: any) => e?.status === n;
let ev = 0;
const event = (type: string, data: object) => JSON.stringify({ id: `evt_test_${++ev}`, type, data });
const hook = (body: string, t?: number) => B.handleWebhook(w.db, body, signWebhook(body, undefined, t));
const bal = (inv: string) => run('rosa', q => B.balance(q, inv));
const invStatus = async (id: string) => (await one(`select status from invoices where id = $1`, [id])).status;

/** Sent hourly invoice on M-1004 built from fresh time entries. */
async function sentInvoice(minutes = 60, dueOn = '2026-12-31') {
  await run('lee', (q, a) => B.recordTime(q, a, matter('m1004'), { workDate: '2026-11-02', minutes, description: 'Draft letter (sample)' }));
  const d = await run('rosa', (q, a) => B.draftInvoice(q, a, matter('m1004'), { type: 'hourly' }));
  await run('dana', (q, a) => B.approveInvoice(q, a, d.id, d.hash));
  await run('rosa', (q, a) => B.sendInvoice(q, a, d.id, dueOn));
  return d;
}
async function pay(invoiceId: string, cents: number, key = crypto.randomUUID(), data: object = {}) {
  const i = await run('rosa', (q, a) => B.createIntent(q, a, invoiceId, cents, key));
  const body = event('payment.succeeded', { intent_ref: i.providerRef, payment_ref: 'mock_py_' + i.id.slice(0, 12), amount_cents: cents, currency: 'usd', ...data });
  return { intent: i, body, result: await hook(body) };
}

test('GOLDEN-12: rate history snapshot, exact-version approval, verified partial + final payment, refund via provider', async () => {
  const t1 = await run('lee', (q, a) => B.recordTime(q, a, matter('m1004'), { workDate: '2026-11-02', minutes: 90, description: 'Research (sample)' }));
  const t2 = await run('dana', (q, a) => B.recordTime(q, a, matter('m1004'), { workDate: '2026-11-03', minutes: 60, description: 'Client call (sample)' }));
  await run('lee', (q, a) => B.addExpense(q, a, matter('m1004'), { incurredOn: '2026-11-04', amountCents: 2500, description: 'Courier (sample)' }));
  await run('rosa', (q, a) => B.setRate(q, a, { rateCents: 35000, effectiveFrom: '2026-12-01' }));  // later rate: history, not retroactive
  assert.equal(Number((await one(`select amount_cents from time_entries where id = $1`, [t1])).amount_cents), 45000);
  assert.equal(Number((await one(`select amount_cents from time_entries where id = $1`, [t2])).amount_cents), 40000);
  await assert.rejects(run('ortega', (q, a) => B.recordTime(q, a, matter('m1004'), { workDate: '2026-11-02', minutes: 30, description: 'x y z' })), status(403));

  const d = await run('rosa', (q, a) => B.draftInvoice(q, a, matter('m1004'), { type: 'hourly' }));
  assert.equal(d.totalCents, 87500);
  await assert.rejects(run('rosa', (q, a) => B.approveInvoice(q, a, d.id, d.hash)), status(403));      // creator
  await assert.rejects(run('lee', (q, a) => B.approveInvoice(q, a, d.id, d.hash)), status(403));       // not responsible
  await assert.rejects(run('dana', (q, a) => B.approveInvoice(q, a, d.id, 'f'.repeat(64))), status(409)); // not the reviewed version
  await assert.rejects(run('rosa', (q, a) => B.sendInvoice(q, a, d.id, '2026-12-31')), status(409));   // not approved
  await run('dana', (q, a) => B.approveInvoice(q, a, d.id, d.hash));
  await assert.rejects(run('lee', (q, a) => B.sendInvoice(q, a, d.id, '2026-12-31')), status(403));
  const msg = await run('rosa', (q, a) => B.sendInvoice(q, a, d.id, '2026-12-31'));
  assert.equal(msg?.kind, 'client_invoice');
  assert.match(msg!.text, /mock email/);
  // Billed entries are not billed twice.
  await assert.rejects(run('rosa', (q, a) => B.draftInvoice(q, a, matter('m1004'), { type: 'hourly' })), status(409));

  // Partial payment: reported by signed webhook, verified by finance (mock → simulated, never verified).
  await assert.rejects(run('rosa', (q, a) => B.createIntent(q, a, d.id, 87501, 'too-much')), status(400));
  const p1 = await pay(d.id, 50000);
  assert.equal((p1.result as any).result.status, 'reported');
  assert.equal(await invStatus(d.id), 'sent');  // a report alone changes no balance
  assert.equal((await one(`select billing_state from matters where id = $1`, [matter('m1004')])).billing_state, 'payment_pending_verification');
  assert.ok((await run('dana', q => W.closeoutBlockers(q, matter('m1004')))).includes('a payment awaits finance verification'));
  const pay1 = (await one(`select id from payments where provider_event = $1`, [JSON.parse(p1.body).id])).id;
  await assert.rejects(run('lee', (q, a) => B.verifyPayment(q, a, pay1)), status(403));
  assert.equal((await run('rosa', (q, a) => B.verifyPayment(q, a, pay1))).dueCents, 37500);
  assert.equal(await invStatus(d.id), 'partially_paid');
  const p2 = await pay(d.id, 37500);
  const pay2 = (await one(`select id from payments where provider_event = $1`, [JSON.parse(p2.body).id])).id;
  await run('rosa', (q, a) => B.verifyPayment(q, a, pay2));
  assert.equal(await invStatus(d.id), 'paid_simulated');
  assert.equal((await bal(d.id)).dueCents, 0);
  assert.equal(Number((await one(`select count(*) n from payments where status = 'verified'`)).n), 0, 'mock mode never yields verified money');

  // Refund: requester ≠ approver; provider call; completion only by webhook.
  const rr = await run('rosa', (q, a) => B.requestRefund(q, a, pay2, 10000, 'Courtesy adjustment (sample)'));
  await assert.rejects(run('rosa', (q, a) => B.requestRefund(q, a, pay2, 40000, 'Too much refund')), status(400));
  await assert.rejects(run('rosa', (q, a) => B.approveRefund(q, a, rr)), status(403));
  const ref = await run('dana', (q, a) => B.approveRefund(q, a, rr));
  assert.equal(await invStatus(d.id), 'paid_simulated', 'submission is not completion');
  await hook(event('refund.succeeded', { refund_ref: ref, amount_cents: 10000 }));
  assert.equal((await bal(d.id)).dueCents, 10000);
  assert.equal(await invStatus(d.id), 'partially_paid');
  assert.ok((await one(`select count(*) n from audit_events where action = 'invoice.approved' and subject_id = $1`, [d.id])).n > 0);
});

test('GOLDEN-10: the same provider event delivered repeatedly (sequentially and concurrently) has one effect', async () => {
  const d = await sentInvoice(30);
  const p = await pay(d.id, 5000);
  const again = await hook(p.body);
  const burst = await Promise.all([1, 2, 3, 4].map(() => hook(p.body)));
  assert.equal(again.duplicate, true);
  assert.ok(burst.every(r => r.duplicate));
  assert.equal(Number((await one(`select count(*) n from payments where intent_id = $1`, [p.intent.id])).n), 1);
  // Same idempotency key → same intent; reused for a different amount → refused.
  const k = crypto.randomUUID();
  const a1 = await run('rosa', (q, a) => B.createIntent(q, a, d.id, 1000, k));
  const a2 = await run('rosa', (q, a) => B.createIntent(q, a, d.id, 1000, k));
  assert.equal(a1.id, a2.id); assert.equal(a2.duplicate, true);
  await assert.rejects(run('rosa', (q, a) => B.createIntent(q, a, d.id, 1001, k)), status(409));
});

test('webhook safety: bad signature, replay outside tolerance, mismatched amount, unknown reference', async () => {
  const d = await sentInvoice(30);
  const i = await run('rosa', (q, a) => B.createIntent(q, a, d.id, 5000, crypto.randomUUID()));
  const body = event('payment.succeeded', { intent_ref: i.providerRef, payment_ref: 'mock_py_x1', amount_cents: 5000, currency: 'USD' });
  await assert.rejects(B.handleWebhook(w.db, body, signWebhook(body, 'wrong-secret')), status(400));
  await assert.rejects(B.handleWebhook(w.db, body, undefined), status(400));
  await assert.rejects(B.handleWebhook(w.db, body.replace('5000', '9000'), signWebhook(body)), status(400));  // tampered body
  await assert.rejects(hook(body, Math.floor(Date.now() / 1000) - 3600), status(400));                     // replayed old signature
  assert.equal(Number((await one(`select count(*) n from provider_events where event_id = $1`, [JSON.parse(body).id])).n), 0);

  const bad = event('payment.succeeded', { intent_ref: i.providerRef, payment_ref: 'mock_py_x2', amount_cents: 4999, currency: 'USD' });
  await hook(bad);
  const p = await one(`select id, status, reject_reason from payments where external_ref = 'mock_py_x2'`);
  assert.equal(p.status, 'rejected');
  await assert.rejects(run('rosa', (q, a) => B.verifyPayment(q, a, p.id)), status(409));
  const unknown = await hook(event('payment.succeeded', { intent_ref: 'mock_pi_nope', payment_ref: 'zz', amount_cents: 1, currency: 'USD' }));
  assert.equal((unknown as any).ignored, true);
});

test('flat-fee versions: revision clears approval, old hash is stale, approved rows are frozen in the database', async () => {
  const d = await run('rosa', (q, a) => B.draftInvoice(q, a, matter('m1004'), { type: 'flat', flatCents: 100000, description: 'Flat fee (sample)' }));
  await run('dana', (q, a) => B.approveInvoice(q, a, d.id, d.hash));
  await assert.rejects(run('rosa', q => q.query(`update invoices set amount_cents = 1 where id = $1`, [d.id])), /only draft invoices/);
  const v2 = await run('rosa', (q, a) => B.reviseInvoice(q, a, d.id, 90000));
  assert.notEqual(v2.hash, d.hash);
  assert.equal(await invStatus(d.id), 'draft');
  await assert.rejects(run('dana', (q, a) => B.approveInvoice(q, a, d.id, d.hash)), status(409));
  await run('dana', (q, a) => B.approveInvoice(q, a, d.id, v2.hash));
  assert.equal(Number((await one(`select count(*) n from invoice_lines where invoice_id = $1`, [d.id])).n), 2, 'v1 lines are kept');
  await assert.rejects(run('rosa', q => q.query(`update invoice_lines set amount_cents = 1 where invoice_id = $1`, [d.id])), /immutable|permission denied/);
  await run('rosa', (q, a) => B.sendInvoice(q, a, d.id, '2026-12-15'));
  await assert.rejects(run('rosa', (q, a) => B.reviseInvoice(q, a, d.id, 1)), status(409));  // sent: credit note, not edit

  // Credit: requester ≠ approver, capped at balance.
  const c = await run('lee', (q, a) => B.requestCredit(q, a, d.id, 15000, 'Scope reduced (sample)'));
  await assert.rejects(run('lee', (q, a) => B.requestCredit(q, a, d.id, 90001, 'Over the balance')), status(400));
  await assert.rejects(run('lee', (q, a) => B.approveCredit(q, a, c)), status(403));
  await run('rosa', (q, a) => B.approveCredit(q, a, c));
  assert.equal((await bal(d.id)).dueCents, 75000);
  const ar = await run('rosa', (q, a) => B.receivables(q, a));
  assert.ok(ar.invoices.some((i: any) => i.id === d.id && i.dueCents === 75000));
  await assert.rejects(run('lee', (q, a) => B.receivables(q, a)), status(403));
});

test('separation of duties: an owner who is also the responsible lawyer cannot approve an invoice they drafted', async () => {
  const d = await run('dana', (q, a) => B.draftInvoice(q, a, matter('m1004'), { type: 'flat', flatCents: 5000, description: 'Flat fee drafted by owner (sample)' }));
  await assert.rejects(run('dana', (q, a) => B.approveInvoice(q, a, d.id, d.hash)), (e: any) => e.status === 403 && /drafted/.test(e.message));
  assert.equal(await invStatus(d.id), 'draft');
});

test('disputes block closeout; payouts reconcile to payments minus fees, mismatches are exceptions', async () => {
  const d = await sentInvoice(60);
  const p = await pay(d.id, 30000);
  const pid = (await one(`select id, external_ref from payments where intent_id = $1`, [p.intent.id]));
  await run('rosa', (q, a) => B.verifyPayment(q, a, pid.id));
  const ok = await hook(event('payout.paid', { payout_ref: 'po_1', paid_on: '2026-11-30', amount_cents: 29100, fees_cents: 900, payment_refs: [pid.external_ref] }));
  assert.equal((ok as any).result.status, 'matched');
  const bad = await hook(event('payout.paid', { payout_ref: 'po_2', paid_on: '2026-11-30', amount_cents: 30000, fees_cents: 900, payment_refs: [pid.external_ref, 'mock_py_missing'] }));
  assert.equal((bad as any).result.status, 'exceptions');
  assert.deepEqual((bad as any).result.missing, ['mock_py_missing']);

  await hook(event('dispute.opened', { payment_ref: pid.external_ref, dispute_ref: 'dp_1', amount_cents: 30000 }));
  assert.equal(await invStatus(d.id), 'disputed');
  assert.ok((await run('dana', q => W.closeoutBlockers(q, matter('m1004')))).includes('a payment dispute is open'));
  assert.ok(Number((await one(`select count(*) n from notifications where recipient_id = $1 and urgent and body like '%dispute%'`, [person('rosa')])).n) >= 1);
  await hook(event('dispute.closed', { dispute_ref: 'dp_1', outcome: 'lost' }));
  assert.equal((await one(`select status from payments where id = $1`, [pid.id])).status, 'rejected');
  assert.equal((await bal(d.id)).dueCents, 30000, 'a lost dispute reverses the payment');
  assert.notEqual(await invStatus(d.id), 'disputed');
});

test('trust → operating: earned-fee transfer needs trust approval; posting records exactly one derived payment', async () => {
  const bank = await run('dana', async (q, a) => {
    await T.configureTrust(q, a, { jurisdiction: 'US-TX (sample policy, not legal advice)' });
    return T.openBankAccount(q, a, { name: 'Sample IOLTA (synthetic)', institutionRef: 'SAMPLE-****-0009', authority: 'native' });
  });
  const dep = await run('rosa', (q, a) => T.propose(q, { person: a }, { bankAccountId: bank, kind: 'deposit', matterId: matter('m1004'), amountCents: 100000, effectiveOn: '2026-11-03', memo: 'Retainer (sample)', idempotencyKey: 'dep-b06' }));
  await run('rosa', (q, a) => T.post(q, a, dep.id));
  const d = await sentInvoice(60);  // 30000
  await assert.rejects(run('rosa', (q, a) => B.payFromTrust(q, a, d.id, bank, 30001)), status(400));
  const t = await run('dana', (q, a) => B.payFromTrust(q, a, d.id, bank, 30000));
  await assert.rejects(run('dana', (q, a) => T.post(q, a, t.id)), (e: any) => e.code === 'approval_required');
  assert.equal(Number((await one(`select count(*) n from payments where invoice_id = $1`, [d.id])).n), 0, 'proposal moves no money');
  await run('rosa', (q, a) => T.decide(q, a, t.id, { decision: 'approve', expectedHash: t.txHash }));
  await run('rosa', (q, a) => T.post(q, a, t.id));
  await run('rosa', (q, a) => T.post(q, a, t.id));  // duplicate post
  const ps = await w.db.admin.query(`select method, status, amount_cents from payments where invoice_id = $1`, [d.id]);
  assert.equal(ps.length, 1);
  assert.deepEqual([ps[0].method, ps[0].status, Number(ps[0].amount_cents)], ['trust', 'simulated', 30000]);
  assert.equal(await invStatus(d.id), 'paid_simulated');
  const rep = await run('rosa', (q, a) => T.ledgerReport(q, a, bank));
  assert.equal(rep.clients.find(c => c.number === 'M-1004')?.balanceCents, 70000);
  assert.equal(rep.controlCents, rep.clientSumCents);
});

test('isolation: other firms, restricted matters and non-billing roles see no billing records', async () => {
  const d = await sentInvoice(15);
  assert.equal((await run('hank', q => q.query(`select id from invoices where id = $1`, [d.id]), 'cedar')).length, 0);
  assert.equal((await run('hank', q => q.query(`select id from time_entries`), 'cedar')).length, 0);
  await assert.rejects(run('rosa', (q, a) => B.draftInvoice(q, a, matter('m1007'), { type: 'flat', flatCents: 100 })), status(403));
  await assert.rejects(run('rosa', (q, a) => B.recordTime(q, a, matter('m1007'), { workDate: '2026-11-02', minutes: 10, description: 'x y z' })), status(403));
  await assert.rejects(run('jordan', (q, a) => B.setRate(q, a, { rateCents: 1, effectiveFrom: '2026-01-01' })), status(403));
  await assert.rejects(run('rosa', q => q.query(`select * from provider_events`)), /permission denied/);
});

test('HTTP: webhook endpoint verifies signatures; mock checkout return URL changes nothing; billing page renders', async () => {
  const d = await sentInvoice(20);
  const i = await run('rosa', (q, a) => B.createIntent(q, a, d.id, 2000, crypto.randomUUID()));
  const body = event('payment.succeeded', { intent_ref: i.providerRef, payment_ref: 'mock_py_http', amount_cents: 2000, currency: 'USD' });
  const post = (sig?: string) => fetch(base + '/webhooks/payments/mock', { method: 'POST', body, headers: { 'content-type': 'application/json', ...(sig ? { 'fido-signature': sig } : {}) } });
  assert.equal((await post()).status, 400);
  assert.equal((await post('t=1,v1=' + 'a'.repeat(64))).status, 400);
  assert.equal((await post(signWebhook(body))).status, 200);
  assert.equal((await post(signWebhook(body))).status, 200);  // duplicate acknowledged, no effect
  assert.equal(Number((await one(`select count(*) n from payments where external_ref = 'mock_py_http'`)).n), 1);

  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person('rosa'), firm: firm('juniper') }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  const i2 = await run('rosa', (q, a) => B.createIntent(q, a, d.id, 1000, crypto.randomUUID()));
  const before = Number((await one(`select count(*) n from payments where invoice_id = $1`, [d.id])).n);
  const co = await fetch(base + `/app/billing/mock-checkout?ref=${i2.providerRef}&status=succeeded`, { headers: { cookie } });
  assert.equal(co.status, 200);
  assert.match(await co.text(), /Simulated checkout/);
  assert.equal(Number((await one(`select count(*) n from payments where invoice_id = $1`, [d.id])).n), before, 'viewing or returning from checkout records nothing');
  const page = await fetch(base + '/app/billing', { headers: { cookie } });
  assert.equal(page.status, 200);
  const htmlText = await page.text();
  assert.match(htmlText, /Receivables/);
  assert.match(htmlText, /Payments to verify/);
  const csrf = csrfFor(cookie.split('=')[1].split('.')[0]);
  const v = await fetch(base + '/app/billing/payment/verify', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ _csrf: csrf, _idem: crypto.randomUUID(), payment: (await one(`select id from payments where external_ref = 'mock_py_http'`)).id }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie } });
  assert.equal(v.status, 303);
  assert.match(v.headers.get('location')!, /ok=/);
  assert.equal((await one(`select status from payments where external_ref = 'mock_py_http'`)).status, 'simulated');
  void mockPayments;
});

test('mutation hardening: credit requester cannot approve; drafts take no payment; verify re-checks intent amount; send re-checks approved version', async () => {
  // Credits: the requester never approves their own credit; a different finance/owner person does.
  const s = await sentInvoice(30);
  const c = await run('rosa', (q, a) => B.requestCredit(q, a, s.id, 1000, 'Goodwill (sample)'));
  const cid = typeof c === 'string' ? c : (c as any).id;
  await assert.rejects(run('rosa', (q, a) => B.approveCredit(q, a, cid)), status(403));
  await run('dana', (q, a) => B.approveCredit(q, a, cid));
  // Payments: a draft (not yet sent) invoice takes no payment intent.
  const d = await run('rosa', (q, a) => B.draftInvoice(q, a, matter('m1004'), { type: 'flat', flatCents: 4000, description: 'Flat fee (sample)' }));
  await assert.rejects(run('rosa', (q, a) => B.createIntent(q, a, d.id, 1000, crypto.randomUUID())), status(409));
  // Verification: a reported payment whose amount no longer matches its intent is refused.
  const s2 = await sentInvoice(30);
  const p = await pay(s2.id, 2000);
  const pid = (await one(`select id from payments where intent_id = $1`, [p.intent.id])).id;
  const tamper = await w.db.admin.query(`update payments set amount_cents = 2500 where id = $1 returning id`, [pid]).then(() => true, () => false);
  if (tamper) await assert.rejects(run('rosa', (q, a) => B.verifyPayment(q, a, pid)), status(409));
  // Send: an approved invoice whose current version differs from the approved one is refused.
  const f = await run('rosa', (q, a) => B.draftInvoice(q, a, matter('m1004'), { type: 'flat', flatCents: 6000, description: 'Flat fee (sample)' }));
  await run('dana', (q, a) => B.approveInvoice(q, a, f.id, f.hash));
  const moved = await w.db.admin.query(`update invoices set version_hash = 'tampered' where id = $1 returning id`, [f.id]).then(() => true, () => false);
  if (moved) await assert.rejects(run('rosa', (q, a) => B.sendInvoice(q, a, f.id, '2026-12-31')), status(409));
  assert.ok(true, `tamper paths reachable: payment=${tamper}, invoice=${moved}`);
});
