// Client portal views (portal v2), on the shared display system (ui.ts). One shell on every signed-in
// page: the firm's name, the client's name, Overview / Account navigation and sign-out. The overview is
// an action centre (what needs the client, across matters) above matter cards with progress. A matter
// page has a progress stepper, its own "needs you" list, an in-page section bar, and only the sections
// the firm granted: a section the client was not granted is absent, label and all. Mock providers stay
// labelled as simulated. See docs/PORTAL_DESIGN.md for the screen → scope → data → check map.
import { html, raw, type Html } from './html.ts';
import { head, tag, type Tone } from './ui.ts';
import { CLIENT_STAGE, CLIENT_STEPS, STEP_INDEX, type Need } from '../portal/portal.ts';
import { practicePanel } from './views_practice.ts';

export type Form = (action: string, body: Html | string, button: string, cls?: string, multipart?: boolean) => Html;
export type Shell = { firm: string | null; name: string; email: string; matters: { id: string; number: string; title: string }[] };
const usd = (c: number | string) => '$' + (Number(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (c: number) => (c < 0 ? '−' : '') + usd(Math.abs(c));
const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const TRUST_KIND: Record<string, string> = { deposit: 'Deposit', disbursement: 'Payment made for you', earned_fee_transfer: 'Fee paid from trust', refund: 'Refund to you', reversal: 'Correction', opening_balance: 'Balance carried over' };
export const SCOPE: Record<string, string> = { progress: 'Progress', messages: 'Messages', documents: 'Documents', tasks: 'To-dos', invoices: 'Invoices', signatures: 'Signing', scheduling: 'Appointments', trust: 'Trust statement', uploads: 'Sending files' };
const n = (xs: unknown[] | number) => html`<span class="hint">${typeof xs === 'number' ? xs : xs.length}</span>`;
const when = (d: string | Date) => new Date(d).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const day = (d: string | Date) => new Date(d).toISOString().slice(0, 10);
const INV: Record<string, Tone> = { paid: 'ok', paid_simulated: 'warn', sent: 'info', partially_paid: 'warn', disputed: 'bad', void: 'mute', refunded: 'mute' };
const APPT: Record<string, [string, Tone]> = { requested: ['Waiting for your firm', 'info'], confirmed: ['Confirmed', 'ok'], declined: ['Declined', 'mute'], cancelled: ['Withdrawn', 'mute'] };
const UPL: Record<string, [string, Tone]> = { received: ['Waiting for review', 'warn'], accepted: ['Added to your matter', 'ok'], rejected: ['Returned', 'bad'] };
const NEED: Record<Need['kind'], [string, Tone]> = { message: ['Message', 'info'], sign: ['Sign', 'warn'], pay: ['Pay', 'warn'], task: ['To-do', 'info'] };
const first = (name: string) => name.replace(/\s*\(.*\)\s*$/, '').split(/\s+/)[0] || name;

/** The signed-in frame for every portal page. */
export function portalShell(s: Shell, active: 'home' | 'matter' | 'account', body: Html, form: Form) {
  const cur = (k: string) => active === k ? raw('aria-current="page"') : '';
  return html`<div class="pt">
  <header class="pt-bar">
    <a class="pt-brand" href="/portal"><img src="/assets/fido-mark.png" alt="" width="30" height="30"><span><b>${s.firm ?? 'Your firm'}</b><small>Secure client portal</small></span></a>
    <nav class="pt-nav" aria-label="Client portal">
      <a href="/portal" ${cur('home')}>Overview</a>
      ${s.matters.length === 1 ? html`<a href="/portal/matters/${s.matters[0].id}" ${cur('matter')}>${s.matters[0].number}</a>` : ''}
      <a href="/portal/account" ${cur('account')}>Account</a>
    </nav>
    <div class="pt-me"><span class="pt-who" title="${s.email}">${s.name}</span>${form('/portal/sign-out', '', 'Sign out', 'inl pt-out')}</div>
  </header>
  ${body}
  <p class="pt-legal">Only what your firm chooses to share appears here. Ask your firm about anything you expect to see and don't.</p>
</div>`;
}

function needList(needs: Need[], showMatter: boolean) {
  return needs.length ? html`<ul class="pt-needs">${needs.map(x => html`<li><a href="${x.href}">${tag(NEED[x.kind][0], NEED[x.kind][1])}<span>${x.label}${showMatter ? html`<small>${x.number}</small>` : ''}</span>${x.due ? html`<time>Due ${x.due}</time>` : ''}</a></li>`)}</ul>`
    : html`<p class="pt-clear">${tag('All caught up', 'ok')} Nothing needs you right now.</p>`;
}
function stepper(stage: string | null, declined: boolean) {
  if (!stage) return '';
  if (declined) return html`<p class="pa-meta">${tag('Closed', 'mute')}<span>Your firm is not taking this matter forward.</span></p>`;
  const at = STEP_INDEX(stage);
  return html`<ol class="pt-steps" aria-label="Progress">${CLIENT_STEPS.map((x, i) => html`<li class="${i < at ? 'done' : i === at ? 'now' : ''}" ${i === at ? raw('aria-current="step"') : ''}><i aria-hidden="true"></i><span>${x}</span>${i < at ? html`<span class="sr"> (done)</span>` : ''}</li>`)}</ol>`;
}

export function clientHome(d: { me: any; firm: string | null; matters: any[]; needs: Need[]; consent: boolean }, _form: Form, msg: Html) {
  return html`<header class="ph pt-hero"><h1>Hello, ${first(d.me?.display_name ?? '')}</h1>
    <p>${d.needs.length ? `${d.needs.length} ${d.needs.length === 1 ? 'thing needs' : 'things need'} your attention.` : 'You are all caught up.'}</p></header>${msg}
  <section class="card pt-attn" aria-labelledby="attn">${head('Needs your attention', n(d.needs))}${needList(d.needs, d.matters.length > 1)}</section>
  <section aria-labelledby="mine"><h2 id="mine" class="pt-h2">Your matters</h2>
    ${d.matters.length ? html`<ul class="pt-mcards">${d.matters.map((m: any) => {
      const stage = m.scopes.includes('progress') ? CLIENT_STAGE[m.stage] ?? 'In progress' : null;
      const at = STEP_INDEX(stage), pct = at < 0 ? 0 : Math.round(((at + 1) / CLIENT_STEPS.length) * 100);
      return html`<li><a class="pt-mcard" href="/portal/matters/${m.id}">
        <span class="pt-mtop"><span class="cl-n">${m.number}</span>${m.needs ? tag(`${m.needs} for you`, 'warn') : tag('Up to date', 'ok')}</span>
        <b>${m.title}</b>
        ${stage ? html`<span class="pt-bar-p" role="img" aria-label="${`Progress: ${stage}`}"><i style="${`width:${pct}%`}"></i></span><small>${stage}</small>` : html`<small>Progress is not shared</small>`}
        <small class="pt-scopes">Shared with you: ${m.scopes.map((s: string) => SCOPE[s] ?? s).join(', ')}</small></a></li>`;
    })}</ul>` : html`<section class="card"><p class="empty">Nothing is shared with you right now. Your firm will email you when it is.</p></section>`}
  </section>
  <p class="hint">Email notices are ${d.consent ? 'on' : 'off'}. <a href="/portal/account">Manage on your account page</a>.</p>`;
}

export function clientAccount(d: { me: any; consent: boolean }, form: Form, msg: Html) {
  return html`<header class="ph"><p class="crumb"><a href="/portal">Overview</a></p><h1>Your account</h1></header>${msg}
  <div class="pa-grid">
    <section class="card">${head('Your details')}<dl class="facts"><div><dt>Name</dt><dd>${d.me?.display_name ?? ''}</dd></div><div><dt>Email</dt><dd class="pa-mail">${d.me?.email ?? ''}</dd></div></dl>
      <p class="hint">Ask your firm to change these. Signing in never uses a password: each emailed link works once and expires.</p></section>
    <section class="card">${head('Email notices', tag(d.consent ? 'On' : 'Off', d.consent ? 'ok' : 'mute'))}
      <p>${d.consent ? 'You get an email when there is something new. Emails never include matter details.' : 'Email notices are off. Messages stay here in the portal.'}</p>
      <div class="cl-acts">${form('/portal/consent', html`<input type="hidden" name="granted" value="${d.consent ? '0' : '1'}">`, d.consent ? 'Withdraw email notices' : 'Turn on email notices')}</div></section>
    <section class="card pa-wide">${head('Privacy')}<p>Your firm decides what to share with you, matter by matter, and can end access at any time. Files you send are reviewed by your firm before they become part of your matter. Your firm's internal notes, research and team discussions are never shown here.</p>
      <div class="cl-acts">${form('/portal/sign-out', '', 'Sign out on this device')}</div></section>
  </div>`;
}

export function clientMatter(v: any, to: string, form: Form, msg: Html) {
  const on = (x: string) => v.scopes.includes(x);
  const openTasks = v.tasks.filter((t: any) => t.status !== 'done');
  const toSign = v.envelopes.filter((e: any) => e.status === 'sent' && !e.signed);
  const unread = v.messages.filter((m: any) => m.direction === 'to_client' && !m.read_at).length;
  const heldCents = v.trust ? v.trust.reduce((a: number, x: any) => a + x.balanceCents, 0) : 0;
  const sections: [string, string, boolean][] = [['messages', 'Messages', on('messages')], ['todos', 'To-dos', on('tasks')], ['signing', 'Signing', on('signatures')], ['invoices', 'Invoices', on('invoices')],
    ['files', 'Files', on('documents') || on('uploads')], ['appointments', 'Appointments', on('scheduling')], ['trust', 'Trust', on('trust')], ['activity', 'Activity', true]];

  const messages = on('messages') ? html`<section class="card" id="messages">${head('Messages', unread ? tag(`${unread} new`, 'info') : n(v.messages))}
      ${v.messages.length ? html`<ol class="cl-chat">${v.messages.map((m: any) => html`<li class="${m.direction === 'to_client' ? 'firm' : 'me'}"><b>${m.direction === 'to_client' ? 'Your firm' : 'You'}${m.direction === 'to_client' && !m.read_at ? html` ${tag('New', 'info')}` : ''}</b><p>${m.body}</p>${m.created_at ? html`<time>${when(m.created_at)}</time>` : ''}</li>`)}</ol>` : html`<p class="empty">No messages yet. Write to your firm below.</p>`}
      ${form(`${to}/message`, html`<label>Write to your firm <textarea name="body" required maxlength="5000" rows="3"></textarea></label>`, 'Send message', 'stack')}</section>` : '';
  const tasks = on('tasks') ? html`<section class="card" id="todos">${head('Your to-dos', n(openTasks))}${v.tasks.length ? html`<ul class="list">${v.tasks.map((t: any) => html`<li class="cl-row">
      <span>${t.title}${t.due_on ? html`<small>Due ${t.due_on}</small>` : ''}</span>${t.status === 'done' ? tag('Done', 'ok') : form(`${to}/task`, html`<input type="hidden" name="task" value="${t.id}">`, 'Mark done')}</li>`)}</ul>` : html`<p class="empty">Nothing to do.</p>`}</section>` : '';
  const sign = on('signatures') ? html`<section class="card" id="signing">${head('To sign', n(toSign))}${v.envelopes.length ? html`<ul class="list">${v.envelopes.map((e: any) => html`<li class="cl-row">
      <span>${e.title}<small>revision ${e.revision}${e.mode === 'mock' ? ' · simulated signing provider' : ''}</small></span>
      ${e.status === 'sent' && e.mode === 'mock' && !e.signed ? form(`${to}/sign`, html`<input type="hidden" name="envelope" value="${e.id}">`, 'Sign (simulated)') : tag(e.status === 'completed' ? 'Signed' : e.status === 'sent' ? 'Waiting' : e.status, e.status === 'completed' ? 'ok' : e.status === 'sent' ? 'warn' : 'mute')}</li>`)}</ul>` : html`<p class="empty">Nothing to sign.</p>`}</section>` : '';
  const invoices = on('invoices') ? html`<section class="card" id="invoices">${head('Invoices', n(v.invoices))}${v.invoices.length ? html`<table class="tbl rt"><thead><tr><th>Invoice</th><th>Amount</th><th>Status</th><th>Pay</th></tr></thead><tbody>
      ${v.invoices.map((i: any) => html`<tr><td data-label="Invoice">${i.number}${i.due_on ? html`<small>Due ${i.due_on}</small>` : ''}</td><td data-label="Amount" class="num">${usd(i.amount_cents)}</td>
      <td data-label="Status">${tag(i.status.replace(/_/g, ' '), INV[i.status] ?? 'info')}</td>
      <td data-label="Pay">${['sent', 'partially_paid'].includes(i.status) ? form(`${to}/pay`, html`<input type="hidden" name="invoice" value="${i.id}"><label class="cl-amt">Amount <input name="amount" required size="8" inputmode="decimal" placeholder="0.00"></label>`, 'Pay (simulated)', 'inl cl-pay') : html`<span class="muted">—</span>`}</td></tr>`)}
      </tbody></table><p class="hint">Payments use a mock provider: no card is charged. Your firm confirms each payment.</p>` : html`<p class="empty">No invoices.</p>`}</section>` : '';
  const files = on('documents') || on('uploads') ? html`<section class="card" id="files">${head('Files')}
      ${on('documents') ? html`<h3 class="pt-h3">Shared with you ${n(v.documents)}</h3>${v.documents.length ? html`<ul class="list">${v.documents.map((d: any) => html`<li class="cl-row">
        <span><a href="/portal/doc/${d.share_id}">${d.title}</a><small>shared ${day(d.shared_at)} · revision ${d.revision}</small></span>${tag('Exact revision', 'mute')}</li>`)}</ul>` : html`<p class="empty">No documents shared yet.</p>`}` : ''}
      ${on('uploads') ? html`<h3 class="pt-h3">Sent to your firm ${n(v.uploads)}</h3>${v.uploads.length ? html`<ul class="list">${v.uploads.map((u: any) => html`<li class="cl-row">
        <span>${u.filename}<small>${kb(u.size_bytes)} · sent ${day(u.created_at)}${u.reason ? ` · ${u.reason}` : ''}</small></span>${tag(UPL[u.status][0], UPL[u.status][1])}</li>`)}</ul>` : html`<p class="empty">You have not sent any files.</p>`}
        ${form(`${to}/upload`, html`<label>File <input type="file" name="file" required accept=".pdf,.docx,.png,.jpg,.jpeg,.txt,application/pdf,image/png,image/jpeg,text/plain"></label>
          <label>Note for your firm <input name="note" maxlength="500" placeholder="Optional"></label><p class="hint">PDF, Word (.docx), PNG, JPEG or plain text, up to 5 MB. Your firm reviews each file before adding it to your matter.</p>`, 'Send file', 'stack pt-up', true)}` : ''}</section>` : '';
  const appts = on('scheduling') ? html`<section class="card" id="appointments">${head('Appointments', n(v.appointments))}
      ${v.appointments.length ? html`<ul class="list">${v.appointments.map((a: any) => html`<li class="cl-row"><span>${when(a.requested_for)}${a.note ? html`<small>${a.note}</small>` : ''}</span>
        <span class="cl-acts">${tag(APPT[a.status]?.[0] ?? a.status, APPT[a.status]?.[1] ?? 'info')}${a.status === 'requested' ? form(`${to}/cancel`, html`<input type="hidden" name="appointment" value="${a.id}">`, 'Withdraw') : ''}</span></li>`)}</ul>` : html`<p class="empty">No appointments yet.</p>`}
      ${form(`${to}/appointment`, html`<label>Preferred time <input type="datetime-local" name="at" required></label><label>Note <input name="note" maxlength="500"></label>`, 'Request appointment', 'stack')}</section>` : '';
  const trust = on('trust') && v.trust ? html`<section class="card" id="trust">${head('Trust account statement', html`${tag(`Held ${usd(heldCents)}`, 'info')}${tag('Synthetic funds only', 'warn')}`)}
      ${v.trust.length ? v.trust.map((a: any) => html`<h3 class="pt-h3">${a.name}</h3><table class="tbl rt"><thead><tr><th>Date</th><th>What</th><th class="num">Amount</th><th class="num">Balance</th></tr></thead><tbody>
        ${a.entries.map((e: any) => html`<tr><td data-label="Date">${e.effectiveOn}</td><td data-label="What">${TRUST_KIND[e.kind] ?? e.kind}${e.clearsOn ? html` ${tag(`Clears ${e.clearsOn}`, 'warn')}` : ''}<small>${e.memo}${e.payee ? ` · to ${e.payee}` : ''}</small></td>
          <td data-label="Amount" class="num">${signed(e.changeCents)}</td><td data-label="Balance" class="num">${usd(e.balanceCents)}</td></tr>`)}</tbody></table>
        <p class="hint">Held in trust: ${usd(a.balanceCents)}${a.clearingCents ? ` · ${usd(a.clearingCents)} still clearing at the bank` : ''}.</p>`)
        : html`<p class="empty">No money is held in trust for this matter.</p>`}
      <p class="hint">Money your firm holds for you in its client trust account, separate from the firm's own money. Ask your firm about any entry.</p></section>` : '';
  const activity = html`<section class="card" id="activity">${head('Recent activity')}${v.activity.length ? html`<ol class="pt-feed">${v.activity.map((x: any) => html`<li><time>${when(x.at)}</time><span>${x.text}</span></li>`)}</ol>` : html`<p class="empty">Nothing yet.</p>`}</section>`;

  return html`<header class="ph"><p class="crumb"><a href="/portal">Overview</a> › ${v.matter.number}</p><h1 class="pa-title">${v.matter.title}</h1>
    <p class="pa-meta"><span>${v.matter.number}</span>${v.matter.stage ? tag(v.matter.stage, v.matter.stage === 'Closed' ? 'mute' : 'info') : ''}</p>
    ${stepper(v.matter.stage, v.matter.declined)}</header>${msg}
  <nav class="pt-sec" aria-label="Sections on this page">${sections.filter(x => x[2]).map(([id, label]) => html`<a href="#${id}">${label}${id === 'messages' && unread ? html` <b class="pt-dot">${unread}</b>` : ''}</a>`)}</nav>
  ${v.practice ? practicePanel(v.practice, '', {roles:[],portal:true}) : ''}
  <section class="card pt-attn" aria-label="Needs your attention">${head('Needs your attention', n(v.needs))}${needList(v.needs, false)}</section>
  <div class="pa-grid cl-grid"><div class="cl-col">${messages}${files}</div><div class="cl-col">${tasks}${sign}${invoices}${appts}</div></div>
  ${trust}${activity}`;
}
