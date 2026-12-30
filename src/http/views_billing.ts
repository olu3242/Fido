// B06 billing workspace: time and expenses, invoice drafting/approval/sending, payments to verify,
// credits, refunds, disputes, receivables, settlements, rates. Every action is re-checked server-side.
import { html, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';

const usd = (c: number | string) => (Number(c) < 0 ? '−' : '') + '$' + (Math.abs(Number(c)) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html | string, button: string, cls = 'inl') => html`<form method="post" action="${action}" class="${cls}">${k(csrf)}${body}<button class="btn">${button}</button></form>`;
const STATUS: Record<string, string> = { draft: 'Draft', approved: 'Approved', sent: 'Sent', partially_paid: 'Partially paid', paid: 'Paid (provider confirmed)', paid_simulated: 'Paid (simulated, mock provider)', void: 'Void', refunded: 'Refunded', disputed: 'Disputed' };
const today = () => new Date().toISOString().slice(0, 10);

export function billingView(s: any, me: { id: string; roles: string[] }, csrf: string, msg?: string | null, err?: string | null): Html {
  const status = html`${msg ? html`<p class="okmsg" role="status">${msg}</p>` : ''}${err ? html`<p class="err" role="alert">${err}</p>` : ''}`;
  const head = html`<header class="ph"><h1>Billing</h1><p class="hint">Operating-account billing. Client trust funds stay in the trust ledger and reach operating only through an approved earned-fee transfer. Payments run on the <b>mock provider</b>: nothing here is real money or provider confirmation.</p></header>${status}`;
  const matterOpts = s.matters.map((m: any) => html`<option value="${m.id}">${m.number} · ${m.title}${m.configured?' · '+(m.billing?.type==='flat'?'Flat fee':'Hourly'):''}</option>`);
  const work = html`<section class="card" id="time"><h2>Time and expenses</h2>
    ${f('/app/billing/time', csrf, html`<label>Matter <select name="matter" required>${matterOpts}</select></label><label>Date <input type="date" name="date" required value="${today()}"></label>
      <label>Minutes <input type="number" name="minutes" min="1" max="1440" required></label><label>Description <input name="description" required minlength="3" maxlength="1000"></label>
      <label><input type="checkbox" name="nonbillable" value="1"> Non-billable</label>`, 'Record time', 'stack')}
    ${f('/app/billing/expense', csrf, html`<label>Matter <select name="matter" required>${matterOpts}</select></label><label>Date <input type="date" name="date" required value="${today()}"></label>
      <label>Amount (USD) <input name="amount" required inputmode="decimal" pattern="[0-9]+(\\.[0-9]{1,2})?"></label><label>Description <input name="description" required minlength="3" maxlength="1000"></label>`, 'Add expense', 'stack')}
    ${s.unbilled.length ? html`<h3>Unbilled time</h3><p class="hint">Tracked value is not an additional client charge on fixed-fee matters. Finance or an authorized owner can record inclusion against the reviewed, sent flat-fee invoice.</p><div class="scroll"><table class="tbl rt"><thead><tr><th>Matter</th><th>Date</th><th>Who</th><th class="num">Minutes</th><th class="num">Tracked value</th><th>Disposition</th></tr></thead><tbody>
      ${s.unbilled.map((t: any) => html`<tr><td data-label="Matter">${t.number}</td><td data-label="Date">${t.d}</td><td data-label="Who">${t.who}</td><td data-label="Minutes" class="num">${t.minutes}</td><td data-label="Tracked value" class="num">${usd(t.amount_cents)}</td><td data-label="Disposition">${!t.billable ? 'Non-billable · no client charge' : t.configured_flat ? (s.finance && t.flat_invoice_id ? f('/app/billing/time/include-flat',csrf,html`<input type="hidden" name="time" value="${t.id}"><input type="hidden" name="invoice" value="${t.flat_invoice_id}"><input type="hidden" name="hash" value="${t.flat_invoice_hash}"><small>${t.flat_invoice_number} v${t.flat_invoice_version} · no additional charge</small><label>Inclusion reason <input name="reason" required minlength="5" maxlength="300"></label>`,'Include in flat fee','stack') : html`<small>Flat-fee reconciliation by finance or owner after the invoice is sent.</small>`) : 'Hourly or legacy billing'}</td></tr>`)}</tbody></table></div>` : html`<p class="empty">No unbilled time you can see.</p>`}
    ${s.included?.length ? html`<h3>Time included in flat fees</h3><p class="hint">Recorded time and historical value are retained; inclusion does not alter the invoice or charge the client again.</p><div class="scroll"><table class="tbl rt"><thead><tr><th>Matter</th><th>Date</th><th>Who</th><th>Minutes</th><th>Tracked value</th><th>Invoice</th><th>Reason</th></tr></thead><tbody>${s.included.map((t:any)=>html`<tr><td data-label="Matter">${t.number}</td><td data-label="Date">${t.d}</td><td data-label="Who">${t.who}</td><td data-label="Minutes">${t.minutes}</td><td data-label="Tracked value">${usd(t.amount_cents)}</td><td data-label="Invoice">${t.invoice} v${t.version}</td><td data-label="Reason">${t.reason}</td></tr>`)}</tbody></table></div>` : ''}
  </section>`;
  const draft = html`<section class="card"><h2>Draft an invoice</h2>
    ${f('/app/billing/draft', csrf, html`<label>Matter <select name="matter" required>${matterOpts}</select></label>
      <fieldset><legend>Billing</legend><label><input type="radio" name="type" value="workflow" checked> Use published workflow fee model</label><label><input type="radio" name="type" value="hourly"> Hourly (legacy or matching published fee model)</label><label><input type="radio" name="type" value="flat"> Flat fee (plus unbilled expenses)</label></fieldset>
      <label>Flat fee (USD, legacy only; published amounts are fixed) <input name="flat" inputmode="decimal" pattern="[0-9]+(\\.[0-9]{1,2})?"></label><label>Description <input name="description" maxlength="200"></label>`, 'Create draft', 'stack')}
    <p class="hint">For configured matters, the published fee model and amount are enforced. The responsible lawyer or an owner approves the exact version; the person who drafted cannot approve it.</p></section>`;
  const actions = (i: any) => {
    const out: Html[] = [];
    if (i.status === 'draft' && i.created_by !== me.id && (i.responsible === me.id || me.roles.includes('owner')))
      out.push(f('/app/billing/invoice/approve', csrf, html`<input type="hidden" name="invoice" value="${i.id}"><input type="hidden" name="hash" value="${i.version_hash}">`, `Approve v${i.version}`));
    if ((i.status === 'draft' || i.status === 'approved') && i.billing_type === 'flat')
      out.push(f('/app/billing/invoice/revise', csrf, html`<input type="hidden" name="invoice" value="${i.id}"><label>New flat fee <input name="flat" required size="8" inputmode="decimal"></label>`, 'New version'));
    if (i.status === 'approved' && s.finance) out.push(f('/app/billing/invoice/send', csrf, html`<input type="hidden" name="invoice" value="${i.id}"><label>Due <input type="date" name="due" required></label>`, 'Send (mock email)'));
    if (['sent', 'partially_paid'].includes(i.status) && s.finance) {
      out.push(f('/app/billing/intent', csrf, html`<input type="hidden" name="invoice" value="${i.id}"><label>Amount <input name="amount" required size="8" inputmode="decimal" value="${(i.due / 100).toFixed(2)}"></label>`, 'Payment link (mock)'));
    }
    if (['sent', 'partially_paid'].includes(i.status))
      out.push(f('/app/billing/credit', csrf, html`<input type="hidden" name="invoice" value="${i.id}"><label>Credit <input name="amount" required size="8" inputmode="decimal"></label><label>Reason <input name="reason" required minlength="5"></label>`, 'Request credit'));
    return out;
  };
  const invoices = html`<section class="card"><h2>Invoices</h2>${s.invoices.length ? html`<div class="scroll"><table class="tbl rt"><thead><tr><th>Invoice</th><th>Matter</th><th>Status</th><th class="num">Total</th><th class="num">Due</th><th>Actions</th></tr></thead><tbody>
    ${s.invoices.map((i: any) => html`<tr><td data-label="Invoice">${i.number}<small>v${i.version} · ${i.billing_type}${i.due_on ? ` · due ${i.due_on}` : ''}</small></td><td data-label="Matter"><a href="/app/matters/${i.matter_id}#billing">${i.matter}</a></td>
      <td data-label="Status">${STATUS[i.status] ?? i.status}</td><td data-label="Total" class="num">${usd(i.amount_cents)}</td><td data-label="Due" class="num">${usd(i.due)}</td><td data-label="Actions">${actions(i)}</td></tr>`)}</tbody></table></div>` : html`<p class="empty">No invoices you can see.</p>`}</section>`;
  if (!s.finance) return html`${head}${work}${draft}${invoices}${credits(s, me, csrf)}`;

  const verify = html`<section class="card"><h2>Payments to verify</h2>${s.toVerify.length ? html`<ul class="list">${s.toVerify.map((p: any) => html`<li>${p.number} · ${usd(p.amount_cents)} · ${p.method}
      <small>Reported by the payments provider (${p.mode}) · ref ${p.external_ref} · not verified${p.mode === 'mock' ? ' · verifying a mock payment records it as simulated' : ''}</small>
      ${f('/app/billing/payment/verify', csrf, html`<input type="hidden" name="payment" value="${p.id}">`, 'Verify against invoice')}</li>`)}</ul>` : html`<p class="empty">Nothing to verify.</p>`}</section>`;
  const r = s.receivables;
  const buckets = ['current', '1-30', '31-60', '61-90', '90+'];
  const bucketLabel = (b: string) => b === 'current' ? 'Current' : b + ' days';
  const ar = html`<section class="card"><h2>Receivables</h2><table class="tbl rt"><thead><tr>${buckets.map(b => html`<th class="num">${bucketLabel(b)}</th>`)}</tr></thead>
    <tbody><tr>${buckets.map(b => html`<td class="num" data-label="${bucketLabel(b)}">${usd(r.totals[b] ?? 0)}</td>`)}</tr></tbody></table></section>`;
  const settled = html`<section class="card"><h2>Refunds</h2>${s.settled.length ? html`<ul class="list">${s.settled.map((p: any) => html`<li>${p.number} · ${usd(p.amount_cents)} · ${p.status}
      ${f('/app/billing/refund', csrf, html`<input type="hidden" name="payment" value="${p.id}"><label>Refund <input name="amount" required size="8" inputmode="decimal"></label><label>Reason <input name="reason" required minlength="5"></label>`, 'Request refund')}</li>`)}</ul>` : html`<p class="empty">No settled payments.</p>`}
    ${s.refunds.length ? html`<h3>In progress</h3><ul class="list">${s.refunds.map((x: any) => html`<li>${x.number} · ${usd(x.amount_cents)} · ${x.status} <small>${x.reason}</small>
      ${x.status === 'requested' && x.requested_by !== me.id ? f('/app/billing/refund/approve', csrf, html`<input type="hidden" name="refund" value="${x.id}">`, 'Approve and submit') : x.status === 'submitted' ? html`<small>Submitted; completes when the provider confirms.</small>` : html`<small>Another finance person or owner approves.</small>`}</li>`)}</ul>` : ''}</section>`;
  const disputes = html`<section class="card"><h2>Disputes and settlements</h2>
    ${s.disputes.length ? html`<ul class="list">${s.disputes.map((d: any) => html`<li>${d.number} · ${usd(d.amount_cents)} · dispute ${d.status} <small>${d.provider_ref}</small></li>`)}</ul>` : html`<p class="empty">No disputes.</p>`}
    ${s.settlements.length ? html`<table class="tbl"><thead><tr><th>Payout</th><th>Date</th><th class="num">Amount</th><th class="num">Fees</th><th>Reconciliation</th></tr></thead><tbody>
      ${s.settlements.map((x: any) => html`<tr><td>${x.payout_ref}</td><td>${x.paid_on}</td><td class="num">${usd(x.amount_cents)}</td><td class="num">${usd(x.fees_cents)}</td><td>${x.status === 'matched' ? 'Matched' : html`<span class="err">Exceptions</span><small>${JSON.stringify(x.detail)}</small>`}</td></tr>`)}</tbody></table>` : html`<p class="empty">No provider payouts yet.</p>`}</section>`;
  const rates = html`<section class="card"><h2>Rates</h2><p class="hint">Rates are history: a new rate takes effect from its date and never changes recorded time.</p>
    ${f('/app/billing/rate', csrf, html`<label>Person <select name="person"><option value="">Firm default</option>${s.people.map((p: any) => html`<option value="${p.id}">${p.display_name}</option>`)}</select></label>
      <label>Matter <select name="matter"><option value="">Any matter</option>${matterOpts}</select></label><label>Hourly rate (USD) <input name="rate" required inputmode="decimal"></label><label>Effective from <input type="date" name="from" required></label>`, 'Add rate', 'stack')}
    <table class="tbl rt"><thead><tr><th>Who</th><th>Matter</th><th>From</th><th class="num">Rate</th></tr></thead><tbody>${s.rates.map((x: any) => html`<tr><td data-label="Who">${x.who ?? 'Firm default'}</td><td data-label="Matter">${x.matter ?? 'Any'}</td><td data-label="From">${x.effective_from}</td><td data-label="Rate" class="num">${usd(x.rate_cents)}</td></tr>`)}</tbody></table></section>`;
  return html`${head}${verify}${ar}${invoices}${credits(s, me, csrf)}${settled}${disputes}${draft}${work}${rates}`;
}
function credits(s: any, me: { id: string }, csrf: string): Html {
  if (!s.credits.length) return html``;
  return html`<section class="card"><h2>Credits awaiting approval</h2><ul class="list">${s.credits.map((c: any) => html`<li>${c.number} · ${usd(c.amount_cents)} <small>${c.reason}</small>
    ${s.finance && c.requested_by !== me.id ? f('/app/billing/credit/approve', csrf, html`<input type="hidden" name="credit" value="${c.id}">`, 'Approve credit') : html`<small>Finance or an owner other than the requester approves.</small>`}</li>`)}</ul></section>`;
}
export function mockCheckout(i: any, csrf: string): Html {
  return html`<header class="ph"><h1>Simulated checkout</h1><p class="hint">Mock payments provider. No card is charged and no money moves. Completing here makes the mock provider send a signed webhook; that report still needs finance verification and is recorded as simulated, never as provider confirmation. Returning to this page changes nothing.</p></header>
  <section class="card">${i ? html`<p>${i.number} · ${usd(i.amount_cents)} · intent ${i.provider_ref} · ${i.status}</p>
    ${i.status === 'created' ? html`${f('/app/billing/mock-checkout/complete', csrf, html`<input type="hidden" name="ref" value="${i.provider_ref}"><input type="hidden" name="outcome" value="succeeded">`, 'Simulate successful payment')}
      ${f('/app/billing/mock-checkout/complete', csrf, html`<input type="hidden" name="ref" value="${i.provider_ref}"><input type="hidden" name="outcome" value="failed">`, 'Simulate declined payment')}` : html`<p class="hint">This intent is ${i.status}.</p>`}` : html`<p class="err">Unknown payment intent.</p>`}
  <p><a href="/app/billing">Back to billing</a></p></section>`;
}
