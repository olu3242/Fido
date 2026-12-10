// Native trust ledger: domain commands over the 002 schema (W08, ADR-003).
// The database enforces the money invariants (balance, no negative client funds, currency, immutability,
// closed periods, single authority). This layer adds authorization, idempotency, approval binding and
// re-checks at effect time. Every function runs inside db.tx() with the caller's firm + person, so RLS applies.
// Synthetic funds only: trust_bank_accounts.funds_mode is constrained to 'synthetic' until certification.
import type { Q } from '../db/client.ts';
import { actionHash, canonical, newId, sha256 } from '../core/ids.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';

export class TrustError extends Error {
  status = 409;
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
export type TxKind = 'deposit' | 'disbursement' | 'earned_fee_transfer' | 'refund' | 'reversal';
/** People act with their own identity; agents only propose, inside a system-scoped transaction. */
/** acceptedBy: the person who accepted an agent's proposal; they can never also approve it (B18). */
export type By = { person: Actor } | { agent: string; acceptedBy?: Actor };
export type ProposeInput = {
  bankAccountId: string; kind: TxKind; matterId: string; amountCents: number; effectiveOn: string; memo: string;
  idempotencyKey: string; payee?: string; invoiceId?: string; reversesEntryId?: string; reference?: string;
};

const KINDS: TxKind[] = ['deposit', 'disbursement', 'earned_fee_transfer', 'refund', 'reversal'];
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
      : /external authority|second authority/.test(m[1]) ? 'authority' : /unbalanced/.test(m[1]) ? 'unbalanced' : 'ledger_guard';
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
  return p as { approver_roles: string[]; independent_approval_kinds: string[]; policy_version: number; jurisdiction: string };
}

// ---------- setup (owner) ----------
export async function configureTrust(q: Q, actor: Actor, p: { jurisdiction: string; approverRoles?: string[] }) {
  if (!actor.roles.includes('owner')) throw new Forbidden('Only a firm owner sets trust policy.');
  await q.query(`insert into trust_policies(firm_id, jurisdiction, approver_roles) values (app_firm(), $1, coalesce($2::text[], '{owner,finance}'))
                 on conflict (firm_id) do update set jurisdiction = excluded.jurisdiction, approver_roles = excluded.approver_roles,
                   policy_version = trust_policies.policy_version + 1, updated_at = now()`, [p.jurisdiction, p.approverRoles ?? null]);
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

// ---------- proposals ----------
const hashOf = (t: { kind: string; matter_id: string; bank_account_id: string; amount_cents: number | string; currency: string; effective_on: string;
  payee?: string | null; invoice_id?: string | null; reverses_entry_id?: string | null; reference?: string | null; memo: string }) =>
  actionHash('trust.' + t.kind, t.matter_id, {
    bank: t.bank_account_id, amount: cents(t.amount_cents), currency: t.currency, effective_on: t.effective_on,
    payee: t.payee ?? null, invoice: t.invoice_id ?? null, reverses: t.reverses_entry_id ?? null, reference: t.reference ?? null, memo: t.memo,
  });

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
  if (i.kind === 'reversal') {
    const [e] = await q.query(`select e.matter_id, e.bank_account_id, e.kind, (select abs(l.amount_cents) from trust_journal_lines l
                                 join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'bank' where l.entry_id = e.id) amount
                                 from trust_journal_entries e where e.id = $1`, [i.reversesEntryId ?? null]);
    if (!e || e.matter_id !== i.matterId || e.bank_account_id !== i.bankAccountId) throw new TrustError('bad_reversal', 'Entry to reverse not found on this matter and account');
    if (e.kind === 'reversal') throw new TrustError('bad_reversal', 'A reversal cannot itself be reversed; post a new transaction');
    if (cents(e.amount) !== amount) throw new TrustError('bad_reversal', 'A reversal must equal the original amount');
  }

  const row = { kind: i.kind, matter_id: i.matterId, bank_account_id: i.bankAccountId, amount_cents: amount, currency, effective_on: i.effectiveOn,
    payee: i.payee ?? null, invoice_id: i.invoiceId ?? null, reverses_entry_id: i.reversesEntryId ?? null, reference: i.reference ?? null, memo: i.memo };
  const txHash = hashOf(row);
  const [prior] = await q.query(`select id, tx_hash from trust_transactions where idempotency_key = $1`, [i.idempotencyKey]);
  if (prior) {
    if (prior.tx_hash !== txHash) throw new TrustError('idempotency_conflict', 'This idempotency key was already used for a different transaction');
    return { id: prior.id as string, txHash, duplicate: true };
  }
  const id = newId();
  const person = 'person' in by ? by.person.id : null, agent = 'agent' in by ? by.agent : null;
  const acceptedBy = 'agent' in by ? by.acceptedBy?.id ?? null : null;
  await q.query(`insert into trust_transactions(id, firm_id, bank_account_id, kind, matter_id, amount_cents, currency, effective_on, payee, invoice_id,
                   reverses_entry_id, reference, memo, idempotency_key, tx_hash, proposed_by, proposed_by_agent, accepted_by)
                 values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [id, row.bank_account_id, row.kind, row.matter_id, amount, currency, row.effective_on, row.payee, row.invoice_id, row.reverses_entry_id,
     row.reference, row.memo, i.idempotencyKey, txHash, person, agent, acceptedBy]);
  await audit(q, { person: person ?? undefined, agent: agent ?? undefined }, 'trust.proposed', id, i.matterId, { kind: i.kind, amount_cents: amount, tx_hash: txHash });
  return { id, txHash, duplicate: false };
}

async function loadTx(q: Q, id: string) {
  const [t] = await q.query(`select *, effective_on::text effective_on from trust_transactions where id = $1`, [id]);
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
  if (t.proposed_by === actor.id && p.independent_approval_kinds.includes(t.kind)) throw new Forbidden('The proposer cannot approve their own trust transaction.');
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
  if (p.independent_approval_kinds.includes(t.kind) || t.proposed_by_agent) {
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
    const sign = t.kind === 'deposit' ? 1 : -1;  // deposit: debit bank, credit client; outflows: the reverse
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
  const clients = await q.query(`select a.matter_id, m.number, (-coalesce(sum(l.amount_cents), 0))::bigint balance_cents
                                   from trust_ledger_accounts a join matters m on m.id = a.matter_id
                                   left join trust_journal_lines l on l.account_id = a.id
                                  where a.bank_account_id = $1 and a.kind = 'client' group by a.matter_id, m.number order by m.number`, [bankAccountId]);
  const [t] = await q.query(`select * from trust_totals($1)`, [bankAccountId]);
  return {
    clients: clients.map(c => ({ matterId: c.matter_id as string, number: c.number as string, balanceCents: cents(c.balance_cents) })),
    controlCents: cents(t.control_cents), clientSumCents: cents(t.client_sum_cents), hiddenClientLedgers: Number(t.hidden_client_ledgers),
  };
}

// ---------- statements, reconciliation, periods ----------
export async function importStatement(q: Q, actor: Actor, s: { bankAccountId: string; periodEnd: string; closingBalanceCents: number;
  lines: { postedOn: string; amountCents: number; description: string; externalRef?: string }[] }) {
  await requireStaff(q, actor);
  if (!DATE.test(s.periodEnd) || s.lines.some(l => !DATE.test(l.postedOn) || l.postedOn > s.periodEnd)) throw new TrustError('bad_date', 'Statement dates are invalid');
  const id = newId();
  await q.query(`insert into trust_bank_statements(id, firm_id, bank_account_id, period_end, closing_balance_cents, source_sha256, imported_by)
                 values ($1, app_firm(), $2, $3, $4, $5, $6)`, [id, s.bankAccountId, s.periodEnd, cents(s.closingBalanceCents), sha256(canonical(s)), actor.id]);
  for (const l of s.lines) {
    await q.query(`insert into trust_statement_lines(id, firm_id, statement_id, posted_on, amount_cents, description, external_ref) values ($1, app_firm(), $2, $3, $4, $5, $6)`,
      [newId(), id, l.postedOn, cents(l.amountCents), l.description, l.externalRef ?? null]);
  }
  await audit(q, { person: actor.id }, 'trust.statement_imported', id, null, { period_end: s.periodEnd, lines: s.lines.length });
  return id;
}

export async function reconciliation(q: Q, id: string) {
  const [r] = await q.query(`select * from trust_reconciliations where id = $1`, [id]);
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
  const id = newId();
  await q.query(`insert into trust_periods(id, firm_id, bank_account_id, starts_on, ends_on) values ($1, app_firm(), $2, $3, $4)`, [id, p.bankAccountId, p.startsOn, p.endsOn]);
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

// ---------- workspace reads ----------
export async function trustState(q: Q, actor: Actor) {
  await requireStaff(q, actor);
  const [pol] = await q.query(`select jurisdiction, approver_roles, independent_approval_kinds, policy_version from trust_policies where firm_id = app_firm()`);
  const accounts = await q.query(`select id, name, institution_ref, currency, authority, funds_mode from trust_bank_accounts order by created_at`);
  const proposals = await q.query(`select t.id, t.kind, t.amount_cents::bigint amount_cents, t.effective_on::text effective_on, t.memo, t.payee, t.status, t.tx_hash, t.bank_account_id,
      t.proposed_by, t.proposed_by_agent, m.number, p.display_name proposer from trust_transactions t join matters m on m.id = t.matter_id
      left join persons p on p.id = t.proposed_by where t.status in ('proposed','approved') order by t.created_at`);
  const periods = await q.query(`select id, bank_account_id, starts_on::text starts_on, ends_on::text ends_on, closed_at, reconciliation_id from trust_periods order by starts_on`);
  const reopenings = await q.query(`select r.id, r.period_id, r.reason, r.status, r.requested_by, rp.display_name requester, dp.display_name decider, r.requested_at
      from trust_period_reopenings r join persons rp on rp.id = r.requested_by left join persons dp on dp.id = r.decided_by order by r.requested_at`);
  const recons = await q.query(`select id, bank_account_id, as_of::text as_of, status from trust_reconciliations order by as_of desc`);
  const matters = await q.query(`select id, number, title from matters where stage in ('active','closing','reopened','engagement') order by number`);
  const invoices = await q.query(`select i.id, i.number, m.number matter from invoices i join matters m on m.id = i.matter_id where i.status in ('sent','paid') order by i.number`);
  const ledgers = [];
  for (const a of accounts.filter(a => a.authority === 'native')) ledgers.push({ account: a.id as string, ...(await ledgerReport(q, actor, a.id)) });
  return { policy: pol ?? null, accounts, proposals: proposals.map(p => ({ ...p, amount_cents: cents(p.amount_cents) })), periods, reopenings, recons, matters, invoices, ledgers };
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
