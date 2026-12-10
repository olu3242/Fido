// Matter operations panel (B04): documents, templates, tasks, notes, deadlines, legal hold, retention.
import { html, raw, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';

const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html, button: string, cls = 'stack', multipart = false) =>
  html`<form method="post" action="${action}" class="${cls}" ${multipart ? raw('enctype="multipart/form-data"') : ''}>${k(csrf)}${body}<button class="btn">${button}</button></form>`;

export type OpsCtx = { matterId: string; stage: string; documents: any[]; tasks: any[]; notes: any[]; hold: any | null; templates: any[]; retentionUntil: string | null };

export function opsPanel(c: OpsCtx, csrf: string): Html {
  const b = `/app/matters/${c.matterId}/ops`;
  const open = !['closed', 'retention', 'declined'].includes(c.stage);
  const docOpts = c.documents.filter(d => !d.purged_at).map(d => html`<option value="${d.id}">${d.title} (r${d.current_revision})</option>`);
  return html`<section class="card wf" id="ops"><h2>Matter operations</h2>
  ${c.hold ? html`<p class="err" role="status">Legal hold since ${String(c.hold.placed_at).slice(0, 10)}: ${c.hold.reason}</p>` : ''}
  ${open ? html`<details><summary>Upload a document or a new version</summary>${f(b + '/upload', csrf, html`
    <label>File <input type="file" name="file" required accept=".pdf,.docx,.png,.jpg,.jpeg,.txt"></label>
    <label>New version of <select name="document"><option value="">(a new document)</option>${docOpts}</select></label>
    <label>Title (new documents) <input name="title" maxlength="160"></label><label>Note <input name="note" maxlength="300"></label>`, 'Upload', 'stack', true)}
    <p class="hint">PDF, Word, PNG, JPEG or text, up to 5 MB. Stored encrypted. A new version invalidates approvals and candidate deadlines bound to the old one.</p></details>
  <p><a href="/app/matters/${c.matterId}/assemble">Assemble a draft from the clause library</a></p>
  ${c.templates.length ? html`<details><summary>Create from a template</summary>${f(b + '/template', csrf, html`<label>Template <select name="key">${c.templates.map(t => html`<option value="${t.key}">${t.title} (v${t.version})</option>`)}</select></label>`, 'Create document')}</details>` : ''}
  <details><summary>Add a task</summary>${f(b + '/task', csrf, html`<label>Title <input name="title" required maxlength="200"></label><label>Due <input type="date" name="due"></label>
    <label>Repeats <select name="recurrence"><option value="">No</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select></label>
    <label>After (prerequisite) <select name="after"><option value="">None</option>${c.tasks.filter(t => t.status === 'open').map(t => html`<option value="${t.id}">${t.title}</option>`)}</select></label>`, 'Add task')}</details>
  <details><summary>Record a candidate deadline from a document</summary>${c.documents.length ? f(b + '/deadline', csrf, html`<label>Title <input name="title" required maxlength="200"></label><label>Due <input type="date" name="due" required></label>
    <label>Source document <select name="document">${docOpts}</select></label><label>Location (page, paragraph) <input name="location" required maxlength="120"></label>
    <label>Excerpt <textarea name="excerpt" rows="2" required maxlength="1000"></textarea></label>`, 'Record candidate') : html`<p class="hint">Upload the source document first.</p>`}
    <p class="hint">Stays a candidate until a lawyer on the matter verifies it against the cited revision.</p></details>` : ''}
  <details><summary>Internal notes (${c.notes.length})</summary><ul class="plain">${c.notes.map(n => html`<li><b>${n.author}</b> · ${String(n.created_at).slice(0, 16)}<br>${n.body}</li>`)}</ul>
    ${f(b + '/note', csrf, html`<label>Note (privileged; never shared with clients) <textarea name="body" rows="3" required maxlength="20000"></textarea></label>`, 'Add note')}</details>
  <details><summary>Legal hold${c.retentionUntil ? ` · retention until ${c.retentionUntil}` : ''}</summary>
    ${c.hold ? f(b + '/hold/release', csrf, html`<label>Release reason <input name="reason" required minlength="5" maxlength="500"></label>`, 'Release hold') : f(b + '/hold', csrf, html`<label>Reason <input name="reason" required minlength="5" maxlength="500"></label>`, 'Place legal hold')}
    ${c.stage === 'retention' ? f(b + '/purge', csrf, html``, 'Purge documents (owner; after retention, no hold)', 'inl') : ''}</details>
  </section>`;
}
