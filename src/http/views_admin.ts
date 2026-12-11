// Views for B01: MFA, invitations, firm administration, platform waitlist, early-access pages.
import { html, raw, type Html } from './html.ts';
import { AREAS, INTERESTS, PLATFORMS, ROLES as LEAD_ROLES, SIZES, ADMIN_TRANSITIONS, STATUSES, MATTERS_EST, DOCS_EST, DATA_KINDS, EXPORT, WINDOWS, qualify } from '../platform/waitlist.ts';
import { REVIEW_ACTIONS } from '../admin/firm.ts';

const ROLE: Record<string, string> = { owner: 'Owner', manager: 'Practice manager', lawyer: 'Lawyer', intake: 'Intake', paralegal: 'Paralegal', finance: 'Finance' };
const STATUS: Record<string, string> = { registered: 'Registered', email_verified: 'Email verified', qualified: 'Qualified', demo_scheduled: 'Demo scheduled',
  demo_completed: 'Demo completed', migration_assessment: 'Migration assessment', pilot_approved: 'Pilot approved', invited: 'Invited', onboarding: 'Onboarding',
  activated: 'Activated', declined: 'Declined', withdrawn: 'Withdrawn', unsubscribed: 'Unsubscribed' };
const ACTION: Record<string, string> = { conflict_clearance: 'Conflict clearance', engagement_approval: 'Engagement approval', open_matter: 'Matter opening',
  deadline_confirmation: 'Critical deadline confirmation', trust_disbursement: 'Trust disbursement' };
const day = (d: string | Date | null) => d ? new Date(d).toISOString().slice(0, 10) : '—';
const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}">`;
const opts = (o: Record<string, string>, sel?: string | null) => Object.entries(o).map(([v, l]) => html`<option value="${v}" ${v === sel ? raw('selected') : ''}>${l}</option>`);
export const flash = (msg?: string | null, kind: 'ok' | 'err' = 'ok') => msg ? html`<p class="${kind === 'ok' ? 'okmsg' : 'err'}" role="${kind === 'ok' ? 'status' : 'alert'}">${msg}</p>` : '';

// ---------- public pages ----------
export function publicPage(title: string, body: Html): Html {
  return html`<section class="signin pub"><div class="hero"><a href="/"><img src="/assets/fido-mark.png" alt="Fido home" width="44" height="44"></a><h1>${title}</h1>${body}</div></section>`;
}
export const waitlistThanks = () => publicPage('Check your email', html`<p>If this address can join the early-access list, a confirmation link is on its way. It expires in 24 hours.</p>
  <p class="note">Pilot stage. Email delivery runs in a simulated (mock) mode in this build; no message leaves the server.</p><p><a href="/">Back to Fido</a></p>`);
export const waitlistErrors = (errors: { field: string; message: string }[]) => publicPage('Please check the form', html`<ul class="errs" role="alert">${errors.map(e => html`<li>${e.message}</li>`)}</ul><p><a href="/#pilot">Return to the form</a></p>`);
export const confirmPage = (action: string, tokenValue: string, title: string, text: string, button: string) => publicPage(title, html`<p>${text}</p>
  <form method="post" action="${action}"><input type="hidden" name="token" value="${tokenValue}"><button class="btn">${button}</button></form>`);
export const resultPage = (title: string, text: string) => publicPage(title, html`<p>${text}</p><p><a href="/">Back to Fido</a></p>`);

// ---------- invitations, sign-in, MFA ----------
export function invitePage(i: { firm: string; email: string; roles: string[]; environment: string } | null, tokenValue: string, o: { mock: boolean; oidc: boolean }, error?: string) {
  if (!i) return publicPage('Invitation not available', html`<p>This invitation is invalid, already used, revoked or expired. Ask the person who invited you for a new one.</p>`);
  return publicPage(`Join ${i.firm}`, html`<p>You were invited as <b>${i.roles.map(r => ROLE[r] ?? r).join(', ')}</b> (${i.email}).</p>
    ${error ? html`<p class="err" role="alert">${error}</p>` : ''}
    ${o.oidc ? html`<p><a class="btn" href="/app/auth/oidc/start?invite=${tokenValue}">Continue with your identity provider</a></p>` : html`<p class="note">No live identity provider is configured in this environment.</p>`}
    ${o.mock ? html`<form method="post" action="/app/invite" class="stack"><input type="hidden" name="token" value="${tokenValue}">
      <p class="note">Test identity provider (mock) · not production authentication · refused in production</p>
      <label>Email <input name="email" type="email" required value="${i.email}" autocomplete="email"></label>
      <label>Your name <input name="name" required maxlength="120" autocomplete="name"></label>
      <button class="btn">Accept with test identity</button></form>` : ''}
    <p class="note">Next you will set up multi-factor authentication. Staff workspaces stay closed until it is verified.</p>`);
}
export function mfaEnrollPage(secret: string, uri: string, csrf: string, error?: string) {
  return publicPage('Set up multi-factor authentication', html`<p>Add this key to an authenticator app (TOTP, 6 digits, 30 seconds), then enter the current code.</p>
    <p><code class="secret">${secret.replace(/(.{4})/g, '$1 ').trim()}</code></p><p class="note">Setup URI: <code>${uri}</code></p>
    ${error ? html`<p class="err" role="alert">${error}</p>` : ''}
    <form method="post" action="/app/mfa/enroll" class="stack">${k(csrf)}<label>Code <input name="code" inputmode="numeric" pattern="\\d{6}" autocomplete="one-time-code" required></label><button class="btn">Verify and continue</button></form>`);
}
export const recoveryCodesPage = (codes: string[]) => publicPage('Save your recovery codes', html`<p>Each code works once if you lose your authenticator. They are shown only now.</p>
  <ul class="codes">${codes.map(c => html`<li><code>${c}</code></li>`)}</ul><p><a class="btn" href="/app">Continue to Fido</a></p>`);
export const mfaChallengePage = (csrf: string, error?: string) => publicPage('Verify it is you', html`<p>Enter the code from your authenticator app, or a recovery code.</p>
  ${error ? html`<p class="err" role="alert">${error}</p>` : ''}
  <form method="post" action="/app/mfa/verify" class="stack">${k(csrf)}<label>Code <input name="code" autocomplete="one-time-code" required maxlength="12"></label><button class="btn">Verify</button></form>`);
export const firmChooser = (firms: { id: string; name: string }[], csrf: string) => publicPage('Choose a firm', html`<ul class="personas">${firms.map(f => html`<li>
  <form method="post" action="/app/firm">${k(csrf)}<input type="hidden" name="firm" value="${f.id}"><button>${f.name}</button></form></li>`)}</ul>`);

// ---------- firm administration ----------
export function adminView(o: any, me: { id: string; owner: boolean }, csrf: string, msg?: string, err?: string) {
  const f = o.firm;
  const onboarding = f.status === 'onboarding';
  return html`<header class="ph"><h1>Administration</h1><p>${f.name} · ${f.environment === 'demo' ? 'Demo firm (synthetic)' : f.environment === 'staging' ? 'Staging firm (pilot, no live client data)' : 'Production'} · status <b>${f.status}</b></p></header>
  ${flash(msg)}${flash(err, 'err')}
  ${onboarding ? html`<section class="card warn"><h2>Finish onboarding</h2><p>Set the jurisdiction, add an office, enable a practice area and set the approval policy. Then complete onboarding.</p>
    ${me.owner ? html`<form method="post" action="/app/admin/complete">${k(csrf)}<button class="btn">Complete onboarding</button></form>` : ''}</section>` : ''}
  <div class="cols">
  <section class="card"><h2>Firm profile</h2>
    ${me.owner ? html`<form method="post" action="/app/admin/firm" class="stack">${k(csrf)}
      <label>Name <input name="name" value="${f.name}" required maxlength="160"></label>
      <label>Jurisdiction <input name="jurisdiction" value="${f.jurisdiction ?? ''}" placeholder="US-IL" pattern="US-[A-Z]{2}" required></label>
      <label>Timezone <input name="timezone" value="${f.timezone}" required></label><button class="btn">Save profile</button></form>`
      : html`<p>Jurisdiction ${f.jurisdiction ?? 'not set'} · ${f.timezone}</p>`}
  </section>
  <section class="card"><h2>Offices</h2><ul class="plain">${o.offices.map((x: any) => html`<li>${x.name} · ${x.jurisdiction} · ${x.timezone}${x.is_primary ? ' · primary' : ''}</li>`)}</ul>
    ${!o.offices.length ? html`<p class="hint">No offices yet.</p>` : ''}
    <p class="hint">Offices organize people. They never grant access to matters.</p>
    ${me.owner ? html`<form method="post" action="/app/admin/office" class="row">${k(csrf)}<input name="name" placeholder="Office name" required aria-label="Office name">
      <input name="jurisdiction" placeholder="US-IL" pattern="US-[A-Z]{2}" required aria-label="Office jurisdiction"><input name="timezone" value="${f.timezone}" required aria-label="Office timezone"><button class="btn">Add office</button></form>` : ''}
  </section></div>
  <div class="cols">
  <section class="card"><h2>Practice areas</h2>
    <form method="post" action="/app/admin/areas" class="stack">${k(csrf)}${Object.entries(AREAS).map(([key, label]) => html`<label class="check"><input type="checkbox" name="area" value="${key}" ${o.areas[key] ? raw('checked') : ''} ${me.owner ? '' : raw('disabled')}> ${label}${key === 'estate' ? ' (pilot workflow template)' : ' (no workflow template yet)'}</label>`)}
    ${me.owner ? html`<button class="btn">Save practice areas</button>` : ''}</form></section>
  <section class="card"><h2>Approval policy</h2><p class="hint">Actions that need an independent reviewer: a different person, checked by person ID.${o.policy ? ` Version ${o.policy.version}.` : ' Not set yet.'}</p>
    <form method="post" action="/app/admin/policy" class="stack">${k(csrf)}${REVIEW_ACTIONS.map(a => html`<label class="check"><input type="checkbox" name="independent" value="${a}" ${o.policy?.value?.independent_review?.includes(a) ? raw('checked') : ''} ${me.owner ? '' : raw('disabled')}> ${ACTION[a]}</label>`)}
    ${me.owner ? html`<button class="btn">Save new policy version</button>` : ''}</form></section></div>
  <section class="card"><h2>People</h2><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Roles</th><th>Status</th><th>Office</th>${me.owner ? html`<th>Manage</th>` : ''}</tr></thead><tbody>
    ${o.members.map((m: any) => html`<tr><td>${m.display_name}</td><td>${m.email}</td><td>${m.roles.map((r: string) => html`<span class="chip lite r-${r}"><i aria-hidden="true"></i>${ROLE[r]}${me.owner && m.status === 'active' ? html` <form method="post" action="/app/admin/role/revoke" class="inl">${k(csrf)}<input type="hidden" name="person" value="${m.id}"><input type="hidden" name="role" value="${r}"><button aria-label="Revoke ${ROLE[r]} from ${m.display_name}" title="Revoke">×</button></form>` : ''}</span>`)}</td>
      <td>${m.status}</td><td>${m.office ?? '—'}</td>
      ${me.owner ? html`<td>${m.status === 'active' ? html`<form method="post" action="/app/admin/role/grant" class="inl">${k(csrf)}<input type="hidden" name="person" value="${m.id}"><select name="role" aria-label="Role to grant ${m.display_name}">${opts(ROLE)}</select><button>Grant</button></form>
        ${m.id !== me.id ? html`<form method="post" action="/app/admin/deactivate" class="inl">${k(csrf)}<input type="hidden" name="person" value="${m.id}"><input name="reason" placeholder="Reason" required aria-label="Reason to deactivate ${m.display_name}"><button>Deactivate</button></form>` : ''}` : ''}</td>` : ''}</tr>`)}
  </tbody></table></section>
  <section class="card"><h2>Invitations</h2>
    <form method="post" action="/app/admin/invite" class="row">${k(csrf)}<input name="email" type="email" placeholder="name@firm.example" required aria-label="Email to invite">
      ${Object.entries(ROLE).filter(([r]) => me.owner || ['lawyer', 'intake', 'paralegal'].includes(r)).map(([r, l]) => html`<label class="check"><input type="checkbox" name="roles" value="${r}"> ${l}</label>`)}
      <button class="btn">Send invitation</button></form>
    <p class="hint">Invitations expire in 7 days and work once. Email runs in mock mode in this build.</p>
    <table class="tbl"><thead><tr><th>Email</th><th>Roles</th><th>Status</th><th></th></tr></thead><tbody>${o.invitations.map((i: any) => {
      const st = i.accepted_at ? 'Accepted' : i.revoked_at ? 'Revoked' : new Date(i.expires_at) < new Date() ? 'Expired' : 'Open until ' + day(i.expires_at);
      return html`<tr><td>${i.email}</td><td>${i.roles.map((r: string) => ROLE[r]).join(', ')}</td><td>${st}</td><td>${st.startsWith('Open') ? html`<form method="post" action="/app/admin/invite/revoke" class="inl">${k(csrf)}<input type="hidden" name="id" value="${i.id}"><button>Revoke</button></form>` : ''}</td></tr>`; })}</tbody></table>
  </section>`;
}

// ---------- platform: early-access pipeline ----------
const FUNNEL = ['registered', 'email_verified', 'qualified', 'demo_completed', 'migration_assessment', 'pilot_approved', 'activated'];
export function waitlistQueue(rows: any[], a: any, status: string | undefined, csrf: string, conv?: any) {
  return html`<header class="ph"><h1>Early-access pipeline</h1><p>Public waitlist leads. Platform administration only; firm data is not visible here.</p></header>
  ${conv ? html`<section class="card"><h2>Conversion</h2><p class="hint">Share of all ${conv.registered} registrations that ever reached each stage (from the append-only history). Synthetic or pre-launch data until the waitlist is live.</p>
    <table class="tbl"><thead><tr><th>Stage</th><th>Reached</th><th>Of registrations</th></tr></thead><tbody>${conv.stages.map((x: any) => html`<tr><td>${STATUS[x.stage]}</td><td>${x.reached}</td><td>${x.pct}%</td></tr>`)}</tbody></table>
    <p>Demonstration attendance: <b>${conv.demoAttendance == null ? 'no completed or missed demonstrations yet' : conv.demoAttendance + '%'}</b></p></section>` : ''}
  <div class="stats">${FUNNEL.map(s => html`<div class="stat"><b>${a.reached[s] ?? 0}</b><span>${STATUS[s]} (ever reached)</span></div>`)}</div>
  <div class="cols"><section class="card"><h2>Source software</h2><ul class="plain">${a.platform.map((r: any) => html`<li>${(PLATFORMS as any)[r.k] ?? r.k}: <b>${r.n}</b></li>`)}</ul></section>
  <section class="card"><h2>Firm size and interests</h2><ul class="plain">${a.size.map((r: any) => html`<li>${(SIZES as any)[r.k]}: <b>${r.n}</b></li>`)}</ul>
    <ul class="plain">${a.interests.map((r: any) => html`<li>${(INTERESTS as any)[r.k]}: <b>${r.n}</b></li>`)}</ul></section></div>
  <section class="card"><h2>Leads</h2><form class="row" action="/app/platform/waitlist"><label>Status <select name="status"><option value="">All</option>${opts(Object.fromEntries(STATUSES.map(s => [s, STATUS[s]])), status)}</select></label><button class="btn">Filter</button></form>
  <table class="tbl"><thead><tr><th>Firm</th><th>Contact</th><th>Size</th><th>Software</th><th>Status</th><th>Registered</th></tr></thead><tbody>
  ${rows.map(r => html`<tr><td><a href="/app/platform/waitlist/${r.id}">${r.firm_name}</a></td><td>${r.full_name}<small>${r.email}</small></td><td>${(SIZES as any)[r.firm_size]}</td><td>${(PLATFORMS as any)[r.current_platform]}</td><td>${STATUS[r.status]}</td><td>${day(r.created_at)}</td></tr>`)}
  </tbody></table>${rows.length ? '' : html`<p class="hint">No leads.</p>`}</section>`;
}
export function waitlistLead(d: any, csrf: string, err?: string, ops?: { demos: any[]; migration: any }) {
  const r = d.r;
  const fit = qualify(r);
  const next = ADMIN_TRANSITIONS[r.status] ?? [];
  return html`<header class="ph"><p class="crumb"><a href="/app/platform/waitlist">Early-access pipeline</a></p><h1>${r.firm_name}</h1><p>${r.full_name} · ${r.email} · ${STATUS[r.status]}</p></header>${flash(err, 'err')}
  <div class="cols"><section class="card"><h2>Qualification</h2><dl class="kv">
    <dt>Firm size</dt><dd>${(SIZES as any)[r.firm_size]}</dd><dt>Role</dt><dd>${(LEAD_ROLES as any)[r.role]}</dd><dt>Current software</dt><dd>${(PLATFORMS as any)[r.current_platform]}</dd>
    <dt>Interests</dt><dd>${r.interests.map((i: string) => (INTERESTS as any)[i]).join(', ') || '—'}</dd><dt>Jurisdiction</dt><dd>${r.jurisdiction ?? '—'}</dd><dt>Practice area</dt><dd>${r.practice_area ? (AREAS as any)[r.practice_area] : '—'}</dd>
    <dt>Contact consent</dt><dd>${r.contact_consent_at ? 'Given ' + day(r.contact_consent_at) : 'Withdrawn'}</dd><dt>Marketing consent</dt><dd>${r.marketing_consent ? 'Yes' : 'No'}</dd></dl>
    <h3>Pilot fit: ${fit.score}/100 · ${fit.suggestion}</h3><p class="hint">Advisory only. It never changes the lead's status; you decide.</p>
    <ul class="plain">${fit.reasons.map(x => html`<li>${x.points ? html`<b>+${x.points}</b> ` : ''}${x.why}</li>`)}</ul></section>
  <section class="card"><h2>Next step</h2>
    ${next.length ? html`<form method="post" action="/app/platform/waitlist/${r.id}/status" class="stack">${k(csrf)}<label>Move to <select name="to">${opts(Object.fromEntries(next.map(s => [s, STATUS[s]])))}</select></label>
      <label>Note <input name="note" maxlength="500"></label><button class="btn">Update status</button></form>` : html`<p class="hint">No manual transitions from this state.</p>`}
    ${r.status === 'pilot_approved' ? html`<h3>Pilot invitation</h3><form method="post" action="/app/platform/waitlist/${r.id}/invite" class="stack">${k(csrf)}
      <label>Firm name <input name="firm_name" value="${r.firm_name}" required></label><label>Owner email <input name="email" type="email" value="${r.email}" required></label>
      <button class="btn">Create staging firm and invite owner</button></form><p class="hint">Creates a staging firm in onboarding. Production firms stay disabled until certification.</p>` : ''}
    ${ops ? leadOps(r, ops, csrf) : ''}
    <h3>Notes</h3><ul class="plain">${d.notes.map((n: any) => html`<li>${n.body}<small>${day(n.at)}</small></li>`)}</ul>
    <form method="post" action="/app/platform/waitlist/${r.id}/note" class="row">${k(csrf)}<input name="body" required maxlength="2000" aria-label="Note"><button class="btn">Add note</button></form></section></div>
  <div class="cols"><section class="card"><h2>History</h2><ol class="plain">${d.events.map((e: any) => html`<li>${e.from_status ? STATUS[e.from_status] + ' → ' : ''}${STATUS[e.to_status]}${e.note ? ' · ' + e.note : ''}<small>${day(e.at)}${e.actor ? ' · ' + e.actor : ''}</small></li>`)}</ol></section>
  <section class="card"><h2>Consent record</h2><ol class="plain">${d.consents.map((c: any) => html`<li>${c.kind}: ${c.granted ? 'granted' : 'withdrawn'} · ${c.source}<small>${day(c.at)} · policy ${c.privacy_version}</small></li>`)}</ol></section></div>`;
}

const DEMO_STATUS: Record<string, string> = { scheduled: 'Scheduled', completed: 'Completed', no_show: 'No show', cancelled: 'Cancelled' };
function leadOps(r: any, ops: { demos: any[]; migration: any }, csrf: string) {
  const open = ops.demos.find(x => x.status === 'scheduled');
  const m = ops.migration;
  const base = `/app/platform/waitlist/${r.id}`;
  return html`<h3>Demonstration</h3>
    ${ops.demos.length ? html`<ul class="plain">${ops.demos.map(x => html`<li>${new Date(x.scheduled_for).toUTCString()} · ${x.duration_min} min · ${x.channel} · ${DEMO_STATUS[x.status]}${x.outcome_note ? ' · ' + x.outcome_note : ''}</li>`)}</ul>` : html`<p class="hint">None scheduled.</p>`}
    ${['qualified', 'demo_scheduled'].includes(r.status) && r.contact_consent_at ? html`<form method="post" action="${base}/demo" class="stack">${k(csrf)}
      <label>Date and time (UTC) <input name="when" type="datetime-local" required></label>
      <label>Duration <select name="duration">${opts({ '30': '30 minutes', '45': '45 minutes', '60': '60 minutes' })}</select></label>
      <label>Channel <select name="channel">${opts({ video: 'Video', phone: 'Phone' })}</select></label>
      <button class="btn">${open ? 'Reschedule' : 'Schedule demonstration'}</button></form>` : ''}
    ${open ? html`<form method="post" action="${base}/demo-outcome" class="stack">${k(csrf)}<label>Outcome <select name="outcome">${opts({ completed: 'Completed', no_show: 'No show', cancelled: 'Cancelled' })}</select></label>
      <label>Note (no client information) <input name="note" maxlength="500"></label><button class="btn">Record outcome</button></form>` : ''}
    <h3>Migration interest</h3>
    ${m ? html`<p>${(PLATFORMS as any)[m.source_platform]} · matters ${(MATTERS_EST as any)[m.matters_estimate]} · documents ${(DOCS_EST as any)[m.documents_estimate]} · export ${(EXPORT as any)[m.export_available]} · ${(WINDOWS as any)[m.target_window]}</p>
      <p>${m.data_kinds.map((x: string) => (DATA_KINDS as any)[x]).join(', ') || 'No data kinds chosen'}</p>
      ${m.data_kinds.includes('trust_history') ? html`<p class="hint">Trust history is imported as a reported external ledger only. It is never posted, and trust authority never switches automatically.</p>` : ''}` : html`<p class="hint">Not recorded.</p>`}
    ${['qualified', 'demo_completed', 'migration_assessment'].includes(r.status) ? html`<form method="post" action="${base}/migration" class="stack">${k(csrf)}
      <p class="hint">Estimates only. Do not record client names, matters or documents here.</p>
      <label>Source software <select name="source_platform">${opts(PLATFORMS as any, m?.source_platform ?? r.current_platform)}</select></label>
      <label>Matters <select name="matters_estimate">${opts(MATTERS_EST as any, m?.matters_estimate)}</select></label>
      <label>Documents <select name="documents_estimate">${opts(DOCS_EST as any, m?.documents_estimate)}</select></label>
      <fieldset><legend>Data to migrate</legend>${Object.entries(DATA_KINDS).map(([v, l]) => html`<label class="ck"><input type="checkbox" name="data_kinds" value="${v}" ${m?.data_kinds.includes(v) ? raw('checked') : ''}>${l}</label>`)}</fieldset>
      <label>Authorized export available <select name="export_available">${opts(EXPORT as any, m?.export_available)}</select></label>
      <label>Target window <select name="target_window">${opts(WINDOWS as any, m?.target_window)}</select></label>
      <button class="btn">Save migration interest</button></form>` : ''}`;
}
