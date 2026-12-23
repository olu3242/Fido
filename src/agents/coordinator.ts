// Read-only projection of the existing review queue. Opening this page never invokes a
// model, publishes a proposal or executes a command. Review and execution stay in Agents.
import type { Q } from '../db/client.ts';
import type { WorkItem } from '../workspaces/command.ts';
import { loadActor, type Actor } from '../workspaces/read.ts';
import { canSeeFirm } from '../workspaces/tasks.ts';
import { agentByKey } from './registry.ts';
import { proposalIssue, reviewQueue } from './runtime.ts';

export type Recommendation = {
  id: string; agent: string; kind: string; number: string | null; role: string;
  evidence: { document_id: string; revision: number }[];
  created: string; stale: boolean; flagged: boolean; rationale: string; matterId: string | null;
};
export type Coordinator = {
  mode: 'mock' | 'live' | 'off' | 'paused' | 'unavailable';
  recommendations: Recommendation[];
};

export async function coordinator(q: Q, actor: Actor): Promise<Coordinator> {
  const mode = process.env.FIDO_AI_MODE ?? 'mock';
  if (mode !== 'mock' && mode !== 'live') return { mode: 'off', recommendations: [] };
  const [identity] = await q.query('select app_person() person, app_firm() firm');
  if (identity.person !== actor.id || identity.firm !== actor.firmId) return { mode: 'unavailable', recommendations: [] };
  const a = await loadActor(q, actor.id);
  if (!a || a.agentsPaused) return { mode: 'paused', recommendations: [] };
  const recommendations: Recommendation[] = [];
  const queue = await reviewQueue(q, a);
  if (!queue.length) return { mode, recommendations };
  const enabled = new Set((await q.query('select agent_key from firm_agents where enabled and revoked_at is null')).map(r => r.agent_key));
  // Do not preview restricted matters, even for a person who can open one manually.
  const visible = new Set((await q.query(`select m.id from matters m where not m.restricted
    and m.id=any($1::uuid[]) and ($2 or exists (select 1 from matter_assignments ma
    where ma.matter_id=m.id and ma.person_id=app_person() and ma.ended_at is null))`,
    [queue.map(p => p.matter_id).filter(Boolean), canSeeFirm(a)])).map(m => m.id));
  for (const p of queue) {
    const agent = agentByKey(p.agent_key);
    if (!agent || !enabled.has(p.agent_key) || !agent.kinds.includes(p.kind) ||
        (p.matter_id ? !visible.has(p.matter_id) : !canSeeFirm(a))) continue;
    const issue = await proposalIssue(q, p);
    // A policy change must never leave old text, excerpts or evidence links on the card.
    if (issue && !issue.startsWith('its source document') && issue !== 'practice configuration or data changed') continue;
    const flagged = p.flags.length > 0;
    recommendations.push({
      id: p.id, agent: agent.name, kind: p.kind, number: p.matter, matterId: p.matter_id,
      role: a.roles.filter(r => p.reviewer_roles.includes(r)).join(' or '),
      evidence: issue || flagged ? [] : p.evidence,
      created: new Date(p.created_at).toISOString(), stale: !!issue, flagged,
      rationale: issue ? 'The evidence or practice data changed. Review the current source.' :
        flagged ? 'Source text needs human inspection before use.' : String(p.rationale)
    });
    if (recommendations.length === 4) break;
  }
  return { mode, recommendations };
}

// Context for a released proposal comes from the person's live queue only. This text stays
// on the staff page. It never becomes a model input or an instruction to the worker.
export function reviewContext(r: Recommendation, priorities: WorkItem[]) {
  if (r.stale || r.flagged || !r.matterId) return null;
  const related = priorities.filter(i => i.matterId === r.matterId);
  const item = related.find(i => i.calendarChange) ?? related[0];
  if (!item) return null;
  const missing = related.find(i => i.stale || (i.required && !i.evidence.length));
  const blocked = related.find(i => i.blockers.length > 0);
  const prep = related.find(i => i.kind === 'task' && !i.stale && !i.dependencyCount && (i.required || i.isNext));
  const target = missing ?? blocked ?? prep ?? item;
  const step = missing ? 'Check the missing or changed evidence' :
    blocked ? 'Review the stalled step and its blockers' :
    prep ? 'Prepare the next task for human review' : 'Check the current matter record';
  return { target, step, count: related.length, reason: item.calendarChange ?? item.reasons.join(' · '), item };
}
