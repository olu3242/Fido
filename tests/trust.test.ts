// Native trust ledger (W08): the mandatory financial invariants, on synthetic funds.
// Runs on embedded PostgreSQL by default; FIDO_TEST_PG_ADMIN_URL runs the same tests on real PostgreSQL,
// where the concurrency test exercises truly parallel transactions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, as, firm, person, matter, type World } from './helpers.ts';
import * as T from '../src/trust/ledger.ts';
import { Forbidden } from '../src/workspaces/read.ts';
import type { Q } from '../src/db/client.ts';

type TW = World & { bank: string; external: string };
let n = 0;
const key = () => `k-${++n}`;

async function trustWorld(): Promise<TW> {
  const w = await world();
  const bank = await as(w, 'dana', async (q, a) => {
    await T.configureTrust(q, a, { jurisdiction: 'US-IL (sample policy, not legal advice)' });
    return T.openBankAccount(q, a, { name: 'Sample IOLTA (synthetic)', institutionRef: 'SAMPLE-****-0001', authority: 'native' });
  });
  const external = await as(w, 'dana', (q, a) => T.openBankAccount(q, a, { name: 'Sample external trust (mock)', institutionRef: 'SAMPLE-****-0002', authority: 'external' }));
  return { ...w, bank, external };
}
const code = (c: string) => (e: unknown) => { assert.equal((e as T.TrustError).code, c, (e as Error).message); return true; };
const forbidden = (e: unknown) => { assert.ok(e instanceof Forbidden, (e as Error).message); return true; };

/** Finance proposes and posts a deposit (deposits need no independent approval under the default policy). */
async function deposit(w: TW, m: string, amountCents: number, effectiveOn = '2026-11-03', reference?: string) {
  const { id } = await as(w, 'rosa', (q, a) => T.propose(q, { person: a }, { bankAccountId: w.bank, kind: 'deposit', matterId: matter(m), amountCents, effectiveOn, memo: 'Retainer (sample)', idempotencyKey: key(), reference }));
  return as(w, 'rosa', (q, a) => T.post(q, a, id));
}
/** Lawyer proposes an outflow, finance approves; returns the proposal id (not yet posted). */
async function approvedOutflow(w: TW, m: string, amountCents: number, kind: T.TxKind = 'disbursement', extra: Partial<T.ProposeInput> = {}) {
  const p = await as(w, 'dana', (q, a) => T.propose(q, { person: a }, { bankAccountId: w.bank, kind, matterId: matter(m), amountCents, effectiveOn: '2026-11-20', memo: 'Filing fee (sample)', payee: 'County recorder (sample)', idempotencyKey: key(), ...extra }));
  await as(w, 'rosa', (q, a) => T.decide(q, a, p.id, { decision: 'approve', expectedHash: p.txHash }));
  return p.id;
}
const report = (w: TW, p = 'rosa') => as(w, p, (q, a) => T.ledgerReport(q, a, w.bank));
const balanceOf = async (w: TW, number: string, p = 'rosa') => (await report(w, p)).clients.find(c => c.number === number)?.balanceCents ?? 0;

test('deposit posts one balanced entry; control ledger equals the sum of client ledgers', async () => {
  const w = await trustWorld();
  await deposit(w, 'm1004', 500_00);
  const r = await report(w);
  assert.deepEqual(r.clients.map(c => [c.number, c.balanceCents]), [['M-1004', 500_00]]);
  assert.equal(r.controlCents, 500_00);
  assert.equal(r.clientSumCents, 500_00);
  const lines = await w.db.admin.query(`select amount_cents::int a from trust_journal_lines order by a`);
  assert.deepEqual(lines.map(l => l.a), [-500_00, 500_00]);
});

test('unbalanced and single-line journals are rejected by the database itself', async () => {
  const w = await trustWorld();
  const write = (lines: number[]) => w.db.tx({ firmId: firm('juniper'), personId: person('rosa'), system: true }, async (q: Q) => {
    const tx = crypto.randomUUID(), e = crypto.randomUUID();
    await q.query(`insert into trust_ledger_accounts(id, firm_id, bank_account_id, kind, matter_id, client_id)
                   select gen_random_uuid(), firm_id, $1, 'client', id, client_id from matters where id = $2 on conflict do nothing`, [w.bank, matter('m1004')]);
    await q.query(`insert into trust_transactions(id, firm_id, bank_account_id, kind, matter_id, amount_cents, currency, effective_on, memo, idempotency_key, tx_hash, proposed_by)
                   values ($1, app_firm(), $2, 'deposit', $3, 100, 'USD', '2026-11-01', 'raw', $4, 'x', $5)`, [tx, w.bank, matter('m1004'), key(), person('rosa')]);
    await q.query(`insert into trust_journal_entries(id, firm_id, bank_account_id, matter_id, transaction_id, kind, effective_on, memo, posted_by)
                   values ($1, app_firm(), $2, $3, $4, 'deposit', '2026-11-01', 'raw', $5)`, [e, w.bank, matter('m1004'), tx, person('rosa')]);
    const accts = await q.query(`select id, kind from trust_ledger_accounts where bank_account_id = $1 order by kind`, [w.bank]);
    for (const [k, amt] of lines.entries()) {
      await q.query(`insert into trust_journal_lines(id, firm_id, entry_id, account_id, matter_id, amount_cents, currency) values (gen_random_uuid(), app_firm(), $1, $2, $3, $4, 'USD')`,
        [e, accts[k % 2].id, matter('m1004'), amt]);
    }
  });
  await assert.rejects(write([100, -90]), /unbalanced by 10 cents/);
  await assert.rejects(write([100]), /at least two lines/);
  await assert.rejects(write([]), /at least two lines/);
  assert.equal((await w.db.admin.query(`select count(*)::int n from trust_journal_entries`))[0].n, 0);
});

test('a client ledger never goes below zero, and one client\'s funds cannot pay another\'s matter', async () => {
  const w = await trustWorld();
  await deposit(w, 'm1004', 1000_00);
  const over = await approvedOutflow(w, 'm1004', 1500_00);
  await assert.rejects(as(w, 'rosa', (q, a) => T.post(q, a, over)), code('insufficient_funds'));
  const other = await approvedOutflow(w, 'm1005', 100_00);
  await assert.rejects(as(w, 'rosa', (q, a) => T.post(q, a, other)), code('insufficient_funds'));
  assert.equal(await balanceOf(w, 'M-1004'), 1000_00);
  assert.equal(await balanceOf(w, 'M-1005'), 0);
  const ok = await approvedOutflow(w, 'm1004', 1000_00);
  await as(w, 'rosa', (q, a) => T.post(q, a, ok));
  assert.equal(await balanceOf(w, 'M-1004'), 0, 'spending to exactly zero is allowed');
});

test('concurrent disbursements against the same funds cannot overdraw', async () => {
  const w = await trustWorld();
  await deposit(w, 'm1004', 1000_00);
  const a = await approvedOutflow(w, 'm1004', 700_00);
  const b = await approvedOutflow(w, 'm1004', 700_00);
  const results = await Promise.allSettled([a, b].map(id => as(w, 'rosa', (q, x) => T.post(q, x, id))));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1, `${w.db.kind}: exactly one posting succeeds`);
  const failed = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
  assert.equal(failed.reason.code, 'insufficient_funds');
  assert.equal(await balanceOf(w, 'M-1004'), 300_00);
});

test('duplicate requests: one proposal per idempotency key, a reused key with new content is refused, posting twice writes one entry', async () => {
  const w = await trustWorld();
  const input = { bankAccountId: w.bank, kind: 'deposit' as const, matterId: matter('m1004'), amountCents: 250_00, effectiveOn: '2026-11-03', memo: 'Retainer (sample)', idempotencyKey: 'dup-1' };
  const first = await as(w, 'rosa', (q, a) => T.propose(q, { person: a }, input));
  const again = await as(w, 'rosa', (q, a) => T.propose(q, { person: a }, input));
  assert.equal(again.id, first.id); assert.equal(again.duplicate, true);
  await assert.rejects(as(w, 'rosa', (q, a) => T.propose(q, { person: a }, { ...input, amountCents: 260_00 })), code('idempotency_conflict'));
  const p1 = await as(w, 'rosa', (q, a) => T.post(q, a, first.id));
  const p2 = await as(w, 'rosa', (q, a) => T.post(q, a, first.id));
  assert.equal(p2.entryId, p1.entryId); assert.equal(p2.duplicate, true);
  assert.equal((await w.db.admin.query(`select count(*)::int n from trust_journal_entries`))[0].n, 1);
  assert.equal(await balanceOf(w, 'M-1004'), 250_00);
});

test('approvals: independent, by an eligible person, bound to the exact transaction; agents only propose', async () => {
  const w = await trustWorld();
  await deposit(w, 'm1004', 1000_00);
  const p = await as(w, 'dana', (q, a) => T.propose(q, { person: a }, { bankAccountId: w.bank, kind: 'disbursement', matterId: matter('m1004'), amountCents: 100_00, effectiveOn: '2026-11-20', memo: 'Fee (sample)', payee: 'Court (sample)', idempotencyKey: key() }));
  await assert.rejects(as(w, 'dana', (q, a) => T.decide(q, a, p.id, { decision: 'approve', expectedHash: p.txHash })), forbidden, 'proposer cannot self-approve');
  await assert.rejects(as(w, 'sam', (q, a) => T.decide(q, a, p.id, { decision: 'approve', expectedHash: p.txHash })), forbidden, 'lawyer without a trust role cannot approve');
  await assert.rejects(as(w, 'rosa', (q, a) => T.post(q, a, p.id)), code('approval_required'), 'unapproved outflow cannot post');
  await assert.rejects(as(w, 'rosa', (q, a) => T.decide(q, a, p.id, { decision: 'approve', expectedHash: 'f'.repeat(64) })), code('stale'), 'approval must name the reviewed hash');

  // An agent may propose (even a deposit), but never approve or post, and a human approval is always required.
  const sys = <X>(fn: (q: Q) => Promise<X>) => w.db.tx({ firmId: firm('juniper'), system: true }, fn);
  const ag = await sys(q => T.propose(q, { agent: 'trust-agent (mock)' }, { bankAccountId: w.bank, kind: 'deposit', matterId: matter('m1005'), amountCents: 50_00, effectiveOn: '2026-11-04', memo: 'Matched bank line (proposal)', idempotencyKey: key() }));
  await assert.rejects(as(w, 'rosa', (q, a) => T.post(q, a, ag.id)), code('approval_required'));
  await as(w, 'rosa', (q, a) => T.decide(q, a, ag.id, { decision: 'approve', expectedHash: ag.txHash }));
  await as(w, 'rosa', (q, a) => T.post(q, a, ag.id));
  assert.equal(await balanceOf(w, 'M-1005'), 50_00);

  // Firm pause stops agent proposals; people keep working.
  await w.db.admin.query(`update firms set agents_paused_at = now() where id = $1`, [firm('juniper')]);
  await assert.rejects(sys(q => T.propose(q, { agent: 'trust-agent (mock)' }, { bankAccountId: w.bank, kind: 'deposit', matterId: matter('m1005'), amountCents: 1, effectiveOn: '2026-11-04', memo: 'x', idempotencyKey: key() })), code('agents_paused'));
  await deposit(w, 'm1005', 1_00);
});

test('stale approval after revocation: the approver losing the role blocks posting', async () => {
  const w = await trustWorld();
  await deposit(w, 'm1004', 1000_00);
  const id = await approvedOutflow(w, 'm1004', 100_00);
  await w.db.admin.query(`update role_grants set revoked_at = now() where person_id = $1 and role = 'finance'`, [person('rosa')]);
  await assert.rejects(as(w, 'dana', (q, a) => T.post(q, a, id)), code('approval_stale'));
  assert.equal(await balanceOf(w, 'M-1004', 'dana'), 1000_00, 'no money moved');
  await assert.rejects(report(w, 'rosa'), forbidden, 'revoked finance loses trust access on the next request');
});

test('posted entries, lines and proposals are immutable; corrections are reversals', async () => {
  const w = await trustWorld();
  const { entryId } = await deposit(w, 'm1004', 1000_00);
  for (const sql of [`update trust_journal_entries set memo = 'edited'`, `delete from trust_journal_lines`, `update trust_journal_lines set amount_cents = amount_cents * 2`,
                     `update trust_transactions set amount_cents = 1`, `delete from trust_transactions`])
    await assert.rejects(w.db.admin.query(sql), /immutable|cannot change|never deleted|final/, sql);
  const out = await approvedOutflow(w, 'm1004', 400_00);
  const { entryId: outEntry } = await as(w, 'rosa', (q, a) => T.post(q, a, out));
  assert.equal(await balanceOf(w, 'M-1004'), 600_00);
  const rev = await approvedOutflow(w, 'm1004', 400_00, 'reversal', { reversesEntryId: outEntry, memo: 'Reverse mistaken fee (sample)' });
  const { entryId: revEntry } = await as(w, 'rosa', (q, a) => T.post(q, a, rev));
  assert.equal(await balanceOf(w, 'M-1004'), 1000_00, 'reversal restores the balance');
  await assert.rejects(approvedOutflow(w, 'm1004', 400_00, 'reversal', { reversesEntryId: outEntry, memo: 'Second reversal (sample)' }), code('already_reversed'), 'an entry is reversed at most once');
  const [uq] = await w.db.admin.query(`select count(*)::int n from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
                                         where c.conrelid = 'trust_journal_entries'::regclass and c.contype = 'u' and a.attname = 'reverses_entry_id'`);
  assert.equal(uq.n, 1, 'and the database refuses a second reversing entry regardless of the app');
  // A pending reversal blocks a second proposal; replaying the same request returns the first one.
  const { entryId: dep2 } = await deposit(w, 'm1004', 50_00);
  const k = key();
  const r1 = await as(w, 'dana', (q, a) => T.proposeReversal(q, { person: a }, dep2, 'Wrong matter (sample)', k));
  const r2 = await as(w, 'dana', (q, a) => T.proposeReversal(q, { person: a }, dep2, 'Wrong matter (sample)', k));
  assert.equal(r2.id, r1.id); assert.equal(r2.duplicate, true);
  await assert.rejects(as(w, 'dana', (q, a) => T.proposeReversal(q, { person: a }, dep2, 'Again (sample)', key())), code('already_reversed'));
  await assert.rejects(as(w, 'dana', (q, a) => T.propose(q, { person: a }, { bankAccountId: w.bank, kind: 'reversal', matterId: matter('m1004'), amountCents: 400_00, effectiveOn: '2026-11-21', memo: 'x', idempotencyKey: key(), reversesEntryId: revEntry })), code('bad_reversal'));
  await assert.rejects(as(w, 'dana', (q, a) => T.propose(q, { person: a }, { bankAccountId: w.bank, kind: 'reversal', matterId: matter('m1004'), amountCents: 1_00, effectiveOn: '2026-11-21', memo: 'x', idempotencyKey: key(), reversesEntryId: entryId })), code('bad_reversal'));
});

test('earned-fee transfers cite an invoice on the same matter and never exceed it', async () => {
  const w = await trustWorld();
  await deposit(w, 'm1006', 2000_00);
  const inv = (await w.db.admin.query(`select id from invoices where number = 'INV-0006'`))[0].id;
  const other = (await w.db.admin.query(`select id from invoices where number = 'INV-0005'`))[0].id;
  await assert.rejects(approvedOutflow(w, 'm1006', 100_00, 'earned_fee_transfer', { invoiceId: other }), code('invoice_mismatch'));
  const t = await approvedOutflow(w, 'm1006', 1800_00, 'earned_fee_transfer', { invoiceId: inv });
  await as(w, 'rosa', (q, a) => T.post(q, a, t));
  await assert.rejects(approvedOutflow(w, 'm1006', 1_00, 'earned_fee_transfer', { invoiceId: inv }), code('over_invoice'));
  assert.equal(await balanceOf(w, 'M-1006'), 200_00);
});

test('one authority per account: external accounts refuse postings, native accounts refuse snapshots, authority is fixed; live funds are disabled', async () => {
  const w = await trustWorld();
  await assert.rejects(as(w, 'rosa', (q, a) => T.propose(q, { person: a }, { bankAccountId: w.external, kind: 'deposit', matterId: matter('m1004'), amountCents: 1, effectiveOn: '2026-11-03', memo: 'x', idempotencyKey: key() })), code('authority'));
  const snap = (b: string) => w.db.admin.query(`insert into trust_snapshots(id, firm_id, matter_id, authority, balance_cents, as_of, mode, bank_account_id)
                                                values (gen_random_uuid(), $1, $2, 'External trust authority (mock)', 100, now(), 'mock', $3)`, [firm('juniper'), matter('m1004'), b]);
  await snap(w.external);
  await assert.rejects(snap(w.bank), /second authority/);
  await deposit(w, 'm1004', 1_00);
  await assert.rejects(w.db.admin.query(`update trust_bank_accounts set authority = 'external' where id = $1`, [w.bank]), /authority and currency are fixed/);
  await assert.rejects(w.db.admin.query(`update trust_bank_accounts set authority = 'native' where id = $1`, [w.external]), /authority and currency are fixed/);
  await assert.rejects(w.db.admin.query(`insert into trust_bank_accounts(id, firm_id, name, institution_ref, authority, funds_mode, created_by)
                                         values (gen_random_uuid(), $1, 'Live', 'SAMPLE-****-9', 'native', 'live', $2)`, [firm('juniper'), person('dana')]), /check constraint/);
  await assert.rejects(as(w, 'dana', (q, a) => T.openBankAccount(q, a, { name: 'Bad', institutionRef: '0123456789', authority: 'native' })), code('unmasked_reference'));
  await assert.rejects(as(w, 'rosa', (q, a) => T.openBankAccount(q, a, { name: 'Bad', institutionRef: 'SAMPLE', authority: 'native' })), forbidden, 'only an owner opens accounts');
});

test('three-way reconciliation: outstanding items, mismatch detection, bank-error explanation, period locking', async () => {
  const w = await trustWorld();
  await deposit(w, 'm1004', 1000_00, '2026-11-03', 'DEP-1');
  const chk = await approvedOutflow(w, 'm1004', 300_00, 'disbursement', { reference: 'CHK-101' });
  await as(w, 'rosa', (q, a) => T.post(q, a, chk));
  await deposit(w, 'm1005', 50_00, '2026-11-29');  // deposit in transit: not on the statement yet
  const period = await as(w, 'rosa', (q, a) => T.openPeriod(q, a, { bankAccountId: w.bank, startsOn: '2026-11-01', endsOn: '2026-11-30' }));

  // The bank also took an unexplained 25.00 fee.
  const stmt = await as(w, 'rosa', (q, a) => T.importStatement(q, a, { bankAccountId: w.bank, periodEnd: '2026-11-30', closingBalanceCents: 675_00, lines: [
    { postedOn: '2026-11-03', amountCents: 1000_00, description: 'Deposit (sample)', externalRef: 'DEP-1' },
    { postedOn: '2026-11-22', amountCents: -300_00, description: 'Check 101 (sample)', externalRef: 'CHK-101' },
    { postedOn: '2026-11-30', amountCents: -25_00, description: 'Service fee (sample)' }] }));
  const r1 = await as(w, 'rosa', (q, a) => T.reconcile(q, a, stmt));
  assert.equal(r1.status, 'exceptions');
  assert.equal(r1.outstandingNetCents, 50_00, 'deposit in transit is carried as outstanding');
  assert.equal(r1.controlCents, 750_00); assert.equal(r1.clientSumCents, 750_00);
  assert.deepEqual(r1.exceptions.map(e => [e.kind, e.amountCents]), [['difference', -25_00], ['unrecorded_bank_item', -25_00]]);
  await assert.rejects(as(w, 'rosa', (q, a) => T.closePeriod(q, a, period, r1.id)), code('ledger_guard'), 'cannot close on an unbalanced reconciliation');

  const fee = r1.exceptions.find(e => e.kind === 'unrecorded_bank_item')!;
  await assert.rejects(as(w, 'rosa', (q, a) => T.resolveException(q, a, r1.exceptions.find(e => e.kind === 'difference')!.id, 'x')), code('not_resolvable'));
  const r2 = await as(w, 'rosa', (q, a) => T.resolveException(q, a, fee.id, 'Bank charged a fee to the trust account in error; correction requested (sample)'));
  assert.equal(r2.status, 'balanced');
  assert.deepEqual(r2.exceptions.map(e => e.kind), ['unrecorded_bank_item']);
  await as(w, 'rosa', (q, a) => T.closePeriod(q, a, period, r1.id));
  await assert.rejects(as(w, 'rosa', (q, a) => T.closePeriod(q, a, period, r1.id)), /period is closed/);

  const late = await approvedOutflow(w, 'm1004', 1_00);  // effective 2026-11-20, inside the closed period
  await assert.rejects(as(w, 'rosa', (q, a) => T.post(q, a, late)), code('period_closed'));
});

test('financial reporting confidentiality: restricted matters, cross-firm, and non-trust roles', async () => {
  const w = await trustWorld();
  await deposit(w, 'm1004', 100_00);
  // Finance gets a reasoned grant to the restricted matter, records a deposit, then the grant is revoked.
  await w.db.admin.query(`insert into matter_grants(id, firm_id, matter_id, person_id, granted_by, reason) values (gen_random_uuid(), $1, $2, $3, $4, 'Trust deposit (sample)')`,
    [firm('juniper'), matter('m1007'), person('rosa'), person('sam')]);
  await deposit(w, 'm1007', 9000_00);
  await w.db.admin.query(`update matter_grants set revoked_at = now() where matter_id = $1 and person_id = $2`, [matter('m1007'), person('rosa')]);

  for (const p of ['rosa', 'dana']) {
    const r = await report(w, p);
    assert.deepEqual(r.clients.map(c => c.number), ['M-1004'], `${p} sees no restricted ledger`);
    assert.equal(r.hiddenClientLedgers, 1);
    assert.equal(r.controlCents, 9100_00, 'totals still reconcile, including walled funds');
    const leaked = await as(w, p, q => q.query(`select (select count(*) from trust_journal_lines where matter_id = $1)::int l, (select count(*) from trust_transactions where matter_id = $1)::int t,
                                                       (select count(*) from trust_journal_entries where matter_id = $1)::int e`, [matter('m1007')]));
    assert.deepEqual(leaked[0], { l: 0, t: 0, e: 0 });
  }
  const sam = await as(w, 'sam', q => q.query(`select count(*)::int n from trust_journal_lines`));
  assert.equal(sam[0].n, 2, 'the assigned lawyer sees only the restricted matter\'s own lines');
  await assert.rejects(report(w, 'sam'), forbidden, 'firm-wide trust totals need a trust approver role');
  await assert.rejects(as(w, 'sam', q => q.query(`select * from trust_totals($1)`, [w.bank])), /limited to trust approvers/);

  const cross = await as(w, 'hank', q => q.query(`select (select count(*) from trust_journal_lines)::int l, (select count(*) from trust_bank_accounts)::int b,
                                                         (select count(*) from trust_transactions)::int t, (select count(*) from trust_policies)::int p`), 'cedar');
  assert.deepEqual(cross[0], { l: 0, b: 0, t: 0, p: 0 });
});

test('GOLDEN-05: deposit 10,000, earned fee 2,500, expense 500, refund 2,000 → client balance 5,000; control = clients', async () => {
  const w = await trustWorld();
  const inv = crypto.randomUUID();
  await w.db.admin.query(`insert into invoices(id, firm_id, matter_id, number, amount_cents, description, status) values ($1, $2, $3, 'INV-G05', 250000, 'Flat fee (sample)', 'sent')`, [inv, firm('juniper'), matter('m1004')]);
  await deposit(w, 'm1004', 10_000_00, '2026-11-02');
  for (const [kind, amount, extra] of [['earned_fee_transfer', 2_500_00, { invoiceId: inv }], ['disbursement', 500_00, {}], ['refund', 2_000_00, { payee: 'Samuel Okoro (sample)' }]] as const) {
    const id = await approvedOutflow(w, 'm1004', amount, kind, extra);
    await as(w, 'rosa', (q, a) => T.post(q, a, id));
  }
  const r = await report(w);
  assert.equal(await balanceOf(w, 'M-1004'), 5_000_00);
  assert.equal(r.controlCents, 5_000_00);
  assert.equal(r.clientSumCents, 5_000_00);
  assert.equal(Number((await w.db.admin.query(`select count(*) n from trust_journal_entries where matter_id = $1`, [matter('m1004')]))[0].n), 4);
  const csv = await as(w, 'rosa', (q, a) => T.exportLedgerCsv(q, a, w.bank));
  assert.match(csv, /^# SYNTHETIC DATA/);
  assert.deepEqual(csv.trim().split('\n').slice(2).map(l => l.split(',')[4]), ['1000000', '-250000', '-50000', '-200000']);
  assert.equal(Number((await w.db.admin.query(`select count(*) n from audit_events where action = 'trust.exported'`))[0].n), 1);
  await assert.rejects(as(w, 'ortega', (q, a) => T.exportLedgerCsv(q, a, w.bank)), forbidden);
});

test('closed period reopens only by request + independent owner approval; original close stays in history', async () => {
  const w = await trustWorld();
  await deposit(w, 'm1004', 100_00, '2026-11-03', 'DEP-9');
  const period = await as(w, 'rosa', (q, a) => T.openPeriod(q, a, { bankAccountId: w.bank, startsOn: '2026-11-01', endsOn: '2026-11-30' }));
  const stmt = await as(w, 'rosa', (q, a) => T.importStatement(q, a, { bankAccountId: w.bank, periodEnd: '2026-11-30', closingBalanceCents: 100_00,
    lines: [{ postedOn: '2026-11-03', amountCents: 100_00, description: 'Deposit (sample)', externalRef: 'DEP-9' }] }));
  const rec = await as(w, 'rosa', (q, a) => T.reconcile(q, a, stmt));
  assert.equal(rec.status, 'balanced');
  await as(w, 'rosa', (q, a) => T.closePeriod(q, a, period, rec.id));
  // A direct reopen is refused by the database, even on the owner connection.
  await assert.rejects(w.db.admin.query(`update trust_periods set closed_at = null, reconciliation_id = null where id = $1`, [period]), /period is closed/);
  await assert.rejects(as(w, 'rosa', (q, a) => T.requestReopen(q, a, period, 'short')), code('reason_required'));
  const ro = await as(w, 'rosa', (q, a) => T.requestReopen(q, a, period, 'Bank statement re-issued with a corrected line (sample).'));
  await assert.rejects(as(w, 'rosa', (q, a) => T.requestReopen(q, a, period, 'A second concurrent request (sample).')));
  await assert.rejects(as(w, 'rosa', (q, a) => T.decideReopen(q, a, ro, 'approved', '')), forbidden, 'requester cannot decide');
  await assert.rejects(as(w, 'priya', (q, a) => T.decideReopen(q, a, ro, 'approved', '')), forbidden, 'managers are not trust approvers');
  // Bypassing the app: setting another person as decider is refused by the database.
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), personId: person('rosa') }, q => q.query(`update trust_period_reopenings set status = 'approved', decided_by = $2 where id = $1`, [ro, person('dana')])), /different person, in their own name/);
  await assert.rejects(as(w, 'rosa', (q, a) => T.applyReopen(q, a, ro)), code('ledger_guard'), 'not yet approved');
  await as(w, 'dana', (q, a) => T.decideReopen(q, a, ro, 'approved', 'Agreed (sample).'));
  await as(w, 'rosa', (q, a) => T.applyReopen(q, a, ro));
  const p = (await w.db.admin.query(`select closed_at from trust_periods where id = $1`, [period]))[0];
  assert.equal(p.closed_at, null);
  const h = (await w.db.admin.query(`select status, prior_closed_at, prior_reconciliation_id, requested_by, decided_by from trust_period_reopenings where id = $1`, [ro]))[0];
  assert.equal(h.status, 'applied');
  assert.ok(h.prior_closed_at);
  assert.equal(h.prior_reconciliation_id, rec.id);
  assert.notEqual(h.requested_by, h.decided_by);
  // Postings into the reopened period work again; re-closing needs a new balanced reconciliation.
  const fee = await approvedOutflow(w, 'm1004', 10_00);
  await as(w, 'rosa', (q, a) => T.post(q, a, fee));
  await assert.rejects(as(w, 'rosa', (q, a) => T.applyReopen(q, a, ro)), code('ledger_guard'), 'single use');
  const actions = (await w.db.admin.query(`select action from audit_events where action like 'trust.%reopen%' or action = 'trust.period_reopened' order by at`)).map(r => r.action);
  assert.deepEqual(actions, ['trust.reopen_requested', 'trust.reopen_approved', 'trust.period_reopened']);
});

test('reopening approval needs the owner role at effect time', async () => {
  const w = await trustWorld();
  await deposit(w, 'm1004', 100_00, '2026-11-03', 'DEP-8');
  const period = await as(w, 'rosa', (q, a) => T.openPeriod(q, a, { bankAccountId: w.bank, startsOn: '2026-11-01', endsOn: '2026-11-30' }));
  const stmt = await as(w, 'rosa', (q, a) => T.importStatement(q, a, { bankAccountId: w.bank, periodEnd: '2026-11-30', closingBalanceCents: 100_00,
    lines: [{ postedOn: '2026-11-03', amountCents: 100_00, description: 'Deposit (sample)', externalRef: 'DEP-8' }] }));
  const rec = await as(w, 'rosa', (q, a) => T.reconcile(q, a, stmt));
  await as(w, 'rosa', (q, a) => T.closePeriod(q, a, period, rec.id));
  const ro = await as(w, 'rosa', (q, a) => T.requestReopen(q, a, period, 'Correcting a mis-dated deposit (sample).'));
  await as(w, 'dana', (q, a) => T.decideReopen(q, a, ro, 'approved', ''));
  await w.db.admin.query(`update role_grants set revoked_at = now() where person_id = $1 and role = 'owner'`, [person('dana')]);
  await assert.rejects(as(w, 'rosa', (q, a) => T.applyReopen(q, a, ro)), /no longer holds the owner role/);
  assert.ok((await w.db.admin.query(`select closed_at from trust_periods where id = $1`, [period]))[0].closed_at);
});

test('collected-funds rule: held deposits cannot be paid out until they clear by date or reconciliation; a bounced deposit reverses', async () => {
  const w = await trustWorld();
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const today = day(0);
  const dep = async (m: string, amountCents: number, extra: Partial<T.ProposeInput> = {}) => {
    const { id } = await as(w, 'rosa', (q, a) => T.propose(q, { person: a }, { bankAccountId: w.bank, kind: 'deposit', matterId: matter(m), amountCents, effectiveOn: today, memo: 'Check deposit (sample)', idempotencyKey: key(), ...extra }));
    return { id, ...(await as(w, 'rosa', (q, a) => T.post(q, a, id))) };
  };
  await assert.rejects(as(w, 'rosa', (q, a) => T.setDepositHold(q, a, 5)), forbidden, 'only an owner sets the hold');
  await assert.rejects(as(w, 'dana', (q, a) => T.setDepositHold(q, a, 31)), code('bad_policy'));
  await as(w, 'dana', (q, a) => T.setDepositHold(q, a, 5));

  await dep('m1004', 500_00, { clearsOn: today, reference: 'WIRE-1' });         // a wire: clears the same day
  const chk = await dep('m1004', 1000_00, { reference: 'CHK-77' });              // a check: the policy holds it 5 days
  assert.equal((await w.db.admin.query(`select clears_on::text c from trust_transactions where id = $1`, [chk.id]))[0].c, day(5));
  const r = (await report(w)).clients.find(c => c.number === 'M-1004')!;
  assert.deepEqual([r.balanceCents, r.unclearedCents, r.availableCents], [1500_00, 1000_00, 500_00]);

  const ok = await approvedOutflow(w, 'm1004', 500_00, 'disbursement', { effectiveOn: today });
  await as(w, 'rosa', (q, a) => T.post(q, a, ok));
  const over = await approvedOutflow(w, 'm1004', 1_00, 'disbursement', { effectiveOn: today });
  await assert.rejects(as(w, 'rosa', (q, a) => T.post(q, a, over)), code('uncleared_funds'), 'the database refuses an outflow from uncleared funds');

  // The bank statement shows the check deposited: matched in a reconciliation, so the funds have cleared.
  const stmt = await as(w, 'rosa', (q, a) => T.importStatement(q, a, { bankAccountId: w.bank, periodEnd: today, closingBalanceCents: 1000_00, lines: [
    { postedOn: today, amountCents: 500_00, description: 'Wire (sample)', externalRef: 'WIRE-1' },
    { postedOn: today, amountCents: 1000_00, description: 'Check 77 (sample)', externalRef: 'CHK-77' },
    { postedOn: today, amountCents: -500_00, description: 'Disbursement (sample)' }] }));
  await as(w, 'rosa', (q, a) => T.reconcile(q, a, stmt));
  assert.equal((await report(w)).clients.find(c => c.number === 'M-1004')!.unclearedCents, 0);
  await as(w, 'rosa', (q, a) => T.post(q, a, over));

  // A check that bounces: held, never paid out, reversed in full.
  const bounced = await dep('m1005', 300_00, { clearsOn: day(10) });
  const ml = await as(w, 'rosa', (q, a) => T.matterLedger(q, a, matter('m1005')));
  assert.deepEqual([ml.accounts[0].availableCents, ml.accounts[0].unclearedCents], [0, 300_00]);
  assert.equal((ml.accounts[0].entries[0] as any).held, true);
  const fee = await approvedOutflow(w, 'm1005', 10_00, 'earned_fee_transfer', { effectiveOn: today, invoiceId: (await w.db.admin.query(`select id from invoices where number = 'INV-0005'`))[0].id });
  await assert.rejects(as(w, 'rosa', (q, a) => T.post(q, a, fee)), code('uncleared_funds'), 'earned fees wait for cleared funds too');
  const rv = await as(w, 'dana', (q, a) => T.proposeReversal(q, { person: a }, bounced.entryId, 'Check returned unpaid (sample)', key()));
  await as(w, 'rosa', (q, a) => T.decide(q, a, rv.id, { decision: 'approve', expectedHash: rv.txHash }));
  await as(w, 'rosa', (q, a) => T.post(q, a, rv.id));
  assert.equal(await balanceOf(w, 'M-1005'), 0);

  // Validation and immutability.
  await assert.rejects(dep('m1004', 1_00, { clearsOn: day(-1) }), code('bad_clearing'));
  await assert.rejects(as(w, 'dana', (q, a) => T.propose(q, { person: a }, { bankAccountId: w.bank, kind: 'disbursement', matterId: matter('m1004'), amountCents: 1_00, effectiveOn: today, memo: 'x', payee: 'P (sample)', clearsOn: day(2), idempotencyKey: key() })), code('bad_clearing'));
  await assert.rejects(w.db.admin.query(`update trust_transactions set clears_on = null where id = $1`, [bounced.id]), /cannot change|final/);
});
