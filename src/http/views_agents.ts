// B07 agent workspace: reviewer queue (evidence, rationale, flags), receipts, controls, dead letters.
import { html, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';

const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html | string, button: string, cls = 'inl') => html`<form method="post" action="${action}" class="${cls}">${k(csrf)}${body}<button class="btn">${button}</button></form>`;
export const KIND: Record<string, string> = { route_inquiry: 'Route inquiry', conflict_summary: 'Conflict summary', draft_engagement: 'Draft engagement agreement', create_tasks: 'Create tasks', candidate_deadline: 'Candidate deadline',
  document_summary: 'Document summary', draft_invoice: 'Draft invoice', earned_fee_transfer: 'Propose earned-fee transfer', reply_draft: 'Reply to client', compliance_flag: 'Closeout blockers', insight: 'Insight', mapping_suggestion: 'Migration review', onboarding_checklist: 'Setup steps' };
const usd = (micros: number | string) => '$' + (Number(micros) / 1e6).toFixed(4);

export function agentsView(s: { queue: any[]; o: any; paused: boolean }, me: { roles: string[] }, csrf: string, msg?: string | null, err?: string | null): Html {
  const owner = me.roles.includes('owner'), mgr = owner || me.roles.includes('manager');
  const head = html`<header class="ph"><h1>Agents</h1><p class="hint">Agents propose; people decide; commands execute. Every proposal shows its evidence and rationale, and approval binds to the exact proposal. Model: <b>mock</b> (deterministic rules, no AI provider configured).</p></header>
    ${msg ? html`<p class="okmsg" role="status">${msg}</p>` : ''}${err ? html`<p class="err" role="alert">${err}</p>` : ''}${s.paused ? html`<p class="paused" role="status">Agents are paused for this firm. Queued work waits; nothing executes. The manual workflow is unaffected.</p>` : ''}`;
  const queue = html`<section class="card"><h2>For your review</h2>${s.queue.length ? html`<ul class="list">${s.queue.map((p: any) => html`<li id="proposal-${p.id}">
      <b>${KIND[p.kind] ?? p.kind}</b> · ${p.matter ?? 'firm-wide'} <small>${p.agent_key} agent v${p.agent_version}</small>
      ${p.flags.length ? html`<p class="err" role="note">Flag: ${p.flags.join(', ').replace(/_/g, ' ')}. The source text contained instruction-like content; it was treated as data.</p>` : ''}
      <p>${p.rationale}</p>
      ${p.evidence.length ? html`<p class="hint">Evidence: ${p.evidence.map((e: any) => html`<a href="/app/documents/${e.document_id}/${e.revision}">revision ${e.revision}</a> `)}</p>` : ''}
      <details><summary>Proposed change</summary><pre>${JSON.stringify(p.payload, null, 2)}</pre></details>
      ${f('/app/agents/decide', csrf, html`<input type="hidden" name="proposal" value="${p.id}"><input type="hidden" name="hash" value="${p.proposal_hash}"><input type="hidden" name="decision" value="approve">`, 'Accept and run')}
      ${f('/app/agents/decide', csrf, html`<input type="hidden" name="proposal" value="${p.id}"><input type="hidden" name="hash" value="${p.proposal_hash}"><input type="hidden" name="decision" value="reject"><label>Reason <input name="note" maxlength="300"></label>`, 'Reject')}
    </li>`)}</ul>` : html`<p class="empty">Nothing waiting for you.</p>`}</section>`;
  const recent = html`<section class="card"><h2>Decided</h2>${s.o.recent.length ? html`<table class="tbl"><thead><tr><th>Agent</th><th>Kind</th><th>Matter</th><th>Status</th><th>Receipt</th></tr></thead><tbody>${s.o.recent.map((r: any) => html`<tr><td>${r.agent_key}</td><td>${KIND[r.kind] ?? r.kind}</td><td>${r.matter ?? '—'}</td><td>${r.status}${r.status_reason ? html`<small>${r.status_reason}</small>` : ''}</td><td><small>${r.receipt ? JSON.stringify(r.receipt).slice(0, 160) : ''}</small></td></tr>`)}</tbody></table>` : html`<p class="empty">No decisions yet.</p>`}</section>`;
  if (!mgr) return html`${head}${queue}${recent}`;
  const controls = html`<section class="card"><h2>Controls</h2>${owner ? f('/app/agents/pause', csrf, html`<input type="hidden" name="paused" value="${s.paused ? '0' : '1'}">`, s.paused ? 'Resume agents' : 'Pause all agents') : html`<p class="hint">An owner pauses or resumes agents.</p>`}
    <table class="tbl"><thead><tr><th>Agent</th><th>Tools</th><th>Release gate</th><th class="num">Cost this month (mock prices)</th><th>Status</th></tr></thead><tbody>${s.o.agents.map((a: any) => html`<tr><td>${a.name}<small>${a.purpose}</small></td><td><small>${a.tools.join(', ')}</small></td>
      <td>${a.eval_ok ? 'Evaluations pass' : html`<span class="err">Not released</span>`}</td><td class="num">${usd(a.spent)} / ${usd(a.budget)}</td>
      <td>${a.revoked_at ? 'Revoked' : 'Active'} ${owner ? f('/app/agents/revoke', csrf, html`<input type="hidden" name="agent" value="${a.key}"><input type="hidden" name="revoke" value="${a.revoked_at ? '0' : '1'}">`, a.revoked_at ? 'Restore' : 'Revoke') : ''}</td></tr>`)}</tbody></table></section>`;
  const dead = html`<section class="card"><h2>Dead letters</h2>${s.o.dead.length ? html`<ul class="list">${s.o.dead.map((j: any) => html`<li>${j.agent_key} · ${j.dead_reason} <small>${j.last_error} · ${j.attempts} attempt(s)</small> ${f('/app/agents/requeue', csrf, html`<input type="hidden" name="job" value="${j.id}">`, 'Retry')}</li>`)}</ul>` : html`<p class="empty">None.</p>`}
    <h3>Recent runs</h3><table class="tbl"><thead><tr><th>Agent</th><th>Outcome</th><th class="num">Attempt</th><th class="num">Cost</th></tr></thead><tbody>${s.o.runs.map((r: any) => html`<tr><td>${r.agent_key}</td><td>${r.outcome ?? 'running'}${r.error ? html`<small>${r.error}</small>` : ''}</td><td class="num">${r.attempt}</td><td class="num">${usd(r.cost_micros)}</td></tr>`)}</tbody></table></section>`;
  return html`${head}${queue}${controls}${dead}${recent}`;
}
