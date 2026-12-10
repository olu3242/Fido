// B08 views: firm subscription/seats/usage/export (owner, manager) and platform tenants (metadata only).
import { html, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';

const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html | string, button: string, cls = 'inl') => html`<form method="post" action="${action}" class="${cls}">${k(csrf)}${body}<button class="btn">${button}</button></form>`;
const status = (msg?: string | null, err?: string | null) => html`${msg ? html`<p class="okmsg" role="status">${msg}</p>` : ''}${err ? html`<p class="err" role="alert">${err}</p>` : ''}`;

export function subscriptionView(s: any, owner: boolean, csrf: string, msg?: string | null, err?: string | null): Html {
  const p = s.plan;
  return html`<header class="ph"><h1>Plan and data</h1><p class="hint">Your firm's subscription to Fido. This is separate from client billing and client trust funds. Subscription billing runs in <b>mock</b> mode: no charges are made.</p></header>${status(msg, err)}
  <section class="card"><h2>${p.name}</h2><p>Status: <b>${p.status}</b>${p.trial_ends_at ? html` · trial ends ${new Date(p.trial_ends_at).toISOString().slice(0, 10)}` : ''} · ${p.monthly_price_cents == null ? 'pricing not set' : p.monthly_price_cents === 0 || p.monthly_price_cents === '0' ? 'no charge' : ''}</p>
    <p>Seats: <b>${p.seats}</b> of ${p.seat_limit} (active members plus open invitations)</p>
    <p>Included: ${p.entitlements.join(', ').replace(/_/g, ' ')}</p><p class="hint">Plan changes are made by Fido platform staff during the pilot.</p></section>
  <section class="card"><h2>Usage</h2>${s.usage.length ? html`<table class="tbl"><thead><tr><th>Period</th><th>Metric</th><th class="num">Quantity</th></tr></thead><tbody>${s.usage.map((u: any) => html`<tr><td>${u.period}</td><td>${u.metric.replace(/_/g, ' ')}</td><td class="num">${u.quantity}</td></tr>`)}</tbody></table>` : html`<p class="empty">No usage snapshot yet.</p>`}</section>
  <section class="card"><h2>Export your data</h2><p>Download everything you can see as JSON, with document revisions and a manifest of counts and hashes. Identities, MFA, sessions and secrets are never exported. Restricted matters you are not on are excluded and counted.</p>
    ${owner ? f('/app/admin/export', csrf, '', 'Create and download export') : html`<p class="hint">An owner creates exports.</p>`}
    ${s.exports.length ? html`<ul class="plain">${s.exports.map((e: any) => html`<li>${new Date(e.created_at).toISOString().slice(0, 16).replace('T', ' ')} UTC · sha256 ${e.sha256.slice(0, 16)}… · ${e.excluded?.restricted_matters_not_visible ?? 0} restricted matter(s) excluded</li>`)}</ul>` : ''}</section>`;
}

export function tenantsView(rows: any[], csrf: string, msg?: string | null, err?: string | null): Html {
  return html`<header class="ph"><h1>Tenants</h1><p class="hint">Counts and lifecycle only. Platform staff have no firm membership and cannot open matters, clients or documents.</p></header>${status(msg, err)}
  <section class="card"><div class="scroll"><table class="tbl"><thead><tr><th>Firm</th><th>Status</th><th>Plan</th><th class="num">Seats</th><th class="num">Open matters</th><th class="num">Portal accounts</th><th class="num">Agent runs (month)</th><th class="num">Storage</th><th>Actions</th></tr></thead><tbody>
  ${rows.map(t => html`<tr><td>${t.name}<small>${t.environment} · exports ${t.exports}</small></td><td>${t.status}</td><td>${t.plan_key}<small>${t.sub_status}</small></td><td class="num">${t.seats}/${t.seat_limit}</td><td class="num">${t.open_matters}</td><td class="num">${t.portal_accounts}</td><td class="num">${t.agent_runs_month}</td><td class="num">${Math.round(Number(t.storage_bytes) / 1024)} KB</td>
    <td>${t.status !== 'offboarded' ? f('/app/platform/tenants/status', csrf, html`<input type="hidden" name="firm" value="${t.id}"><select name="status" aria-label="New status for ${t.name}">${t.status === 'suspended' ? html`<option value="active">Reactivate</option>` : html`<option value="suspended">Suspend</option>`}<option value="offboarded">Offboard</option></select><label>Reason <input name="reason" required minlength="5"></label>`, 'Apply') : ''}
      ${f('/app/platform/tenants/plan', csrf, html`<input type="hidden" name="firm" value="${t.id}"><select name="plan" aria-label="Plan for ${t.name}"><option value="pilot">Pilot</option><option value="core_draft">Core (draft)</option><option value="practice_draft">Practice (draft)</option></select>
        <select name="status" aria-label="Subscription status for ${t.name}"><option value="pilot">pilot</option><option value="trialing">trialing</option><option value="active">active</option><option value="past_due">past due</option><option value="cancelled">cancelled</option></select><label>Trial days <input name="trial" type="number" min="0" max="120" value="14" size="3"></label>`, 'Set plan')}</td></tr>`)}
  </tbody></table></div></section>`;
}

/** Platform operations: readiness, integrations (modes), security event counts. No tenant content. */
export function opsView(ready: any, summary: any): Html {
  const row = (k: string, v: any) => html`<tr><th scope="row">${k}</th><td>${v}</td></tr>`;
  return html`<header class="ph"><h1>Operations</h1><p class="hint">Readiness, integration modes and security event counts for the last 24 hours. Mock modes are simulations and never count as confirmation.</p></header>
  <section class="card"><h2>Readiness: ${ready.ok ? 'ready' : 'not ready'}</h2><table class="tbl"><tbody>${Object.entries(ready.checks).map(([k, c]: [string, any]) => row(k, `${c.ok ? 'ok' : 'FAILING'}${c.detail ? ' · ' + c.detail : ''}`))}</tbody></table></section>
  <section class="card"><h2>Integrations</h2><table class="tbl"><tbody>${Object.entries(ready.integrations).map(([k, v]) => row(k, String(v)))}</tbody></table>
    <p class="hint">No live provider is approved or certified. Live payment, e-signature, email and AI adapters refuse to run until certification.</p></section>
  <section class="card"><h2>Background work</h2><table class="tbl"><tbody>${row('Outbox pending', summary.outbox_pending)}${row('Jobs', JSON.stringify(summary.jobs))}
    ${summary.workers.map((w: any) => row('Worker ' + w.worker, `last beat ${w.age_s}s ago`))}${row('Schema migrations', summary.migrations)}</tbody></table></section>
  <section class="card"><h2>Security events (24 h)</h2>${Object.keys(summary.security).length ? html`<table class="tbl"><tbody>${Object.entries(summary.security).map(([k, v]) => row(k, String(v)))}</tbody></table>` : html`<p>None recorded.</p>`}</section>`;
}
