// Staff side of the client portal. The matter panel puts what the client is waiting on first (unread
// client messages, files to review, appointment requests), then access, then the share/message/to-do
// forms, then history. The firm page (/app/portal) lists the same queues across every matter the
// person can see, plus accounts; only owners disable or re-enable an account. Revocation is immediate.
import { html, raw, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';
import { head, kpi, kpiRow, tag, type Tone } from './ui.ts';

const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html | string, button: string, cls = 'inl') => html`<form method="post" action="${action}" class="${cls}">${k(csrf)}${body}<button class="btn">${button}</button></form>`;
const LABEL: Record<string, string> = { progress: 'Progress', messages: 'Messages', documents: 'Shared documents', tasks: 'Client to-dos', invoices: 'Invoices and payment', signatures: 'Signing', scheduling: 'Appointments', trust: 'Trust account statement', uploads: 'Client can send files' };
const DEFAULT = ['progress', 'messages', 'documents', 'uploads'];
const when = (d: string | Date) => new Date(d).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const UPL: Record<string, [string, Tone]> = { received: ['To review', 'warn'], accepted: ['Added', 'ok'], rejected: ['Returned', 'bad'] };
const ACCT: Record<string, Tone> = { active: 'ok', invited: 'info', disabled: 'bad' };
const hidden = (name: string, value: string) => html`<input type="hidden" name="${name}" value="${value}">`;

const demoBtn = (base: string, csrf: string, accountId: string) =>
  html`<form method="post" action="${base}/demo-open" class="inl" target="_blank" rel="noopener">${k(csrf)}${hidden('account', accountId)}<button class="btn sm">Open as client (demo)</button></form>`;

export function portalPanel(s: any, matterId: string, csrf: string, demo = false): Html {
  const base = `/app/matters/${matterId}/portal`;
  const active = s.grants.filter((g: any) => !g.revoked_at && g.status !== 'disabled');
  const unread = s.messages.filter((m: any) => m.direction === 'from_client' && !m.read_at);
  const toReview = s.uploads.filter((u: any) => u.status === 'received');
  const requests = s.appointments.filter((a: any) => a.status === 'requested');
  const acct = (name: string) => html`<label>Client account <select name="${name}" required>${active.map((g: any) => html`<option value="${g.account_id}">${g.email}</option>`)}</select></label>`;
  const waiting = unread.length + toReview.length + requests.length;
  return html`<section class="card" id="portal">${head('Client portal', waiting ? tag(`${waiting} waiting on the firm`, 'warn') : tag('Nothing waiting', 'ok'))}
    <p class="hint">Clients see only what you grant here and only exact shared revisions. Notes, internal tasks, deadlines and team details are never shown. Files a client sends stay out of the matter until someone on the team accepts them. Revoking takes effect on the client's next request.</p>
    ${waiting ? html`<div class="pp-queue">
      ${unread.length ? html`<div class="pa-box"><h3>Unread client messages ${tag(String(unread.length), 'info')}</h3><ul class="pa-log">${unread.map((m: any) => html`<li><span>${m.body}</span><time>${when(m.created_at)}</time></li>`)}</ul>${f(`${base}/read`, csrf, '', 'Mark read')}</div>` : ''}
      ${toReview.length ? html`<div class="pa-box"><h3>Files from the client ${tag(String(toReview.length), 'warn')}</h3><ul class="list">${toReview.map((u: any) => html`<li><span class="pa-name">${u.filename}</span><small>${kb(u.size_bytes)} · ${u.content_type} · from ${u.email} · ${when(u.created_at)}${u.note ? ` · “${u.note}”` : ''}</small>
        <div class="cl-acts">${f(`${base}/accept`, csrf, html`${hidden('upload', u.id)}<label>Title <input name="title" value="${u.filename}" maxlength="160"></label>`, 'Accept into matter documents')}
        ${f(`${base}/reject`, csrf, html`${hidden('upload', u.id)}<label>Reason <input name="reason" required minlength="3" maxlength="500" placeholder="The client sees this"></label>`, 'Return to client')}</div></li>`)}</ul></div>` : ''}
      ${requests.length ? html`<div class="pa-box"><h3>Appointment requests ${tag(String(requests.length), 'info')}</h3><ul class="list">${requests.map((a: any) => html`<li class="cl-row"><span>${when(a.requested_for)}${a.note ? html`<small>${a.note}</small>` : ''}</span>
        <span class="cl-acts">${f(`${base}/appointment`, csrf, html`${hidden('appointment', a.id)}${hidden('decision', 'confirmed')}`, 'Confirm')}${f(`${base}/appointment`, csrf, html`${hidden('appointment', a.id)}${hidden('decision', 'declined')}`, 'Decline')}</span></li>`)}</ul></div>` : ''}
    </div>` : ''}
    <h3>Access</h3>
    ${s.grants.length ? html`<div class="scroll"><table class="tbl"><thead><tr><th>Client</th><th>Shared</th><th>Status</th><th></th></tr></thead><tbody>${s.grants.map((g: any) => html`<tr><td class="pa-mail">${g.email}</td><td>${g.scopes.map((x: string) => LABEL[x] ?? x).join(', ')}</td>
      <td>${g.revoked_at ? tag('Revoked', 'mute') : tag(g.status, ACCT[g.status] ?? 'info')}</td><td><span class="cl-acts">${g.revoked_at ? '' : f(`${base}/revoke`, csrf, hidden('grant', g.id), 'Revoke')}${demo && !g.revoked_at && g.status !== 'disabled' ? demoBtn(base, csrf, g.account_id) : ''}</span></td></tr>`)}</tbody></table></div>
    ${demo && active.length ? html`<p class="hint">${tag('Demo', 'info')} “Open as client” signs this browser in to the portal as that client with a one-time link, so you can see their side. Sample firms only; off in production. Recorded in the matter history.</p>` : ''}` : html`<p class="empty">No portal access yet.</p>`}
    <details class="pp-more"${s.grants.length ? '' : raw(' open')}><summary>Grant access or change what is shared</summary>
    ${f(`${base}/invite`, csrf, html`<label>Client email <input type="email" name="email" required></label>
      <fieldset class="pa-checks"><legend>Share</legend>${Object.entries(LABEL).map(([v, l]) => html`<label class="ck"><input type="checkbox" name="scope" value="${v}" ${DEFAULT.includes(v) ? 'checked' : ''}> ${l}</label>`)}</fieldset>
      <p class="hint">Granting again to the same client replaces the earlier grant; the old one stays in history.</p>`, 'Grant access and invite (mock email)', 'stack')}</details>
    ${active.length ? html`<div class="pa-grid pa-3">
      <div class="pa-box"><h3>Share a document revision</h3>${f(`${base}/share`, csrf, html`${acct('account')}<label>Document <select name="document">${s.documents.map((d: any) => html`<option value="${d.id}">${d.title} (r${d.current_revision})</option>`)}</select></label>`, 'Share current revision', 'stack')}</div>
      <div class="pa-box"><h3>Message the client</h3>${f(`${base}/message`, csrf, html`${acct('account')}<label>Message <textarea name="body" required maxlength="5000" rows="3"></textarea></label>`, 'Send', 'stack')}</div>
      <div class="pa-box"><h3>Client to-do</h3>${f(`${base}/task`, csrf, html`${acct('account')}<label>To-do <input name="title" required minlength="3" maxlength="200"></label><label>Due <input type="date" name="due"></label>`, 'Add', 'stack')}</div>
    </div>` : ''}
    ${s.shares.length || s.messages.length || s.tasks.length || s.uploads.length ? html`<details class="pp-more"><summary>History</summary>
      ${s.shares.length ? html`<h3>Shared revisions</h3><ul class="list">${s.shares.map((x: any) => html`<li class="cl-row"><span>${x.title} r${x.revision}<small>${x.email}</small></span>${x.revoked_at ? tag('Unshared', 'mute') : f(`${base}/unshare`, csrf, hidden('share', x.id), 'Unshare')}</li>`)}</ul>` : ''}
      ${s.uploads.length ? html`<h3>Files from the client</h3><ul class="list">${s.uploads.map((u: any) => html`<li class="cl-row"><span>${u.filename}<small>${when(u.created_at)}${u.reason ? ` · ${u.reason}` : ''}</small></span>${tag(UPL[u.status][0], UPL[u.status][1])}</li>`)}</ul>` : ''}
      ${s.messages.length ? html`<h3>Messages</h3><ul class="pa-log">${s.messages.map((m: any) => html`<li><span><b>${m.direction === 'to_client' ? m.author : 'Client'}:</b> ${m.body}</span><time>${when(m.created_at)}${m.read_at ? ' · read' : ''}</time></li>`)}</ul>` : ''}
      ${s.tasks.length ? html`<h3>Client to-dos</h3><ul class="list">${s.tasks.map((t: any) => html`<li class="cl-row"><span>${t.title}${t.due_on ? html`<small>Due ${t.due_on}</small>` : ''}</span>${tag(t.status === 'done' ? 'Done' : 'Open', t.status === 'done' ? 'ok' : 'info')}</li>`)}</ul>` : ''}
    </details>` : ''}
  </section>`;
}

/** /app/portal: every portal grant on matters this person can see, what is waiting, and accounts. */
export function firmPortalView(d: any, csrf: string, ok: string | null, err: string | null): Html {
  const sum = (key: string) => d.grants.reduce((a: number, g: any) => a + Number(g[key]), 0);
  return html`<header class="ph"><h1>Client portal</h1><p>What clients sent and are waiting on, across matters you can see. Restricted matters appear only for people on the wall.</p></header>
  ${ok ? html`<p class="okmsg" role="status">${ok}</p>` : ''}${err ? html`<p class="err" role="alert">${err}</p>` : ''}
  ${kpiRow([kpi('Clients with access', new Set(d.grants.map((g: any) => g.account_id)).size, `${d.grants.length} matter grants`), kpi('Unread client messages', sum('unread'), 'mark read on the matter', sum('unread') ? 'warn' : 'ok'),
    kpi('Files to review', d.uploads.length, 'not in the matter yet', d.uploads.length ? 'warn' : 'ok'), kpi('Appointment requests', sum('appointments'), 'waiting for a decision', sum('appointments') ? 'info' : 'ok'), kpi('Open client to-dos', sum('open_tasks'), 'assigned to clients')])}
  <section class="card">${head('Waiting on the firm')}
    ${d.grants.some((g: any) => g.unread || g.uploads || g.appointments) ? html`<div class="scroll"><table class="tbl rt"><thead><tr><th>Matter</th><th>Client</th><th class="num">Unread</th><th class="num">Files</th><th class="num">Requests</th><th></th></tr></thead><tbody>
      ${d.grants.filter((g: any) => g.unread || g.uploads || g.appointments).map((g: any) => html`<tr><td data-label="Matter">${g.number}<small>${g.title}</small></td><td data-label="Client" class="pa-mail">${g.email}</td>
        <td data-label="Unread" class="num">${g.unread}</td><td data-label="Files" class="num">${g.uploads}</td><td data-label="Requests" class="num">${g.appointments}</td><td data-label=""><a href="/app/matters/${g.matter_id}#portal">Open</a></td></tr>`)}</tbody></table></div>`
      : html`<p class="empty">Nothing is waiting on the firm.</p>`}</section>
  ${d.uploads.length ? html`<section class="card">${head('Files to review', tag(String(d.uploads.length), 'warn'))}<ul class="list">${d.uploads.map((u: any) => html`<li class="cl-row"><span>${u.filename}<small>${u.number} · ${u.email} · ${kb(u.size_bytes)} · ${when(u.created_at)}</small></span><a href="/app/matters/${u.matter_id}#portal">Review</a></li>`)}</ul></section>` : ''}
  <section class="card">${head('Access by matter', html`<span class="hint">${d.grants.length}</span>`)}
    ${d.grants.length ? html`<div class="scroll"><table class="tbl rt"><thead><tr><th>Matter</th><th>Client</th><th>Shared</th><th>Last sign-in</th>${d.demo ? html`<th></th>` : ''}</tr></thead><tbody>
      ${d.grants.map((g: any) => html`<tr><td data-label="Matter"><a href="/app/matters/${g.matter_id}#portal">${g.number}</a><small>${g.title}</small></td><td data-label="Client" class="pa-mail">${g.email}</td>
        <td data-label="Shared">${g.scopes.map((x: string) => LABEL[x] ?? x).join(', ')}</td><td data-label="Last sign-in">${g.last_sign_in_at ? when(g.last_sign_in_at) : html`<span class="muted">never</span>`}</td>${d.demo ? html`<td data-label="">${g.status !== 'disabled' ? demoBtn(`/app/matters/${g.matter_id}/portal`, csrf, g.account_id) : ''}</td>` : ''}</tr>`)}</tbody></table></div>
      ${d.demo ? html`<p class="hint">${tag('Demo', 'info')} “Open as client” opens the portal in a new tab as that client, with a one-time link. Sample firms only; off in production.</p>` : ''}`
      : html`<p class="empty">No client has portal access on matters you can see. Grant access from a matter's Client portal panel.</p>`}</section>
  <section class="card">${head('Accounts')}
    ${d.accounts.length ? html`<div class="scroll"><table class="tbl rt"><thead><tr><th>Client</th><th>Status</th><th class="num">Active grants</th><th>Last sign-in</th>${d.canDisable ? html`<th></th>` : ''}</tr></thead><tbody>
      ${d.accounts.map((a: any) => html`<tr><td data-label="Client">${a.display_name}<small class="pa-mail">${a.email}</small></td><td data-label="Status">${tag(a.status, ACCT[a.status] ?? 'info')}</td>
        <td data-label="Active grants" class="num">${a.active_grants}</td><td data-label="Last sign-in">${a.last_sign_in_at ? when(a.last_sign_in_at) : html`<span class="muted">never</span>`}</td>
        ${d.canDisable ? html`<td data-label="">${f('/app/portal/account', csrf, html`${hidden('account', a.id)}${hidden('action', a.status === 'disabled' ? 'enable' : 'disable')}`, a.status === 'disabled' ? 'Re-enable' : 'Disable')}</td>` : ''}</tr>`)}</tbody></table></div>
      <p class="hint">${d.canDisable ? 'Disabling ends the client’s sessions at once and stops every grant; re-enabling restores the grants but the client signs in with a new link.' : 'Only the firm owner disables or re-enables an account.'}</p>`
      : html`<p class="empty">No portal accounts on matters you can see.</p>`}</section>`;
}
