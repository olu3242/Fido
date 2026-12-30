// Daily task controls use the same RLS transaction, task lock order, approval and
// completion commands as the matter workspace. A card confers no authority.
import { evidenceHash, type EvidenceRef } from '../core/ids.ts';
import type { Q } from '../db/client.ts';
import { OPEN_STAGES } from '../domain/policy.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import * as W from './commands.ts';

type TaskState = {
  id: string; version: string; title: string; matter_id: string; assignee_id: string | null;
  full_access: boolean; responsible: boolean; stage: string | null; is_next: boolean;
  role_bound: boolean; paralegal_preparation: boolean; blocked: boolean;
};

// A delegated task can be visible even when the matter itself is not. Never join
// its header via finance access or expose a related task via the dependency edge.
async function states(q: Q, ids: string[]) {
  if (!ids.length) return [];
  return q.query<TaskState>(`select t.id, t.xmin::text version, t.title, t.matter_id, t.assignee_id, t.is_next,
      (t.template_task_key is not null or t.required) role_bound, m.id is not null full_access, m.stage,
      exists (select 1 from workflow_templates wt
        cross join lateral jsonb_array_elements(wt.definition->'stages') as stages(stage_def)
        where wt.id=m.workflow_template_id and wt.firm_id=m.firm_id and m.stage in ('active','closing')
          and stages.stage_def->>'stage'=m.stage and (
            exists (select 1 from jsonb_array_elements(coalesce(stages.stage_def->'tasks','[]')) as items(item)
              where items.item->>'key'=t.template_task_key and items.item->>'role'='paralegal')
            or exists (select 1 from jsonb_array_elements(coalesce(stages.stage_def->'documents','[]')) as docs(doc)
              where 'doc_'||(docs.doc->>'key')=t.template_task_key and docs.doc->>'role'='paralegal')
          )) paralegal_preparation,
      exists (select 1 from matter_assignments ma where ma.matter_id=m.id and ma.person_id=app_person()
        and ma.kind='responsible' and ma.ended_at is null) responsible,
      exists (select 1 from task_dependencies d join tasks b on b.id=d.depends_on
        where d.task_id=t.id and b.status='open') blocked
    from tasks t left join matters m on m.id=t.matter_id and can_see_matter(m.id)
    where t.id=any($1::uuid[]) and t.status='open' and (m.id is null or m.stage=any($2::text[]))`, [ids, OPEN_STAGES]);
}

function restrictions(t: TaskState, a: Actor) {
  const responsible = t.responsible && a.roles.includes('lawyer');
  const governed = t.is_next && t.stage && ['inquiry', 'triage', 'conflict_review', 'engagement', 'opening'].includes(t.stage);
  const completeReason = governed ? 'Use the matter workflow for this decision.'
    : t.blocked ? 'Complete the prerequisite work first.'
    : t.assignee_id !== a.id && !responsible ? 'Only the assignee or responsible lawyer can complete this task.' : null;
  const assignReason = !t.full_access || !(responsible || a.roles.includes('manager'))
    ? 'Only the responsible lawyer or a practice manager with matter access can assign work.'
    : governed || (t.role_bound && !t.paralegal_preparation) ? 'The workflow determines responsibility for this step.' : null;
  return { completeReason, assignReason, request: responsible && t.is_next && !t.blocked && t.stage === 'engagement' };
}

async function recipients(q: Q, ids: string[]) {
  if (!ids.length) return [];
  return q.query<{ matter_id: string; id: string; name: string; paralegal_team: boolean }>(`
    select m.id matter_id, p.id, p.display_name name,
      (exists(select 1 from matter_assignments ma where ma.firm_id=m.firm_id and ma.matter_id=m.id
        and ma.person_id=p.id and ma.kind='team' and ma.ended_at is null)
      and exists(select 1 from role_grants r where r.firm_id=m.firm_id and r.person_id=p.id
        and r.role='paralegal' and r.revoked_at is null)) paralegal_team from matters m
    join memberships ms on ms.firm_id=m.firm_id and ms.status='active'
    join persons p on p.id=ms.person_id
    where m.id=any($1::uuid[]) and can_see_matter(m.id) and can_see_matter(m.id,p.id)
      and exists(select 1 from role_grants r where r.firm_id=m.firm_id and r.person_id=p.id and r.revoked_at is null)
    order by p.display_name, p.id`, [ids]);
}

// Only preparation tasks explicitly owned by the paralegal role in the exact
// bound/current stage can be handed to an active, staffed paralegal. The same
// filter feeds both the card and locked mutation; no new matter access is granted.
type Recipient = Awaited<ReturnType<typeof recipients>>[number];
const eligibleRecipient = (t: TaskState, p: Recipient) =>
  p.matter_id === t.matter_id && p.id !== t.assignee_id && (!t.paralegal_preparation || p.paralegal_team);

async function openingEvidence(q: Q, ids: string[]) {
  const map = new Map<string, (EvidenceRef & { kind: string })[]>();
  if (ids.length) {
    const docs = await q.query<EvidenceRef & { matter_id: string; kind: string }>(`
      select d.matter_id, d.id document_id, d.current_revision revision, d.kind from documents d
      where d.matter_id=any($1::uuid[]) and d.kind in ('engagement_agreement','signer_log') and d.purged_at is null
        and not exists(select 1 from actions x where x.matter_id=d.matter_id and x.kind='open_matter'
          and x.status in ('proposed','approved')) order by d.kind, d.id`, [ids]);
    for (const { matter_id, ...ref } of docs) map.set(matter_id, [...map.get(matter_id) ?? [], ref]);
  }
  return map;
}

export async function taskControls(q: Q, a: Actor, ids: string[]) {
  const tasks = await states(q, ids);
  const policies = tasks.map(t => ({ t, ...restrictions(t, a) }));
  const members = await recipients(q, [...new Set(policies.filter(p => !p.assignReason).map(p => p.t.matter_id))]);
  const documents = await openingEvidence(q, policies.filter(p => p.request).map(p => p.t.matter_id));
  const deps = ids.length ? await q.query<{ task_id: string; depends_on: string }>(`
    select d.task_id,d.depends_on from task_dependencies d join tasks t on t.id=d.task_id
    where d.task_id=any($1::uuid[]) and can_see_matter(t.matter_id) order by d.task_id,d.depends_on`, [ids]) : [];
  const ready = new Map((await states(q, deps.map(d => d.depends_on)))
    .filter(t => !restrictions(t, a).completeReason).map(t => [t.id, t]));
  return policies.map(({ t, completeReason, assignReason, request }) => {
    const docs = request ? documents.get(t.matter_id) : undefined;
    const assignable = assignReason ? [] : members.filter(p => eligibleRecipient(t, p));
    return {
      id: t.id, version: t.version, completeReason, paralegalPreparation: t.paralegal_preparation,
      assignReason: assignReason ?? (t.paralegal_preparation && !assignable.length ? 'Staff a different active paralegal on this matter before handing off this preparation task.' : null),
      assignable,
      opening: docs?.some(d => d.kind === 'engagement_agreement') ? { hash: evidenceHash(docs), docs } : null,
      prerequisites: deps.filter(d => d.task_id === t.id).flatMap(d => {
        const pre = ready.get(d.depends_on);
        return pre && pre.matter_id === t.matter_id ? [{ id: pre.id, title: pre.title, version: pre.version }] : [];
      }),
    };
  });
}
export type TaskControls = Awaited<ReturnType<typeof taskControls>>[number];

const changed = () => new W.Conflict('The task changed or is no longer available. Refresh and review it before acting.');

async function lockTask(q: Q, id: string, version: string) {
  const [m] = await q.query(`select task_lock_matter($1) id`, [id]);
  if (!m?.id) throw changed();
  const [row] = await q.query(`select xmin::text version from tasks where id=$1 and matter_id=$2 for update`, [id, m.id]);
  if (row?.version !== version) throw changed();
  const [t] = await states(q, [id]);
  if (!t) throw changed();
  return t;
}

export async function taskCommand(q: Q, a: Actor, id: string, version: string, f: URLSearchParams) {
  const t = await lockTask(q, id, version);
  const policy = restrictions(t, a);
  switch (f.get('intent')) {
    case 'assign': {
      if (policy.assignReason) throw new Forbidden(policy.assignReason);
      const assignee = f.get('assignee');
      if (!assignee || !(await recipients(q, [t.matter_id])).some(p => p.id === assignee && eligibleRecipient(t, p)))
        throw new W.Invalid(t.paralegal_preparation ? 'Choose a different active paralegal assigned to this matter with current access.' : 'Choose a different active member who has access to this matter.');
      await q.query(`update tasks set assignee_id=$2 where id=$1`, [id, assignee]);
      await W.audit(q, a, 'task.assigned', 'task', id, t.matter_id, { previous_assignee: t.assignee_id, assignee });
      await q.query(`insert into notifications(id, firm_id, recipient_id, matter_id, body)
        values (gen_random_uuid(), app_firm(), $1, $2, 'A task was assigned to you.')`, [assignee, t.matter_id]);
      return 'Task assigned.';
    }
    case 'request': {
      if (!policy.request) throw new Forbidden('The responsible lawyer requests opening review at the engagement step.');
      const docs = (await openingEvidence(q, [t.matter_id])).get(t.matter_id);
      if (!docs?.some(d => d.kind === 'engagement_agreement') || evidenceHash(docs) !== f.get('evidence_hash'))
        throw new W.Conflict('The opening request or its evidence changed. Review the current agreement.');
      await W.submitOpening(q, a, t.matter_id);
      return 'Matter opening submitted for independent review.';
    }
    case 'resolve': {
      const prerequisite = f.get('prerequisite');
      if (!t.full_access || f.get('confirmed') !== 'yes' || !prerequisite) throw new W.Invalid('Confirm the completed prerequisite.');
      const [link] = await q.query(`select d.depends_on from task_dependencies d join tasks b on b.id=d.depends_on
        where d.task_id=$1 and d.depends_on::text=$2 and b.matter_id=$3 and b.status='open'`, [id, prerequisite, t.matter_id]);
      if (!link) throw changed();
      const pre = await lockTask(q, link.depends_on, f.get('prerequisite_version') ?? '');
      const { completeReason } = restrictions(pre, a);
      if (completeReason) throw new Forbidden(completeReason);
      await W.completeTask(q, a, pre.id);
      return 'Prerequisite completed. The dependent task remains open.';
    }
    case 'complete':
      if (policy.completeReason) throw new Forbidden(policy.completeReason);
      await W.completeTask(q, a, id);
      return 'Task completed.';
    default: throw new W.Invalid('Choose an available task action.');
  }
}
