// Fido Migrate workspace: projects, staging (paste CSV), dry run, approval, import, reconcile, rollback, cutover.
import { html, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';

const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html, button: string, cls = 'inl') => html`<form method="post" action="${action}" class="${cls}">${k(csrf)}${body}<button class="btn">${button}</button></form>`;
const pid = (id: string) => html`<input type="hidden" name="project" value="${id}">`;

export function migrateView(s: any, me: { id: string; roles: string[] }, csrf: string, msg?: string | null, err?: string | null): Html {
  const isOwner = me.roles.includes('owner');
  return html`<header class="ph"><h1>Migration</h1><p class="hint">Stage exports as data, check them with a dry run, have a different owner approve the exact plan, then import. Nothing touches live records until import, and an import can be rolled back until cutover. Source trust balances are reported only: migration never posts trust entries or changes trust authority.</p></header>
  ${msg ? html`<p class="okmsg" role="status">${msg}</p>` : ''}${err ? html`<p class="err" role="alert">${err}</p>` : ''}
  <section class="card"><h2>New migration project</h2>${f('/app/migrate/create', csrf, html`<label>Name <input name="name" required maxlength="120"></label>
    <label>Source <select name="source">${s.profiles.map((p: any) => html`<option value="${p.key}">${p.label}</option>`)}</select></label>`, 'Create', 'stack')}
    <p class="hint">Universal CSV columns. clients: source_id, name, email · matters: source_id, client_source_id, number, title, status (open|closed), parties, adverse_parties (separate names with ;), opened_on, closed_on · trust_balances: source_id, matter_source_id, balance, as_of. Other sources are planned and not available.</p></section>
  ${s.projects.map((p: any) => html`<section class="card"><h2>${p.name}</h2><p class="hint">${p.source} · status <b>${p.status}</b> · ${p.staged} staged row(s)${p.plan_hash ? ` · plan ${String(p.plan_hash).slice(0, 12)}` : ''}</p>
    ${p.last_result ? html`<details><summary>Last ${p.last_kind}</summary><pre class="wrap">${JSON.stringify(p.last_result, null, 2)}</pre></details>` : ''}
    ${['draft', 'staged', 'dry_run_ok', 'approved'].includes(p.status) ? f('/app/migrate/stage', csrf, html`${pid(p.id)}<label>File type <select name="entity"><option value="client">Clients</option><option value="matter">Matters</option><option value="trust_balance">Trust balances (report only)</option></select></label>
      <label>CSV content <textarea name="csv" rows="5" required></textarea></label>`, 'Stage file', 'stack') : ''}
    ${['draft', 'staged', 'dry_run_ok', 'approved'].includes(p.status) ? f('/app/migrate/quarantine-mode', csrf, html`${pid(p.id)}<input type="hidden" name="on" value="${p.quarantine ? '0' : '1'}">`,
      p.quarantine ? 'Quarantine mode on: turn off (errors block)' : 'Turn on quarantine mode (set unresolved rows aside)') : ''}
    ${['staged', 'dry_run_ok'].includes(p.status) ? f('/app/migrate/dry-run', csrf, pid(p.id), 'Dry run (no changes)') : ''}
    ${p.status === 'dry_run_ok' && isOwner && p.created_by !== me.id ? f('/app/migrate/approve', csrf, html`${pid(p.id)}<input type="hidden" name="hash" value="${p.plan_hash}">`, 'Approve this exact plan') : ''}
    ${p.status === 'dry_run_ok' && (!isOwner || p.created_by === me.id) ? html`<p class="hint">A firm owner other than the project creator approves the plan.</p>` : ''}
    ${p.status === 'approved' ? f('/app/migrate/import', csrf, pid(p.id), 'Import approved plan') : ''}
    ${p.quarantine?.length ? html`<h3>Quarantined rows (${p.quarantine.length} open)</h3><p class="hint">Fix these in a later project from the same source, or discard each with a reason. Cutover waits until none are open.</p>
      <table><thead><tr><th>Type</th><th>Source ID</th><th>Row</th><th>Why</th><th></th></tr></thead><tbody>${p.quarantine.map((r: any) => html`<tr><td>${r.entity}</td><td>${r.source_id}</td><td>${r.row}</td><td>${r.errors.join('; ')}</td>
      <td>${f('/app/migrate/discard', csrf, html`<input type="hidden" name="row" value="${r.id}"><input name="reason" aria-label="Reason for discarding ${r.source_id}" required minlength="5" maxlength="300" placeholder="Reason">`, 'Discard')}</td></tr>`)}</tbody></table>` : ''}
    ${p.status === 'imported' ? html`${f('/app/migrate/reconcile', csrf, pid(p.id), 'Reconcile')}${f('/app/migrate/rollback', csrf, pid(p.id), 'Roll back')}${isOwner ? f('/app/migrate/cutover', csrf, pid(p.id), 'Cut over') : ''}` : ''}
  </section>`)}`;
}
