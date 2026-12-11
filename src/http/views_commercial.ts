// B08 views: firm subscription/seats/usage/export (owner, manager) and platform tenants (metadata only).
import { html, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';
import { facts, head, kpi, kpiRow, meters, tag, type Tone } from './ui.ts';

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

const ENV_TONE: Record<string, Tone> = { production: 'ok', staging: 'info', demo: 'warn' };
const TENANT_TONE: Record<string, Tone> = { active: 'ok', onboarding: 'info', suspended: 'warn', offboarded: 'mute' };
const kb = (b: any) => { const n = Number(b) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB'; };

export function tenantsView(rows: any[], csrf: string, msg?: string | null, err?: string | null): Html {
  const seats = rows.reduce((s, t) => s + Number(t.seats || 0), 0);
  return html`<header class="ph"><h1>Tenants</h1><p class="hint">Counts and lifecycle only. Platform staff have no firm membership and cannot open matters, clients or documents.</p></header>${status(msg, err)}
  ${kpiRow([kpi('Firms', rows.length), kpi('Active', rows.filter(t => t.status === 'active').length, undefined, 'ok'), kpi('Suspended', rows.filter(t => t.status === 'suspended').length, undefined, rows.some(t => t.status === 'suspended') ? 'warn' : undefined),
    kpi('Seats in use', seats), kpi('Open matters', rows.reduce((s, t) => s + Number(t.open_matters || 0), 0), 'count only')])}
  ${rows.length ? rows.map(t => html`<article class="card tenant">
    <div class="ch"><h2>${t.name}</h2><div class="ch-a">${tag(t.status, TENANT_TONE[t.status] ?? 'mute')}${tag(t.environment, ENV_TONE[t.environment] ?? 'mute')}</div></div>
    <div class="tenant-body">
      <div>${meters([{ label: 'Seats', n: Number(t.seats), figure: `${t.seats} of ${t.seat_limit}` }], Number(t.seat_limit) || 1, 'Seat use')}
        ${facts([['Plan', html`${t.plan_key} ${tag(t.sub_status, 'info')}`], ['Open matters', t.open_matters], ['Portal accounts', t.portal_accounts], ['Agent runs (month)', t.agent_runs_month], ['Storage', kb(t.storage_bytes)], ['Exports', t.exports]])}</div>
      <div class="tenant-manage">
        ${t.status !== 'offboarded' ? f('/app/platform/tenants/status', csrf, html`<h3>Lifecycle</h3><input type="hidden" name="firm" value="${t.id}"><label>Action <select name="status" aria-label="New status for ${t.name}">${t.status === 'suspended' ? html`<option value="active">Reactivate</option>` : html`<option value="suspended">Suspend</option>`}<option value="offboarded">Offboard</option></select></label><label>Reason <input name="reason" required minlength="5" placeholder="At least 5 characters"></label>`, 'Apply', 'pa-form pa-box') : html`<div class="pa-box"><h3>Lifecycle</h3><p class="empty">Offboarded. No further changes.</p></div>`}
        ${f('/app/platform/tenants/plan', csrf, html`<h3>Plan</h3><input type="hidden" name="firm" value="${t.id}"><label>Plan <select name="plan" aria-label="Plan for ${t.name}"><option value="pilot">Pilot</option><option value="core_draft">Core (draft)</option><option value="practice_draft">Practice (draft)</option></select></label>
          <label>Subscription <select name="status" aria-label="Subscription status for ${t.name}"><option value="pilot">pilot</option><option value="trialing">trialing</option><option value="active">active</option><option value="past_due">past due</option><option value="cancelled">cancelled</option></select></label><label>Trial days <input name="trial" type="number" min="0" max="120" value="14"></label>`, 'Set plan', 'pa-form pa-box')}
      </div></div></article>`) : html`<section class="card"><p class="empty">No tenants.</p></section>`}`;
}

/** Platform operations: readiness, integration modes, background work, security event counts. No tenant content. */
const CHECK: Record<string, string> = { database: 'Database', migrations: 'Schema migrations', worker: 'Worker heartbeat', app_role: 'Request role separation', dead_letters: 'Dead-letter queue' };
const INTEGRATION: Record<string, string> = { identity: 'Identity', saas_billing: 'SaaS billing', email: 'Email', payments: 'Client payments', signing: 'E-signature', ai: 'AI model', storage: 'Document storage', runtime: 'Runtime' };
const SEC: Record<string, string> = { rate_limited: 'Rate limited', webhook_rejected: 'Webhook rejected', forbidden: 'Forbidden', server_error: 'Server error' };
const modeTone = (v: string): Tone => v === 'live' ? 'ok' : v === 'mock' || v === 'unverified' ? 'warn' : 'info';
export function opsView(ready: any, summary: any): Html {
  const jobs: Record<string, number> = summary.jobs ?? {};
  const dead = Number(jobs.dead ?? 0), sec = Object.values(summary.security ?? {}).reduce((a: number, b: any) => a + Number(b), 0);
  return html`<header class="ph"><h1>Operations</h1><p class="hint">Readiness, integration modes and security event counts for the last 24 hours. Mock modes are simulations and never count as confirmation.</p></header>
  ${kpiRow([kpi('Readiness', ready.ok ? 'Ready' : 'Not ready', `${Object.values(ready.checks).filter((c: any) => c.ok).length} of ${Object.keys(ready.checks).length} checks pass`, ready.ok ? 'ok' : 'bad'),
    kpi('Migrations', summary.migrations, 'applied'), kpi('Outbox pending', summary.outbox_pending, 'events awaiting dispatch', Number(summary.outbox_pending) > 100 ? 'warn' : undefined),
    kpi('Dead letters', dead, dead ? 'jobs need review' : 'none', dead ? 'bad' : 'ok'), kpi('Security events', sec, 'last 24 h', sec ? 'warn' : undefined)])}
  <div class="pa-grid">
    <section class="card">${head(`Readiness: ${ready.ok ? 'ready' : 'not ready'}`, tag(ready.ok ? 'Ready' : 'Not ready', ready.ok ? 'ok' : 'bad'))}
      <ul class="pa-checks-list">${Object.entries(ready.checks).map(([k, c]: [string, any]) => html`<li>${!c.ok ? tag('Failing', 'bad') : k === 'app_role' && /share/.test(c.detail ?? '') ? tag('OK here', 'warn') : tag('OK', 'ok')}<span><b>${CHECK[k] ?? k}</b>${c.detail ? html`<small>${c.detail}</small>` : ''}</span></li>`)}</ul></section>
    <section class="card">${head('Integrations')}
      <ul class="pa-modes">${Object.entries(ready.integrations).map(([k, v]) => html`<li><span>${INTEGRATION[k] ?? k}</span>${tag(String(v), modeTone(String(v)))}</li>`)}</ul>
      <p class="hint">No live provider is approved or certified. Live payment, e-signature, email and AI adapters refuse to run until certification.</p></section>
    <section class="card">${head('Background work')}
      ${facts([['Outbox pending', summary.outbox_pending], ...(Object.keys(jobs).length ? Object.entries(jobs).map(([s, n]) => [`Jobs · ${s}`, n] as [string, any]) : [['Jobs', 'none'] as [string, any]]),
        ...summary.workers.map((w: any) => [`Worker ${w.worker}`, `last beat ${w.age_s}s ago`] as [string, any]), ['Schema migrations', summary.migrations]])}</section>
    <section class="card">${head('Security events (24 h)')}
      ${Object.keys(summary.security).length ? meters(Object.entries(summary.security).map(([k, v]) => ({ label: SEC[k] ?? k, note: k, n: Number(v) })), Math.max(...Object.values(summary.security).map(Number)), 'Security events by kind') : html`<p class="empty">None recorded.</p>`}</section>
  </div>`;
}
