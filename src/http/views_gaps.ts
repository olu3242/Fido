// B12 views: public intake form + staff queue (G04), policies and escalations (G19/G26/G29),
// report builder (G20), clause library and assembly (G21), platform alerts (G39).
import { html, raw, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';
import { head, tag } from './ui.ts';
import { DATASETS } from '../ops/reports.ts';
import { TRIGGERS, NOTIFY } from '../ops/escalations.ts';
import { CLAUSE_PRACTICES,clauseRef } from '../workflow/ops.ts';
import { US_JURISDICTIONS,jurisdictionLabel } from '../domain/reference_data.ts';
import { processChevrons } from './process_chevrons.ts';

const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html, button: string, cls = 'inl') => html`<form method="post" action="${action}" class="${cls}">${k(csrf)}${body}<button class="btn">${button}</button></form>`;
const flash = (msg?: string | null, err?: string | null) => html`${msg ? html`<p class="okmsg" role="status">${msg}</p>` : ''}${err ? html`<p class="err" role="alert">${err}</p>` : ''}`;
const day = (d: any) => d ? new Date(d).toISOString().slice(0, 10) : '';

// ---------- G04 public form (no session; CSRF replaced by same-origin + form token + honeypot) ----------
export function publicIntakeForm(token: string, ft: string, errors: string[] = []): Html {
  return html`<section class="card"><h1>Request a consultation</h1>
  <p class="hint">Sample notice for the firm to review before use: submitting this form does not make you a client, and no lawyer has reviewed your situation. Do not include confidential details, documents or information about the other side. Someone from the firm will contact you.</p>
  ${errors.length ? html`<ul class="err" role="alert">${errors.map(e => html`<li>${e}</li>`)}</ul>` : ''}
  <form method="post" action="/intake/${token}" class="stack"><input type="hidden" name="ft" value="${ft}">
    <label class="sr" aria-hidden="true">Website <input name="website" tabindex="-1" autocomplete="off"></label>
    <label>Your name <input name="name" required minlength="2" maxlength="120" autocomplete="name"></label>
    <label>Email <input name="email" type="email" required maxlength="254" autocomplete="email"></label>
    <label>Phone (optional) <input name="phone" maxlength="40" autocomplete="tel"></label>
    <label>Type of help (optional) <input name="area" maxlength="60" placeholder="For example: estate planning"></label>
    <label>Briefly, what do you need help with? <textarea name="summary" required minlength="10" maxlength="1000" rows="5"></textarea></label>
    <label class="check"><input type="checkbox" name="consent" value="yes" required> I have read the notice above and agree to be contacted about this request.</label>
    <button class="btn">Send request</button></form></section>`;
}
export const publicIntakeThanks = () => html`<section class="card"><h1>Request received</h1><p>Thank you. If the firm can help, someone will contact you. Submitting this form does not make you a client.</p></section>`;

export function intakeQueueView(rows: any[], csrf: string, msg?: string | null, err?: string | null): Html {
  return html`<header class="ph"><h1>Public intake submissions</h1><p class="hint">Requests from the firm's public form. The text is unverified and untrusted: it is shown as data and never acted on automatically. Accepting creates a normal inquiry (one per submission) for routing and conflict checks.</p></header>${flash(msg, err)}
  <section class="card">${rows.length ? html`<div class="scroll"><table class="tbl"><thead><tr><th>Received</th><th>From</th><th>Request</th><th>Status</th><th>Actions</th></tr></thead><tbody>
  ${rows.map(r => html`<tr><td>${day(r.created_at)}</td><td>${r.name}<small>${r.email}${r.phone ? ' · ' + r.phone : ''}</small></td><td><small>${r.practice_area ?? ''}</small><p class="wrap">${r.summary}</p></td><td>${r.status}${r.matter_id ? html` · <a href="/app/matters/${r.matter_id}">inquiry</a>` : ''}</td>
    <td>${r.status === 'new' ? html`<a class="btn" href="/app/intake/new?public_submission=${r.id}">Review practice and accept</a>
      ${f('/app/intake/public/decline', csrf, html`<input type="hidden" name="id" value="${r.id}"><label>Outcome <select name="status" aria-label="Outcome"><option value="declined">Decline</option><option value="spam">Spam</option></select></label><label>Note <input name="note" maxlength="500"></label>`, 'Record')}` : ''}</td></tr>`)}
  </tbody></table></div>` : html`<p class="empty">No submissions.</p>`}</section>`;
}

// ---------- G19 / G26 / G29 policies ----------
export function policiesView(o: { owner: boolean; approvals: any; access: any; intake: any; history: any[]; escalations: any[]; offices: any[]; intakeLink?: string | null; matters: any[] }, csrf: string, msg?: string | null, err?: string | null): Html {
  const lim = o.approvals?.value?.invoice_owner_over_cents;
  return html`<header class="ph"><h1>Policies</h1><p class="hint">Every change is a new version; older versions stay in the history and the audit log. Workflow templates can set stricter rules per matter.</p></header>${flash(msg, err)}
  ${o.intakeLink ? html`<section class="card warn" role="status"><h2>New public intake link</h2><p>Copy it now; it is shown once. <code class="wrap">${o.intakeLink}</code></p></section>` : ''}
  <div class="cols">
  <section class="card"><h2>Invoice approval threshold</h2><p class="hint">Invoices above this amount need a firm owner to approve. ${lim != null ? `Currently ${(Number(lim) / 100).toFixed(2)} USD.` : 'Not set.'}</p>
    ${o.owner ? f('/app/admin/policies/threshold', csrf, html`<label>Owner approval above (USD, blank for none) <input name="amount" inputmode="decimal" value="${lim != null ? (Number(lim) / 100).toFixed(2) : ''}"></label>`, 'Save new version', 'stack') : ''}</section>
  <section class="card"><h2>Office-scoped access</h2><p class="hint">${o.access?.value?.office_scoped ? 'On' : 'Off'}. When on, practice managers see non-restricted matters of their own office (and matters with no office). Owners, assigned people and explicit grantees are unaffected; restricted matters stay limited to assignees and grantees.</p>
    ${o.owner ? f('/app/admin/policies/access', csrf, html`<input type="hidden" name="on" value="${o.access?.value?.office_scoped ? '0' : '1'}">`, o.access?.value?.office_scoped ? 'Turn office scope off' : 'Turn office scope on') : ''}
    ${o.owner && o.offices.length ? f('/app/admin/policies/matter-office', csrf, html`<label>Matter <select name="matter" aria-label="Matter">${o.matters.map(m => html`<option value="${m.id}">${m.number} · ${m.title}</option>`)}</select></label><label>Office <select name="office" aria-label="Office"><option value="">No office</option>${o.offices.map(x => html`<option value="${x.id}">${x.name}</option>`)}</select></label>`, 'Set office') : ''}</section>
  <section class="card"><h2>Public intake form</h2><p class="hint">${o.intake?.value?.enabled ? 'On. Submissions arrive in the public intake queue for review.' : 'Off.'} Turning it on issues a new private link; the previous link stops working. Production firms stay off until production certification.</p>
    ${o.owner ? f('/app/admin/policies/intake', csrf, html`<input type="hidden" name="on" value="${o.intake?.value?.enabled ? '0' : '1'}">`, o.intake?.value?.enabled ? 'Turn public intake off' : 'Turn on and issue a link') : ''}</section>
  <section class="card"><h2>Escalations</h2><p class="hint">Urgent notifications when work waits too long. Only people who can see the matter are notified, once per item.</p>
    ${o.escalations.length ? html`<ul class="plain">${o.escalations.map(e => html`<li>${e.trigger.replace(/_/g, ' ')} after ${e.after_hours}h → ${e.notify_role.replace(/_/g, ' ')} · ${e.active ? 'active' : 'off'} ${f('/app/admin/policies/escalation-toggle', csrf, html`<input type="hidden" name="id" value="${e.id}"><input type="hidden" name="on" value="${e.active ? '0' : '1'}">`, e.active ? 'Turn off' : 'Turn on')}</li>`)}</ul>` : html`<p class="empty">No escalation policies.</p>`}
    ${f('/app/admin/policies/escalation', csrf, html`<label>When <select name="trigger" aria-label="Trigger">${TRIGGERS.map(t => html`<option value="${t}">${t.replace(/_/g, ' ')}</option>`)}</select></label><label>After hours <input name="hours" type="number" min="1" max="720" value="24"></label><label>Notify <select name="notify" aria-label="Notify">${NOTIFY.map(t => html`<option value="${t}">${t.replace(/_/g, ' ')}</option>`)}</select></label>`, 'Add', 'stack')}</section>
  </div>
  <section class="card"><h2>History</h2><div class="scroll"><table class="tbl"><thead><tr><th>Policy</th><th>Version</th><th>Value</th><th>Set by</th><th>When</th></tr></thead><tbody>
  ${o.history.map(h => html`<tr><td>${h.key}</td><td>v${h.version}</td><td><code class="wrap">${JSON.stringify(h.value)}</code></td><td>${h.set_by ?? ''}</td><td>${day(h.set_at)}</td></tr>`)}</tbody></table></div></section>`;
}

// ---------- G20 reports ----------
export function reportsView(o: { roles: string[]; saved: any[]; result?: any; def?: any; canSave: boolean }, csrf: string, msg?: string | null, err?: string | null): Html {
  const sets = Object.entries(DATASETS).filter(([, d]) => o.roles.some(r => d.roles.includes(r)));
  const def = o.def ?? { dataset: sets[0]?.[0], columns: [], filters: {} };
  const ds = DATASETS[def.dataset] ?? sets[0]?.[1];
  const qs = (d: any) => { const u = new URLSearchParams({ dataset: d.dataset }); d.columns.forEach((c: string) => u.append('col', c)); Object.entries(d.filters ?? {}).forEach(([a, b]) => u.set('f_' + a, String(b))); return u.toString(); };
  return html`<header class="ph"><h1>Reports</h1><p class="hint">Choose a dataset, columns and filters. Results include only records you are allowed to see; restricted and other firms' matters never appear. CSV exports are recorded in the audit log.</p></header>${flash(msg, err)}
  <section class="card"><h2>Build</h2><form method="get" action="/app/reports" class="stack">
    <label>Dataset <select name="dataset" aria-label="Dataset" onchange="this.form.submit()">${sets.map(([key, d]) => html`<option value="${key}" ${key === def.dataset ? raw('selected') : ''}>${d.label}</option>`)}</select></label>
    ${ds ? html`<fieldset><legend>Columns</legend>${Object.entries(ds.cols).map(([c, x]) => html`<label class="check"><input type="checkbox" name="col" value="${c}" ${def.columns.includes(c) ? raw('checked') : ''}> ${x.label}</label>`)}</fieldset>
    <fieldset><legend>Filters</legend>${Object.entries(ds.filters).map(([fk, x]) => x.values ? html`<label>${fk.replace(/_/g, ' ')} <select name="f_${fk}"><option value="">Any</option>${x.values.map(v => html`<option ${def.filters?.[fk] === v ? raw('selected') : ''}>${v}</option>`)}</select></label>`
      : html`<label>${fk.replace(/_/g, ' ')} <input type="${x.date ? 'date' : 'text'}" maxlength="160" name="f_${fk}" value="${def.filters?.[fk] ?? ''}"></label>`)}</fieldset>` : ''}
    <button class="btn">Run report</button></form></section>
  ${o.result ? html`<section class="card"><h2>Result (${o.result.rows.length}${o.result.truncated ? '+, truncated' : ''} rows)</h2>
    <p><a class="btn" href="/app/reports/export.csv?${qs(o.result.def)}">Download CSV</a></p>
    <div class="scroll"><table class="tbl"><thead><tr>${o.result.header.map((h: string) => html`<th>${h}</th>`)}</tr></thead><tbody>
    ${o.result.rows.map((r: any[]) => html`<tr>${r.map((v, i) => html`<td class="${o.result.money[i] ? 'num' : ''}">${o.result.money[i] ? (Number(v) / 100).toFixed(2) : String(v ?? '')}</td>`)}</tr>`)}</tbody></table></div>
    ${o.canSave ? f('/app/reports/save', csrf, html`<input type="hidden" name="dataset" value="${o.result.def.dataset}">${o.result.def.columns.map((c: string) => html`<input type="hidden" name="col" value="${c}">`)}${Object.entries(o.result.def.filters).map(([a, b]) => html`<input type="hidden" name="f_${a}" value="${String(b)}">`)}<label>Save as <input name="name" required minlength="3" maxlength="80"></label>`, 'Save report') : ''}</section>` : ''}
  <section class="card"><h2>Saved reports</h2>${o.saved.length ? html`<ul class="plain">${o.saved.map(s => html`<li><a href="/app/reports?${qs({ dataset: s.dataset, columns: s.columns, filters: s.filters })}">${s.name}</a><small>${s.dataset} · ${s.created_by ?? ''}</small></li>`)}</ul>` : html`<p class="empty">None yet.</p>`}</section>`;
}

// ---------- B37: governed clauses ----------
const practiceName=(key:string)=>Object.hasOwn(CLAUSE_PRACTICES,key)?CLAUSE_PRACTICES[key as keyof typeof CLAUSE_PRACTICES]:'Legacy / unknown practice';
const practiceOptions=(value:string|null=null,all='All practices')=>html`<option value="">${all}</option>${Object.entries(CLAUSE_PRACTICES).map(([key,name])=>html`<option value="${key}" ${key===value?raw('selected'):''}>${name}</option>`)}`;
const conditionText=(r:any)=>[r.condition?.practice_area?practiceName(r.condition.practice_area):'All practices',r.condition?.jurisdiction?jurisdictionLabel(r.condition.jurisdiction):'Any jurisdiction',r.condition?.has_adverse_parties===true?'Adverse parties present':r.condition?.has_adverse_parties===false?'No adverse parties':'Any party condition'].join(' · ');
const clauseStatus=(r:any)=>r.status==='retired'?'Retired':r.status==='active'?(r.published_by&&r.reviewed_hash===r.content_hash?'Published':'Legacy · review required'):r.reviewed_by?'Attorney reviewed':'Draft · review required';
const clauseFields=(r:any)=>html`<input type="hidden" name="key" value="${r.key}"><input type="hidden" name="version" value="${r.version}"><input type="hidden" name="hash" value="${r.content_hash}">`;
export function clausesView(rows:any[],a:{id:string;roles:string[]},csrf:string,msg?:string|null,err?:string|null,status?:string|null,practice?:string|null):Html{
  const edit=a.roles.some(r=>r==='owner'||r==='manager');
  const allowed=['draft','active','retired'];const st=allowed.includes(status??'')?status:null;
  const pr=practice&&Object.hasOwn(CLAUSE_PRACTICES,practice)?practice:null;
  const visible=rows.filter(r=>(!st||r.status===st)&&(!pr||!r.condition?.practice_area||r.condition.practice_area===pr));
  const latest=new Map<string,number>();for(const r of rows)if(!latest.has(r.key))latest.set(r.key,r.version);
  return html`<header class="ph"><h1>Clause library</h1><p>Review and publish reusable firm clauses for the selected practice and jurisdiction. Assembled documents remain drafts until counsel reviews them.</p></header>${flash(msg,err)}
    <section class="card process-card" aria-label="Clause governance"><h2>Clause lifecycle</h2>${processChevrons('Clause governance',[{label:'Draft'},{label:'Attorney review'},{label:'Publish'},{label:'Use in matter'},{label:'Retire'}])}<p class="hint">A new version never edits an existing document. Legacy versions without a recorded independent review cannot be used in new assembly.</p></section>
    <form class="card row" action="/app/admin/clauses" method="get"><label>Practice area<select name="practice">${practiceOptions(pr)}</select></label><label>Status<select name="status"><option value="">All statuses</option>${allowed.map(x=>html`<option value="${x}" ${st===x?raw('selected'):''}>${x==='active'?'Published / legacy':x==='draft'?'Draft / reviewed':'Retired'}</option>`)}</select></label><button class="btn">Filter</button><a href="/app/admin/clauses">Clear</a></form>
    <section class="card"><h2>Clause versions · ${visible.length}</h2>${visible.length?visible.map(r=>html`<details class="practice-phase"><summary><strong>${r.title}</strong> · v${r.version} <span class="pill">${clauseStatus(r)}</span><small>${conditionText(r)}</small></summary><p class="hint">${r.key} · exact version hash <code style="overflow-wrap:anywhere">${r.content_hash}</code></p><div style="white-space:pre-wrap;overflow-wrap:anywhere">${r.body}</div>
      <div class="row">${r.status==='draft'&&!r.reviewed_by&&a.roles.includes('lawyer')&&r.created_by!==a.id?f('/app/admin/clauses/review',csrf,html`${clauseFields(r)}<label class="check"><input type="checkbox" name="confirm" value="1" required> I independently reviewed this exact text and scope.</label>`,'Record attorney review','stack'):''}
      ${edit&&r.status==='draft'&&r.reviewed_by&&latest.get(r.key)===r.version?f('/app/admin/clauses/publish',csrf,clauseFields(r),'Publish reviewed version'):''}
      ${edit&&r.status!=='retired'?f('/app/admin/clauses/retire',csrf,clauseFields(r),'Retire version'):''}</div>
      ${r.status==='draft'&&r.created_by===a.id&&!r.reviewed_by?html`<p class="hint">A different attorney must review your draft.</p>`:''}
      ${r.reviewed_by?html`<p class="hint">Attorney review recorded ${day(r.reviewed_at)}</p>`:''}
      </details>`):html`<p class="empty">No clause versions match this selection.</p>`}</section>
    ${edit?html`<section class="card"><h2>Create a new clause version</h2>${f('/app/admin/clauses/save',csrf,html`<label>Stable clause key<input name="key" required pattern="[a-z0-9_]{3,40}" maxlength="40"></label><label>Title<input name="title" required minlength="3" maxlength="160"></label><label>Clause text<textarea name="body" rows="7" maxlength="20000" required></textarea></label><p class="hint">Allowed merge fields: {{client.name}}, {{matter.number}}, {{matter.title}}, {{matter.parties}}, {{firm.name}}, {{today}}. No executable expressions.</p><label>Practice area<select name="practice_area">${practiceOptions(null,'Any practice')}</select></label><label>Jurisdiction<select name="jurisdiction"><option value="">Any jurisdiction</option><option value="US">United States (nationwide)</option>${Object.entries(US_JURISDICTIONS).map(([k,v])=>html`<option value="${k}">${v}</option>`)}</select></label><label>Adverse parties<select name="adverse"><option value="">Any</option><option value="true">Only when present</option><option value="false">Only when none</option></select></label>`,'Save draft','stack')}</section>`:''}`;
}
export function assembleView(matter:any,rows:any[],csrf:string,err?:string|null):Html{
  return html`<header class="ph"><h1>Assemble a draft · ${matter.number}</h1><p>${practiceName(matter.practice)} · ${jurisdictionLabel(matter.jurisdiction)}. Only published and independently reviewed clauses applicable to this matter are listed.</p></header>${flash(null,err)}
  <section class="card"><p><a href="/app/matters/${matter.id}">Return to matter</a> · <a href="/app/admin/clauses">Clause library</a></p>${rows.length?f(`/app/matters/${matter.id}/assemble`,csrf,html`<label>Draft document title<input name="title" required minlength="3" maxlength="160" value="Matter document"></label><fieldset><legend>Select clauses in displayed order</legend>${rows.map(r=>html`<div class="practice-phase"><label class="check"><input type="checkbox" name="clause" value="${clauseRef({key:r.key,version:r.version,content_hash:r.content_hash})}"> ${r.title} · v${r.version}</label><details><summary>Review approved clause text</summary><p class="hint">${conditionText(r)}</p><div style="white-space:pre-wrap;overflow-wrap:anywhere">${r.body}</div></details></div>`)}</fieldset><p class="hint">The assembled text and exact version provenance are saved to this matter as a draft. A change to a selected version requires you to refresh.</p>`,'Assemble draft','stack'):html`<p class="empty">No published, reviewed clauses apply to this matter. A maintainer can prepare a clause and request independent attorney review.</p>`}</section>`;
}

// ---------- G39 alerts (platform ops page) ----------
export function alertsSection(rows: any[]): Html {
  return html`<section class="card">${head('Alerts', rows.some(r => !r.resolved_at) ? tag(`${rows.filter(r => !r.resolved_at).length} open`, 'bad') : tag('None open', 'ok'))}<p class="hint">Rules: worker heartbeat, dead jobs, security event spikes, webhook rejections, server errors. Delivery goes to the configured alert webhook; "not configured" means no one was paged.</p>
  ${rows.length ? html`<table class="tbl rt"><thead><tr><th>Alert</th><th>Severity</th><th>Opened</th><th>State</th><th>Delivery</th></tr></thead><tbody>${rows.map(r => html`<tr><td data-label="Alert"><b>${r.kind}</b></td><td data-label="Severity">${tag(r.severity, r.severity === 'critical' ? 'bad' : 'warn')}</td><td data-label="Opened" class="nowrap">${new Date(r.opened_at).toISOString().slice(0, 16).replace('T', ' ')}</td><td data-label="State">${r.resolved_at ? tag('Resolved', 'ok') : tag('OPEN', 'bad')}</td><td data-label="Delivery">${r.delivery}${r.delivery_detail ? html`<small>${r.delivery_detail}</small>` : ''}</td></tr>`)}</tbody></table>` : html`<p class="empty">No alerts.</p>`}</section>`;
}

// ---------- B13 provider health (platform ops page) ----------
export function providersSection(rows: any[]): Html {
  return html`<section class="card">${head('Providers')}<p class="hint">Live adapters run only when a provider is approved for this environment. Mock results are simulations and never count as confirmation.</p>
  <table class="tbl rt"><thead><tr><th>Provider</th><th>Mode</th><th>Probe</th><th>Detail</th></tr></thead><tbody>${rows.map(r => html`<tr><td data-label="Provider"><b>${r.provider}</b></td><td data-label="Mode">${tag(r.mode, r.mode === 'live' ? 'ok' : 'warn')}</td><td data-label="Probe">${r.ok === null ? tag('not probed', 'mute') : r.ok ? tag(`ok · ${r.ms} ms`, 'ok') : tag('FAILING', 'bad')}</td><td data-label="Detail">${r.detail}</td></tr>`)}</tbody></table></section>`;
}

const GOLIVE_TAG: Record<string, [string, 'ok' | 'warn' | 'bad' | 'mute' | 'info']> = {
  ready_to_probe: ['Settings present: probe on Operations', 'info'], missing_settings: ['Missing settings', 'warn'], decision_needed: ['Decision needed', 'warn'],
  legal_review: ['Legal review', 'warn'], certification_required: ['Certification required', 'bad'],
};
/** Go-live readiness: what each blocked item needs and which settings are present (names only, never values). */
export function goLiveView(items: any[]): Html {
  const count = (s: string) => items.filter(i => i.status === s).length;
  return html`<header class="ph"><h1>Go-live readiness</h1><p class="hint">Everything still blocked on a credential, a provider choice, a legal review or certification. Settings are listed by name with whether they are set; values are never shown. This page changes nothing: live modes still need recorded approval in FIDO_LIVE_PROVIDERS, credentials, contract tests and the production preflight.</p></header>
  <p class="pa-meta">${tag(`${count('missing_settings')} missing settings`, 'warn')}${tag(`${count('decision_needed')} decisions`, 'warn')}${tag(`${count('legal_review')} legal reviews`, 'warn')}${tag(`${count('certification_required')} certification`, 'bad')}${count('ready_to_probe') ? tag(`${count('ready_to_probe')} ready to probe`, 'info') : ''}</p>
  <section class="card">${head('Blocked items', html`<span class="hint">${items.length}</span>`)}
  <table class="tbl rt"><thead><tr><th>Gap</th><th>Item</th><th>Status</th><th>Needs</th><th>Settings</th></tr></thead><tbody>
  ${items.map(i => { const [label, tone] = GOLIVE_TAG[i.status]!; return html`<tr><td data-label="Gap">${i.gap}</td><td data-label="Item"><b>${i.title}</b><small>Mode: ${i.mode}${i.approved === null ? '' : i.approved ? ' · approved in FIDO_LIVE_PROVIDERS' : ' · not in FIDO_LIVE_PROVIDERS'}</small></td>
    <td data-label="Status">${tag(label, tone)}</td><td data-label="Needs">${i.needs}<small>${i.who}</small></td>
    <td data-label="Settings">${i.settings.length ? html`<ul class="gl-set">${i.settings.map((s: any) => html`<li><code>${s.name}</code> ${s.set ? tag('set', 'ok') : tag('missing', 'mute')}</li>`)}</ul>` : html`<span class="muted">No setting unblocks this</span>`}</td></tr>`; })}
  </tbody></table></section>`;
}
