// B06 billing: time, expenses, rate history, flat/hourly invoices with versions bound to approval,
// delivery, payment intents, provider webhooks (deduplicated, signed), verification, partial
// payments, credits, refunds, disputes, receivables, settlement reconciliation, trust-to-operating.
import { randomUUID } from 'node:crypto';
import type { Db, Q } from '../db/client.ts';
import { canonical, sha256 } from '../core/ids.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { Conflict, Invalid, Stale, audit, assignments, matterRow } from '../workflow/commands.ts';
import type { Message } from '../platform/email.ts';
import * as T from '../trust/ledger.ts';
import { paymentProvider, type PaymentProvider, type ProviderEvent } from './provider.ts';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const has = (a: Actor, ...r: string[]) => r.some(x => a.roles.includes(x as any));
const num = (v: unknown) => Number(v ?? 0);
async function team(q: Q, a: Actor, matterId: string) {
  const m = await matterRow(q, matterId);
  if (!(await assignments(q, matterId)).some(x => !x.ended_at && x.person_id === a.id) && !has(a, 'owner')) throw new Forbidden('Only the matter team records work on this matter.');
  return m;
}
/** Finance has billing access to unrestricted matters without seeing their legal content. */
async function billMatter(q: Q, id: string) {
  const [m] = await q.query(`select m.id, m.stage, m.restricted from matters m where m.id = $1 and can_bill_matter(m.id)`, [id]);
  if (!m) throw new Forbidden('Matter not available.');
  return m;
}
// Serialize the set of unbilled work against recording and drafting. The key is tenant + matter.
export async function lockBilling(q:Q,matterId:string) {
  await q.query("select pg_advisory_xact_lock(hashtextextended(app_firm()::text || ':billing:' || $1,0))",[matterId]);
}
async function billingModel(q:Q,matterId:string) {
  const [m]=await q.query(`select m.fee_type,m.workflow_template_id,w.definition_hash hash,
    w.definition->'billing' b,w.definition ? 'practice' configured
    from matters m left join workflow_templates w on w.id=m.workflow_template_id and w.firm_id=m.firm_id
    where m.id=$1 and m.firm_id=app_firm() and (can_bill_matter(m.id) or (app_system() and not m.restricted))`,[matterId]);
  return m??null;
}
/** Snapshot only invoice-eligible work, with exact IDs, amounts and descriptions. No summaries are
 * exposed to agents beyond the count/total/hash. Approval locks and rechecks the same snapshot. */
export async function billingSnapshot(q:Q,matterId:string,lock=false) {
  if(lock)await lockBilling(q,matterId);
  const m=await billingModel(q,matterId);if(!m)return null;
  const type=m.b?.type??m.fee_type??'hourly';
  const time=await q.query(`select id,work_date::text d,minutes,description,amount_cents::text amount from time_entries where matter_id=$1 and status='unbilled' and billable order by id`,[matterId]);
  const expenses=await q.query(`select id,incurred_on::text d,description,amount_cents::text amount from expenses where matter_id=$1 and status='unbilled' order by id`,[matterId]);
  const [{open_draft}]=await q.query(`select exists(select 1 from invoices where matter_id=$1 and status in ('draft','approved')) open_draft`,[matterId]);
  const cents=[...time,...expenses].reduce((n,r)=>n+Number(r.amount),0);
  return {type,entries:time.length+expenses.length,cents,open_draft,snapshotHash:sha256(canonical({matterId,template:m.workflow_template_id,hash:m.hash,type,time,expenses,open_draft}))};
}
const responsible = async (q: Q, matterId: string) => (await assignments(q, matterId)).find(x => !x.ended_at && x.kind === 'responsible')?.person_id ?? null;

// ---------- rates, time, expenses ----------
export async function setRate(q: Q, a: Actor, r: { personId?: string | null; matterId?: string | null; rateCents: number; effectiveFrom: string }) {
  if (!has(a, 'owner', 'finance')) throw new Forbidden('Owners and finance set rates.');
  if (!Number.isSafeInteger(r.rateCents) || r.rateCents <= 0 || !DATE.test(r.effectiveFrom)) throw new Invalid('Rate in whole cents and a YYYY-MM-DD effective date.');
  await q.query(`insert into billing_rates(id, firm_id, person_id, matter_id, rate_cents, effective_from, created_by) values (gen_random_uuid(), app_firm(), $1, $2, $3, $4, $5)`,
    [r.personId ?? null, r.matterId ?? null, r.rateCents, r.effectiveFrom, a.id]);
  await audit(q, a, 'billing.rate_set', 'person', r.personId ?? a.firmId, r.matterId ?? null, r);
}
/** Most specific rate in force on the work date: matter+person, person, firm default. */
export async function rateFor(q: Q, personId: string, matterId: string, on: string) {
  const [r] = await q.query(`select rate_cents from billing_rates where effective_from <= $3 and (person_id = $1 or person_id is null) and (matter_id = $2 or matter_id is null)
    order by (matter_id is not null) desc, (person_id is not null) desc, effective_from desc, created_at desc limit 1`, [personId, matterId, on]);
  if (!r) throw new Conflict('No billing rate applies; finance sets one first.');
  return num(r.rate_cents);
}
export async function recordTime(q: Q, a: Actor, matterId: string, t: { workDate: string; minutes: number; description: string; billable?: boolean }) {
  await lockBilling(q,matterId);
  await team(q, a, matterId);
  if (!DATE.test(t.workDate) || !Number.isInteger(t.minutes) || t.minutes < 1 || t.minutes > 1440) throw new Invalid('Work date and 1–1440 minutes.');
  const rate = await rateFor(q, a.id, matterId, t.workDate);
  const amount = Math.round((rate * t.minutes) / 60);
  const id = randomUUID();
  await q.query(`insert into time_entries(id, firm_id, matter_id, person_id, work_date, minutes, description, rate_cents, amount_cents, billable) values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, matterId, a.id, t.workDate, t.minutes, t.description.trim().slice(0, 1000), rate, t.billable === false ? 0 : amount, t.billable !== false]);
  await audit(q, a, 'billing.time_recorded', 'time_entry', id, matterId, { minutes: t.minutes, rate_cents: rate });
  return id;
}
export async function addExpense(q: Q, a: Actor, matterId: string, e: { incurredOn: string; amountCents: number; description: string }) {
  await lockBilling(q,matterId);
  await team(q, a, matterId);
  if (!DATE.test(e.incurredOn) || !Number.isSafeInteger(e.amountCents) || e.amountCents <= 0) throw new Invalid('Date and a positive amount in cents.');
  const id = randomUUID();
  await q.query(`insert into expenses(id, firm_id, matter_id, incurred_on, amount_cents, description, created_by) values ($1, app_firm(), $2, $3, $4, $5, $6)`, [id, matterId, e.incurredOn, e.amountCents, e.description.trim().slice(0, 1000), a.id]);
  await audit(q, a, 'billing.expense_added', 'expense', id, matterId, { amount_cents: e.amountCents });
  return id;
}

/** Finance explicitly accounts for tracked time already covered by an exact sent flat fee.
 * Keep the recorded rate/value and approved invoice unchanged; the DB guards and audits the
 * transition, including direct request-role SQL. No charge or payment-provider effect. */
export async function includeFlatFeeTime(q: Q, a: Actor, timeId: string, invoiceId: string, expectedHash: string, reason: string) {
  if (!has(a, 'owner', 'finance')) throw new Forbidden('Finance or an authorized owner accounts for included flat-fee time.');
  const note=reason.trim();
  if (note.length < 5 || note.length > 300) throw new Invalid('Give a 5–300 character flat-fee inclusion reason.');
  const [lookup]=await q.query(`select matter_id from time_entries where id=$1 and firm_id=app_firm() and can_bill_matter(matter_id)`,[timeId]);
  if (!lookup) throw new Forbidden('Time entry not available.');
  await lockBilling(q,lookup.matter_id);
  const m=await billMatter(q,lookup.matter_id);
  const [entry]=await q.query(`select * from time_entries where id=$1 and matter_id=$2 and firm_id=app_firm() for update`,[timeId,m.id]);
  if (!entry) throw new Forbidden('Time entry not available.');
  if (entry.status==='included_flat_fee' && entry.invoice_id===invoiceId && entry.included_invoice_hash===expectedHash && entry.included_reason===note)
    return { duplicate:true, invoiceId, timeId };
  if (entry.status!=='unbilled' || !entry.billable || entry.invoice_id) throw new Conflict('Only unbilled billable time can be included.');
  if (!['active','closing','reopened'].includes(m.stage)) throw new Conflict('Only open matters can account for flat-fee time.');
  const wf=await billingModel(q,m.id);
  if (!wf?.configured || wf.b?.type!=='flat') throw new Conflict('This matter does not use a published flat fee.');
  const [inv]=await q.query(`select * from invoices where id=$1 and matter_id=$2 and firm_id=app_firm() for update`,[invoiceId,m.id]);
  if (!inv) throw new Forbidden('Invoice not available on this matter.');
  if (inv.billing_type!=='flat' || !['sent','partially_paid','paid','paid_simulated'].includes(inv.status) || !inv.version_hash || inv.approved_hash!==inv.version_hash)
    throw new Conflict('Use an approved and sent flat-fee invoice.');
  if (expectedHash!==inv.version_hash || hashOf(inv,await lines(q,inv.id,inv.version))!==inv.version_hash)
    throw new Conflict('The reviewed invoice version changed.');
  const changed=await q.query(`update time_entries set status='included_flat_fee', invoice_id=$2, included_reason=$3, included_invoice_hash=$4
    where id=$1 and status='unbilled' returning id`,[timeId,invoiceId,note,expectedHash]);
  if (changed.length!==1) throw new Conflict('Time entry changed. Review the current record.');
  return { duplicate:false, invoiceId, timeId };
}

// ---------- invoices ----------
async function lines(q: Q, invoiceId: string, version: number) {
  return q.query(`select kind, ref_id, description, amount_cents::bigint amount_cents from invoice_lines where invoice_id = $1 and version = $2 order by kind, description, ref_id`, [invoiceId, version]);
}
const hashOf = (inv: any, ls: any[]) =>
  sha256(canonical({ invoice: inv.id, matter: inv.matter_id, version: inv.version, currency: inv.currency.trim(), lines: ls.map(l => [l.kind, l.ref_id, l.description, num(l.amount_cents)]) }));
async function writeVersion(q: Q, inv: any, version: number, ls: { kind: string; ref_id: string | null; description: string; amount_cents: number }[]) {
  for (const l of ls) await q.query(`insert into invoice_lines(id, firm_id, invoice_id, version, kind, ref_id, description, amount_cents) values (gen_random_uuid(), app_firm(), $1, $2, $3, $4, $5, $6)`, [inv.id, version, l.kind, l.ref_id, l.description, l.amount_cents]);
  const total = ls.reduce((s, l) => s + l.amount_cents, 0);
  if (total <= 0) throw new Invalid('An invoice needs a positive total.');
  const h = hashOf({ ...inv, version }, await lines(q, inv.id, version));
  await q.query(`update invoices set amount_cents = $2, version = $3, version_hash = $4 where id = $1`, [inv.id, total, version, h]);
  return { total, hash: h };
}
/** Draft from unbilled time and expenses (hourly), or a flat fee plus expenses. */
export async function draftInvoice(q: Q, a: Actor, matterId: string, o: { type?: 'flat' | 'hourly'; flatCents?: number; description?: string; expectedSnapshot?:string }) {
  const m = await billMatter(q, matterId);
  await lockBilling(q,matterId);
  const wf=await billingModel(q,matterId);
  // Configured specialty matters inherit the immutable published fee model. Legacy matters
  // retain explicit manual fee selection; an agent cannot invent a different model.
  if(wf?.configured&&(o.type&&o.type!==wf.b.type||o.flatCents!=null&&(wf.b.type!=='flat'||o.flatCents!==Number(wf.b.flat_cents))))throw new Conflict('This matter uses its published practice fee model. A differing fee requires an authorized engagement amendment.');
  o = { ...o, type: o.type ?? wf?.b?.type ?? 'hourly' };
  if (o.type === 'flat' && o.flatCents == null && wf?.b?.type === 'flat') o.flatCents = Number(wf.b.flat_cents);
  if(o.expectedSnapshot){const snap=await billingSnapshot(q,matterId);if(!snap||snap.type!=='hourly'||snap.open_draft||snap.snapshotHash!==o.expectedSnapshot)throw new Stale('The billable work or fee model changed. Review a fresh billing proposal.');}
  if (!has(a, 'finance', 'owner') && (await responsible(q, matterId)) !== a.id) throw new Forbidden('Finance, an owner or the responsible lawyer drafts invoices.');
  if (!['active', 'closing', 'reopened'].includes(m.stage)) throw new Conflict('Invoices are drafted on open matters.');
  const ls: { kind: string; ref_id: string | null; description: string; amount_cents: number }[] = [];
  if (o.type === 'flat') {
    if(wf?.configured&&(await q.query("select id from invoices where matter_id=$1 and billing_type='flat' and status<>'void' limit 1",[matterId])).length)throw new Conflict('A flat fee invoice already exists for this engagement. Review it rather than charging the fee twice.');
    if (!Number.isSafeInteger(o.flatCents) || (o.flatCents ?? 0) <= 0) throw new Invalid('Flat fee in whole cents.');
    ls.push({ kind: 'flat', ref_id: null, description: (o.description ?? 'Flat fee').slice(0, 200), amount_cents: o.flatCents! });
  } else {
    for (const t of await q.query(`select id, work_date::text d, minutes, description, amount_cents::bigint amount_cents from time_entries where matter_id = $1 and status = 'unbilled' and billable order by work_date`, [matterId]))
      ls.push({ kind: 'time', ref_id: t.id, description: `${t.d} · ${t.minutes} min · ${t.description}`.slice(0, 300), amount_cents: num(t.amount_cents) });
  }
  for (const e of await q.query(`select id, incurred_on::text d, description, amount_cents::bigint amount_cents from expenses where matter_id = $1 and status = 'unbilled' order by incurred_on`, [matterId]))
    ls.push({ kind: 'expense', ref_id: e.id, description: `${e.d} · ${e.description}`.slice(0, 300), amount_cents: num(e.amount_cents) });
  if (!ls.length) throw new Conflict('Nothing to bill.');
  const [{ n }] = await q.query(`select count(*)::int + 1 n from invoices`);
  const inv = { id: randomUUID(), matter_id: matterId, currency: 'USD' };
  const number = `INV-${String(n + 9000).padStart(4, '0')}-${inv.id.slice(0, 4).toUpperCase()}`;
  await q.query(`insert into invoices(id, firm_id, matter_id, number, amount_cents, currency, description, status, billing_type, created_by) values ($1, app_firm(), $2, $3, 1, 'USD', $4, 'draft', $5, $6)`,
    [inv.id, matterId, number, (o.description ?? (o.type === 'flat' ? 'Flat fee' : 'Legal services')).slice(0, 200), o.type, a.id]);
  const v = await writeVersion(q, inv, 1, ls);
  await q.query(`update time_entries set status = 'billed', invoice_id = $1 where id = any($2::uuid[])`, [inv.id, ls.filter(l => l.kind === 'time').map(l => l.ref_id)]);
  await q.query(`update expenses set status = 'billed', invoice_id = $1 where id = any($2::uuid[])`, [inv.id, ls.filter(l => l.kind === 'expense').map(l => l.ref_id)]);
  await audit(q, a, 'invoice.drafted', 'invoice', inv.id, matterId, { number, total_cents: v.total, hash: v.hash });
  return { id: inv.id, number, totalCents: v.total, hash: v.hash };
}
/** A new version (e.g. adjusted flat fee). Clears any approval; earlier versions stay. */
export async function reviseInvoice(q: Q, a: Actor, invoiceId: string, flatCents: number) {
  const [inv] = await q.query(`select * from invoices where id = $1 for update`, [invoiceId]);
  if (!inv) throw new Forbidden('Invoice not available.');
  if (!['draft', 'approved'].includes(inv.status)) throw new Conflict('Sent invoices are corrected with a credit note, not edited.');
  if (inv.billing_type !== 'flat') throw new Conflict('Hourly invoices are revised by voiding and redrafting.');
  const wf=await billingModel(q,inv.matter_id);if(wf?.configured&&flatCents!==Number(wf.b.flat_cents))throw new Conflict('The published fee cannot be changed on an invoice. Review the engagement terms.');
  const prev = await lines(q, invoiceId, inv.version);
  await q.query(`update invoices set status = 'draft', approved_by = null, approved_hash = null, approved_at = null where id = $1`, [invoiceId]);
  const ls = prev.map((l: any) => ({ kind: l.kind, ref_id: l.ref_id, description: l.description, amount_cents: l.kind === "flat" ? flatCents : num(l.amount_cents) }));
  const v = await writeVersion(q, inv, inv.version + 1, ls);
  await audit(q, a, 'invoice.revised', 'invoice', invoiceId, inv.matter_id, { version: inv.version + 1, hash: v.hash, approval_cleared: inv.status === 'approved' });
  return v;
}
export async function approveInvoice(q: Q, a: Actor, invoiceId: string, expectedHash: string) {
  const [inv] = await q.query(`select * from invoices where id = $1 for update`, [invoiceId]);
  if (!inv) throw new Forbidden('Invoice not available.');
  if (inv.status !== 'draft') throw new Conflict('Only drafts are approved.');
  if (inv.created_by === a.id) throw new Forbidden('The person who drafted the invoice cannot approve it.');
  if (!has(a, 'owner') && (await responsible(q, inv.matter_id)) !== a.id) throw new Forbidden('The responsible lawyer or an owner approves invoices.');
  // The matter's workflow version sets the threshold; otherwise the firm's approval policy (G29) does.
  const [wf] = await q.query(`select coalesce((select (t.definition->'approvals'->>'invoice_owner_over_cents')::bigint from matters x join workflow_templates t on t.id = x.workflow_template_id where x.id = $1),
      (select (f.value->>'invoice_owner_over_cents')::bigint from firm_policies f where f.key = 'approvals' order by f.version desc limit 1)) lim`, [inv.matter_id]);
  if (wf?.lim != null && num(inv.amount_cents) > num(wf.lim) && !has(a, 'owner')) throw new Forbidden(`The matter's workflow requires an owner to approve invoices over ${(num(wf.lim) / 100).toFixed(2)} USD.`);
  if (expectedHash !== inv.version_hash || hashOf(inv, await lines(q, invoiceId, inv.version)) !== inv.version_hash) throw new Stale('The invoice changed since you reviewed it.');
  await q.query(`update invoices set status = 'approved', approved_by = $2, approved_hash = $3, approved_at = now() where id = $1`, [invoiceId, a.id, inv.version_hash]);
  await audit(q, a, 'invoice.approved', 'invoice', invoiceId, inv.matter_id, { version: inv.version, hash: inv.version_hash });
}
/** Marks the approved version sent; returns the client email for the caller to deliver after commit. */
export async function sendInvoice(q: Q, a: Actor, invoiceId: string, dueOn: string): Promise<Message | null> {
  if (!has(a, 'finance', 'owner')) throw new Forbidden('Finance sends invoices.');
  const [inv] = await q.query(`select i.*, c.email, c.name client from invoices i join matters m on m.id = i.matter_id join clients c on c.id = m.client_id where i.id = $1 for update of i`, [invoiceId]);
  if (!inv) throw new Forbidden('Invoice not available.');
  if (inv.status !== 'approved') throw new Conflict('Approve the invoice first.');
  if (inv.approved_hash !== inv.version_hash || hashOf(inv, await lines(q, invoiceId, inv.version)) !== inv.approved_hash) throw new Stale('The approved version no longer matches; approve again.');
  if (!DATE.test(dueOn)) throw new Invalid('Due date YYYY-MM-DD.');
  await q.query(`update invoices set status = 'sent', sent_at = now(), due_on = $2 where id = $1`, [invoiceId, dueOn]);
  await syncMatter(q, invoiceId);
  await audit(q, a, 'invoice.sent', 'invoice', invoiceId, inv.matter_id, { due_on: dueOn, version: inv.version, has_email: !!inv.email });
  if (!inv.email) return null;
  // Point to the portal only when this client can actually see the invoice there (active grant with 'invoices').
  const [{ portal }] = await q.query(`select portal_shows_invoices($1) portal`, [inv.matter_id]);
  return { to: inv.email, kind: 'client_invoice', idempotencyKey: `invoice:${invoiceId}:v${inv.version}`, subject: `Invoice ${inv.number}`,
    text: `Invoice ${inv.number} for ${(num(inv.amount_cents) / 100).toFixed(2)} USD is ready. ` + (portal
      ? 'Sign in to your client portal to view and pay it.' : 'Your firm will send payment instructions.') + ' (Synthetic demo; mock email.)' };
}
export async function balance(q: Q, invoiceId: string) {
  const [r] = await q.query(`select i.amount_cents::bigint total,
      coalesce((select sum(amount_cents) from credit_notes c where c.invoice_id = i.id and c.status = 'approved'), 0)::bigint credits,
      coalesce((select sum(amount_cents) from payments p where p.invoice_id = i.id and p.kind = 'payment' and p.status in ('verified','simulated')), 0)::bigint paid,
      coalesce((select sum(amount_cents) from payments p where p.invoice_id = i.id and p.kind = 'refund' and p.status in ('verified','simulated')), 0)::bigint refunded,
      exists (select 1 from payments p where p.invoice_id = i.id and p.status = 'simulated') simulated
    from invoices i where i.id = $1`, [invoiceId]);
  const due = num(r.total) - num(r.credits) - num(r.paid) + num(r.refunded);
  return { totalCents: num(r.total), creditsCents: num(r.credits), paidCents: num(r.paid), refundedCents: num(r.refunded), dueCents: due, simulated: r.simulated as boolean };
}
async function settleStatus(q: Q, invoiceId: string) {
  const b = await balance(q, invoiceId);
  const [inv] = await q.query(`select status from invoices where id = $1`, [invoiceId]);
  if (inv.status === 'disputed' || inv.status === 'void') return b;
  const s = b.paidCents > 0 && b.refundedCents >= b.paidCents ? 'refunded' : b.dueCents <= 0 ? (b.simulated ? 'paid_simulated' : 'paid') : b.paidCents > 0 || b.creditsCents > 0 ? 'partially_paid' : 'sent';
  await q.query(`update invoices set status = $2 where id = $1`, [invoiceId, s]);
  await syncMatter(q, invoiceId);
  return b;
}
/** Matter billing_state summarises its invoices and payments (read model for lists and closeout). */
export async function syncMatter(q: Q, invoiceId: string) {
  await q.query(`update matters m set billing_state = case
      when exists (select 1 from invoices i where i.matter_id = m.id and i.status = 'disputed') then 'disputed'
      when exists (select 1 from payments p join invoices i on i.id = p.invoice_id where i.matter_id = m.id and p.status = 'reported') then 'payment_pending_verification'
      when exists (select 1 from invoices i where i.matter_id = m.id and i.status in ('approved','sent','partially_paid')) then 'invoiced'
      when exists (select 1 from invoices i where i.matter_id = m.id and i.status = 'paid_simulated') then 'paid_simulated'
      when exists (select 1 from invoices i where i.matter_id = m.id and i.status = 'paid') then 'paid'
      when exists (select 1 from invoices i where i.matter_id = m.id and i.status = 'refunded') then 'refunded'
      else m.billing_state end
    where m.id = (select matter_id from invoices where id = $1)`, [invoiceId]);
}

// ---------- credits ----------
export async function requestCredit(q: Q, a: Actor, invoiceId: string, amountCents: number, reason: string) {
  if (!has(a, 'finance', 'owner', 'lawyer')) throw new Forbidden('Not permitted.');
  const b = await balance(q, invoiceId);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > b.dueCents) throw new Invalid('Credit must be positive and no more than the balance due.');
  if (reason.trim().length < 5) throw new Invalid('Give the reason.');
  const id = randomUUID();
  await q.query(`insert into credit_notes(id, firm_id, invoice_id, amount_cents, reason, requested_by) values ($1, app_firm(), $2, $3, $4, $5)`, [id, invoiceId, amountCents, reason.trim(), a.id]);
  return id;
}
export async function approveCredit(q: Q, a: Actor, creditId: string) {
  if (!has(a, 'finance', 'owner')) throw new Forbidden('Finance or an owner approves credits.');
  const [c] = await q.query(`select * from credit_notes where id = $1 for update`, [creditId]);
  if (!c || c.status !== 'requested') throw new Conflict('Credit is not awaiting approval.');
  if (c.requested_by === a.id) throw new Forbidden('The requester cannot approve their own credit.');
  await q.query(`update credit_notes set status = 'approved', approved_by = $2 where id = $1`, [creditId, a.id]);
  await settleStatus(q, c.invoice_id);
  await audit(q, a, 'invoice.credit_approved', 'invoice', c.invoice_id, null, { amount_cents: num(c.amount_cents) });
}

// ---------- payments ----------
export async function createIntent(q: Q, a: Actor | null, invoiceId: string, amountCents: number, idempotencyKey: string, provider: PaymentProvider = paymentProvider()) {
  const [inv] = await q.query(`select id, status, currency from invoices where id = $1`, [invoiceId]);
  if (!inv) throw new Forbidden('Invoice not available.');
  if (!['sent', 'partially_paid'].includes(inv.status)) throw new Conflict('Only sent invoices take payments.');
  const b = await balance(q, invoiceId);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > b.dueCents) throw new Invalid('Pay a positive amount up to the balance due.');
  const [prior] = await q.query(`select * from payment_intents where idempotency_key = $1`, [idempotencyKey]);
  if (prior) { if (num(prior.amount_cents) !== amountCents || prior.invoice_id !== invoiceId) throw new Conflict('Idempotency key reused for a different payment.'); return { id: prior.id, providerRef: prior.provider_ref, checkoutUrl: `/app/billing/mock-checkout?ref=${prior.provider_ref}`, duplicate: true }; }
  const r = await provider.createIntent({ amountCents, currency: inv.currency.trim(), idempotencyKey, returnUrl: '/portal' });
  const id = randomUUID();
  await q.query(`insert into payment_intents(id, firm_id, invoice_id, amount_cents, currency, provider, mode, provider_ref, idempotency_key, created_by) values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, invoiceId, amountCents, inv.currency.trim(), provider.name, provider.mode, r.providerRef, idempotencyKey, a?.id ?? null]);
  await q.query(`insert into provider_calls(id, firm_id, provider, mode, operation, idempotency_key, request, response, outcome) values (gen_random_uuid(), app_firm(), $1, $2, 'create_intent', $3, $4, $5, 'ok')`,
    [provider.name, provider.mode, idempotencyKey, JSON.stringify({ invoice: invoiceId, amount_cents: amountCents }), JSON.stringify(r)]);
  return { id, providerRef: r.providerRef, checkoutUrl: r.checkoutUrl, duplicate: false };
}

/** Webhook entry: signature, then the inbox (one row per provider event), then one effect. */
export async function handleWebhook(db: Db, rawBody: string, signature: string | undefined, provider: PaymentProvider = paymentProvider(), now?: number) {
  const e: ProviderEvent = provider.verify(rawBody, signature, now);
  const ins = await db.admin.query(`insert into provider_events(provider, event_id, type, payload) values ($1, $2, $3, $4) on conflict do nothing returning event_id`, [provider.name, e.id, e.type, rawBody]);
  if (!ins.length) return { duplicate: true, eventId: e.id };
  const firmId = await firmOf(db, e);
  if (!firmId) { await db.admin.query(`update provider_events set processed_at = now(), result = $3 where provider = $1 and event_id = $2`, [provider.name, e.id, JSON.stringify({ ignored: 'unknown reference' })]); return { duplicate: false, ignored: true, eventId: e.id }; }
  const result = await db.tx({ firmId, system: true }, q => applyEvent(q, provider, e));
  await db.admin.query(`update provider_events set firm_id = $3, processed_at = now(), result = $4 where provider = $1 and event_id = $2`, [provider.name, e.id, firmId, JSON.stringify(result)]);
  return { duplicate: false, eventId: e.id, result };
}
async function firmOf(db: Db, e: ProviderEvent): Promise<string | null> {
  const d = e.data;
  const [r] = d.intent_ref ? await db.admin.query(`select firm_id from payment_intents where provider_ref = $1`, [d.intent_ref])
    : d.refund_ref ? await db.admin.query(`select firm_id from refund_requests where provider_ref = $1`, [d.refund_ref])
    : d.payment_ref ? await db.admin.query(`select firm_id from payments where external_ref = $1`, [d.payment_ref])
    : d.dispute_ref ? await db.admin.query(`select firm_id from disputes where provider_ref = $1`, [d.dispute_ref])
    : d.payout_ref && d.payment_refs?.length ? await db.admin.query(`select firm_id from payments where external_ref = $1`, [d.payment_refs[0]]) : [];
  return r?.firm_id ?? null;
}
async function applyEvent(q: Q, provider: PaymentProvider, e: ProviderEvent) {
  const d = e.data;
  if (e.type === 'payment.succeeded' || e.type === 'payment.failed') {
    const [pi] = await q.query(`select * from payment_intents where provider_ref = $1 for update`, [d.intent_ref]);
    if (e.type === 'payment.failed') { await q.query(`update payment_intents set status = 'failed' where id = $1`, [pi.id]); return { intent: 'failed' }; }
    // The same payment re-sent under a new event id: recognised, one effect, acknowledged (no endless provider retries).
    const [dup] = await q.query(`select id from payments where provider = $1 and external_ref = $2`, [provider.name, d.payment_ref]);
    if (dup) {
      await audit(q, null, 'payment.duplicate_event', 'payment', dup.id, null, { event: e.id }, 'payments-webhook');
      return { payment: dup.id, status: 'duplicate' };
    }
    const ok = num(d.amount_cents) === num(pi.amount_cents) && String(d.currency).toUpperCase() === pi.currency.trim();
    const id = randomUUID();
    await q.query(`insert into payments(id, firm_id, invoice_id, provider, mode, external_ref, amount_cents, currency, status, kind, method, intent_id, provider_event, reject_reason)
      values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, 'payment', $9, $10, $11, $12)`,
      [id, pi.invoice_id, provider.name, pi.mode, d.payment_ref, num(d.amount_cents), String(d.currency).toUpperCase(), ok ? 'reported' : 'rejected', d.method === 'ach' ? 'ach' : 'card', pi.id, e.id, ok ? null : 'amount or currency differs from the payment intent']);
    await q.query(`update payment_intents set status = 'succeeded' where id = $1`, [pi.id]);
    await syncMatter(q, pi.invoice_id);
    await audit(q, null, ok ? 'payment.reported' : 'payment.rejected', 'payment', id, null, { event: e.id, amount_cents: num(d.amount_cents) }, 'payments-webhook');
    return { payment: id, status: ok ? 'reported' : 'rejected' };
  }
  if (e.type === 'refund.succeeded') {
    const [rr] = await q.query(`select r.*, p.invoice_id, p.currency, p.mode from refund_requests r join payments p on p.id = r.payment_id where r.provider_ref = $1 for update of r`, [d.refund_ref]);
    if (num(d.amount_cents) !== num(rr.amount_cents)) return { refund: 'amount mismatch: held for review' };
    const id = randomUUID();
    await q.query(`insert into payments(id, firm_id, invoice_id, provider, mode, external_ref, amount_cents, currency, status, kind, provider_event) values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, 'refund', $9)`,
      [id, rr.invoice_id, provider.name, rr.mode, d.refund_ref, num(rr.amount_cents), rr.currency, rr.mode === 'mock' ? 'simulated' : 'verified', e.id]);
    await q.query(`update refund_requests set status = 'completed' where id = $1`, [rr.id]);
    await settleStatus(q, rr.invoice_id);
    return { refund: id };
  }
  if (e.type === 'dispute.opened') {
    const [p] = await q.query(`select id, invoice_id from payments where external_ref = $1`, [d.payment_ref]);
    await q.query(`insert into disputes(id, firm_id, payment_id, amount_cents, provider_ref) values (gen_random_uuid(), app_firm(), $1, $2, $3) on conflict (provider_ref) do nothing`, [p.id, num(d.amount_cents), d.dispute_ref]);
    await q.query(`update invoices set status = 'disputed' where id = $1`, [p.invoice_id]);
    await syncMatter(q, p.invoice_id);
    for (const f of await q.query(`select r.person_id from role_grants r where r.role = 'finance' and r.revoked_at is null`))
      await q.query(`insert into notifications(id, firm_id, recipient_id, urgent, body) values (gen_random_uuid(), app_firm(), $1, true, 'A payment dispute was opened. Review it in billing.')`, [f.person_id]);
    return { dispute: d.dispute_ref };
  }
  if (e.type === 'dispute.closed') {
    const [dp] = await q.query(`update disputes set status = $2, resolved_at = now() where provider_ref = $1 returning payment_id`, [d.dispute_ref, d.outcome === 'won' ? 'won' : 'lost']);
    const [p] = await q.query(`select invoice_id from payments where id = $1`, [dp.payment_id]);
    if (d.outcome === 'lost') await q.query(`update payments set status = 'rejected', reject_reason = 'dispute lost' where id = $1`, [dp.payment_id]);
    await q.query(`update invoices set status = 'sent' where id = $1`, [p.invoice_id]);
    await settleStatus(q, p.invoice_id);
    return { dispute: d.outcome };
  }
  if (e.type === 'payout.paid') return reconcileSettlement(q, provider.name, d as any);
  return { ignored: e.type };
}

/** Finance verifies a reported payment against the invoice and the signed provider event. Mock is never "verified". */
export async function verifyPayment(q: Q, a: Actor, paymentId: string) {
  if (!has(a, 'finance', 'owner')) throw new Forbidden('Finance verifies payments.');
  const [p] = await q.query(`select p.*, pi.amount_cents intent_amount, pi.invoice_id intent_invoice from payments p left join payment_intents pi on pi.id = p.intent_id where p.id = $1 for update of p`, [paymentId]);
  if (!p) throw new Forbidden('Payment not available.');
  if (p.status !== 'reported') throw new Conflict(`Payment is ${p.status}.`);
  if (!p.provider_event || p.intent_invoice !== p.invoice_id || num(p.intent_amount) !== num(p.amount_cents)) throw new Conflict('Payment does not match its intent and invoice.');
  await q.query(`update payments set status = $2, verified_by = $3, verified_at = now() where id = $1`, [paymentId, p.mode === 'mock' ? 'simulated' : 'verified', a.id]);
  const b = await settleStatus(q, p.invoice_id);
  await audit(q, a, p.mode === 'mock' ? 'payment.simulated' : 'payment.verified', 'payment', paymentId, null, { amount_cents: num(p.amount_cents), due_after: b.dueCents });
  return b;
}

// ---------- refunds ----------
export async function requestRefund(q: Q, a: Actor, paymentId: string, amountCents: number, reason: string) {
  if (!has(a, 'finance', 'owner')) throw new Forbidden('Finance requests refunds.');
  const [p] = await q.query(`select * from payments where id = $1 and kind = 'payment'`, [paymentId]);
  if (!p || !['verified', 'simulated'].includes(p.status)) throw new Conflict('Only settled payments are refunded.');
  const [{ s }] = await q.query(`select coalesce(sum(amount_cents), 0)::bigint s from refund_requests where payment_id = $1 and status <> 'rejected'`, [paymentId]);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || num(s) + amountCents > num(p.amount_cents)) throw new Invalid('Refund up to the unrefunded payment amount.');
  if (reason.trim().length < 5) throw new Invalid('Give the reason.');
  const id = randomUUID();
  await q.query(`insert into refund_requests(id, firm_id, payment_id, amount_cents, reason, requested_by) values ($1, app_firm(), $2, $3, $4, $5)`, [id, paymentId, amountCents, reason.trim(), a.id]);
  await audit(q, a, 'refund.requested', 'payment', paymentId, null, { amount_cents: amountCents });
  return id;
}
/** A different person approves; the provider call is idempotent by refund id; completion arrives by webhook. */
export async function approveRefund(q: Q, a: Actor, refundId: string, provider: PaymentProvider = paymentProvider()) {
  if (!has(a, 'finance', 'owner')) throw new Forbidden('Finance or an owner approves refunds.');
  const [r] = await q.query(`select r.*, p.external_ref from refund_requests r join payments p on p.id = r.payment_id where r.id = $1 for update of r`, [refundId]);
  if (!r || r.status !== 'requested') throw new Conflict('Refund is not awaiting approval.');
  if (r.requested_by === a.id) throw new Forbidden('The requester cannot approve their own refund.');
  const res = await provider.refund({ paymentRef: r.external_ref, amountCents: num(r.amount_cents), idempotencyKey: `refund:${refundId}` });
  await q.query(`update refund_requests set status = 'submitted', approved_by = $2, provider_ref = $3 where id = $1`, [refundId, a.id, res.providerRef]);
  await audit(q, a, 'refund.submitted', 'payment', r.payment_id, null, { provider_ref: res.providerRef, mode: provider.mode });
  return res.providerRef;
}

// ---------- receivables, settlements ----------
export async function receivables(q: Q, a: Actor) {
  if (!has(a, 'finance', 'owner')) throw new Forbidden('Finance and owners see receivables.');
  const rows = await q.query(`select i.id, i.number, m.number matter, i.due_on::text due_on, (current_date - i.due_on) days_overdue from invoices i join matters m on m.id = i.matter_id where i.status in ('sent','partially_paid','disputed') order by i.due_on`);
  const out = [];
  for (const r of rows) out.push({ ...r, dueCents: (await balance(q, r.id)).dueCents, bucket: r.days_overdue == null || r.days_overdue <= 0 ? 'current' : r.days_overdue <= 30 ? '1-30' : r.days_overdue <= 60 ? '31-60' : r.days_overdue <= 90 ? '61-90' : '90+' });
  const totals: Record<string, number> = {};
  for (const r of out) totals[r.bucket] = (totals[r.bucket] ?? 0) + r.dueCents;
  return { invoices: out, totals };
}
/** Payout = sum of the listed settled payments − refunds − fees; anything else is an exception. */
async function reconcileSettlement(q: Q, provider: string, d: { payout_ref: string; paid_on: string; amount_cents: number; fees_cents: number; payment_refs: string[] }) {
  const ps = await q.query(`select external_ref, kind, status, amount_cents::bigint amount_cents from payments where external_ref = any($1::text[])`, [d.payment_refs]);
  const missing = d.payment_refs.filter(r => !ps.some(p => p.external_ref === r));
  const unsettled = ps.filter(p => !['verified', 'simulated'].includes(p.status)).map(p => p.external_ref);
  const net = ps.reduce((s, p) => s + (p.kind === 'refund' ? -1 : 1) * num(p.amount_cents), 0) - num(d.fees_cents);
  const exceptions = { missing, unsettled, difference_cents: num(d.amount_cents) - net };
  const status = !missing.length && !unsettled.length && exceptions.difference_cents === 0 ? 'matched' : 'exceptions';
  await q.query(`insert into settlements(id, firm_id, provider, payout_ref, paid_on, amount_cents, fees_cents, payment_refs, status, detail) values (gen_random_uuid(), app_firm(), $1, $2, $3, $4, $5, $6, $7, $8) on conflict (payout_ref) do nothing`,
    [provider, d.payout_ref, d.paid_on, num(d.amount_cents), num(d.fees_cents), d.payment_refs, status, JSON.stringify(exceptions)]);
  return { settlement: d.payout_ref, status, ...exceptions };
}

// ---------- trust → operating ----------
/** Proposes an earned-fee transfer from the client's trust ledger for this invoice; trust approval and posting follow the trust rules. */
export async function payFromTrust(q: Q, a: Actor, invoiceId: string, bankAccountId: string, amountCents: number) {
  const [inv] = await q.query(`select id, matter_id, status from invoices where id = $1`, [invoiceId]);
  if (!inv || !['sent', 'partially_paid'].includes(inv.status)) throw new Conflict('Only sent invoices are paid from trust.');
  if ((await balance(q, invoiceId)).dueCents < amountCents) throw new Invalid('Transfer no more than the balance due.');
  return T.propose(q, { person: a }, { bankAccountId, kind: 'earned_fee_transfer', matterId: inv.matter_id, amountCents, effectiveOn: new Date().toISOString().slice(0, 10), memo: `Earned fee for ${invoiceId}`, invoiceId, idempotencyKey: `trust-pay:${invoiceId}:${amountCents}` });
}
/** Called after a posted earned-fee transfer: records the operating-side payment once. */
export async function recordTrustPayment(q: Q, entryId: string) {
  const [e] = await q.query(`select e.id, t.invoice_id, t.amount_cents, t.currency, b.funds_mode from trust_journal_entries e join trust_transactions t on t.id = e.transaction_id
    join trust_bank_accounts b on b.id = e.bank_account_id where e.id = $1 and e.kind = 'earned_fee_transfer'`, [entryId]);
  if (!e?.invoice_id) return null;
  const r = await q.query(`insert into payments(id, firm_id, invoice_id, provider, mode, external_ref, amount_cents, currency, status, kind, method) values (gen_random_uuid(), app_firm(), $1, 'trust-ledger', 'mock', $2, $3, $4, $5, 'payment', 'trust')
    on conflict (provider, external_ref) do nothing returning id`, [e.invoice_id, 'entry:' + e.id, num(e.amount_cents), e.currency.trim(), e.funds_mode === 'synthetic' ? 'simulated' : 'verified']);
  if (r.length) await settleStatus(q, e.invoice_id);
  return r[0]?.id ?? null;
}

// ---------- workspace read model ----------
export async function billingState(q: Q, a: Actor) {
  const finance = has(a, 'finance', 'owner');
  const invoices = await q.query(`select i.id, i.number, i.status, i.version, i.version_hash, i.billing_type, i.amount_cents::bigint amount_cents, i.created_by, i.due_on::text due_on,
      m.id matter_id, m.number matter, (select person_id from matter_assignments x where x.matter_id = m.id and x.kind = 'responsible' and x.ended_at is null) responsible
    from invoices i join matters m on m.id = i.matter_id order by i.created_at desc limit 100`);
  for (const i of invoices) Object.assign(i, { due: (await balance(q, i.id)).dueCents });
  return {
    finance,
    invoices,
    matters: await q.query(`select m.id,m.number,m.title,w.definition->'billing' billing,w.definition ? 'practice' configured from matters m left join workflow_templates w on w.id=m.workflow_template_id and w.firm_id=m.firm_id where m.stage in ('active','closing','reopened') order by m.number`),
    unbilled: await q.query(`select t.id, m.id matter_id, m.number, t.work_date::text d, t.minutes, t.billable, t.amount_cents::bigint amount_cents, p.display_name who,
      (w.definition ? 'practice' and w.definition->'billing'->>'type'='flat') configured_flat,
      i.id flat_invoice_id, i.number flat_invoice_number, i.version flat_invoice_version, i.version_hash flat_invoice_hash
      from time_entries t join matters m on m.id=t.matter_id and m.firm_id=t.firm_id join persons p on p.id=t.person_id
      left join workflow_templates w on w.id=m.workflow_template_id and w.firm_id=m.firm_id
      left join lateral (select id,number,version,version_hash from invoices i
        where i.matter_id=m.id and i.firm_id=m.firm_id and billing_type='flat'
          and status in ('sent','partially_paid','paid','paid_simulated') and version_hash is not null and approved_hash=version_hash
        order by created_at desc,id limit 1) i on w.definition ? 'practice' and w.definition->'billing'->>'type'='flat'
      where t.status='unbilled' order by t.work_date desc,t.id limit 50`),
    included: await q.query(`select m.number,t.work_date::text d,t.minutes,t.amount_cents::bigint amount_cents,p.display_name who,
      i.number invoice,t.included_invoice_version version,t.included_reason reason
      from time_entries t join matters m on m.id=t.matter_id and m.firm_id=t.firm_id
      join persons p on p.id=t.person_id join invoices i on i.id=t.invoice_id and i.matter_id=t.matter_id and i.firm_id=t.firm_id
      where t.status='included_flat_fee' order by t.included_at desc,t.id limit 50`),
    toVerify: finance ? await q.query(`select p.id, p.amount_cents::bigint amount_cents, p.mode, p.external_ref, p.method, i.number from payments p join invoices i on i.id = p.invoice_id where p.status = 'reported' order by p.created_at`) : [],
    settled: finance ? await q.query(`select p.id, p.amount_cents::bigint amount_cents, p.mode, p.status, i.number from payments p join invoices i on i.id = p.invoice_id where p.kind = 'payment' and p.status in ('verified','simulated') order by p.created_at desc limit 30`) : [],
    credits: await q.query(`select c.id, c.amount_cents::bigint amount_cents, c.reason, c.requested_by, i.number from credit_notes c join invoices i on i.id = c.invoice_id where c.status = 'requested'`),
    refunds: finance ? await q.query(`select r.id, r.amount_cents::bigint amount_cents, r.reason, r.requested_by, r.status, i.number from refund_requests r join payments p on p.id = r.payment_id join invoices i on i.id = p.invoice_id where r.status in ('requested','submitted')`) : [],
    disputes: finance ? await q.query(`select d.provider_ref, d.status, d.amount_cents::bigint amount_cents, i.number from disputes d join payments p on p.id = d.payment_id join invoices i on i.id = p.invoice_id order by d.opened_at desc limit 20`) : [],
    settlements: finance ? await q.query(`select payout_ref, paid_on::text paid_on, amount_cents::bigint amount_cents, fees_cents::bigint fees_cents, status, detail from settlements order by paid_on desc limit 20`) : [],
    receivables: finance ? await receivables(q, a) : null,
    rates: finance ? await q.query(`select r.rate_cents::bigint rate_cents, r.effective_from::text effective_from, p.display_name who, m.number matter from billing_rates r left join persons p on p.id = r.person_id left join matters m on m.id = r.matter_id order by r.effective_from desc limit 30`) : [],
    people: finance ? await q.query(`select p.id, p.display_name from persons p join memberships ms on ms.person_id = p.id and ms.status = 'active' order by p.display_name`) : [],
  };
}
export async function intentByRef(q: Q, ref: string) {
  const [r] = await q.query(`select pi.*, i.number from payment_intents pi join invoices i on i.id = pi.invoice_id where pi.provider_ref = $1`, [ref]);
  return r ?? null;
}
