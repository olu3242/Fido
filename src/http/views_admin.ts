// Views for B01: MFA, invitations, firm administration, platform waitlist, early-access pages.
import { jurisdictionPicklist, timezonePicklist } from './reference_fields.ts';
import { processChevrons } from './process_chevrons.ts';
import { authenticatorQr } from './mfa_qr.ts';
import { jurisdictionLabel } from '../domain/reference_data.ts';
import { html, raw, type Html } from './html.ts';
import { AREAS, INTERESTS, PLATFORMS, ROLES as LEAD_ROLES, SIZES, DEMO_BOTTLENECKS, DEMO_PERSONAS, ADMIN_TRANSITIONS, STATUSES, MATTERS_EST, DOCS_EST, DATA_KINDS, EXPORT, WINDOWS, qualify } from '../platform/waitlist.ts';
import { REVIEW_ACTIONS, onboardingSteps } from '../admin/firm.ts';
import { facts, head, kpi, kpiRow, meters, tag, type Tone } from './ui.ts';
import { continuationField, authQuery, cancelSignIn } from './views_supabase.ts';

const ROLE: Record<string, string> = { owner: 'Owner', manager: 'Practice manager', lawyer: 'Lawyer', intake: 'Intake', paralegal: 'Paralegal', finance: 'Finance' };
const STATUS: Record<string, string> = { registered: 'Registered', email_verified: 'Email verified', qualified: 'Qualified', demo_scheduled: 'Time proposed',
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
export function mfaEnrollPage(secret: string, uri: string, csrf: string, error?: string, continuation?: string) {
  const qr = authenticatorQr(uri);
  return publicPage('Set up multi-factor authentication', html`<p>${qr ? 'Scan this QR code with your authenticator app, then enter its current six-digit code.' : 'Add this key to your authenticator app (TOTP, 6 digits, 30 seconds), then enter the current code.'}</p>
    ${qr ? html`<div class="mfa-qr-frame">${qr}</div>` : ''}
    <details class="mfa-manual" ${qr ? '' : raw('open')}><summary>Cannot scan? Enter the setup key manually</summary><p>Use a time-based account (Fido, 6 digits, 30 seconds).</p><p><code class="secret">${secret.replace(/(.{4})/g, '$1 ').trim()}</code></p></details>
    ${error ? html`<p class="err" role="alert">${error}</p>` : ''}
    <form method="post" action="/app/mfa/enroll" class="stack">${k(csrf)}${continuationField(continuation)}<label>Code <input name="code" inputmode="numeric" pattern="\\d{6}" autocomplete="one-time-code" required></label><button class="btn">Verify and continue</button></form>${cancelSignIn(continuation)}`);
}
export const recoveryCodesPage = (codes: string[], continuation?: string) => publicPage('Save your recovery codes', html`<p>Each code works once if you lose your authenticator. They are shown only now.</p>
  <ul class="codes">${codes.map(c => html`<li><code>${c}</code></li>`)}</ul><p><a class="btn" href="${continuation ? '/app/continue' + authQuery(undefined, continuation) : '/app'}">Continue to Fido</a></p>`);
export const mfaChallengePage = (csrf: string, error?: string, continuation?: string) => publicPage('Verify it is you', html`<p>Enter the code from your authenticator app, or a recovery code.</p>
  ${error ? html`<p class="err" role="alert">${error}</p>` : ''}
  <form method="post" action="/app/mfa/verify" class="stack">${k(csrf)}${continuationField(continuation)}<label>Code <input name="code" autocomplete="one-time-code" required maxlength="12"></label><button class="btn">Verify</button></form>${cancelSignIn(continuation)}`);
export const firmChooser = (firms: { id: string; name: string }[], csrf: string, continuation?: string) => publicPage('Choose a firm', html`<ul class="personas">${firms.map(f => html`<li>
  <form method="post" action="/app/firm">${k(csrf)}${continuationField(continuation)}<input type="hidden" name="firm" value="${f.id}"><button>${f.name}</button></form></li>`)}</ul>`);

// ---------- firm administration ----------
/** Setup checklist for a firm in onboarding: required steps gate activation (same rule as completeOnboarding). */
function setupChecklist(o: any, owner: boolean, csrf: string) {
  const steps = onboardingSteps(o), req = steps.filter(x => x.required), done = req.filter(x => x.done).length, ready = done === req.length;
  return html`<section class="card setup">${head('Firm setup', html`<span class="hint">${done} of ${req.length} required steps done</span>`)}
    ${processChevrons('Firm setup checklist', steps.map(x => ({ label: x.label, href: '#' + x.anchor, state: x.done ? 'recorded' : x.required ? 'attention' : 'optional', status: x.done ? 'Done' : x.required ? 'Required' : 'Optional' })))}
    ${owner ? html`<form method="post" action="/app/admin/complete" class="setup-go">${k(csrf)}<button class="btn" ${ready ? '' : raw('aria-describedby="setup-why"')}>Complete onboarding and activate the firm</button>
      ${ready ? '' : html`<span id="setup-why" class="hint">Finish the required steps first; the server re-checks them.</span>`}</form>`
      : html`<p class="hint">Only the firm owner can complete onboarding.</p>`}
    <p class="hint">Staging firm: pilot only, no live client data. Activation changes the firm status to active and is recorded in the audit log.</p></section>`;
}

export function adminView(o: any, me: { id: string; owner: boolean }, csrf: string, msg?: string, err?: string) {
  const f = o.firm;
  const onboarding = f.status === 'onboarding';
  return html`<header class="ph"><h1>Administration</h1><p>${f.name} · ${f.environment === 'demo' ? 'Demo firm (fictional data)' : f.environment === 'staging' ? 'Staging firm (pilot, no live client data)' : 'Production'} · status <b>${f.status}</b></p></header>
  ${flash(msg)}${flash(err, 'err')}
  ${onboarding ? setupChecklist(o, me.owner, csrf) : ''}
  <div class="cols">
  <section class="card" id="profile"><h2>Firm profile</h2>
    ${me.owner ? html`<form method="post" action="/app/admin/firm" class="stack">${k(csrf)}
      <label>Name <input name="name" value="${f.name}" required maxlength="160"></label>
      <label>Practice jurisdiction ${jurisdictionPicklist(f.jurisdiction)}</label>
      <label>Timezone ${timezonePicklist(f.timezone)}</label><button class="btn">Save profile</button></form>`
      : html`<p>Practice jurisdiction ${jurisdictionLabel(f.jurisdiction)} · ${f.timezone}</p>`}
  </section>
  <section class="card" id="offices"><h2>Offices</h2><ul class="plain">${o.offices.map((x: any) => html`<li>${x.name} · ${x.jurisdiction} · ${x.timezone}${x.is_primary ? ' · primary' : ''}</li>`)}</ul>
    ${!o.offices.length ? html`<p class="hint">No offices yet.</p>` : ''}
    <p class="hint">Offices organize people. They never grant access to matters.</p>
    ${me.owner ? html`<form method="post" action="/app/admin/office" class="row">${k(csrf)}<input name="name" placeholder="Office name" required aria-label="Office name">
      <label>Office jurisdiction ${jurisdictionPicklist(f.jurisdiction, false, 'Office jurisdiction')}</label><label>Office timezone ${timezonePicklist(f.timezone, 'Office timezone')}</label><button class="btn">Add office</button></form>` : ''}
  </section></div>
  <div class="cols">
  <section class="card" id="areas"><h2>Practice areas</h2>
    <form method="post" action="/app/admin/areas" class="stack">${k(csrf)}${Object.entries(AREAS).map(([key, label]) => html`<label class="check"><input type="checkbox" name="area" value="${key}" ${o.areas[key] ? raw('checked') : ''} ${me.owner ? '' : raw('disabled')}> ${label}${o.practiceTemplates?.[key] === 'published' ? ' — published workflow' : o.practiceTemplates?.[key] === 'draft' ? ' — draft · review required' : o.practiceTemplates?.[key] === 'retired' ? ' — retired · create new version' : ' — starter available'}</label>`)}
    ${me.owner ? html`<button class="btn">Save practice areas</button>` : ''}</form><p class="hint">Saving enabled areas creates missing starter drafts. A different owner must review and publish a draft; ask a practice manager to prepare drafts first if you will be the reviewing owner. Only enabled published configurations appear in new inquiries.</p><p><a href="/app/admin/practices">Review and configure workflows</a></p></section>
  <section class="card" id="policy"><h2>Approval policy</h2><p class="hint">Actions that need an independent reviewer: a different person, checked by person ID.${o.policy ? ` Version ${o.policy.version}.` : ' Not set yet.'}</p>
    <form method="post" action="/app/admin/policy" class="stack">${k(csrf)}${REVIEW_ACTIONS.map(a => html`<label class="check"><input type="checkbox" name="independent" value="${a}" ${o.policy?.value?.independent_review?.includes(a) ? raw('checked') : ''} ${me.owner ? '' : raw('disabled')}> ${ACTION[a]}</label>`)}
    ${me.owner ? html`<button class="btn">Save new policy version</button>` : ''}</form></section></div>
  <section class="card"><h2>People</h2><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Roles</th><th>Status</th><th>Office</th>${me.owner ? html`<th>Manage</th>` : ''}</tr></thead><tbody>
    ${o.members.map((m: any) => html`<tr><td>${m.display_name}</td><td>${m.email}</td><td>${m.roles.map((r: string) => html`<span class="chip lite r-${r}"><i aria-hidden="true"></i>${ROLE[r]}${me.owner && m.status === 'active' ? html` <form method="post" action="/app/admin/role/revoke" class="inl">${k(csrf)}<input type="hidden" name="person" value="${m.id}"><input type="hidden" name="role" value="${r}"><button aria-label="Revoke ${ROLE[r]} from ${m.display_name}" title="Revoke">×</button></form>` : ''}</span>`)}</td>
      <td>${m.status}</td><td>${m.office ?? '—'}</td>
      ${me.owner ? html`<td>${m.status === 'active' ? html`<form method="post" action="/app/admin/role/grant" class="inl">${k(csrf)}<input type="hidden" name="person" value="${m.id}"><select name="role" aria-label="Role to grant ${m.display_name}">${opts(ROLE)}</select><button>Grant</button></form>
        ${m.id !== me.id ? html`<form method="post" action="/app/admin/deactivate" class="inl">${k(csrf)}<input type="hidden" name="person" value="${m.id}"><input name="reason" placeholder="Reason" required aria-label="Reason to deactivate ${m.display_name}"><button>Deactivate</button></form>` : ''}` : ''}</td>` : ''}</tr>`)}
  </tbody></table></section>
  <section class="card" id="invitations"><h2>Invitations</h2>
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
const leadTone = (s: string): Tone => ['pilot_approved', 'invited', 'onboarding', 'activated'].includes(s) ? 'ok'
  : ['qualified', 'demo_scheduled', 'demo_completed', 'migration_assessment'].includes(s) ? 'info'
  : s === 'declined' ? 'bad' : ['withdrawn', 'unsubscribed'].includes(s) ? 'mute' : 'warn';
const statusTag = (s: string) => tag(STATUS[s] ?? s, leadTone(s));
const pct = (n: number, of: number) => of ? Math.round((100 * n) / of) + '%' : '—';

export function waitlistQueue(rows: any[], a: any, status: string | undefined, csrf: string, conv?: any) {
  const total = conv?.registered ?? a.reached.registered ?? 0;
  const reach = (s: string) => conv?.stages.find((x: any) => x.stage === s)?.reached ?? a.reached[s] ?? 0;
  const att = conv?.demoAttendance;
  return html`<header class="ph"><h1>Early-access pipeline</h1><p>Public waitlist leads. Platform administration only; firm data is not visible here.</p></header>
  ${kpiRow([
    kpi('Registrations', total, 'all time'),
    kpi('Email verified', pct(reach('email_verified'), total), `${reach('email_verified')} of ${total}`),
    kpi('Qualified', reach('qualified'), 'ever reached', 'info'),
    kpi('Pilot approved', reach('pilot_approved'), 'ever reached', reach('pilot_approved') ? 'ok' : undefined),
    kpi('Activated', reach('activated'), 'ever reached', reach('activated') ? 'ok' : undefined),
    kpi('Attendance', att == null ? '—' : att + '%', att == null ? 'no demo outcomes yet' : 'demos completed ÷ held'),
  ])}
  <div class="pa-grid">
    <section class="card pa-wide">${head('Conversion', html`<span class="hint">Share of ${total} registrations that ever reached each stage · append-only history</span>`)}
      ${meters((conv?.stages ?? FUNNEL.filter(s => s !== 'registered').map((s: string) => ({ stage: s, reached: a.reached[s] ?? 0 }))).map((x: any) => ({ label: STATUS[x.stage], n: x.reached, figure: `${x.reached} · ${pct(x.reached, total)}` })), total, 'Conversion by stage')}
      <p class="pa-foot">Demonstration attendance: <b>${att == null ? 'no completed or missed demonstrations yet' : att + '%'}</b> · Synthetic or pre-launch data until the waitlist is live.</p></section>
  </div>
  <div class="pa-grid pa-3">
    <section class="card">${head('Source software')}${meters(a.platform.map((r: any) => ({ label: (PLATFORMS as any)[r.k] ?? r.k, n: r.n })), total, 'Leads by source software')}</section>
    <section class="card">${head('Firm size')}${meters(a.size.map((r: any) => ({ label: (SIZES as any)[r.k] ?? r.k, n: r.n })), total, 'Leads by firm size')}</section>
    <section class="card">${head('Interests', html`<span class="hint">A lead can pick several</span>`)}${meters(a.interests.map((r: any) => ({ label: (INTERESTS as any)[r.k] ?? r.k, n: r.n })), total, 'Leads by interest')}</section>
  </div>
  <section class="card">${head('Leads', html`<form class="pa-filter" action="/app/platform/waitlist"><label>Status <select name="status"><option value="">All</option>${opts(Object.fromEntries(STATUSES.map(s => [s, STATUS[s]])), status)}</select></label><button class="btn">Filter</button></form>`)}
  ${rows.length ? html`<table class="tbl rt"><thead><tr><th>Firm</th><th>Contact</th><th>Size</th><th>Software</th><th>Status</th><th>Registered</th></tr></thead><tbody>
  ${rows.map(r => html`<tr><td data-label="Firm"><a class="pa-name" href="/app/platform/waitlist/${r.id}">${r.firm_name || 'Demo request · firm name not provided'}</a>${r.demo_persona ? html`<small>${(DEMO_PERSONAS as any)[r.demo_persona]} · ${(DEMO_BOTTLENECKS as any)[r.demo_bottleneck]}</small>` : ''}</td><td data-label="Contact">${r.full_name || 'Name not provided'}<small class="pa-mail">${r.email}</small></td><td data-label="Size">${(SIZES as any)[r.firm_size]}</td><td data-label="Software">${(PLATFORMS as any)[r.current_platform]}</td><td data-label="Status">${statusTag(r.status)}</td><td data-label="Registered" class="nowrap">${day(r.created_at)}</td></tr>`)}
  </tbody></table>` : html`<p class="empty">No leads${status ? ' in this status' : ''}.</p>`}</section>`;
}

const URL_RE = /(https?:\/\/[^\s]+)/g;
/** Mock email only: messages the platform sent about this lead, shown so a protected preview can continue the flow. */
function simulatedMail(msgs: { kind: string; to: string; subject: string; text: string; at: string }[]) {
  return html`<section class="card pa-wide sim-mail">${head('Simulated email', tag('Mock provider · not delivered', 'warn'))}
    <p class="hint">Email is in mock mode here, so nothing leaves Fido. These are the messages the platform would have sent. Open an invitation link in a private window: accepting it signs that window in as the invited owner.</p>
    <ul class="pa-log">${msgs.map(m => html`<li><p class="pa-meta">${tag(MAIL_KIND[m.kind] ?? m.kind, 'info')}<span class="pa-mail">${m.to}</span><span>${day(m.at)}</span></p>
      <p><b>${m.subject}</b></p><p class="sim-body">${m.text.split(URL_RE).map((part, i) => i % 2 ? html`<a href="${part}" rel="noopener">${part}</a>` : part)}</p></li>`)}</ul></section>`;
}
const MAIL_KIND: Record<string, string> = { waitlist_verify: 'Email verification', staff_invitation: 'Owner invitation', demo_scheduled: 'Proposed demo time' };

export function waitlistLead(d: any, csrf: string, err?: string, ops?: { demos: any[]; migration: any }, mail: { kind: string; to: string; subject: string; text: string; at: string }[] = []) {
  const r = d.r;
  const fit = qualify(r);
  const next = ADMIN_TRANSITIONS[r.status] ?? [];
  const fitTone: Tone = fit.score >= 70 ? 'ok' : fit.score >= 40 ? 'warn' : 'bad';
  // Leads may skip optional stages or exit the pipeline. Only observed history is marked reached.
  const reached = new Set<string>([r.status, ...(d.events ?? []).flatMap((e: any) => [e.from_status, e.to_status].filter(Boolean))]);
  const leadSteps = [
    { label: 'Registered', keys: ['registered'] },
    { label: 'Email verified', keys: ['email_verified'] },
    { label: 'Qualified', keys: ['qualified'] },
    { label: 'Demo', keys: ['demo_scheduled','demo_completed'] },
    { label: 'Migration assessment', keys: ['migration_assessment'] },
    { label: 'Pilot approved', keys: ['pilot_approved'] },
    { label: 'Invitation & setup', keys: ['invited','onboarding'] },
    { label: 'Activated', keys: ['activated'] },
  ];
  return html`<header class="ph"><p class="crumb"><a href="/app/platform/waitlist">Early-access pipeline</a></p><h1 class="pa-title">${r.firm_name || 'Demo request · firm name not provided'}</h1>
    <p class="pa-meta">${statusTag(r.status)}<span>${r.full_name}</span><span class="pa-mail">${r.email}</span>${r.contact_consent_at ? tag('Contact consent', 'ok') : tag('Consent withdrawn', 'bad')}</p></header>${flash(err, 'err')}
  <section class="card process-card"><h2>Lead lifecycle</h2>${processChevrons('Lead lifecycle', leadSteps.map(step => ({ label: step.label, state: step.keys.includes(r.status) ? 'current' : step.keys.some(key => reached.has(key)) ? 'recorded' : 'neutral', status: step.keys.includes(r.status) ? STATUS[r.status] : step.keys.some(key => reached.has(key)) ? 'Reached' : undefined })))}<p class="hint">Only recorded stages are marked as reached; demo and migration assessment can be skipped.</p></section>
  <div class="pa-grid">
    <section class="card">${head('Qualification')}
      ${facts([['Firm size', (SIZES as any)[r.firm_size]], ['Role', (LEAD_ROLES as any)[r.role]], ['Current software', (PLATFORMS as any)[r.current_platform]],
        ['Demo perspective', r.demo_persona ? (DEMO_PERSONAS as any)[r.demo_persona] : 'Not provided'], ['Operational bottleneck', r.demo_bottleneck ? (DEMO_BOTTLENECKS as any)[r.demo_bottleneck] : 'Not provided'],
        ['Interests', r.interests.map((i: string) => (INTERESTS as any)[i]).join(', ') || '—'], ['Jurisdiction', r.jurisdiction ?? '—'],
        ['Practice area', r.practice_area ? (AREAS as any)[r.practice_area] : '—'], ['Contact consent', r.contact_consent_at ? 'Given ' + day(r.contact_consent_at) : 'Withdrawn'],
        ['Marketing consent', r.marketing_consent ? 'Yes' : 'No']])}</section>
    <section class="card">${head(`Pilot fit: ${fit.score}/100 · ${fit.suggestion}`, tag(fit.suggestion, fitTone))}
      <div class="pa-score" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, fit.score))}%"></i></div>
      <p class="hint">Advisory only. It never changes the lead's status; you decide.</p>
      <ul class="pa-reasons">${fit.reasons.map(x => html`<li><b>${x.points ? '+' + x.points : '·'}</b><span>${x.why}</span></li>`)}</ul></section>
    <section class="card">${head('Next step')}
      ${next.length ? html`<form method="post" action="/app/platform/waitlist/${r.id}/status" class="pa-form">${k(csrf)}<label>Move to <select name="to">${opts(Object.fromEntries(next.map(s => [s, STATUS[s]])))}</select></label>
        <label>Note <input name="note" maxlength="500"></label><div class="pa-act"><button class="btn">Update status</button></div></form>` : html`<p class="empty">No manual transitions from this state.</p>`}
      ${r.status === 'pilot_approved' ? html`<h3>Pilot invitation</h3><form method="post" action="/app/platform/waitlist/${r.id}/invite" class="pa-form">${k(csrf)}
        <label>Firm name <input name="firm_name" value="${r.firm_name}" required></label><label>Owner email <input name="email" type="email" value="${r.email}" required></label>
        <div class="pa-act"><button class="btn">Create staging firm and invite owner</button></div></form><p class="hint">Creates a staging firm in onboarding. Production firms stay disabled until certification.</p>` : ''}</section>
    ${mail.length ? simulatedMail(mail) : ''}
    ${ops ? demoCard(r, ops, csrf) : ''}
    ${ops ? migrationCard(r, ops, csrf) : ''}
    <section class="card">${head('Notes')}
      ${d.notes.length ? html`<ul class="pa-log">${d.notes.map((n: any) => html`<li><span>${n.body}</span><time>${day(n.at)}</time></li>`)}</ul>` : html`<p class="empty">No notes yet.</p>`}
      <form method="post" action="/app/platform/waitlist/${r.id}/note" class="pa-inline">${k(csrf)}<input name="body" required maxlength="2000" aria-label="Note" placeholder="Add a note (no client information)"><button class="btn">Add note</button></form></section>
    <section class="card">${head('History')}<ol class="tl">${d.events.map((e: any) => html`<li>${e.from_status ? STATUS[e.from_status] + ' → ' : ''}<b>${STATUS[e.to_status]}</b>${e.note ? html`<span class="pa-note">${e.note}</span>` : ''}<time>${day(e.at)}${e.actor ? ' · ' + e.actor : ''}</time></li>`)}</ol></section>
    <section class="card">${head('Consent record')}<ol class="tl">${d.consents.map((c: any) => html`<li><b>${c.kind}</b>: ${c.granted ? 'granted' : 'withdrawn'} · ${c.source}<time>${day(c.at)} · policy ${c.privacy_version}</time></li>`)}</ol></section>
  </div>`;
}

const DEMO_STATUS: Record<string, string> = { scheduled: 'Time proposed', completed: 'Completed', no_show: 'No show', cancelled: 'Cancelled' };
const demoTone: Record<string, Tone> = { scheduled: 'info', completed: 'ok', no_show: 'bad', cancelled: 'mute' };
function demoCard(r: any, ops: { demos: any[] }, csrf: string) {
  const open = ops.demos.find(x => x.status === 'scheduled');
  const base = `/app/platform/waitlist/${r.id}`;
  return html`<section class="card">${head('Demonstration')}
    <p class="hint">Staff coordination only. No calendar booking is confirmed.</p>
    ${ops.demos.length ? html`<ul class="pa-log">${ops.demos.map(x => html`<li><span>${new Date(x.scheduled_for).toUTCString()} · ${x.duration_min} min · ${x.channel}${x.outcome_note ? html`<span class="pa-note">${x.outcome_note}</span>` : ''}</span>${tag(DEMO_STATUS[x.status], demoTone[x.status])}</li>`)}</ul>` : html`<p class="empty">No proposed times.</p>`}
    ${['qualified', 'demo_scheduled'].includes(r.status) && r.contact_consent_at ? html`<form method="post" action="${base}/demo" class="pa-form">${k(csrf)}
      <label class="pa-full">Proposed date and time (UTC) <input name="when" type="datetime-local" required></label>
      <label>Duration <select name="duration">${opts({ '30': '30 minutes', '45': '45 minutes', '60': '60 minutes' })}</select></label>
      <label>Channel <select name="channel">${opts({ video: 'Video', phone: 'Phone' })}</select></label>
      <div class="pa-act"><button class="btn">${open ? 'Update proposed time' : 'Propose demo time'}</button></div></form>` : ''}
    ${open ? html`<form method="post" action="${base}/demo-outcome" class="pa-form">${k(csrf)}<label>Outcome <select name="outcome">${opts({ completed: 'Completed', no_show: 'No show', cancelled: 'Cancelled' })}</select></label>
      <label>Note (no client information) <input name="note" maxlength="500"></label><div class="pa-act"><button class="btn">Record outcome</button></div></form>` : ''}</section>`;
}
function migrationCard(r: any, ops: { migration: any }, csrf: string) {
  const m = ops.migration;
  const base = `/app/platform/waitlist/${r.id}`;
  return html`<section class="card">${head('Migration interest', html`<span class="hint">Estimates only</span>`)}
    ${m ? html`${facts([['Source', (PLATFORMS as any)[m.source_platform]], ['Matters', (MATTERS_EST as any)[m.matters_estimate]], ['Documents', (DOCS_EST as any)[m.documents_estimate]],
        ['Export', (EXPORT as any)[m.export_available]], ['Window', (WINDOWS as any)[m.target_window]], ['Data', m.data_kinds.map((x: string) => (DATA_KINDS as any)[x]).join(', ') || 'No data kinds chosen']])}
      ${m.data_kinds.includes('trust_history') ? html`<p class="hint">Trust history is imported as a reported external ledger only. It is never posted, and trust authority never switches automatically.</p>` : ''}` : html`<p class="empty">Not recorded.</p>`}
    ${['qualified', 'demo_completed', 'migration_assessment'].includes(r.status) ? html`<form method="post" action="${base}/migration" class="pa-form">${k(csrf)}
      <p class="hint pa-full">Do not record client names, matters or documents here.</p>
      <label>Source software <select name="source_platform">${opts(PLATFORMS as any, m?.source_platform ?? r.current_platform)}</select></label>
      <label>Matters <select name="matters_estimate">${opts(MATTERS_EST as any, m?.matters_estimate)}</select></label>
      <label>Documents <select name="documents_estimate">${opts(DOCS_EST as any, m?.documents_estimate)}</select></label>
      <label>Authorized export available <select name="export_available">${opts(EXPORT as any, m?.export_available)}</select></label>
      <label>Target window <select name="target_window">${opts(WINDOWS as any, m?.target_window)}</select></label>
      <fieldset class="pa-checks pa-full"><legend>Data to migrate</legend>${Object.entries(DATA_KINDS).map(([v, l]) => html`<label class="ck"><input type="checkbox" name="data_kinds" value="${v}" ${m?.data_kinds.includes(v) ? raw('checked') : ''}><span>${l}</span></label>`)}</fieldset>
      <div class="pa-act"><button class="btn">Save migration interest</button></div></form>` : ''}</section>`;
}
