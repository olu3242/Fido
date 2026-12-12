// B05 staff panel: who has portal access to this matter, with what scopes; shares, messages,
// client tasks and appointment requests. Revocation is immediate.
import { html, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';

const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html | string, button: string, cls = 'inl') => html`<form method="post" action="${action}" class="${cls}">${k(csrf)}${body}<button class="btn">${button}</button></form>`;
const LABEL: Record<string, string> = { progress: 'Progress', messages: 'Messages', documents: 'Shared documents', tasks: 'Client to-dos', invoices: 'Invoices and payment', signatures: 'Signing', scheduling: 'Appointments', trust: 'Trust account statement' };

export function portalPanel(s: any, matterId: string, csrf: string): Html {
  const base = `/app/matters/${matterId}/portal`;
  const active = s.grants.filter((g: any) => !g.revoked_at && g.status !== 'disabled');
  const acct = (name: string) => html`<label>Client account <select name="${name}" required>${active.map((g: any) => html`<option value="${g.account_id}">${g.email}</option>`)}</select></label>`;
  return html`<section class="card" id="portal"><h2>Client portal</h2>
    <p class="hint">Clients see only what you grant here and only exact shared revisions. Notes, internal tasks, deadlines, team and trust details are never shown. Revoking takes effect on the client's next request.</p>
    ${s.grants.length ? html`<table class="tbl"><thead><tr><th>Client</th><th>Access</th><th>Status</th><th></th></tr></thead><tbody>${s.grants.map((g: any) => html`<tr><td>${g.email}</td><td>${g.scopes.map((x: string) => LABEL[x] ?? x).join(', ')}</td>
      <td>${g.revoked_at ? 'Revoked' : g.status}</td><td>${g.revoked_at ? '' : f(`${base}/revoke`, csrf, html`<input type="hidden" name="grant" value="${g.id}">`, 'Revoke')}</td></tr>`)}</tbody></table>` : html`<p class="empty">No portal access yet.</p>`}
    ${f(`${base}/invite`, csrf, html`<label>Client email <input type="email" name="email" required></label>
      <fieldset><legend>Share</legend>${Object.entries(LABEL).map(([v, l]) => html`<label><input type="checkbox" name="scope" value="${v}" ${['progress', 'messages', 'documents'].includes(v) ? 'checked' : ''}> ${l}</label>`)}</fieldset>`, 'Grant access and invite (mock email)', 'stack')}
    ${active.length ? html`
      <h3>Share a document revision</h3>${f(`${base}/share`, csrf, html`${acct('account')}<label>Document <select name="document">${s.documents.map((d: any) => html`<option value="${d.id}">${d.title} (r${d.current_revision})</option>`)}</select></label>`, 'Share current revision', 'stack')}
      <h3>Message the client</h3>${f(`${base}/message`, csrf, html`${acct('account')}<label>Message <textarea name="body" required maxlength="5000" rows="3"></textarea></label>`, 'Send', 'stack')}
      <h3>Client to-do</h3>${f(`${base}/task`, csrf, html`${acct('account')}<label>To-do <input name="title" required minlength="3" maxlength="200"></label><label>Due <input type="date" name="due"></label>`, 'Add', 'stack')}` : ''}
    ${s.shares.length ? html`<h3>Shared</h3><ul class="plain">${s.shares.map((x: any) => html`<li>${x.title} r${x.revision} → ${x.email} ${x.revoked_at ? '(unshared)' : f(`${base}/unshare`, csrf, html`<input type="hidden" name="share" value="${x.id}">`, 'Unshare')}</li>`)}</ul>` : ''}
    ${s.messages.length ? html`<h3>Messages</h3>${s.messages.map((m: any) => html`<p><b>${m.direction === 'to_client' ? m.author : 'Client'}:</b> ${m.body}</p>`)}` : ''}
    ${s.tasks.length ? html`<h3>Client to-dos</h3><ul class="plain">${s.tasks.map((t: any) => html`<li>${t.title} · ${t.status}</li>`)}</ul>` : ''}
    ${s.appointments.length ? html`<h3>Appointment requests</h3><ul class="plain">${s.appointments.map((a: any) => html`<li>${new Date(a.requested_for).toISOString().slice(0, 16).replace('T', ' ')} UTC · ${a.note ?? ''} · ${a.status}
      ${a.status === 'requested' ? html`${f(`${base}/appointment`, csrf, html`<input type="hidden" name="appointment" value="${a.id}"><input type="hidden" name="decision" value="confirmed">`, 'Confirm')}${f(`${base}/appointment`, csrf, html`<input type="hidden" name="appointment" value="${a.id}"><input type="hidden" name="decision" value="declined">`, 'Decline')}` : ''}</li>`)}</ul>` : ''}
  </section>`;
}
