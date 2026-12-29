// B11 workflow template administration: versions, strict JSON definition, two-person publishing.
import { jurisdictionPicklist } from './reference_fields.ts';
import { processChevrons } from './process_chevrons.ts';
import { html, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';

const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html, button: string, cls = 'inl') => html`<form method="post" action="${action}" class="${cls}">${k(csrf)}${body}<button class="btn">${button}</button></form>`;

export function templatesView(rows: any[], me: { id: string; owner: boolean }, areas: string[], starter: unknown, csrf: string, msg?: string | null, err?: string | null): Html {
  return html`<header class="ph"><h1>Workflow templates</h1><p>Published versions never change. Matters retain their original version; candidate deadlines still need lawyer verification.</p></header>
  ${msg ? html`<p class="okmsg" role="status">${msg}</p>` : ''}${err ? html`<p class="err" role="alert">${err}</p>` : ''}
  <section class="card process-card"><h2>Template lifecycle</h2>${processChevrons('Workflow template lifecycle', ['Draft','Edit','Owner approval','Publish','Retire'].map(label => ({ label })))}<p class="hint">An owner other than the author publishes each version. Practice-enabled versions also require the recorded independent review.</p></section>
  <section class="card"><h2>Versions</h2>${rows.length ? html`<div class="scroll"><table class="tbl"><thead><tr><th>Template</th><th>Version</th><th>Status</th><th>Practice area</th><th class="num">Matters</th><th>Actions</th></tr></thead><tbody>
  ${rows.map(t => html`<tr><td>${t.name}<small>${t.key} · ${t.jurisdiction} · rules ${t.definition.jurisdiction_policy?.legal_review === 'reviewed' ? 'reviewed' : 'not legally reviewed'}</small></td><td>v${t.version}</td><td>${t.status}</td><td>${t.practice_area}</td><td class="num">${t.matters}</td>
    <td>${t.status === 'draft' && me.owner && t.created_by !== me.id ? f('/app/admin/workflows/publish', csrf, html`<input type="hidden" name="id" value="${t.id}"><input type="hidden" name="hash" value="${t.definition_hash}">`, `Publish v${t.version}`) : ''}
      ${t.status === 'draft' && t.created_by === me.id ? html`<small>Another owner publishes this draft.</small>` : ''}
      ${t.status === 'published' && me.owner ? f('/app/admin/workflows/retire', csrf, html`<input type="hidden" name="id" value="${t.id}">`, 'Retire') : ''}
      ${f('/app/admin/workflows/version', csrf, html`<input type="hidden" name="id" value="${t.id}">`, 'New version from this')}
      ${t.definition.practice ? html`<a href='/app/admin/practices?template=${t.id}'>Visual configuration and independent review</a>` : ''}<details><summary>Definition</summary>${t.status === 'draft' ? f('/app/admin/workflows/update', csrf, html`<input type="hidden" name="id" value="${t.id}"><input type="hidden" name="expected_hash" value="${t.definition_hash}"><label>Definition (JSON) <textarea name="definition" rows="14" spellcheck="false">${JSON.stringify(t.definition, null, 2)}</textarea></label>`, 'Save draft', 'stack') : html`<pre class="wrap">${JSON.stringify(t.definition, null, 2)}</pre>`}</details></td></tr>`)}
  </tbody></table></div>` : html`<p class="empty">No workflow templates yet. Matters follow the built-in lifecycle only.</p>`}</section>
  <section class="card"><h2>New template</h2>${f('/app/admin/workflows/create', csrf, html`<label>Key <input name="key" required pattern="[a-z][a-z0-9_]{2,40}" placeholder="estate_planning"></label>
    <label>Name <input name="name" required minlength="3" maxlength="120"></label>
    <label>Practice area <select name="area">${areas.map(a => html`<option value="${a}">${a}</option>`)}</select></label>
    <label>Jurisdiction ${jurisdictionPicklist(null, true, 'Workflow jurisdiction')}</label>
    <label>Definition (JSON) <textarea name="definition" rows="16" spellcheck="false">${JSON.stringify(starter, null, 2)}</textarea></label>`, 'Create draft', 'stack')}
    <p class="hint">The starting definition is a sample, not legal advice; jurisdiction rules are marked not reviewed until counsel reviews them.</p></section>`;
}
