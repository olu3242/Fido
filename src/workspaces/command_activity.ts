// Two bounded projections of the existing inbox and matter timeline. Only a known event
// name crosses the query boundary. Neither audit payloads nor client text belong in this feed.
import type { Q } from '../db/client.ts';
import { canManagePortal, workspacesFor, type Role } from '../domain/policy.ts';
import { Forbidden, inbox, portalTimelineSignIns, type Actor } from './read.ts';
import { canSeeFirm } from './tasks.ts';

export type CommandEvent = {
  id: string; at: string; matterId: string | null; number: string | null; urgent: boolean;
  kind: 'notification' | 'document' | 'approval' | 'task' | 'deadline' | 'portal' | 'security';
  label: string;
};
export type CommandActivity = { alerts: CommandEvent[]; activity: CommandEvent[]; unread: number };

type Events = Record<string, [CommandEvent['kind'], string]>;
const work: Events = {
  'document.uploaded': ['document', 'Document uploaded'],
  'document.revision_added': ['document', 'Document revision added'],
  'document.revised': ['document', 'Document revised'],
  'document.assembled': ['document', 'Draft assembled'],
  'action.proposed': ['approval', 'Review requested'],
  'action.invalidated': ['approval', 'Proposal invalidated'],
  'approval.approve': ['approval', 'Approval recorded'],
  'approval.reject': ['approval', 'Proposal rejected'],
  'approval.return': ['approval', 'Proposal returned for changes'],
  'approval.superseded': ['approval', 'Approval superseded'],
  'task.created': ['task', 'Task created'],
  'task.assigned': ['task', 'Task assignment changed'],
  'task.completed': ['task', 'Task completed'],
  'task.dependency_added': ['task', 'Task dependency added'],
  'workflow.exception': ['task', 'Workflow exception recorded'],
  'deadline.verified': ['deadline', 'Deadline verified'],
  'deadline.invalidated': ['deadline', 'Deadline verification invalidated'],
  'deadline.completed': ['deadline', 'Deadline completed'],
  'matter.access_revoked': ['security', 'Matter access revoked'],
  'matter.unassigned': ['security', 'Matter assignment ended'],
  'hold.placed': ['security', 'Legal hold placed'],
  'hold.released': ['security', 'Legal hold released'],
};
const portal: Events = {
  'portal.signed_in': ['portal', 'Client signed in'],
  'portal.message_received': ['portal', 'Client message received'],
  'portal.message_sent': ['portal', 'Portal message sent'],
  'portal.upload_received': ['portal', 'Client file received'],
  'portal.upload_accepted': ['portal', 'Client file accepted'],
  'portal.upload_rejected': ['portal', 'Client file declined'],
  'portal.document_shared': ['portal', 'Document shared in portal'],
  'portal.document_unshared': ['portal', 'Document removed from portal'],
  'portal.revoked': ['security', 'Portal access revoked'],
};
// No platform security telemetry or account identities. These are firm administration events.
const administration: Events = {
  'role.revoked': ['security', 'Staff role revoked'],
  'membership.deactivated': ['security', 'Staff access deactivated'],
  'policy.access.set': ['security', 'Firm access policy changed'],
  'agents.paused': ['security', 'Firm agents paused'],
  'agents.resumed': ['security', 'Firm agents resumed'],
  'agent.revoked': ['security', 'Agent access revoked'],
};

export async function commandActivity(q: Q, actor: Actor): Promise<CommandActivity> {
  // A role may have ended since sign-in. A stale actor cannot widen the DB session.
  const roles = (await q.query<{ role: Role }>(`select r.role from role_grants r
      join memberships ms on ms.firm_id = r.firm_id and ms.person_id = r.person_id and ms.status = 'active'
     where r.person_id = app_person() and r.person_id = $1 and r.firm_id = app_firm() and r.firm_id = $2
       and r.revoked_at is null`, [actor.id, actor.firmId])).map(r => r.role).filter(role => actor.roles.includes(role));
  if (!workspacesFor(roles).length) throw new Forbidden('A current staff role is required to see activity.');
  const staff = { ...actor, roles };
  const canPortal = canManagePortal(staff);
  const notices = await inbox(q, staff, true);
  const alerts: CommandEvent[] = notices.map(n => ({
    id: n.id, at: new Date(n.created_at).toISOString(), matterId: n.matter_id, number: n.number,
    urgent: n.urgent, kind: 'notification', label: n.body,
  }));

  const events = await q.query(`select t.id, t.action, t.matter_id, t.at, m.number from (
        select id, action, matter_id, at from audit_events
         where firm_id = app_firm() and matter_id is not null and action = any($1::text[])
        union all
        select distinct e.id, e.action, g.matter_id, e.at ${portalTimelineSignIns} and $2::boolean
      ) t join matters m on m.id = t.matter_id and m.firm_id = app_firm()
     where can_see_matter(m.id)
    union all
    select id, action, null, at, null from audit_events
     where firm_id = app_firm() and matter_id is null and action = any($3::text[])
    order by at desc, id desc, matter_id limit 20`, [
    [...Object.keys(work), ...(canPortal ? Object.keys(portal).filter(k => k !== 'portal.signed_in') : [])],
    canPortal, canSeeFirm(staff) ? Object.keys(administration) : [],
  ]);
  const labels = { ...work, ...portal, ...administration };
  const activity = events.map(e => {
    const [kind, label] = labels[e.action];
    return { id: String(e.id), at: new Date(e.at).toISOString(), matterId: e.matter_id, number: e.number,
      urgent: false, kind, label };
  });
  return { alerts, activity, unread: Number(notices[0]?.unread ?? 0) };
}
