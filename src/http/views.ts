// Server-rendered workspace views. No client JS required; all data is already authorized.
import { html, raw, type Html } from './html.ts';
import { matterProcess } from './process_chevrons.ts';
import { WORKSPACES, type Workspace } from '../domain/policy.ts';
import { waitingText, waitingTotal, type Actor, type Blocker, type MatterSummary } from '../workspaces/read.ts';
import { head, kpi, kpiRow, meters, tag } from './ui.ts';
import { supabaseSignInFields, continuationField, authQuery } from './views_supabase.ts';

const STAGE: Record<string, string> = {
  inquiry: 'Inquiry', triage: 'Triage', conflict_review: 'Conflict review', engagement: 'Engagement', opening: 'Opening',
  active: 'Active', closing: 'Closing', closed: 'Closed', reopened: 'Reopened', retention: 'Retention', declined: 'Declined',
};
const BILLING: Record<string, string> = {
  none: 'No billing yet', invoiced: 'Invoiced', payment_pending_verification: 'Payment pending verification',
  paid: 'Paid (provider confirmed)', paid_simulated: 'Paid (simulated, mock provider)', refunded: 'Refunded', disputed: 'Disputed',
};
const ROLE: Record<string, string> = { owner: 'Owner', manager: 'Practice manager', lawyer: 'Lawyer', intake: 'Intake', paralegal: 'Paralegal', finance: 'Finance' };
/** Role colour key: each role, and the workspace it opens, has its own accent (class r-<role>, app.css).
 *  Colour is never the only signal: the role name is always printed beside it. */
export const roleChip = (r: string, extra = '') => html`<span class="chip r-${ROLE[r] ? r : 'platform'}${extra}"><i aria-hidden="true"></i>${ROLE[r] ?? 'Platform admin'}</span>`;
const roleStripe = (roles: string[]) => html`<span class="stripe" aria-hidden="true">${(roles.length ? roles : ['platform']).map(r => html`<i class="r-${ROLE[r] ? r : 'platform'}"></i>`)}</span>`;
const KIND: Record<string, string> = { responsible: 'Responsible lawyer', reviewing: 'Reviewing lawyer', assigned: 'Assigned lawyer', backup: 'Backup', intake: 'Intake', team: 'Team' };
const money = (c: number | string, cur = 'USD') => `${cur === 'USD' ? '$' : cur + ' '}${(Number(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
const day = (d: string | Date | null) => d ? new Date(d).toISOString().slice(0, 10) : '—';
const when = (d: string | Date) => new Date(d).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
const mark = '/assets/fido-mark.png';

export const stageBadge = (s: string) => html`<span class="badge st-${s}">${STAGE[s] ?? s}</span>`;
const sev = (b: Blocker) => html`<li class="blk ${b.severity}"><span>${b.text}</span><small>Who can clear it: ${b.clearedBy}</small></li>`;

export type NavExtra = { href: string; label: string; key: string };
export function layout(o: { title: string; actor?: Actor; active?: string; body: Html; q?: string; nav?: NavExtra[]; badge?: string; noSearch?: boolean; theme?: Workspace | 'platform' | 'client' }): string {
  const a = o.actor;
  const ws = o.active && o.active in WORKSPACES ? o.active as Workspace : null;
  const theme = ws ?? o.theme ?? a?.workspaces[0] ?? (a ? 'platform' : null);
  return '<!doctype html>' + html`<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${o.title} · Fido</title><link rel="icon" href="${mark}"><meta name="theme-color" content="#13233F">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Serif+Text&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/app/static/app.css">
${o.active === 'command' ? html`<link rel="stylesheet" href="/app/static/command.css"><script defer src="/app/static/command.js"></script>` : ''}
${o.active === 'owner' ? html`<link rel="stylesheet" href="/app/static/owner-analytics.css"><script defer src="/app/static/owner-analytics.js"></script>` : ''}
</head><body class="${a ? 'app' : 'bare'}${theme ? ` ws r-${theme}` : ''}" ${ws ? raw(`data-ws="${ws}"`) : ''}>
<a class="skip" href="#main">Skip to content</a>
${a ? html`<aside class="side" aria-label="Workspace navigation">
  <a class="brand" href="/app"><img src="${mark}" alt="">Fido</a>
  <div class="who"><strong>${a.name}</strong><small>${a.title ?? ''} · ${a.firmName}</small>
    <div class="chips">${a.roles.length ? a.roles.map(r => roleChip(r)) : roleChip('platform')}</div>
    <span class="demo">${o.badge ?? 'Private demo session'}</span></div>
  ${o.active === 'command' ? html`<button type="button" class="cc-menu" aria-controls="workspace-nav workspace-exit" aria-expanded="true" hidden>Workspace menu</button>` : ''}
  ${o.active === 'owner' ? html`<button type="button" class="oa-menu" aria-controls="workspace-nav workspace-exit" aria-expanded="true" hidden>Workspace menu</button>` : ''}
  <nav id="workspace-nav"><ul>
    ${o.nav?.filter(n => n.key === 'command').map(n => html`<li><a href="${n.href}" ${o.active === n.key ? raw('aria-current="page"') : ''}>${n.label}</a></li>`)}
    ${a.workspaces.map((w: Workspace) => html`<li><a class="wsl r-${w}" href="/app/w/${w}" ${o.active === w ? raw('aria-current="page"') : ''}><i aria-hidden="true"></i>${WORKSPACES[w].label}</a></li>`)}
    ${a.firmId ? html`<li><a href="/app/matters" ${o.active === 'matters' ? raw('aria-current="page"') : ''}>Matters</a></li>` : ''}
    ${o.nav?.filter(n => n.key !== 'command').map(n => html`<li><a href="${n.href}" ${o.active === n.key ? raw('aria-current="page"') : ''}>${n.label}</a></li>`)}
  </ul></nav>
  <form method="post" action="/app/sign-out" class="out" id="workspace-exit"><button>Sign out</button></form>
  ${a.agentsPaused ? html`<p class="paused">Agents paused by owner</p>` : ''}
</aside>` : ''}
<main id="main" class="main">
  ${ws ? html`<p class="wsbar"><i aria-hidden="true"></i>${WORKSPACES[ws].label}<span>Viewing as ${ROLE[WORKSPACES[ws].role]}</span></p>` : ''}
  ${a && !o.noSearch ? html`<form class="search" role="search" action="/app/search"><label for="q" class="sr">Search matters and documents</label>
    <input id="q" name="q" type="search" placeholder="Search matters, clients, documents" value="${o.q ?? ''}"></form>` : ''}
  ${o.body}
  <footer class="foot">Private demo · Simulated providers and records · Not legal advice</footer>
</main></body></html>`.__html;
}

export function signInPage(dir: { person_id: string; name: string; firm_id: string | null; firm: string; title: string | null; roles: string[] }[], error?: string, idp: { oidc: boolean; mock: boolean; supabase?: boolean; persona?: string; continuation?: string } = { oidc: false, mock: false }): string {
  const firms = [...new Set(dir.map(d => d.firm))];
  return layout({ title: 'Sign in', body: html`<section class="signin">
    <div class="hero"><a class="brand" href="/"><img src="${mark}" alt="" width="44" height="44">Fido</a><h1>Sign in to Fido</h1>
    ${idp.supabase ? supabaseSignInFields(idp) : ''}
    ${idp.oidc ? html`<p><a class="btn" href="/app/auth/oidc/start${authQuery(undefined, idp.continuation)}">Sign in with your identity provider</a> <small>Staff MFA required</small></p>` : !idp.supabase ? html`<p>Account sign-in is awaiting identity-provider configuration.</p>` : ''}
    ${idp.mock ? html`<form method="post" action="/app/sign-in" class="row"><input type="hidden" name="provider" value="mock">${continuationField(idp.continuation)}<label class="sr" for="mockemail">Email</label>
      <input id="mockemail" name="email" type="email" placeholder="you@firm.example" required><button class="btn">Test identity sign-in</button></form>
      <p class="note">Test identity provider (mock): staging only, not production authentication, followed by real TOTP MFA. Refused in production.</p>` : ''}
    ${dir.length ? html`<h2 style="color:#fff">Seeded workspaces</h2><p>Sign in as a fictional persona to see the workspace their roles allow. Firms, people and matters here are fictional demo data.</p>
    <p class="note">Demo sign-in for demo firms only, without MFA. Disabled in production.</p>` : ''}
    ${error ? html`<p class="err" role="alert">${error}</p>` : ''}</div>
    ${firms.map(f => html`<h2>${f}</h2><ul class="personas">${dir.filter(d => d.firm === f).map(d => html`<li>
      <form method="post" action="/app/sign-in">${continuationField(idp.continuation)}<input type="hidden" name="person" value="${d.person_id}"><input type="hidden" name="firm" value="${d.firm_id ?? ''}">
      <button>${roleStripe(d.roles)}<strong>${d.name}</strong><small>${d.title ?? ''}</small><span class="chips">${d.roles.length ? d.roles.map(r => roleChip(r)) : roleChip('platform')}</span></button></form></li>`)}</ul>`)}
  </section>` });
}

// ---------- shared blocks ----------
function matterRow(m: MatterSummary, extra?: Html) {
  const blocks = m.blockers.filter(b => b.severity === 'block').length;
  return html`<tr><td><a href="/app/matters/${m.id}">${m.number}</a>${m.restricted ? html` <span class="pill lock">Restricted</span>` : ''}${m.access === 'billing' ? html` <span class="pill">Billing access</span>` : ''}</td>
    <td>${m.title}<small>${m.client}</small>${m.practice ? html`<small><span class="pill">${m.practice.name} · v${m.practice.version}</span></small>` : ''}</td><td>${stageBadge(m.stage)}</td>
    <td>${m.owner ? html`${m.owner.name}${m.owner.kind === 'intake' ? html`<small>Intake owner</small>` : ''}` : html`<span class="muted">${m.access === 'billing' ? '—' : 'None'}</span>`}</td>
    <td>${m.next ? html`${m.next.title}<small class="${m.next.overdue ? 'late' : ''}">${m.next.assignee ?? ''}${m.next.due_on ? ' · due ' + m.next.due_on : ''}</small>` : html`<span class="muted">—</span>`}</td>
    <td>${blocks ? tag(`${blocks} blocker${blocks > 1 ? 's' : ''}`, 'warn') : tag('Clear', 'ok')}</td>${extra ?? ''}</tr>`;
}
export function matterTable(ms: MatterSummary[], empty = 'No matters here.') {
  if (!ms.length) return html`<p class="empty">${empty}</p>`;
  return html`<div class="tw"><table class="tbl mt"><thead><tr><th>Matter</th><th>Title</th><th>Stage</th><th>Owner</th><th>Next action</th><th>Status</th></tr></thead>
    <tbody>${ms.map(m => matterRow(m))}</tbody></table></div>`;
}
const page = (title: string, sub: string, body: Html) => html`<header class="ph"><h1>${title}</h1><p>${sub}</p></header>${body}`;
function tasksList(tasks: any[], empty = 'No open tasks.') {
  if (!tasks.length) return html`<p class="empty">${empty}</p>`;
  return html`<ul class="list">${tasks.map(t => html`<li><a href="/app/matters/${t.matter_id}">${t.number}</a> ${t.title}<small class="${t.overdue ? 'late' : ''}">${t.due_on ? 'Due ' + t.due_on : 'No due date'}${t.overdue ? ' · overdue' : ''}</small></li>`)}</ul>`;
}
/** Matters where a client is waiting on the firm in the portal. Links go to the matter's portal panel. */
function clientsList(ms: MatterSummary[], empty = 'No client is waiting on the firm.') {
  if (!ms.length) return html`<p class="empty">${empty}</p>`;
  return html`<ul class="list">${ms.map(m => html`<li><a href="/app/matters/${m.id}#portal">${m.number}</a> ${m.title}
    <small>${tag(waitingText(m.portal!), m.stage === 'closing' ? 'bad' : 'warn')} ${m.portal!.uploads ? 'Files stay out of the matter until someone accepts them.' : ''}</small></li>`)}</ul>`;
}
const clientsCard = (ms: MatterSummary[], title = 'Clients waiting in the portal', empty?: string) =>
  html`<section class="card" id="clients">${head(title, html`<span class="hint">${ms.length}</span>`)}${clientsList(ms, empty)}<p class="hint"><a href="/app/portal">Open the client portal page</a></p></section>`;
const waitingKpi = (ms: MatterSummary[], sub = 'matters with client items') => { const n = ms.reduce((t, m) => t + waitingTotal(m.portal), 0);
  return kpi('Client items waiting', n, n ? `${ms.length} ${sub}` : 'none', n ? 'warn' : 'ok'); };
function reviewList(rs: any[]) {
  if (!rs.length) return html`<p class="empty">Nothing awaiting your decision.</p>`;
  return html`<ul class="list">${rs.map(r => html`<li><a href="/app/matters/${r.matter_id}#actions">${r.number}</a> ${r.kind.replace(/_/g, ' ')}
    <small>${r.submitter ? 'Submitted by ' + r.submitter : 'Proposed by ' + r.proposed_by_agent} · ${(r.evidence as any[]).map((e: any) => 'r' + e.revision).join(', ')} · decisions open in step 3</small></li>`)}</ul>`;
}

// ---------- dashboards ----------
// Every role dashboard shares the platform admin display system (ui.ts): a KPI row, card headers with a
// count aside, pills with symbol + text, meters with figures, and tables that become labelled cards on phones.
const n = (xs: unknown[]) => html`<span class="hint">${xs.length}</span>`;
const late = (ts: any[]) => ts.filter(t => t.overdue).length;
const tone = (v: number, bad: 'bad' | 'warn' = 'bad') => (v ? bad : 'ok') as 'bad' | 'warn' | 'ok';
export function ownerView(d: any) {
  const stages = Object.entries(d.stages as Record<string, number>), open = stages.reduce((a, [, v]) => a + v, 0);
  return page('Owner dashboard', 'Firm policy, AI controls and authorized reporting.', html`
  ${kpiRow([kpi('Open matters', d.matters.length, 'you can see'), kpi('Restricted matters (no access)', d.restrictedHidden, 'counted, not shown', 'info'),
    kpi('Stale approvals', d.staleCaught, 'caught after evidence changed', d.staleCaught ? 'warn' : undefined), kpi('Agent proposals', d.agentProposals, 'awaiting review', d.agentProposals ? 'info' : undefined),
    kpi('Missing owner or next action', d.br1.length, d.br1.length ? 'needs attention' : 'none', tone(d.br1.length)), waitingKpi(d.clients)])}
  <p class="hint">Restricted matters are counted, not shown. Owners open them only with an explicit grant. <a href="/app/tasks">Open the task overview</a></p>
  <div class="pa-grid">
    <section class="card">${head('By stage', html`<span class="hint">${open} open</span>`)}${meters(stages.map(([s, v]) => ({ label: STAGE[s] ?? s, n: v })), open, 'Open matters by stage', 'No open matters.')}</section>
    <section class="card">${head('AI controls', tag(d.agentsPaused ? 'Paused' : 'Enabled', d.agentsPaused ? 'warn' : 'ok'))}<p>Agents propose; people decide. Pausing stops new proposals for the whole firm, and the manual workflow always stays available.</p>
      <p><a href="/app/agents">Open the agent queue</a></p></section>
  </div>
  <section class="card">${head('Blocked matters', n(d.blocked))}${matterTable(d.blocked, 'No blocked matters.')}</section>`);
}
export function managerView(d: any) {
  const max = Math.max(1, ...d.staffing.map((s: any) => s.responsible + s.reviewing + s.assigned));
  return page('Practice manager dashboard', 'Staffing, routing, coverage and escalation.', html`
  ${kpiRow([kpi('Awaiting routing', d.routing.length, 'inquiries without a lawyer', d.routing.length ? 'warn' : 'ok'), kpi('Overdue next actions', d.overdue.length, d.overdue.length ? 'past due' : 'none', tone(d.overdue.length)),
    kpi('Missing owner or next action', d.br1.length, d.br1.length ? 'needs attention' : 'none', tone(d.br1.length)), kpi('Restricted matters (no access)', d.restrictedHidden, 'counted, not shown', 'info'), waitingKpi(d.clients)])}
  <section class="card">${head('Route intake', n(d.routing))}${matterTable(d.routing, 'Every inquiry has a responsible lawyer.')}</section>
  <section class="card">${head('Overdue next actions', n(d.overdue))}${matterTable(d.overdue, 'Nothing overdue.')}</section>
  ${clientsCard(d.clients)}
  <section class="card">${head('Lawyer coverage', html`<span class="hint">Assignments per lawyer</span>`)}
    <div class="m-notes">${meters(d.staffing.map((s: any) => ({ label: s.name, n: s.responsible + s.reviewing + s.assigned, figure: String(s.responsible + s.reviewing + s.assigned),
      note: `${s.responsible} responsible · ${s.reviewing} reviewing · ${s.assigned} assigned` })), max, 'Assignments per lawyer', 'No lawyers yet.')}</div>
  <p class="hint">Counts cover matters you can see. Restricted matters are excluded.</p></section>`);
}
export function lawyerView(d: any) {
  return page('Lawyer workspace', 'Your matters, reviews and deadlines to confirm.', html`
  ${kpiRow([kpi('Reviews', d.reviews.length, 'awaiting your decision', d.reviews.length ? 'info' : undefined), kpi('Candidate deadlines', d.deadlines.length, 'unverified until you confirm', d.deadlines.length ? 'warn' : 'ok'),
    kpi('My matters', d.matters.length, 'current assignments'), kpi('Overdue tasks', late(d.tasks), `of ${d.tasks.length} open`, tone(late(d.tasks))), waitingKpi(d.clients, 'of your matters')])}
  ${d.clients.length ? clientsCard(d.clients, 'Clients waiting on you') : ''}
  <div class="pa-grid"><section class="card">${head('Review queue', n(d.reviews))}${reviewList(d.reviews)}</section>
  <section class="card">${head('Candidate deadlines to confirm', n(d.deadlines))}${d.deadlines.length ? html`<ul class="list">${d.deadlines.map((x: any) => html`<li><a href="/app/matters/${x.matter_id}#deadlines">${x.number}</a> ${x.title} · <b>${x.due_on}</b>
    <small>${tag('Candidate · unverified', 'warn')} ${x.doc_title} r${x.source_revision}, ${x.source_location}</small></li>`)}</ul>` : html`<p class="empty">No candidate deadlines.</p>`}</section></div>
  <section class="card">${head('My matters', n(d.matters))}${matterTable(d.matters, 'No current assignments.')}</section>
  <section class="card">${head('My tasks', html`${n(d.tasks)} <a href="/app/tasks">Task overview</a>`)}${tasksList(d.tasks)}</section>`);
}
export function intakeView(d: any) {
  return page('Intake queue', 'Inquiries you own and agent summaries to check.', html`
  ${kpiRow([kpi('Agent proposals', d.reviews.length, 'to check', d.reviews.length ? 'info' : undefined), kpi('My inquiries', d.matters.length, 'you own'),
    kpi('Open tasks', d.tasks.length, `${late(d.tasks)} overdue`, tone(late(d.tasks)))])}
  <section class="card">${head('Agent proposals to check', n(d.reviews))}${reviewList(d.reviews)}</section>
  <section class="card">${head('My inquiries', n(d.matters))}${matterTable(d.matters, 'No inquiries assigned to you.')}</section>
  <section class="card">${head('My tasks', n(d.tasks))}${tasksList(d.tasks)}</section>`);
}
export function paralegalView(d: any) {
  const due = d.tasks.filter((t: any) => t.due_on).length;
  return page('Paralegal tasks', 'Work assigned to you across your matters.', html`
  ${kpiRow([kpi('Open tasks', d.tasks.length, 'assigned to you'), kpi('Overdue', late(d.tasks), late(d.tasks) ? 'past due' : 'none', tone(late(d.tasks))), kpi('With a due date', due, `${d.tasks.length - due} without`), waitingKpi(d.clients, 'of your matters')])}
  <section class="card">${head('My tasks', n(d.tasks))}${tasksList(d.tasks)}</section>
  ${clientsCard(d.clients, 'Clients waiting on your matters')}`);
}
export function financeView(d: any) {
  const unpaid = d.invoices.filter((i: any) => !['paid', 'void', 'refunded'].includes(i.status));
  return page('Finance queue', 'Verify payments. Mock and redirect results never count as confirmation.', html`
  ${kpiRow([kpi('Payments to verify', d.verify.length, 'reported, not confirmed', d.verify.length ? 'warn' : 'ok'),
    kpi('Open invoices', unpaid.length, money(unpaid.reduce((a: number, i: any) => a + Number(i.amount_cents), 0))), kpi('Trust snapshots', d.trust.length, 'external authority · read-only', 'info'),
    kpi('Open tasks', d.tasks.length, `${late(d.tasks)} overdue`, tone(late(d.tasks)))])}
  <section class="card">${head('Payments to verify', n(d.verify))}${d.verify.length ? html`<ul class="list">${d.verify.map((i: any) => html`<li><a href="/app/matters/${i.matter_id}#billing">${i.matter_number}</a> ${i.number} · ${money(i.amount_cents, i.currency)}
    <small>${tag('Not verified', 'warn')} Reported by payments provider (${i.payment_mode}) · ref ${i.external_ref}</small></li>`)}</ul>` : html`<p class="empty">Nothing to verify.</p>`}</section>
  <section class="card">${head('Invoices', n(d.invoices))}${invoiceTable(d.invoices, true)}</section>
  <section class="card">${head('Trust balances (external authority)', tag('Read-only', 'info'))}<p class="hint">Read-only snapshots. Trust is held by a firm-approved external authority in the pilot and is never mixed with operating records.</p>
  ${trustTable(d.trust)}</section>
  <section class="card">${head('My tasks', n(d.tasks))}${tasksList(d.tasks)}</section>`);
}
const INV_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'mute'> = { paid: 'ok', paid_simulated: 'warn', disputed: 'bad', draft: 'mute', void: 'mute', refunded: 'mute' };
function invoiceTable(inv: any[], withMatter = false) {
  if (!inv.length) return html`<p class="empty">No invoices.</p>`;
  return html`<table class="tbl rt"><thead><tr>${withMatter ? html`<th>Matter</th>` : ''}<th>Invoice</th><th>Amount</th><th>Status</th><th>Payment</th></tr></thead><tbody>
  ${inv.map(i => html`<tr>${withMatter ? html`<td data-label="Matter"><a href="/app/matters/${i.matter_id}#billing">${i.matter_number}</a></td>` : ''}<td data-label="Invoice">${i.number}<small>${i.description}</small></td><td data-label="Amount" class="num">${money(i.amount_cents, i.currency)}</td>
    <td data-label="Status">${tag(i.status.replace(/_/g, ' '), INV_TONE[i.status] ?? 'info')}</td><td data-label="Payment">${i.payment_status ? html`${i.payment_status}<small>${i.payment_mode} provider · ${i.payment_mode === 'mock' ? 'not confirmation' : i.external_ref}</small>` : '—'}</td></tr>`)}</tbody></table>`;
}
/** Native ledger balance (synthetic funds). Links to the per-matter ledger, never to the firm trust page. */
function trustLedgerBlock(w: any) {
  const rows: any[] = w.trustLedger ?? [];
  if (!rows.length) return '';
  return html`<h3>Trust ledger (Fido, synthetic funds)</h3><ul class="list">${rows.map(r => html`<li>${r.name}: <b>${money(r.balance_cents)}</b>
    <small>${r.lines} line${r.lines === 1 ? '' : 's'} · <a href="/app/trust/matter/${w.summary.id}">Matter ledger</a></small></li>`)}</ul>`;
}
function trustTable(t: any[]) {
  if (!t.length) return html`<p class="empty">No trust snapshots.</p>`;
  return html`<table class="tbl rt"><thead><tr><th>Matter</th><th>Authority</th><th>Balance</th><th>As of</th></tr></thead><tbody>
  ${t.map(x => html`<tr><td data-label="Matter">${x.number ?? '—'}</td><td data-label="Authority">${x.authority}<small>${x.mode} mode</small></td><td data-label="Balance" class="num">${money(x.balance_cents)}</td><td data-label="As of">${day(x.as_of)}</td></tr>`)}</tbody></table>`;
}

// ---------- matter list, search, matter workspace ----------
export const mattersView = (ms: MatterSummary[]) => page('Matters', 'Every matter you can see, with its owner, next action and status.', html`<section class="card">${matterTable(ms)}</section>`);

export function searchView(qs: string, r: { matters: any[]; documents: any[]; practiceFields?: any[] }) {
  return page(`Search: ${qs}`, 'Results include only matters and documents you can see.', html`
  <section class="card"><h2>Matters</h2>${r.matters.length ? html`<ul class="list">${r.matters.map(m => html`<li><a href="/app/matters/${m.id}">${m.number}</a> ${m.title} ${stageBadge(m.stage)}<small>${m.client}</small></li>`)}</ul>` : html`<p class="empty">No matching matters.</p>`}</section>
  <section class="card"><h2>Documents</h2>${r.documents.length ? html`<ul class="list">${r.documents.map(d => html`<li><a href="/app/matters/${d.matter_id}#documents">${d.number}</a> ${d.title}<small>Revision ${d.current_revision}</small></li>`)}</ul>` : html`<p class="empty">No matching documents.</p>`}</section>
  ${r.practiceFields ? html`<section class="card"><h2>Practice information</h2>${r.practiceFields.length ? html`<ul class="list">${r.practiceFields.map(field => html`<li><a href="/app/matters/${String(field.matterId)}#practice">${String(field.number)}</a> ${String(field.title)}<small>${String(field.practice)} · v${String(field.version)} · ${String(field.label)}</small><p class="wrap">${field.value != null && typeof field.value === 'object' ? JSON.stringify(field.value) : String(field.value ?? '')}</p></li>`)}</ul>` : html`<p class="empty">No matching practice information.</p>`}</section>` : ''}`);
}

export function matterView(w: any, panel?: Html) {
  const s: MatterSummary = w.summary, m = w.matter;
  const head = html`<header class="ph mh"><div><p class="crumb"><a href="/app/matters">Matters</a> / ${s.number}</p><h1>${s.title}</h1>
    <p>${s.client} · ${stageBadge(s.stage)} <span class="pill">${BILLING[s.billing_state]}</span>${s.restricted ? html` <span class="pill lock">Restricted</span>` : ''}${s.practice ? html` <span class="pill">${s.practice.name} · v${s.practice.version}</span>` : m ? html` <span class="pill">${m.template_name} · v${m.template_version}</span>` : ''}</p></div></header>`;
  if (s.access === 'billing') {
    return html`${head}<p class="note">Billing access only. Matter detail, documents and history need an assignment or grant.</p>
      <section class="card" id="billing"><h2>Billing</h2>${invoiceTable(w.invoices)}${trustLedgerBlock(w)}</section>
      ${w.trust.length ? html`<section class="card"><h2>Trust (external authority)</h2>${trustTable(w.trust)}</section>` : ''}`;
  }
  const blocks = s.blockers;
  return html`${head}
  <section class="card process-card" aria-label="Matter lifecycle"><h2>Matter lifecycle</h2>${matterProcess(s.stage)}</section>
  <section class="four" aria-label="Four answers">
    <div class="ans"><span>Who owns it?</span><b>${s.owner ? s.owner.name : 'No owner'}</b><small>${s.owner ? (s.owner.kind === 'intake' ? 'Intake owner until routed' : 'Responsible lawyer') : 'Needs a responsible lawyer'}</small></div>
    <div class="ans"><span>What happens next?</span><b>${s.next?.title ?? 'No next action'}</b><small class="${s.next?.overdue ? 'late' : ''}">${s.next ? `${s.next.assignee ?? ''}${s.next.due_on ? ' · due ' + s.next.due_on : ''}` : ''}</small></div>
    <div class="ans ${blocks.some(b => b.severity === 'block') ? 'blocked' : ''}"><span>What is blocking it?</span>${blocks.length ? html`<ul>${blocks.map(sev)}</ul>` : html`<b>Nothing</b>`}</div>
    <div class="ans"><span>What evidence supports it?</span>${s.evidence.length ? html`<ul class="ev">${s.evidence.map(e => html`<li>${e}</li>`)}</ul>` : html`<b>None yet</b>`}</div>
  </section>
  ${panel ?? ''}
  <div class="cols">
  <section class="card" id="actions"><h2>Proposals and approvals</h2>${w.actions.length ? w.actions.map((a: any) => html`<article class="act ${a.status}">
    <header><b>${a.kind.replace(/_/g, ' ')}</b> <span class="pill s-${a.status}">${a.status}</span></header>
    <p>${a.rationale}</p>
    <dl><dt>Trigger</dt><dd>${a.trig}</dd><dt>Proposed by</dt><dd>${a.submitter ?? a.proposed_by_agent}</dd><dt>Evidence</dt><dd>${a.evidence.map((e: any) => `${e.title} r${e.revision}`).join(', ')}</dd><dt>Rule</dt><dd>${a.rule_version}</dd>${a.status_reason ? html`<dt>Reason</dt><dd>${a.status_reason}</dd>` : ''}</dl>
    ${a.approvals.length ? html`<ul class="appr">${a.approvals.map((p: any) => html`<li class="${p.superseded_at ? 'sup' : ''}">${p.approver} · ${p.decision} · ${when(p.created_at)} · bound to ${(p.evidence as any[]).map(e => 'r' + e.revision).join(', ')}
      ${p.superseded_at ? html`<small>Superseded ${when(p.superseded_at)}: ${p.superseded_reason}</small>` : ''}</li>`)}</ul>` : html`<p class="muted">No decision yet.</p>`}
  </article>`) : html`<p class="empty">No proposals on this matter.</p>`}</section>
  <section class="card" id="deadlines"><h2>Deadlines</h2>${w.deadlines.length ? html`<ul class="list">${w.deadlines.map((d: any) => html`<li class="dl ${d.status}"><b>${d.due}</b> ${d.title} <span class="pill s-${d.status}">${d.status === 'candidate' ? 'Candidate · unverified' : d.status}</span>
    <small>${d.source === 'agent' ? html`Source: ${d.doc_title} r${d.source_revision}, ${d.source_location} — “${d.evidence_excerpt}”` : 'Entered manually'}${d.verified_by_name ? ` · verified by ${d.verified_by_name}` : ''} · ${d.timezone}</small></li>`)}</ul>` : html`<p class="empty">No deadlines.</p>`}</section>
  </div>
  <div class="cols">
  <section class="card"><h2>Tasks</h2>${w.tasks.length ? html`<ul class="list">${w.tasks.map((t: any) => html`<li class="${t.status}">${t.is_next ? html`<span class="pill next">Next</span> ` : ''}${t.title}<small>${t.assignee ?? 'Unassigned'} · ${t.due_on ? 'due ' + t.due_on : 'no due date'} · ${t.status}</small></li>`)}</ul>` : html`<p class="empty">No tasks.</p>`}</section>
  <section class="card"><h2>Team</h2><ul class="list">${w.team.map((t: any) => html`<li class="${t.ended_at ? 'ended' : ''}">${t.name} · ${KIND[t.kind]}<small>Since ${day(t.assigned_at)}${t.ended_at ? ` · ended ${day(t.ended_at)}: ${t.ended_reason}` : ''}</small></li>`)}</ul></section>
  </div>
  <section class="card" id="documents"><h2>Documents</h2>${w.documents.length ? html`<div class="tw"><table class="tbl"><thead><tr><th>Document</th><th>Revisions</th></tr></thead><tbody>
    ${w.documents.map((d: any) => html`<tr><td>${d.title}<small>${d.kind.replace(/_/g, ' ')} · current r${d.current_revision}</small></td><td><ul class="revs">${(d.revisions ?? []).map((r: any) => html`<li>
      <a href="/app/documents/${d.id}/${r.revision}" download>r${r.revision}</a> ${r.note ?? ''} <small>${r.by_name ?? ''} · ${day(r.at)} · sha256 ${String(r.sha256).slice(0, 10)}…</small></li>`)}</ul></td></tr>`)}</tbody></table></div>` : html`<p class="empty">No documents.</p>`}
    <p class="hint">Stored encrypted in private storage. Downloads are checked against your access and recorded in the audit history.</p></section>
  ${w.conflicts.length ? html`<section class="card"><h2>Conflict review</h2>${w.conflicts.map((c: any) => html`<p>Party list: ${c.party_list.join(', ')} · <span class="pill s-${c.status}">${c.status.replace('_', ' ')}</span></p>
    <ul class="list">${(c.hits as any[]).map(h => html`<li>${h.party} ↔ ${h.matched}<small>${h.role} · ${h.matter}</small></li>`)}</ul>`)}</section>` : ''}
  <section class="card" id="billing"><h2>Billing</h2>${invoiceTable(w.invoices)}${trustLedgerBlock(w)}${w.trust.length ? html`<h3>Trust (external authority)</h3>${trustTable(w.trust)}` : ''}</section>
  <section class="card"><h2>Timeline</h2><ol class="tl">${w.timeline.map((e: any) => html`<li><time>${when(e.at)}</time><b>${e.action}</b> <span class="muted">by ${e.actor ?? 'system'}</span>${e.detail ? html`<small>${e.detail}</small>` : ''}</li>`)}</ol></section>`;
}

export function inboxView(items: any[], csrf: string, ok?: string) {
  const pending = items[0]?.unread ?? items.filter(i => i.status === 'pending').length;
  const markAll = html`<form method="post" action="/app/notifications/read"><input type="hidden" name="_csrf" value="${csrf}"><button class="btn sm">Mark all read</button></form>`;
  return page('Notifications', 'Client portal activity, reminders and escalations for you. Only matters you can see appear here.', html`
  ${ok ? html`<p class="ok" role="status">${ok}</p>` : ''}
  <section class="card">${head('Inbox', html`${pending ? tag(`${pending} unread`, 'warn') : tag('All read', 'ok')} ${pending ? markAll : ''}`)}
  ${items.length ? html`<ul class="list inbox">${items.map(i => html`<li class="${i.status === 'pending' ? 'unread' : ''}">${i.urgent ? tag('Urgent', 'bad') : ''}
    ${i.matter_id ? html`<a href="/app/matters/${i.matter_id}${/^Client portal/.test(i.body) ? '#portal' : ''}">${i.body}</a>` : i.body}
    <small>${new Date(i.created_at).toISOString().slice(0, 16).replace('T', ' ')} UTC${i.status === 'pending' ? ' · unread' : ''}</small></li>`)}</ul>` : html`<p class="empty">No notifications.</p>`}
  </section>`);
}
export const notFoundView = () => page('Not found', 'This matter does not exist or you do not have access to it.', html`<p><a href="/app">Back to your workspace</a></p>`);
export const forbiddenView = (msg: string) => page('Not available', msg, html`<p><a href="/app">Back to your workspace</a></p>`);
