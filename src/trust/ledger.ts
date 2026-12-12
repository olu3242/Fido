// Native trust ledger: domain commands over the 002 schema (W08, ADR-003).
// The database enforces the money invariants (balance, no negative client funds, currency, immutability,
// closed periods, single authority). This layer adds authorization, idempotency, approval binding and
// re-checks at effect time. Every function runs inside db.tx() with the caller's firm + person, so RLS applies.
// Synthetic funds only: trust_bank_accounts.funds_mode is constrained to 'synthetic' until certification.
import type { Q } from '../db/client.ts';
import { actionHash, canonical, newId, sha256 } from '../core/ids.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { parseStatement, StatementError, type StatementLine } from './statements.ts';

export class TrustError extends Error {
  status = 409;
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
export type TxKind = 'deposit' | 'disbursement' | 'earned_fee_transfer' | 'refund' | 'reversal' | 'opening_balance';
/** People act with their own identity; agents only propose, inside a system-scoped transaction. */
/** acceptedBy: the person who accepted an agent's proposal; they can never also approve it (B18). */
export type By = { person: Actor } | { agent: string; acceptedBy?: Actor };
export type ProposeInput = {
  bankAccountId: string; kind: TxKind; matterId: string; amountCents: number; effectiveOn: string; memo: string;
  idempotencyKey: string; payee?: string; invoiceId?: string; reversesEntryId?: string; reference?: string;
  /** Deposits only: the date the funds clear. Defaults to effective date + the policy's deposit hold. */
  clearsOn?: string;
};

const KINDS: TxKind[] = ['deposit', 'disbursement', 'earned_fee_transfer', 'refund', 'reversal', 'opening_balance'];
/** Kinds that always need an approver other than the proposer, whatever the firm's policy lists. */
const ALWAYS_INDEPENDENT: TxKind[] = ['opening_balance'];
const needsIndependent = (p: { independent_approval_kinds: string[] }, kind: string) => p.independent_approval_kinds.includes(kind) || (ALWAYS_INDEPENDENT as string[]).includes(kind);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Money is integer cents end to end; anything else is refused rather than rounded. */
export function cents(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw new TrustError('bad_amount', 'Amounts must be whole cents');
  return n;
}

/** Postgres errors raised by the ledger's own guards become domain errors; everything else propagates. */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    const m = /trust ledger: (.*)/.exec((e as Error).message ?? '');
    if (!m) throw e;
    const code = /insufficient client funds/.test(m[1]) ? 'insufficient_funds' : /period .*closed/.test(m[1]) ? 'period_closed'
      : /uncleared funds/.test(m[1]) ? 'uncleared_funds' : /opening balance/.test(m[1]) ? 'opening_balance' : /external authority|second authority/.test(m[1]) ? 'authority' : /unbalanced/.test(m[1]) ? 'unbalanced' : 'ledger_guard';
    throw new TrustError(code, m[1]);
  }
}

async function audit(q: Q, by: { person?: string; agent?: string }, action: string, subjectId: string, matterId: string | null, data: object) {
  await q.query(`insert into audit_events(firm_id, actor_person, actor_agent, action, subject_type, subject_id, matter_id, data)
                 values (app_firm(), $1, $2, $3, 'trust', $4, $5, $6)`, [by.person ?? null, by.agent ?? null, action, subjectId, matterId, data]);
}

const isStaff = async (q: Q, personId?: string) =>
  (await q.query<{ ok: boolean }>('select trust_staff($1) ok', [personId ?? null]))[0].ok;
async function requireStaff(q: Q, actor: Actor) {
  if (!(await isStaff(q, actor.id))) throw new Forbidden('Trust actions need a trust approver role (by default owner or finance).');
}
async function policy(q: Q) {
  const [p] = await q.query(`select * from trust_policies where firm_id = app_firm()`);
  if (!p) throw new TrustError('no_policy', 'Trust accounting is not configured for this firm');
  return p as { approver_roles: string[]; independent_approval_kinds: string[]; policy_version: number; jurisdiction: string; deposit_hold_days: number };
}

// ---------- setup (owner) ----------
export async function configureTrust(q: Q, actor: Actor, p: { jurisdiction: string; approverRoles?: string[]; depositHoldDays?: number }) {
  if (!actor.roles.includes('owner')) throw new Forbidden('Only a firm owner sets trust policy.');
  const hold = p.depositHoldDays;
  if (hold !== undefined && !(Number.isInteger(hold) && hold >= 0 && hold <= 30)) throw new TrustError('bad_policy', 'Deposit hold is a whole number of days from 0 to 30');
  await q.query(`insert into trust_policies(firm_id, jurisdiction, approver_roles, deposit_hold_days) values (app_firm(), $1, coalesce($2::text[], '{owner,finance}'), coalesce($3::int, 0))
                 on conflict (firm_id) do update set jurisdiction = excluded.jurisdiction, approver_roles = excluded.approver_roles,
                   deposit_hold_days = coalesce($3::int, trust_policies.deposit_hold_days),
                   policy_version = trust_policies.policy_version + 1, updated_at = now()`, [p.jurisdiction, p.approverRoles ?? null, hold ?? null]);
  await audit(q, { person: actor.id }, 'trust.policy_set', actor.firmId, null, p);
}

export async function openBankAccount(q: Q, actor: Actor, a: { name: string; institutionRef: string; currency?: string; authority: 'external' | 'native' }) {
  if (!actor.roles.includes('owner')) throw new Forbidden('Only a firm owner opens trust bank accounts.');
  if (/\d{6,}/.test(a.institutionRef)) throw new TrustError('unmasked_reference', 'Store a masked reference, never a full account number');
  const id = newId();
  await q.query(`insert into trust_bank_accounts(id, firm_id, name, institution_ref, currency, authority, created_by)
                 values ($1, app_firm(), $2, $3, $4, $5, $6)`, [id, a.name, a.institutionRef, a.currency ?? 'USD', a.authority, actor.id]);
  await q.query(`insert into trust_ledger_accounts(id, firm_id, bank_account_id, kind) values ($1, app_firm(), $2, 'bank')`, [newId(), id]);
  await audit(q, { person: actor.id }, 'trust.bank_account_opened', id, null, { name: a.name, authority: a.authority });
  return id;
}

/** Owner sets the default deposit hold (collected-funds rule). 0 = funds clear on deposit. */
export async function setDepositHold(q: Q, actor: Actor, days: number) {
  if (!actor.roles.includes('owner')) throw new Forbidden('Only a firm owner sets trust policy.');
  if (!(Number.isInteger(days) && days >= 0 && days <= 30)) throw new TrustError('bad_policy', 'Deposit hold is a whole number of days from 0 to 30');
  const r = await q.query(`update trust_policies set deposit_hold_days = $1, policy_version = policy_version + 1, updated_at = now() where firm_id = app_firm() returning policy_version`, [days]);
  if (!r.length) throw new TrustError('no_policy', 'Trust accounting is not configured for this firm');
  await audit(q, { person: actor.id }, 'trust.deposit_hold_set', actor.firmId, null, { deposit_hold_days: days, policy_version: r[0].policy_version });
}

// ---------- proposals ----------
const hashOf = (t: { kind: string; matter_id: string; bank_account_id: string; amount_cents: number | string; currency: string; effective_on: string;
  payee?: string | null; invoice_id?: string | null; reverses_entry_id?: string | null; reference?: string | null; memo: string; clears_on?: string | null }) =>
  actionHash('trust.' + t.kind, t.matter_id, {
    bank: t.bank_account_id, amount: cents(t.amount_cents), currency: t.currency, effective_on: t.effective_on,
    payee: t.payee ?? null, invoice: t.invoice_id ?? null, reverses: t.reverses_entry_id ?? null, reference: t.reference ?? null, memo: t.memo,
    // Only when set, so proposals made before holds existed keep their hash.
    ...(t.clears_on ? { clears_on: t.clears_on } : {}),
  });
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

export async function propose(q: Q, by: By, i: ProposeInput) {
  if (!KINDS.includes(i.kind)) throw new TrustError('bad_kind', 'Unknown trust transaction kind');
  const amount = cents(i.amountCents);
  if (amount <= 0) throw new TrustError('bad_amount', 'Amount must be positive');
  if (!DATE.test(i.effectiveOn)) throw new TrustError('bad_date', 'Effective date must be YYYY-MM-DD');
  if (!i.idempotencyKey || i.idempotencyKey.length > 200) throw new TrustError('bad_key', 'An idempotency key is required');
  if ('agent' in by) {
    const [f] = await q.query(`select agents_paused_at from firms where id = app_firm()`);
    if (f?.agents_paused_at) throw new TrustError('agents_paused', 'Agents are paused for this firm');
  }
  const [m] = await q.query(`select id, client_id from matters where id = $1`, [i.matterId]);
  if (!m) throw new Forbidden('Matter not found or not accessible.');
  const [b] = await q.query(`select id, currency, authority from trust_bank_accounts where id = $1`, [i.bankAccountId]);
  if (!b) throw new TrustError('no_account', 'Trust bank account not found');
  if (b.authority !== 'native') throw new TrustError('authority', 'This account is held by an external authority; Fido records snapshots only');
  const currency = b.currency.trim();

  if (i.kind === 'earned_fee_transfer') {
    const [inv] = await q.query(`select id, matter_id, amount_cents, currency, status from invoices where id = $1`, [i.invoiceId ?? null]);
    if (!inv || inv.matter_id !== i.matterId) throw new TrustError('invoice_mismatch', 'Earned fees must cite an invoice on the same matter');
    if (inv.currency !== currency || ['draft', 'void'].includes(inv.status)) throw new TrustError('invoice_mismatch', 'Invoice is not payable from trust');
    const [{ used }] = await q.query(`select coalesce(sum(amount_cents), 0) used from trust_transactions
                                       where invoice_id = $1 and kind = 'earned_fee_transfer' and status <> 'rejected' and idempotency_key <> $2`, [inv.id, i.idempotencyKey]);
    if (cents(used) + amount > cents(inv.amount_cents)) throw new TrustError('over_invoice', 'Transfer exceeds the unpaid invoice amount');
  }
  if (i.kind === 'opening_balance') {
    if ('agent' in by) throw new Forbidden('Agents cannot propose opening trust balances.');
    await requireStaff(q, by.person);
    if (!i.reference || i.reference.trim().length < 3) throw new TrustError('opening_source', 'An opening balance cites its source (for example the prior system and its ledger report date)');
    if (i.payee || i.invoiceId || i.reversesEntryId) throw new TrustError('bad_kind', 'An opening balance has no payee, invoice or reversed entry');
  }
  if (i.kind === 'reversal') {
    const [e] = await q.query(`select e.matter_id, e.bank_account_id, e.kind, (select abs(l.amount_cents) from trust_journal_lines l
                                 join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'bank' where l.entry_id = e.id) amount
                                 from trust_journal_entries e where e.id = $1`, [i.reversesEntryId ?? null]);
    if (!e || e.matter_id !== i.matterId || e.bank_account_id !== i.bankAccountId) throw new TrustError('bad_reversal', 'Entry to reverse not found on this matter and account');
    if (e.kind === 'reversal') throw new TrustError('bad_reversal', 'A reversal cannot itself be reversed; post a new transaction');
    if (cents(e.amount) !== amount) throw new TrustError('bad_reversal', 'A reversal must equal the original amount');
  }

  let clearsOn: string | null = null;
  if (i.clearsOn !== undefined && i.clearsOn !== '') {
    if (i.kind !== 'deposit') throw new TrustError('bad_clearing', 'Only a deposit has a funds-clear date');
    if (!DATE.test(i.clearsOn) || i.clearsOn < i.effectiveOn) throw new TrustError('bad_clearing', 'Funds clear on or after the deposit date');
    clearsOn = i.clearsOn;
  } else if (i.kind === 'deposit') {
    const [pol] = await q.query(`select deposit_hold_days from trust_policies where firm_id = app_firm()`);
    if (pol?.deposit_hold_days > 0) clearsOn = addDays(i.effectiveOn, pol.deposit_hold_days);
  }
  if (clearsOn === i.effectiveOn) clearsOn = null;  // clears the same day: nothing to hold
  const row = { kind: i.kind, matter_id: i.matterId, bank_account_id: i.bankAccountId, amount_cents: amount, currency, effective_on: i.effectiveOn,
    payee: i.payee ?? null, invoice_id: i.invoiceId ?? null, reverses_entry_id: i.reversesEntryId ?? null, reference: i.reference ?? null, memo: i.memo, clears_on: clearsOn };
  const txHash = hashOf(row);
  const [prior] = await q.query(`select id, tx_hash from trust_transactions where idempotency_key = $1`, [i.idempotencyKey]);
  if (prior) {
    if (prior.tx_hash !== txHash) throw new TrustError('idempotency_conflict', 'This idempotency key was already used for a different transaction');
    return { id: prior.id as string, txHash, duplicate: true };
  }
  if (i.kind === 'reversal') {
    // The unique reverses_entry_id on journal entries stops a second posting; this stops a second live proposal
    // (checked after the idempotency lookup, so a replay of the same request still returns the first proposal).
    const [dup] = await q.query(`select 1 from trust_journal_entries where reverses_entry_id = $1
                                 union all select 1 from trust_transactions where reverses_entry_id = $1 and status in ('proposed','approved') limit 1`, [i.reversesEntryId]);
    if (dup) throw new TrustError('already_reversed', 'This entry is already reversed or has a reversal awaiting approval');
  }
  if (i.kind === 'opening_balance') {
    // Early, readable refusals; the database repeats every rule at posting (025).
    const [live] = await q.query(`select 1 from trust_transactions where kind = 'opening_balance' and bank_account_id = $1 and matter_id = $2 and status in ('proposed','approved')
                                  union all select 1 from trust_journal_entries x where x.kind = 'opening_balance' and x.bank_account_id = $1 and x.matter_id = $2
                                    and not exists (select 1 from trust_journal_entries r where r.reverses_entry_id = x.id) limit 1`, [i.bankAccountId, i.matterId]);
    if (live) throw new TrustError('opening_balance', 'This client ledger already has an opening balance, posted or awaiting approval');
    const [closed] = await q.query(`select 1 from trust_periods where bank_account_id = $1 and closed_at is not null limit 1`, [i.bankAccountId]);
    if (closed) throw new TrustError('opening_balance', 'Opening balances come before the account\u2019s first closed period');
    const [first] = await q.query(`select min(effective_on)::text d from trust_journal_entries x where x.bank_account_id = $1 and not trust_is_opening(x.id)`, [i.bankAccountId]);
    if (first?.d && i.effectiveOn > first.d) throw new TrustError('opening_balance', `Date the opening balance on or before the account's first activity (${first.d})`);
  }
  const id = newId();
  const person = 'person' in by ? by.person.id : null, agent = 'agent' in by ? by.agent : null;
  const acceptedBy = 'agent' in by ? by.acceptedBy?.id ?? null : null;
  await q.query(`insert into trust_transactions(id, firm_id, bank_account_id, kind, matter_id, amount_cents, currency, effective_on, payee, invoice_id,
                   reverses_entry_id, reference, memo, idempotency_key, tx_hash, proposed_by, proposed_by_agent, accepted_by, clears_on)
                 values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
    [id, row.bank_account_id, row.kind, row.matter_id, amount, currency, row.effective_on, row.payee, row.invoice_id, row.reverses_entry_id,
     row.reference, row.memo, i.idempotencyKey, txHash, person, agent, acceptedBy, clearsOn]);
  await audit(q, { person: person ?? undefined, agent: agent ?? undefined }, 'trust.proposed', id, i.matterId, { kind: i.kind, amount_cents: amount, tx_hash: txHash });
  return { id, txHash, duplicate: false };
}

async function loadTx(q: Q, id: string) {
  const [t] = await q.query(`select *, effective_on::text effective_on, clears_on::text clears_on from trust_transactions where id = $1`, [id]);
  if (!t) throw new Forbidden('Transaction not found or not accessible.');
  if (hashOf({ ...(t as Parameters<typeof hashOf>[0]), currency: t.currency.trim() }) !== t.tx_hash) throw new TrustError('integrity', 'Stored proposal does not match its hash');
  return t;
}

/** Independent approval, bound to the exact transaction hash the approver saw. */
export async function decide(q: Q, actor: Actor, txId: string, d: { decision: 'approve' | 'reject'; expectedHash: string; reason?: string }) {
  await requireStaff(q, actor);
  const t = await loadTx(q, txId);
  if (t.status !== 'proposed') throw new TrustError('not_pending', `Transaction is ${t.status}`);
  if (d.expectedHash !== t.tx_hash) throw new TrustError('stale', 'The transaction changed since you reviewed it');
  const p = await policy(q);
  if (t.proposed_by === actor.id && needsIndependent(p, t.kind)) throw new Forbidden('The proposer cannot approve their own trust transaction.');
  if (t.accepted_by && t.accepted_by === actor.id) throw new Forbidden('You accepted the agent’s proposal; a different person approves it.');
  await q.query(`insert into trust_approvals(id, firm_id, transaction_id, tx_hash, approver_id, decision, reason, policy_version)
                 values ($1, app_firm(), $2, $3, $4, $5, $6, $7)`, [newId(), txId, t.tx_hash, actor.id, d.decision, d.reason ?? null, p.policy_version]);
  await q.query(`update trust_transactions set status = $2 where id = $1`, [txId, d.decision === 'approve' ? 'approved' : 'rejected']);
  await audit(q, { person: actor.id }, 'trust.' + (d.decision === 'approve' ? 'approved' : 'rejected'), txId, t.matter_id, { tx_hash: t.tx_hash, reason: d.reason ?? null });
}

/** The command: re-checks everything at effect time, then writes one balanced, immutable entry. Idempotent. */
export async function post(q: Q, actor: Actor, txId: string) {
  await requireStaff(q, actor);
  const t = await loadTx(q, txId);
  if (t.status === 'posted') return { entryId: t.entry_id as string, duplicate: true };
  if (t.status === 'rejected') throw new TrustError('rejected', 'Transaction was rejected');
  const p = await policy(q);
  let approvedBy: string | null = null;
  if (needsIndependent(p, t.kind) || t.proposed_by_agent) {
    const [a] = await q.query(`select approver_id, tx_hash, decision from trust_approvals where transaction_id = $1 order by decided_at desc limit 1`, [txId]);
    if (!a || a.decision !== 'approve' || t.status !== 'approved') throw new TrustError('approval_required', 'An independent approval is required before posting');
    if (a.tx_hash !== t.tx_hash) throw new TrustError('approval_stale', 'Approval does not cover this exact transaction');
    if (a.approver_id === t.proposed_by || (t.accepted_by && a.approver_id === t.accepted_by)) throw new TrustError('approval_stale', 'Approval is not independent of the proposer');
    if (!(await isStaff(q, a.approver_id))) throw new TrustError('approval_stale', 'The approver no longer holds a trust approver role');
    approvedBy = a.approver_id;
  }
  const [m] = await q.query(`select client_id from matters where id = $1`, [t.matter_id]);
  if (!m) throw new Forbidden('Matter not accessible.');
  await q.query(`insert into trust_ledger_accounts(id, firm_id, bank_account_id, kind, matter_id, client_id)
                 values ($1, app_firm(), $2, 'client', $3, $4) on conflict (bank_account_id, matter_id) where kind = 'client' do nothing`,
    [newId(), t.bank_account_id, t.matter_id, m.client_id]);
  const [bank] = await q.query(`select id from trust_ledger_accounts where bank_account_id = $1 and kind = 'bank'`, [t.bank_account_id]);
  const [client] = await q.query(`select id from trust_ledger_accounts where bank_account_id = $1 and kind = 'client' and matter_id = $2`, [t.bank_account_id, t.matter_id]);
  const amount = cents(t.amount_cents);
  let lines: [string, number][];
  if (t.kind === 'reversal') {
    lines = (await q.query(`select account_id, amount_cents from trust_journal_lines where entry_id = $1`, [t.reverses_entry_id]))
      .map(l => [l.account_id, -cents(l.amount_cents)]);
  } else {
    const sign = t.kind === 'deposit' || t.kind === 'opening_balance' ? 1 : -1;  // inflows: debit bank, credit client; outflows: the reverse
    lines = [[bank.id, sign * amount], [client.id, -sign * amount]];
  }
  const entryId = newId();
  const effective: string = t.effective_on;
  await guarded(async () => {
    await q.query(`insert into trust_journal_entries(id, firm_id, bank_account_id, matter_id, transaction_id, kind, effective_on, memo, reverses_entry_id, posted_by, approved_by, provenance)
                   values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [entryId, t.bank_account_id, t.matter_id, t.id, t.kind, effective, t.memo, t.reverses_entry_id, actor.id, approvedBy,
       { reference: t.reference, payee: t.payee, invoice_id: t.invoice_id, tx_hash: t.tx_hash, proposed_by: t.proposed_by, proposed_by_agent: t.proposed_by_agent }]);
    for (const [account, amt] of lines) {
      await q.query(`insert into trust_journal_lines(id, firm_id, entry_id, account_id, matter_id, amount_cents, currency) values ($1, app_firm(), $2, $3, $4, $5, $6)`,
        [newId(), entryId, account, t.matter_id, amt, t.currency]);
    }
    await q.query('set constraints trust_entry_balanced, trust_lines_balanced immediate');
  });
  await q.query(`update trust_transactions set status = 'posted', entry_id = $2 where id = $1`, [txId, entryId]);
  await audit(q, { person: actor.id }, 'trust.posted', entryId, t.matter_id, { kind: t.kind, amount_cents: amount, transaction_id: txId, approved_by: approvedBy });
  // The trust ledger stays authoritative for the funds; operating billing records a derived payment once.
  if (t.kind === 'earned_fee_transfer' && t.invoice_id) await (await import('../billing/billing.ts')).recordTrustPayment(q, entryId);
  return { entryId, duplicate: false };
}

// ---------- reporting ----------
/** Client ledgers the caller may see (RLS), plus firm-wide totals that reveal only a count of hidden ledgers. */
export async function ledgerReport(q: Q, actor: Actor, bankAccountId: string) {
  await requireStaff(q, actor);
  const clients = await q.query(`select a.matter_id, m.number, (-coalesce(sum(l.amount_cents), 0))::bigint balance_cents, trust_uncleared_cents($1, a.matter_id) uncleared_cents
                                   from trust_ledger_accounts a join matters m on m.id = a.matter_id
                                   left join trust_journal_lines l on l.account_id = a.id
                                  where a.bank_account_id = $1 and a.kind = 'client' group by a.matter_id, m.number order by m.number`, [bankAccountId]);
  const [t] = await q.query(`select * from trust_totals($1)`, [bankAccountId]);
  return {
    clients: clients.map(c => ({ matterId: c.matter_id as string, number: c.number as string, balanceCents: cents(c.balance_cents),
      unclearedCents: cents(c.uncleared_cents), availableCents: cents(c.balance_cents) - cents(c.uncleared_cents) })),
    controlCents: cents(t.control_cents), clientSumCents: cents(t.client_sum_cents), hiddenClientLedgers: Number(t.hidden_client_ledgers),
  };
}

// ---------- statements, reconciliation, periods ----------
export async function importStatement(q: Q, actor: Actor, s: { bankAccountId: string; periodEnd: string; closingBalanceCents: number;
  lines: StatementLine[] }) {
  await requireStaff(q, actor);
  if (!DATE.test(s.periodEnd) || s.lines.some(l => !DATE.test(l.postedOn) || l.postedOn > s.periodEnd)) throw new TrustError('bad_date', 'Statement dates are invalid');
  const [b] = await q.query(`select authority from trust_bank_accounts where id = $1`, [s.bankAccountId]);
  if (!b) throw new TrustError('no_account', 'Trust bank account not found');
  if (b.authority !== 'native') throw new TrustError('authority', 'This account is held by an external authority; it is reconciled there, not in Fido');
  const source = sha256(canonical(s));
  // One statement per account and period end. Re-sending the same statement is a no-op; a different one is refused.
  const [prior] = await q.query(`select id, source_sha256 from trust_bank_statements where bank_account_id = $1 and period_end = $2`, [s.bankAccountId, s.periodEnd]);
  if (prior) {
    if (prior.source_sha256 !== source) throw new TrustError('statement_exists', `A different statement for the period ending ${s.periodEnd} is already imported`);
    return prior.id as string;
  }
  const id = newId();
  await q.query(`insert into trust_bank_statements(id, firm_id, bank_account_id, period_end, closing_balance_cents, source_sha256, imported_by)
                 values ($1, app_firm(), $2, $3, $4, $5, $6)`, [id, s.bankAccountId, s.periodEnd, cents(s.closingBalanceCents), source, actor.id]);
  for (const l of s.lines) {
    await q.query(`insert into trust_statement_lines(id, firm_id, statement_id, posted_on, amount_cents, description, external_ref) values ($1, app_firm(), $2, $3, $4, $5, $6)`,
      [newId(), id, l.postedOn, cents(l.amountCents), l.description, l.externalRef ?? null]);
  }
  await audit(q, { person: actor.id }, 'trust.statement_imported', id, null, { period_end: s.periodEnd, lines: s.lines.length, source_sha256: source });
  return id;
}

/** A bank statement file (CSV). The closing balance is entered by the person and, where the file carries a
 *  running balance, must agree with it: a typed figure never silently overrides the bank's own. */
export async function importStatementCsv(q: Q, actor: Actor, s: { bankAccountId: string; periodEnd: string; closingBalanceCents: number; csv: string }) {
  await requireStaff(q, actor);
  let parsed;
  try { parsed = parseStatement(s.csv); } catch (e) { if (e instanceof StatementError) throw new TrustError('bad_statement', e.message); throw e; }
  const closing = cents(s.closingBalanceCents);
  if (parsed.currency) {
    const [b] = await q.query(`select currency from trust_bank_accounts where id = $1`, [s.bankAccountId]);
    if (b && b.currency.trim() !== parsed.currency) throw new TrustError('bad_statement', `The file is in ${parsed.currency}; this account is in ${b.currency.trim()}`);
  }
  if (parsed.fileClosingCents !== null && parsed.fileClosingCents !== closing)
    throw new TrustError('closing_mismatch', `The file's ending balance (${(parsed.fileClosingCents / 100).toFixed(2)}) differs from the closing balance entered (${(closing / 100).toFixed(2)})`);
  const late = parsed.lines.find(l => l.postedOn > s.periodEnd);
  if (late) throw new TrustError('bad_date', `A line dated ${late.postedOn} falls after the period end ${s.periodEnd}`);
  const id = await importStatement(q, actor, { bankAccountId: s.bankAccountId, periodEnd: s.periodEnd, closingBalanceCents: closing, lines: parsed.lines });
  return { id, lines: parsed.lines.length, columns: parsed.columns, format: parsed.format ?? 'csv' };
}

export async function reconciliation(q: Q, id: string) {
  const [r] = await q.query(`select * from trust_reconciliations where id = $1`, [id]);
  if (!r) throw new Forbidden('Reconciliation not found or not accessible.');
  const exceptions = await q.query(`select id, kind, amount_cents, detail, resolution from trust_recon_exceptions where reconciliation_id = $1 order by kind, detail`, [id]);
  return {
    id, status: r.status as 'balanced' | 'exceptions', statementCents: cents(r.statement_balance_cents), outstandingNetCents: cents(r.outstanding_net_cents),
    controlCents: cents(r.control_balance_cents), clientSumCents: cents(r.client_sum_cents),
    exceptions: exceptions.map(e => ({ id: e.id as string, kind: e.kind as string, amountCents: cents(e.amount_cents), detail: e.detail as string, resolution: e.resolution as string | null })),
  };
}

export async function reconcile(q: Q, actor: Actor, statementId: string) {
  await requireStaff(q, actor);
  const [{ id }] = await q.query<{ id: string }>(`select trust_reconcile($1) id`, [statementId]);
  const r = await reconciliation(q, id);
  await audit(q, { person: actor.id }, 'trust.reconciled', id, null, { status: r.status, exceptions: r.exceptions.length });
  return r;
}

/** An unrecorded bank item can be explained as a bank error (the bank will correct it); anything else needs a ledger entry. */
export async function resolveException(q: Q, actor: Actor, exceptionId: string, note: string) {
  await requireStaff(q, actor);
  const [e] = await q.query(`select reconciliation_id, kind from trust_recon_exceptions where id = $1`, [exceptionId]);
  if (!e || e.kind !== 'unrecorded_bank_item') throw new TrustError('not_resolvable', 'Only unrecorded bank items can be explained as bank errors');
  if (!note.trim()) throw new TrustError('note_required', 'Explain the bank error');
  await q.query(`update trust_recon_exceptions set resolution = 'bank_error', resolution_note = $2, resolved_by = $3, resolved_at = now() where id = $1`, [exceptionId, note, actor.id]);
  await q.query(`select trust_recon_evaluate($1)`, [e.reconciliation_id]);
  await audit(q, { person: actor.id }, 'trust.exception_resolved', exceptionId, null, { resolution: 'bank_error' });
  return reconciliation(q, e.reconciliation_id);
}

export async function openPeriod(q: Q, actor: Actor, p: { bankAccountId: string; startsOn: string; endsOn: string }) {
  await requireStaff(q, actor);
  if (!DATE.test(p.startsOn) || !DATE.test(p.endsOn) || p.endsOn < p.startsOn) throw new TrustError('bad_date', 'A period needs a start and an end on or after it');
  const [b] = await q.query(`select authority from trust_bank_accounts where id = $1`, [p.bankAccountId]);
  if (!b || b.authority !== 'native') throw new TrustError('no_account', 'Periods are kept for native trust accounts only');
  const [overlap] = await q.query(`select starts_on::text s, ends_on::text e from trust_periods where bank_account_id = $1 and starts_on <= $3 and ends_on >= $2`, [p.bankAccountId, p.startsOn, p.endsOn]);
  if (overlap) throw new TrustError('period_overlap', `Overlaps the period ${overlap.s} – ${overlap.e}`);
  const id = newId();
  await q.query(`insert into trust_periods(id, firm_id, bank_account_id, starts_on, ends_on) values ($1, app_firm(), $2, $3, $4)`, [id, p.bankAccountId, p.startsOn, p.endsOn]);
  await audit(q, { person: actor.id }, 'trust.period_opened', id, null, { starts_on: p.startsOn, ends_on: p.endsOn });
  return id;
}

export async function closePeriod(q: Q, actor: Actor, periodId: string, reconciliationId: string) {
  await requireStaff(q, actor);
  await guarded(() => q.query(`update trust_periods set closed_at = now(), closed_by = $2, reconciliation_id = $3 where id = $1`, [periodId, actor.id, reconciliationId]));
  await audit(q, { person: actor.id }, 'trust.period_closed', periodId, null, { reconciliation_id: reconciliationId });
}

// ---------- controlled period reopening (B03, 005) ----------
/** A trust approver asks to reopen a closed period, with a reason. The database enforces the rest. */
export async function requestReopen(q: Q, actor: Actor, periodId: string, reason: string) {
  await requireStaff(q, actor);
  if (reason.trim().length < 10) throw new TrustError('reason_required', 'Explain why the period must reopen (at least 10 characters)');
  const id = newId();
  await guarded(() => q.query(`insert into trust_period_reopenings(id, firm_id, period_id, reason, requested_by) values ($1, app_firm(), $2, $3, $4)`, [id, periodId, reason.trim(), actor.id]));
  await audit(q, { person: actor.id }, 'trust.reopen_requested', id, null, { period_id: periodId, reason: reason.trim() });
  return id;
}
/** A different person holding the owner role approves or rejects. */
export async function decideReopen(q: Q, actor: Actor, reopeningId: string, decision: 'approved' | 'rejected', note: string) {
  await requireStaff(q, actor);
  if (!['approved', 'rejected'].includes(decision)) throw new TrustError('bad_decision', 'Approve or reject');
  const [r] = await q.query(`select requested_by, status from trust_period_reopenings where id = $1`, [reopeningId]);
  if (!r) throw new Forbidden('Reopening not found.');
  if (r.requested_by === actor.id) throw new Forbidden('The requester cannot decide their own reopening.');
  if (decision === 'approved' && !actor.roles.includes('owner')) throw new Forbidden('Only a firm owner approves reopening a closed trust period.');
  await guarded(() => q.query(`update trust_period_reopenings set status = $2, decided_by = $3, decision_note = $4 where id = $1`, [reopeningId, decision, actor.id, note.trim() || null]));
  await audit(q, { person: actor.id }, 'trust.reopen_' + decision, reopeningId, null, { note: note.trim() || null });
}
export async function applyReopen(q: Q, actor: Actor, reopeningId: string) {
  await requireStaff(q, actor);
  await guarded(() => q.query(`select trust_apply_reopening($1)`, [reopeningId]));
  await audit(q, { person: actor.id }, 'trust.period_reopened', reopeningId, null, {});
}

// ---------- end-to-end views: reconciliation detail, matter journal, reversal ----------
/** The three-way picture behind one reconciliation. Outstanding book items are listed only for matters the caller
 *  can open; the reconciliation's own totals already include the rest, so any remainder is shown as a sum, not rows. */
export async function reconciliationDetail(q: Q, actor: Actor, id: string) {
  await requireStaff(q, actor);
  const base = await reconciliation(q, id);
  const [r] = await q.query(`select r.bank_account_id, r.as_of::text as_of, r.performed_at, p.display_name performed_by, b.name account,
      s.id statement_id, s.period_end::text period_end, s.closing_balance_cents, s.source_sha256, (select count(*) from trust_statement_lines where statement_id = s.id)::int lines,
      (select count(*) from trust_recon_matches where reconciliation_id = r.id)::int matched
      from trust_reconciliations r join trust_bank_statements s on s.id = r.statement_id join trust_bank_accounts b on b.id = r.bank_account_id
      join persons p on p.id = r.performed_by where r.id = $1`, [id]);
  const outstanding = await q.query(`select e.id, e.effective_on::text effective_on, e.kind, e.memo, m.number, l.amount_cents::bigint amount_cents
      from trust_journal_entries e join trust_journal_lines l on l.entry_id = e.id join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'bank'
      join matters m on m.id = e.matter_id
     where e.bank_account_id = $1 and e.effective_on <= $2 and not trust_is_opening(e.id) and e.id not in (
       select mm.entry_id from trust_recon_matches mm join trust_reconciliations r2 on r2.id = mm.reconciliation_id
        where r2.bank_account_id = $1 and r2.performed_at <= (select performed_at from trust_reconciliations where id = $3))
     order by e.effective_on, e.id`, [r.bank_account_id, r.as_of, id]);  // compared in the database: a JS Date drops microseconds
  const items = outstanding.map(o => ({ id: o.id as string, effectiveOn: o.effective_on as string, kind: o.kind as string, memo: o.memo as string, matter: o.number as string, amountCents: cents(o.amount_cents) }));
  const visibleNet = items.reduce((a, o) => a + o.amountCents, 0);
  const bankErrorCents = base.exceptions.filter(e => e.resolution === 'bank_error').reduce((a, e) => a + e.amountCents, 0);
  const [latest] = await q.query(`select id from trust_reconciliations where statement_id = $1 order by performed_at desc, id desc limit 1`, [r.statement_id]);
  return {
    ...base, account: r.account as string, bankAccountId: r.bank_account_id as string, asOf: r.as_of as string, performedBy: r.performed_by as string, performedAt: r.performed_at,
    statement: { id: r.statement_id as string, periodEnd: r.period_end as string, closingCents: cents(r.closing_balance_cents), lines: r.lines as number, matched: r.matched as number, sha256: r.source_sha256 as string },
    bankErrorCents, adjustedBankCents: base.statementCents - bankErrorCents + base.outstandingNetCents,
    outstanding: items, hiddenOutstandingCents: base.outstandingNetCents - visibleNet, superseded: latest?.id !== id,
  };
}

/** One matter's client trust ledger, per bank account, with running balances. Visible to whoever may bill the
 *  matter (the database enforces it); pending proposals are listed so nobody double-proposes. */
export async function matterLedger(q: Q, actor: Actor, matterId: string) {
  const [m] = await q.query(`select id, number, title, stage from matters where id = $1`, [matterId]);
  if (!m) throw new Forbidden('Matter not found or not accessible.');
  const rows = await q.query(`select e.id, e.bank_account_id, b.name account, e.kind, e.effective_on::text effective_on, e.memo, e.posted_at, e.reverses_entry_id,
      (-l.amount_cents)::bigint change_cents, e.provenance->>'payee' payee, e.provenance->>'reference' reference,
      exists (select 1 from trust_journal_entries r where r.reverses_entry_id = e.id) reversed,
      exists (select 1 from trust_transactions t where t.reverses_entry_id = e.id and t.status in ('proposed','approved')) reversal_pending,
      t0.clears_on::text clears_on, (e.kind = 'deposit' and t0.clears_on > current_date and not exists (select 1 from trust_recon_matches rm where rm.entry_id = e.id)
        and not exists (select 1 from trust_journal_entries r2 where r2.reverses_entry_id = e.id)) held
      from trust_journal_entries e join trust_transactions t0 on t0.id = e.transaction_id join trust_journal_lines l on l.entry_id = e.id
      join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'client' join trust_bank_accounts b on b.id = e.bank_account_id
     where e.matter_id = $1 order by b.name, e.effective_on, e.posted_at, e.id`, [matterId]);
  const pending = await q.query(`select t.id, t.kind, t.amount_cents::bigint amount_cents, t.effective_on::text effective_on, t.memo, t.status, b.name account
      from trust_transactions t join trust_bank_accounts b on b.id = t.bank_account_id where t.matter_id = $1 and t.status in ('proposed','approved') order by t.created_at`, [matterId]);
  const accounts = new Map<string, { id: string; name: string; balanceCents: number; unclearedCents: number; availableCents: number; entries: Record<string, unknown>[] }>();
  for (const r of rows) {
    const acc = accounts.get(r.bank_account_id) ?? { id: r.bank_account_id as string, name: r.account as string, balanceCents: 0, unclearedCents: 0, availableCents: 0, entries: [] as Record<string, unknown>[] };
    acc.balanceCents += cents(r.change_cents);
    if (r.held) acc.unclearedCents += cents(r.change_cents);
    acc.availableCents = acc.balanceCents - acc.unclearedCents;
    acc.entries.push({ id: r.id as string, kind: r.kind as string, effectiveOn: r.effective_on as string, memo: r.memo as string, payee: r.payee as string | null,
      reference: r.reference as string | null, changeCents: cents(r.change_cents), balanceCents: acc.balanceCents, reversesEntryId: r.reverses_entry_id as string | null,
      reversible: r.kind !== 'reversal' && !r.reversed && !r.reversal_pending, reversed: !!r.reversed, reversalPending: !!r.reversal_pending,
      clearsOn: r.clears_on as string | null, held: !!r.held });
    accounts.set(r.bank_account_id, acc);
  }
  return { matter: { id: m.id as string, number: m.number as string, title: m.title as string, stage: m.stage as string }, accounts: [...accounts.values()],
    pending: pending.map(p => ({ ...p, amount_cents: cents(p.amount_cents) })), trustStaff: await isStaff(q, actor.id) };
}

/** Proposes the reversal of a posted entry. Amount, matter and account come from the entry itself, never the form. */
export async function proposeReversal(q: Q, by: By, entryId: string, memo: string, idempotencyKey: string) {
  const [e] = await q.query(`select e.id, e.matter_id, e.bank_account_id, e.kind, e.effective_on::text effective_on, (select abs(l.amount_cents) from trust_journal_lines l
      join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'bank' where l.entry_id = e.id)::bigint amount from trust_journal_entries e where e.id = $1`, [entryId]);
  if (!e) throw new Forbidden('Entry not found or not accessible.');
  if (!memo.trim()) throw new TrustError('memo_required', 'Say why the entry is reversed');
  const today = new Date().toISOString().slice(0, 10);
  return propose(q, by, { bankAccountId: e.bank_account_id, kind: 'reversal', matterId: e.matter_id, amountCents: cents(e.amount),
    effectiveOn: today, memo: memo.trim().slice(0, 200), reversesEntryId: e.id, idempotencyKey });
}

// ---------- opening balances (MIG19) ----------
/** Per native account: opening balances posted or pending, the cutover date, and, for firm owners and managers,
 *  source balances from imported migration projects that could prefill proposals. Nothing here posts. */
export async function openingState(q: Q, actor: Actor) {
  await requireStaff(q, actor);
  const posted = await q.query(`select e.bank_account_id, count(*)::int n, coalesce(sum(l.amount_cents), 0)::bigint total, max(e.effective_on)::text cutover
      from trust_journal_entries e join trust_journal_lines l on l.entry_id = e.id join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'bank'
     where e.kind = 'opening_balance' and not exists (select 1 from trust_journal_entries r where r.reverses_entry_id = e.id) group by e.bank_account_id`);
  const pending = await q.query(`select bank_account_id, count(*)::int n, coalesce(sum(amount_cents), 0)::bigint total from trust_transactions
     where kind = 'opening_balance' and status in ('proposed','approved') group by bank_account_id`);
  const closed = await q.query(`select distinct bank_account_id from trust_periods where closed_at is not null`);
  const isAdmin = actor.roles.includes('owner') || actor.roles.includes('manager');
  const projects = isAdmin ? await q.query(`select p.id, p.name, p.status, count(r.*)::int rows, coalesce(sum((r.data->>'balance_cents')::bigint), 0)::bigint total
      from migration_projects p join migration_rows r on r.project_id = p.id and r.entity = 'trust_balance' and r.errors = '{}'
     where p.status in ('imported','cut_over') group by p.id, p.name, p.status order by p.name`) : [];
  return {
    posted: posted.map(x => ({ account: x.bank_account_id as string, count: x.n as number, totalCents: cents(x.total), cutover: x.cutover as string })),
    pending: pending.map(x => ({ account: x.bank_account_id as string, count: x.n as number, totalCents: cents(x.total) })),
    closedAccounts: closed.map(x => x.bank_account_id as string),
    projects: projects.map(x => ({ id: x.id as string, name: x.name as string, status: x.status as string, rows: x.rows as number, totalCents: cents(x.total) })),
  };
}

/** Prefills one opening-balance proposal per source trust balance of an imported migration project. A firm
 *  owner or manager who is also a trust approver does this in their own name; each proposal still needs a
 *  different approver. Rows that cannot become an opening balance are listed, never forced. Idempotent. */
export async function proposeOpeningsFromMigration(q: Q, actor: Actor, p: { projectId: string; bankAccountId: string }) {
  await requireStaff(q, actor);
  if (!(actor.roles.includes('owner') || actor.roles.includes('manager'))) throw new Forbidden('Only a firm owner or practice manager reads migration data.');
  const [pj] = await q.query(`select id, name, source, status from migration_projects where id = $1`, [p.projectId]);
  if (!pj) throw new Forbidden('Migration project not found or not accessible.');
  if (!['imported', 'cut_over'].includes(pj.status)) throw new TrustError('not_imported', 'Import the project first; opening balances need the imported matters');
  const rows = await q.query(`select r.source_id, r.data, l.target_id from migration_rows r
      left join migration_links l on l.source = $2 and l.entity = 'matter' and l.source_id = r.data->>'matter_source_id'
     where r.project_id = $1 and r.entity = 'trust_balance' and r.errors = '{}' order by r.source_id`, [pj.id, pj.source]);
  const proposed: string[] = [], skipped: { sourceId: string; reason: string }[] = [];
  for (const r of rows) {
    const bal = Number(r.data.balance_cents), asOf = String(r.data.as_of ?? '');
    if (!r.target_id) { skipped.push({ sourceId: r.source_id, reason: 'matter not imported' }); continue; }
    if (!Number.isSafeInteger(bal) || bal < 0) { skipped.push({ sourceId: r.source_id, reason: 'negative or invalid balance in the source: resolve it in the previous system first' }); continue; }
    if (bal === 0) { skipped.push({ sourceId: r.source_id, reason: 'zero balance' }); continue; }
    const key = `opening:${pj.id}:${p.bankAccountId}:${r.source_id}`;
    const [mine] = await q.query(`select 1 from trust_transactions where idempotency_key = $1`, [key]);
    if (!mine) {
      const [live] = await q.query(`select 1 from trust_transactions where kind = 'opening_balance' and bank_account_id = $1 and matter_id = $2 and status in ('proposed','approved')
                                    union all select 1 from trust_journal_entries x where x.kind = 'opening_balance' and x.bank_account_id = $1 and x.matter_id = $2
                                      and not exists (select 1 from trust_journal_entries rv where rv.reverses_entry_id = x.id) limit 1`, [p.bankAccountId, r.target_id]);
      if (live) { skipped.push({ sourceId: r.source_id, reason: 'this client ledger already has an opening balance' }); continue; }
      const [first] = await q.query(`select min(effective_on)::text d from trust_journal_entries x where x.bank_account_id = $1 and not trust_is_opening(x.id)`, [p.bankAccountId]);
      if (first?.d && asOf > first.d) { skipped.push({ sourceId: r.source_id, reason: `as-of ${asOf} is after the account's first activity (${first.d})` }); continue; }
    }
    const res = await propose(q, { person: actor }, { bankAccountId: p.bankAccountId, kind: 'opening_balance', matterId: r.target_id, amountCents: bal, effectiveOn: asOf,
      memo: 'Opening balance carried over from the previous system', reference: `Migration "${String(pj.name).slice(0, 60)}" (${pj.source}) source ${String(r.source_id).slice(0, 40)}, as of ${asOf}`,
      idempotencyKey: key });
    if (!res.duplicate) proposed.push(res.id);
  }
  await audit(q, { person: actor.id }, 'trust.openings_prefilled', pj.id, null, { bank_account_id: p.bankAccountId, proposed: proposed.length, skipped: skipped.length });
  return { proposed: proposed.length, skipped };
}

// ---------- workspace reads ----------
export async function trustState(q: Q, actor: Actor) {
  await requireStaff(q, actor);
  const [pol] = await q.query(`select jurisdiction, approver_roles, independent_approval_kinds, policy_version, deposit_hold_days from trust_policies where firm_id = app_firm()`);
  const accounts = await q.query(`select id, name, institution_ref, currency, authority, funds_mode from trust_bank_accounts order by created_at`);
  const proposals = await q.query(`select t.id, t.matter_id, t.kind, t.amount_cents::bigint amount_cents, t.effective_on::text effective_on, t.memo, t.payee, t.status, t.tx_hash, t.bank_account_id,
      t.proposed_by, t.proposed_by_agent, m.number, p.display_name proposer from trust_transactions t join matters m on m.id = t.matter_id
      left join persons p on p.id = t.proposed_by where t.status in ('proposed','approved') order by t.created_at`);
  const periods = await q.query(`select id, bank_account_id, starts_on::text starts_on, ends_on::text ends_on, closed_at, reconciliation_id from trust_periods order by starts_on`);
  const reopenings = await q.query(`select r.id, r.period_id, r.reason, r.status, r.requested_by, rp.display_name requester, dp.display_name decider, r.requested_at
      from trust_period_reopenings r join persons rp on rp.id = r.requested_by left join persons dp on dp.id = r.decided_by order by r.requested_at`);
  const recons = await q.query(`select r.id, r.bank_account_id, r.as_of::text as_of, r.status, r.statement_id, r.performed_at,
      (select count(*) from trust_recon_exceptions x where x.reconciliation_id = r.id and x.resolved_at is null)::int open_exceptions
      from trust_reconciliations r order by r.as_of desc, r.performed_at desc`);
  const statements = await q.query(`select s.id, s.bank_account_id, s.period_end::text period_end, s.closing_balance_cents::bigint closing_cents, s.imported_at,
      (select count(*) from trust_statement_lines l where l.statement_id = s.id)::int lines from trust_bank_statements s order by s.period_end desc`);
  const matters = await q.query(`select id, number, title from matters where stage in ('active','closing','reopened','engagement') order by number`);
  const invoices = await q.query(`select i.id, i.number, m.number matter from invoices i join matters m on m.id = i.matter_id where i.status in ('sent','paid') order by i.number`);
  const ledgers = [];
  for (const a of accounts.filter(a => a.authority === 'native')) ledgers.push({ account: a.id as string, ...(await ledgerReport(q, actor, a.id)) });
  const openings = await openingState(q, actor);
  return { policy: pol ?? null, openings, accounts, proposals: proposals.map(p => ({ ...p, amount_cents: cents(p.amount_cents) })), periods, reopenings, recons, matters, invoices, ledgers,
    statements: statements.map(x => ({ ...x, closing_cents: cents(x.closing_cents) })) };
}

const csvCell = (v: unknown) => { const s = String(v ?? ''); const t = /^-?\d+$/.test(s) ? s : /^[=+\-@\t\r]/.test(s) ? "'" + s : s; return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
/** Client ledger journal export for one native account: only rows the caller may see (RLS), audited. */
export async function exportLedgerCsv(q: Q, actor: Actor, bankAccountId: string) {
  await requireStaff(q, actor);
  const rows = await q.query(`select e.effective_on::text effective_on, m.number, e.kind, e.memo, (-l.amount_cents)::bigint client_change_cents, e.id entry_id, e.posted_at
      from trust_journal_entries e join trust_journal_lines l on l.entry_id = e.id join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'client'
      join matters m on m.id = e.matter_id where e.bank_account_id = $1 order by e.effective_on, e.posted_at, e.id`, [bankAccountId]);
  const head = ['effective_on', 'matter', 'kind', 'memo', 'client_change_cents', 'entry_id', 'posted_at'];
  const body = rows.map(r => head.map(h => csvCell(h === 'matter' ? r.number : h === 'posted_at' ? new Date(r.posted_at).toISOString() : r[h])).join(','));
  await audit(q, { person: actor.id }, 'trust.exported', bankAccountId, null, { rows: rows.length, format: 'csv' });
  return ['# SYNTHETIC DATA: Fido native trust ledger export (not a certified record)', head.join(','), ...body].join('\n') + '\n';
}
