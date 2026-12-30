// Command forms for the transactional lifecycle, rendered from server-side state.
// The server re-checks every precondition; these forms only offer what currently applies.
import { html, raw, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';

const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const sel = (name: string, people: { id: string; name: string }[], label: string, optional = false) => html`<label>${label} <select name="${name}" ${optional ? '' : raw('required')}>
  ${optional ? html`<option value="">None</option>` : ''}${people.map(p => html`<option value="${p.id}">${p.name}</option>`)}</select></label>`;
const f = (action: string, csrf: string, body: Html, button: string, cls = 'stack') => html`<form method="post" action="${action}" class="${cls}">${k(csrf)}${body}<button class="btn">${button}</button></form>`;

export type WorkflowCtx = {
  matterId: string; stage: string; roles: string[]; me: string; lawyers: { id: string; name: string }[]; members: { id: string; name: string }[];
  parties: string[]; adverse: string[]; check: any | null; agreement: any | null; envelopes: any[]; action: any | null; eligible: boolean; deadlineEligible: boolean;
  tasks: any[]; deadlines: any[]; blockers: string[]; environment: string; responsible: string | null;
  preparation?: { staff: {id:string;name:string}[]; handoffs:{id:string;version:string;title:string;assignReason:string|null;assignable:{id:string;name:string}[]}[] };
  workflow?: { key: string; version: number; exceptions: { key: string; title: string; roles: string[] }[] } | null;
};

export function workflowPanel(c: WorkflowCtx, csrf: string, msg?: string | null, err?: string | null): Html {
  const base = `/app/matters/${c.matterId}`;
  const is = (r: string) => c.roles.includes(r);
  const resp = c.responsible === c.me;
  const parts: Html[] = [];
  if (c.stage === 'inquiry' && (is('manager') || is('owner')))
    parts.push(html`<h3>Route to a lawyer</h3>${f(base + '/route', csrf, html`${sel('responsible', c.lawyers, 'Responsible lawyer')}${sel('reviewing', c.lawyers, 'Reviewing lawyer', true)}`, 'Route and run conflict search')}`);
  if (c.check && c.check.status === 'pending_decision' && is('lawyer'))
    parts.push(html`<h3>Conflict decision</h3><p class="hint">${c.check.hits.length} possible match${c.check.hits.length === 1 ? '' : 'es'} on parties: ${c.check.party_list.join(', ')}.</p>
      ${f(base + '/conflict', csrf, html`<input type="hidden" name="check" value="${c.check.id}"><input type="hidden" name="party_hash" value="${c.check.party_hash}">
      <label>Decision <select name="decision"><option value="cleared">Clear: no conflict</option><option value="declined">Decline the matter</option></select></label>
      <label>Reasoning <input name="note" required maxlength="1000"></label>`, 'Record decision')}`);
  if (c.stage === 'engagement') {
    if (is('lawyer') || is('paralegal')) parts.push(html`<h3>Engagement agreement</h3><p class="hint">${c.agreement ? `Current revision ${c.agreement.current_revision}. A new revision invalidates approvals bound to the old one.` : 'No agreement yet.'}</p>
      ${f(base + '/engagement', csrf, html`<label>Agreement text <textarea name="text" rows="4" required maxlength="200000"></textarea></label><label>Change note <input name="note" maxlength="300"></label>`, c.agreement ? 'Save new revision' : 'Create agreement')}`);
    if (c.agreement && (is('lawyer') || is('paralegal'))) {
      const cur = c.envelopes.filter(e => e.revision === c.agreement.current_revision);
      parts.push(html`<h3>Signatures</h3><ul class="plain">${c.envelopes.map(e => html`<li>Revision ${e.revision} · ${e.signers.join(', ')} · <b>${e.status}</b> · ${e.mode === 'mock' ? 'mock provider (simulated)' : 'live provider'}
        ${e.status === 'sent' && e.mode === 'mock' && e.revision === c.agreement.current_revision ? f(base + '/envelope/complete', csrf, html`<input type="hidden" name="envelope" value="${e.id}">`, 'Simulate signing (mock)', 'inl') : ''}</li>`)}</ul>
        ${!cur.some(e => e.status !== 'voided') ? f(base + '/envelope', csrf, html`<label>Signers (comma-separated) <input name="signers" required value="${c.parties.join(', ')}"></label>`, 'Send current revision for signature (mock)') : ''}
        ${c.environment !== 'demo' ? html`<p class="hint">Outside demo firms, mock signatures never clear opening. A live signing provider is required.</p>` : ''}`);
    }
    if (resp && !c.action) parts.push(html`<h3>Request matter opening</h3>${f(base + '/opening/submit', csrf, html``, 'Submit for independent review')}`);
    if (c.action?.status === 'proposed' && c.eligible) parts.push(html`<h3>Review matter opening</h3><p class="hint">Bound to: ${c.action.evidence.map((e: any) => `${e.title} r${e.revision}`).join(', ')}.</p>
      ${f(base + '/opening/decide', csrf, html`<input type="hidden" name="action" value="${c.action.id}"><input type="hidden" name="evidence_hash" value="${c.action.evidence_hash}">
      <label>Decision <select name="decision"><option value="approve">Approve</option><option value="return">Return for changes</option><option value="reject">Reject</option></select></label><label>Note <input name="note" maxlength="1000"></label>`, 'Record review')}`);
    if (c.action?.status === 'approved' && resp) parts.push(html`<h3>Open the matter</h3><p class="hint">Re-checks the approval, evidence revisions, approver eligibility, conflict decision and signature at the moment of opening.</p>
      ${f(base + '/opening/execute', csrf, html`<input type="hidden" name="action" value="${c.action.id}">`, 'Open matter')}`);
  }
  if (['active', 'reopened'].includes(c.stage) && resp) parts.push(html`<h3>Closing</h3>${f(base + '/closing', csrf, html``, 'Move to closing')}`);
  if (c.stage === 'closing') parts.push(html`<h3>Closeout</h3>${c.blockers.length ? html`<ul class="plain">${c.blockers.map(b => html`<li>${b}</li>`)}</ul>` : html`<p class="hint">No closeout blockers.</p>`}
    ${resp ? f(base + '/close', csrf, html`<label>Closing note <input name="note" maxlength="300"></label>`, 'Close matter') : ''}`);
  if (c.stage === 'closed' && resp) parts.push(html`<h3>Closed</h3>${f(base + '/reopen', csrf, html`<label>Reason <input name="reason" required maxlength="300"></label>`, 'Reopen')}${f(base + '/retention', csrf, html``, 'Move to retention')}`);
  if (!['closed', 'retention', 'declined'].includes(c.stage) && (is('lawyer') || is('intake') || is('manager')))
    parts.push(html`<details><summary>Parties (changes require a new conflict decision)</summary>${f(base + '/parties', csrf, html`<label>Parties <input name="parties" value="${c.parties.join(', ')}" required></label>
      <label>Adverse parties <input name="adverse" value="${c.adverse.join(', ')}"></label>`, 'Save parties')}</details>`);
  if (c.preparation && (c.preparation.staff.length || c.preparation.handoffs.length)) {
    parts.push(html`<h3>Preparation handoff</h3>
      ${c.preparation.staff.length ? html`<details><summary>Add a paralegal to the matter team</summary>
        ${f(base+'/team/paralegal',csrf,html`<label>Paralegal <select name="person" required><option value="">Choose a paralegal</option>${c.preparation.staff.map(p=>html`<option value="${p.id}">${p.name}</option>`)}</select></label>
          <label class="check"><input type="checkbox" name="confirm_access" value="yes" required> I confirm this team member should have access to this nonrestricted matter.</label>`,'Add to matter team')}</details>` : ''}
      ${c.preparation.handoffs.map(t=>html`<details><summary>${t.title}</summary>${t.assignable.length ? f(base+'/task/handoff',csrf,html`<input type="hidden" name="id" value="${t.id}"><input type="hidden" name="version" value="${t.version}"><label>Assigned paralegal <select name="assignee" required><option value="">Choose a staffed paralegal</option>${t.assignable.map(p=>html`<option value="${p.id}">${p.name}</option>`)}</select></label>`,'Hand off preparation task') : html`<p class="hint">${t.assignReason ?? 'No eligible staffed paralegal.'}</p>`}</details>`)}`);
  }
  const openTasks = c.tasks.filter(t => t.status === 'open' && (t.assignee_id === c.me || resp));
  const exc = c.workflow?.exceptions.filter(e => e.roles.some(r => c.roles.includes(r))) ?? [];
  if (openTasks.length) parts.push(html`<h3>Your open tasks</h3><ul class="plain">${openTasks.map(t => html`<li>${t.is_next ? html`<b>Next:</b> ` : ''}${t.title}${t.required ? html` <span class="pill">Required by workflow</span>` : ''}
    ${f(base + '/task/complete', csrf, html`<input type="hidden" name="task" value="${t.id}">`, 'Done', 'inl')}
    ${t.required && exc.length ? html`<details><summary>Record an exception</summary>${f(base + '/task/waive', csrf, html`<input type="hidden" name="task" value="${t.id}">
      <label>Exception <select name="exception">${exc.map(e => html`<option value="${e.key}">${e.title}</option>`)}</select></label><label>Reason <input name="reason" required minlength="10" maxlength="500"></label>`, 'Waive with exception', 'stack')}</details>` : ''}</li>`)}</ul>`);
  if (c.workflow) parts.unshift(html`<p class="hint">Workflow: ${c.workflow.key} v${c.workflow.version}. Template tasks, document checklist items and candidate deadlines are added as the matter enters each stage.</p>`);
  if (!['closed', 'retention', 'declined'].includes(c.stage) && (is('lawyer') || is('paralegal') || is('manager')))
    parts.push(html`<details><summary>Add a task</summary>${f(base + '/task', csrf, html`<label>Task <input name="title" required maxlength="200"></label>${sel('assignee', c.members, 'Assignee')}
      <label>Due <input name="due" type="date"></label><label class="check"><input type="checkbox" name="next" value="1"> Make this the next action</label>`, 'Add task')}</details>`);
  const cands = c.deadlines.filter(d => d.status === 'candidate');
  if (cands.length && is('lawyer')) parts.push(html`<h3>Confirm deadlines</h3>${cands.map(d => f(base + '/deadline', csrf, html`<input type="hidden" name="deadline" value="${d.id}"><input type="hidden" name="revision" value="${d.source_revision ?? 0}">
    <p>${d.title} · <b>${d.due}</b><small>${d.doc_title ? `${d.doc_title} r${d.source_revision}, ${d.source_location}` : 'manual'}</small></p>
    <label>Decision <select name="decision"><option value="verified">Verify against the source</option><option value="rejected">Reject</option></select></label>`, 'Record'))}`);
  const verified = c.deadlines.filter(d => d.status === 'verified');
  if (verified.length && c.deadlineEligible && !['closed', 'retention', 'declined'].includes(c.stage))
    parts.push(html`<h3>Complete verified deadlines</h3><p class="hint">Record completion only after the required work has been performed. Your note is kept in the audit history; future reminders are cancelled.</p>
      ${verified.map(d => f(base + '/deadline/complete', csrf, html`<input type="hidden" name="deadline" value="${d.id}"><input type="hidden" name="revision" value="${d.source_revision ?? 0}">
        <p>${d.title} · <b>${d.due}</b>${d.doc_title ? html`<small>${d.doc_title} r${d.source_revision}, ${d.source_location}</small>` : ''}</p>
        <label>Completion note <textarea name="note" required minlength="10" maxlength="1000" rows="2"></textarea></label>`, 'Record deadline completion'))}`);
  if (!parts.length && !msg && !err) return html``;
  return html`<section class="card wf" id="workflow"><h2>Next steps you can take</h2>${msg ? html`<p class="okmsg" role="status">${msg}</p>` : ''}${err ? html`<p class="err" role="alert">${err}</p>` : ''}${parts}</section>`;
}

export function inquiryForm(csrf: string, err?: string | null): Html {
  return html`<header class="ph"><h1>New inquiry</h1><p>Record an inquiry. Submitting the same request key twice opens the same matter.</p></header>
  <section class="card">${err ? html`<p class="err" role="alert">${err}</p>` : ''}${f('/app/intake', csrf, html`
    <label>Request key <input name="request_key" required value="manual:${randomUUID().slice(0, 8)}" pattern="[\\w:.@-]{6,120}"></label>
    <label>Client name <input name="client" required maxlength="120"></label><label>Client email <input name="email" type="email" maxlength="254"></label>
    <label>Other parties (comma-separated) <input name="parties" maxlength="2000"></label><label>Adverse parties <input name="adverse" maxlength="2000"></label>
    <label>Matter title <input name="title" maxlength="160"></label><label>Inquiry notes <textarea name="notes" rows="4" maxlength="20000"></textarea></label>
    <p class="hint">Synthetic data only in demo firms.</p>`, 'Record inquiry')}</section>`;
}
