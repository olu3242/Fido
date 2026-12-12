// Client portal views, on the shared display system (ui.ts): header with state pills, a KPI row,
// cards with count asides, pills with symbol + text, and tables that become labelled cards on phones.
// Only what the firm shared is rendered: a section the client was not granted is absent, label and all.
// Mock providers stay labelled as simulated.
import { html, type Html } from './html.ts';
import { head, kpi, kpiRow, tag, type Tone } from './ui.ts';
import { CLIENT_STAGE } from '../portal/portal.ts';

type Form = (action: string, body: Html | string, button: string, cls?: string) => Html;
const usd = (c: number | string) => '$' + (Number(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (c: number) => (c < 0 ? '−' : '') + usd(Math.abs(c));
const TRUST_KIND: Record<string, string> = { deposit: 'Deposit', disbursement: 'Payment made for you', earned_fee_transfer: 'Fee paid from trust', refund: 'Refund to you', reversal: 'Correction', opening_balance: 'Balance carried over' };
const SCOPE: Record<string, string> = { progress: 'Progress', messages: 'Messages', documents: 'Documents', tasks: 'To-dos', invoices: 'Invoices', signatures: 'Signing', scheduling: 'Appointments' };
const n = (xs: unknown[]) => html`<span class="hint">${xs.length}</span>`;
const when = (d: string | Date) => new Date(d).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const INV: Record<string, Tone> = { paid: 'ok', paid_simulated: 'warn', sent: 'info', partially_paid: 'warn', disputed: 'bad', void: 'mute', refunded: 'mute' };
const APPT: Record<string, Tone> = { requested: 'info', confirmed: 'ok', declined: 'mute', cancelled: 'mute' };

export function clientHome(d: { me: any; matters: any[]; consent: boolean }, form: Form, msg: Html) {
  return html`<header class="ph"><h1>Welcome, ${d.me?.display_name ?? ''}</h1>
    <p class="pa-meta">${tag('Client portal', 'info')}${tag(d.consent ? 'Email notices on' : 'Email notices off', d.consent ? 'ok' : 'mute')}<span class="pa-mail">${d.me?.email ?? ''}</span></p></header>${msg}
  <section class="card">${head('Your matters', n(d.matters))}
    ${d.matters.length ? html`<ul class="cl-matters">${d.matters.map((m: any) => {
      const stage = m.scopes.includes('progress') ? CLIENT_STAGE[m.stage] ?? 'In progress' : null;
      return html`<li><a class="cl-m" href="/portal/matters/${m.id}"><span class="cl-n">${m.number}</span><b>${m.title}</b>
        <span class="cl-s">${stage ? tag(stage, stage === 'Closed' ? 'mute' : 'info') : ''}<small>Shared: ${m.scopes.map((s: string) => SCOPE[s] ?? s).join(', ')}</small></span></a></li>`;
    })}</ul>` : html`<p class="empty">Nothing is shared with you right now.</p>`}</section>
  <section class="card">${head('Email notices', tag(d.consent ? 'On' : 'Off', d.consent ? 'ok' : 'mute'))}
    <p>${d.consent ? 'You get an email when there is something new. Emails never include matter details.' : 'Email notices are off. Messages stay here in the portal.'}</p>
    <div class="cl-acts">${form('/portal/consent', html`<input type="hidden" name="granted" value="${d.consent ? '0' : '1'}">`, d.consent ? 'Withdraw email notices' : 'Turn on email notices')}
    ${form('/portal/sign-out', '', 'Sign out')}</div></section>`;
}

export function clientMatter(v: any, to: string, form: Form, msg: Html) {
  const on = (x: string) => v.scopes.includes(x);
  const openTasks = v.tasks.filter((t: any) => t.status !== 'done');
  const toSign = v.envelopes.filter((e: any) => e.status === 'sent');
  const payable = v.invoices.filter((i: any) => ['sent', 'partially_paid'].includes(i.status));
  const tiles: Html[] = [
    ...(on('tasks') ? [kpi('To-dos', openTasks.length, openTasks.length ? 'waiting for you' : 'all done', openTasks.length ? 'warn' : 'ok')] : []),
    ...(on('signatures') ? [kpi('To sign', toSign.length, toSign.length ? 'waiting for you' : 'nothing waiting', toSign.length ? 'warn' : 'ok')] : []),
    ...(on('invoices') ? [kpi('Invoices to pay', payable.length, payable.length ? 'sent or partly paid' : 'nothing due', payable.length ? 'info' : 'ok')] : []),
    ...(on('documents') ? [kpi('Shared documents', v.documents.length, 'exact revisions')] : []),
    ...(on('messages') ? [kpi('Messages', v.messages.length, 'with your firm')] : []),
    ...(on('trust') && v.trust ? [kpi('Held in trust', usd(v.trust.reduce((a: number, x: any) => a + x.balanceCents, 0)), 'for this matter', 'info')] : []),
  ];
  const tasks = on('tasks') ? html`<section class="card">${head('Your to-dos', n(openTasks))}${v.tasks.length ? html`<ul class="list">${v.tasks.map((t: any) => html`<li class="cl-row">
      <span>${t.title}${t.due_on ? html`<small>Due ${t.due_on}</small>` : ''}</span>${t.status === 'done' ? tag('Done', 'ok') : form(`${to}/task`, html`<input type="hidden" name="task" value="${t.id}">`, 'Mark done')}</li>`)}</ul>` : html`<p class="empty">Nothing to do.</p>`}</section>` : '';
  const sign = on('signatures') ? html`<section class="card">${head('To sign', n(toSign))}${v.envelopes.length ? html`<ul class="list">${v.envelopes.map((e: any) => html`<li class="cl-row">
      <span>${e.title}<small>revision ${e.revision}${e.mode === 'mock' ? ' · simulated signing provider' : ''}</small></span>
      ${e.status === 'sent' && e.mode === 'mock' ? form(`${to}/sign`, html`<input type="hidden" name="envelope" value="${e.id}">`, 'Sign (simulated)') : tag(e.status, e.status === 'completed' ? 'ok' : e.status === 'sent' ? 'warn' : 'mute')}</li>`)}</ul>` : html`<p class="empty">Nothing to sign.</p>`}</section>` : '';
  const invoices = on('invoices') ? html`<section class="card">${head('Invoices', n(v.invoices))}${v.invoices.length ? html`<table class="tbl rt"><thead><tr><th>Invoice</th><th>Amount</th><th>Status</th><th>Pay</th></tr></thead><tbody>
      ${v.invoices.map((i: any) => html`<tr><td data-label="Invoice">${i.number}${i.due_on ? html`<small>Due ${i.due_on}</small>` : ''}</td><td data-label="Amount" class="num">${usd(i.amount_cents)}</td>
      <td data-label="Status">${tag(i.status.replace(/_/g, ' '), INV[i.status] ?? 'info')}</td>
      <td data-label="Pay">${['sent', 'partially_paid'].includes(i.status) ? form(`${to}/pay`, html`<input type="hidden" name="invoice" value="${i.id}"><label class="cl-amt">Amount <input name="amount" required size="8" inputmode="decimal" placeholder="0.00"></label>`, 'Pay (simulated)', 'inl cl-pay') : html`<span class="muted">—</span>`}</td></tr>`)}
      </tbody></table><p class="hint">Payments use a mock provider: no card is charged. Your firm confirms each payment.</p>` : html`<p class="empty">No invoices.</p>`}</section>` : '';
  const docs = on('documents') ? html`<section class="card">${head('Shared documents', n(v.documents))}${v.documents.length ? html`<ul class="list">${v.documents.map((d: any) => html`<li class="cl-row">
      <span><a href="/portal/doc/${d.share_id}">${d.title}</a><small>revision ${d.revision}</small></span>${tag('Exact revision', 'mute')}</li>`)}</ul>` : html`<p class="empty">No documents shared yet.</p>`}</section>` : '';
  const messages = on('messages') ? html`<section class="card">${head('Messages', n(v.messages))}
      ${v.messages.length ? html`<ol class="cl-chat">${v.messages.map((m: any) => html`<li class="${m.direction === 'to_client' ? 'firm' : 'me'}"><b>${m.direction === 'to_client' ? 'Your firm' : 'You'}</b><p>${m.body}</p>${m.created_at ? html`<time>${when(m.created_at)}</time>` : ''}</li>`)}</ol>` : html`<p class="empty">No messages yet.</p>`}
      ${form(`${to}/message`, html`<label>Message <textarea name="body" required maxlength="5000" rows="3"></textarea></label>`, 'Send', 'stack')}</section>` : '';
  const appts = on('scheduling') ? html`<section class="card">${head('Appointments', n(v.appointments))}
      ${v.appointments.length ? html`<ul class="list">${v.appointments.map((a: any) => html`<li class="cl-row"><span>${when(a.requested_for)}${a.note ? html`<small>${a.note}</small>` : ''}</span>${tag(a.status, APPT[a.status] ?? 'info')}</li>`)}</ul>` : html`<p class="empty">No appointments yet.</p>`}
      ${form(`${to}/appointment`, html`<label>Preferred time <input type="datetime-local" name="at" required></label><label>Note <input name="note" maxlength="500"></label>`, 'Request appointment', 'stack')}</section>` : '';
  const trust = on('trust') && v.trust ? html`<section class="card" id="trust">${head('Trust account statement', tag('Synthetic funds only', 'warn'))}
      ${v.trust.length ? v.trust.map((a: any) => html`<h3>${a.name}</h3><table class="tbl rt"><thead><tr><th>Date</th><th>What</th><th class="num">Amount</th><th class="num">Balance</th></tr></thead><tbody>
        ${a.entries.map((e: any) => html`<tr><td data-label="Date">${e.effectiveOn}</td><td data-label="What">${TRUST_KIND[e.kind] ?? e.kind}${e.clearsOn ? html` ${tag(`Clears ${e.clearsOn}`, 'warn')}` : ''}<small>${e.memo}${e.payee ? ` · to ${e.payee}` : ''}</small></td>
          <td data-label="Amount" class="num">${signed(e.changeCents)}</td><td data-label="Balance" class="num">${usd(e.balanceCents)}</td></tr>`)}</tbody></table>
        <p class="hint">Balance ${usd(a.balanceCents)}${a.clearingCents ? ` · ${usd(a.clearingCents)} still clearing at the bank` : ''}.</p>`)
        : html`<p class="empty">No money is held in trust for this matter.</p>`}
      <p class="hint">Money your firm holds for you in its client trust account, separate from the firm's own money. Ask your firm about any entry.</p></section>` : '';
  return html`<header class="ph"><p class="crumb"><a href="/portal">Your matters</a></p><h1 class="pa-title">${v.matter.title}</h1>
    <p class="pa-meta"><span>${v.matter.number}</span>${v.matter.stage ? tag(v.matter.stage, v.matter.stage === 'Closed' ? 'mute' : 'info') : ''}</p></header>${msg}
    ${tiles.length ? kpiRow(tiles) : ''}
    <div class="pa-grid cl-grid"><div class="cl-col">${tasks}${sign}${invoices}${trust}</div><div class="cl-col">${messages}${appts}${docs}</div></div>`;
}
