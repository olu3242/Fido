// B27 reads only inside the authenticated transaction. Task-only delegation never expands a matter grant.
import type { Q } from '../db/client.ts';
import { canManagePortal, deadlineConfirmers, eligibleReviewers, OPEN_STAGES, workspacesFor, type Assignment, type Role } from '../domain/policy.ts';
import type { TRIGGERS } from '../ops/escalations.ts';
import { localDay } from '../domain/work_date.ts';
import { mayRead, type PracticeDefinition } from '../practice/definition.ts';
import { Forbidden, matterSummaries, type Actor, type MatterSummary } from './read.ts';
import { canSeeFirm } from './tasks.ts';

export const canUseCommand = (a: Actor) => workspacesFor(a.roles).length > 0;
export type Band = 'Critical' | 'High' | 'Normal' | 'Informational';
export type WorkItem = {
  kind: 'task' | 'verified' | 'candidate' | 'approval' | 'client' | 'blocker';
  id: string; title: string; version: string; matterId: string | null; number: string | null;
  practice: string; phase: string | null; context: string[]; stage: string | null;
  responsible: string | null; responsibleId: string | null; assignee: string | null; assigneeId: string | null;
  required: boolean; isNext: boolean; dueOn: string | null; ageDays: number;
  band: Band; reasons: string[]; blockers: string[]; evidence: string[]; source: string; verification: string;
  document: { id: string; revision: number; title: string } | null;
  canDecide: boolean; dependencyCount: number; category: string; stale: boolean;
  calendarChange?: string;
};
export type CommandWork = {
  today: string; days: 7 | 14 | 30; scope: 'firm' | 'mine'; priorities: WorkItem[]; upcoming: WorkItem[];
};

// Earliest active threshold per firm, sourced from the same policies as run_escalations().
// These are operational review triggers, never legal dates.
type Trigger = typeof TRIGGERS[number];
type Policy = Partial<Record<Trigger, number>>;
type Inputs = { today: string; actor: string; threshold?: number; opens?: number; documentTask?: boolean; blocked?: boolean };
type Unranked = Omit<WorkItem, 'band' | 'reasons'>;
const acrossDays = (day: string, today: string) => (Date.parse(day) - Date.parse(today)) / 86400000;
const order: Band[] = ['Critical', 'High', 'Normal', 'Informational'];
const compare = (x: string, y: string) => x < y ? -1 : x > y ? 1 : 0;
const byDate = (x: WorkItem, y: WorkItem) => compare(x.dueOn ?? '~', y.dueOn ?? '~') || compare(x.kind, y.kind) || compare(x.id, y.id);

function rank(item: Unranked, input: Inputs) {
  const delta = item.dueOn ? acrossDays(item.dueOn, input.today) : Infinity;
  const reasons: string[] = [];
  let score = 0;
  const add = (points: number, text: string) => { score += points; reasons.push(text); };
  const personal = item.assigneeId === input.actor || item.responsibleId === input.actor || item.canDecide;
  // Keep verification work separate from the confirmed deadline calendar, even after escalation.
  if (item.kind === 'candidate' || (item.kind === 'verified' && item.stale)) {
    add(0, item.stale ? 'Review the source before relying on this date' : 'Awaiting lawyer confirmation');
    if (input.threshold) add(1, `Confirmation pending beyond the firm’s ${input.threshold}h review window`);
    return { item: { ...item, band: 'Informational' as const, reasons }, score };
  }
  if (item.kind === 'verified') {
    if (delta <= 0) add(100, delta < 0 ? 'Verified deadline overdue' : 'Verified deadline today');
    else if (delta <= 7) add(70, 'Verified deadline within seven days');
    else add(25, 'Lawyer-confirmed date on file');
  } else if (item.kind === 'task') {
    if (delta <= 0) add(50, delta < 0 ? 'Operational task overdue' : 'Task due today');
    else if (delta <= 7) add(15, 'Task due within seven days');
    if (item.required) add(20, 'Required by the workflow');
    if (item.isNext) add(10, 'Next matter action');
    if (!item.assigneeId) add(20, 'Unassigned work');
    if (input.documentTask) add(10, 'Document checklist open');
    if (input.opens) add(20, `Unblocks ${input.opens} other task${input.opens === 1 ? '' : 's'}`);
    if (item.dependencyCount) add(5, 'Waiting on a prerequisite');
    if (input.blocked && item.isNext) add(10, 'Matter progress blocked');
  } else if (item.kind === 'approval') {
    add(50, item.stale ? 'Review blocked by changed evidence' : 'Human decision pending');
  } else if (item.kind === 'client') {
    add(25, 'Client-facing obligation');
    if (delta <= 7) add(25, delta < 0 ? 'Client task overdue' : 'Client commitment within seven days');
  } else add(40, 'Matter progress blocked');
  if (input.threshold) add(30, `Past the firm’s ${input.threshold}h escalation threshold`);
  if (personal) add(10, item.canDecide ? 'You can record a decision' : item.assigneeId === input.actor ? 'Assigned to you' : 'You are responsible');
  if (!reasons.length) reasons.push('Open task with no near-term trigger');
  const band: Band = item.kind === 'verified' && delta <= 0 ? 'Critical' : score >= 50 ? 'High' : score >= 10 ? 'Normal' : 'Informational';
  return { item: { ...item, band, reasons }, score };
}

type Metadata = {
  id: string; practice: PracticeDefinition | null; review: string | null;
  counts: Record<string, number> | null; team: Assignment[]; reviewKeys: string[];
};
const blockerTitles: Record<string, string> = {
  needs_routing: 'Route the inquiry', no_owner: 'Assign a responsible lawyer',
  conflict_decision: 'Review the conflict check', payment_unverified: 'Check payment evidence',
  payment_simulated: 'Review payment verification', trust_balance: 'Review the reported trust balance',
  trust_ledger_balance: 'Review the trust ledger', hold: 'Review the matter hold',
};
function practiceContext(actor: Actor, meta: Metadata, m: MatterSummary, key?: string) {
  const p = meta.practice;
  // Phase keys are workflow data. Never infer obligations from free text or a practice name.
  const phases = p?.phases.filter(s => s.stage === m.stage) ?? [];
  const phase = phases.find(s => key && s.taskKeys?.includes(key)) ?? (phases.length === 1 && !phases[0].taskKeys?.length ? phases[0] : null);
  const context = p?.objects.filter(o => mayRead(o, actor)).map(o => `${o.label} · ${meta.counts?.[o.key] ?? 0}`) ?? [];
  return { practice: p?.name ?? m.practice?.name ?? 'Matter', phase: phase?.label ?? null, context };
}

export async function commandWork(q: Q, a: Actor, horizon = 7): Promise<CommandWork> {
  if (!canUseCommand(a)) throw new Forbidden('Active staff access is required.');
  const days = horizon === 14 || horizon === 30 ? horizon : 7;
  const [clock] = await q.query<{ today: string; at: Date; zone: string; policies: Policy; roles: Role[] }>(`
    select current_date::text today, now() at, f.timezone zone,
      array(select role from role_grants where firm_id = f.id and person_id = app_person() and revoked_at is null) roles,
      coalesce((select jsonb_object_agg(p.trigger, p.hours) from (
        select trigger, min(after_hours) hours from escalation_policies where active and firm_id = app_firm() group by trigger
      ) p), '{}'::jsonb) policies
    from firms f join memberships ms on ms.firm_id = f.id and ms.status = 'active' and ms.person_id = app_person()
    where f.id = app_firm() and f.id = $1 and app_person() = $2`, [a.firmId, a.id]);
  if (!clock) throw new Forbidden('Active staff access is required.');
  a = { ...a, roles: clock.roles.filter(r => a.roles.includes(r)) };
  if (!canUseCommand(a)) throw new Forbidden('Active staff access is required.');
  const firm = canSeeFirm(a);
  const canPortal = canManagePortal(a);
  const { today, policies } = clock;
  const threshold = (trigger: Trigger, hours: number) => {
    const limit = policies[trigger];
    return limit && hours > limit ? limit : undefined;
  };
  const metadata = await q.query<Metadata>(`
    select m.id, wt.definition->'practice' practice, wt.definition#>>'{jurisdiction_policy,legal_review}' review,
      array(select task->>'key' from jsonb_array_elements(wt.definition->'stages') st,
        lateral jsonb_array_elements(st->'tasks') task
        where st->>'stage' = m.stage and task->>'role' = 'reviewing_lawyer') "reviewKeys",
      (select jsonb_object_agg(r.object_key, r.n) from (
        select object_key, count(*) n from practice_records where matter_id = m.id and template_id = wt.id group by object_key
      ) r) counts,
      coalesce((select jsonb_agg(jsonb_build_object('person_id', ma.person_id, 'kind', ma.kind, 'ended_at', ma.ended_at))
        from matter_assignments ma where ma.matter_id = m.id and ma.ended_at is null), '[]'::jsonb) team
    from matters m left join workflow_templates wt on wt.id = m.workflow_template_id and wt.firm_id = m.firm_id
      and wt.status in ('published','retired')
    where m.stage = any($1::text[]) and can_see_matter(m.id) and ($2::boolean or exists (
      select 1 from matter_assignments ma where ma.matter_id = m.id and ma.ended_at is null and ma.person_id = app_person()))`, [OPEN_STAGES, firm]);
  const meta = new Map(metadata.map(m => [m.id, m]));
  // Reuse the matter workspace's blockers, ownership, portal waiting counts and evidence.
  const summaries = metadata.length ? await matterSummaries(q, { ids: [...meta.keys()] }) : [];
  const matters = new Map(summaries.filter(m => m.access === 'full').map(m => [m.id, m]));
  const ids = [...matters.keys()];
  const roles = new Map([[a.id, a.roles]]);
  const ranked: ReturnType<typeof rank>[] = [];
  const upcoming: WorkItem[] = [];
  function add(item: Unranked, inputs: Partial<Inputs> = {}) {
    const day = inputs.today ?? today;
    const facts = { actor: a.id, today: day, ...inputs };
    const entry = rank(item, facts);
    // Explain the calendar's contribution without claiming that today's owner, approvals
    // or evidence were present yesterday. A candidate cannot earn an overdue signal.
    if (!item.stale && item.kind !== 'candidate' && item.dueOn && [0, 7].includes(acrossDays(item.dueOn, day))) {
      const yesterday = new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);
      const previous = rank(item, { ...facts, today: yesterday }).item.band;
      if (entry.item.band !== previous)
        entry.item.calendarChange = `With the same facts one day earlier, this would be ${previous}. ${entry.item.reasons[0]}.`;
    }
    ranked.push(entry);
    if (item.dueOn && item.dueOn >= day && acrossDays(item.dueOn, day) <= days) upcoming.push(entry.item);
  }
  function base(m: MatterSummary | undefined, key?: string) {
    return {
      matterId: m?.id ?? null, number: m?.number ?? null, stage: m?.stage ?? null, version: '',
      ...(m ? practiceContext(a, meta.get(m.id)!, m, key) : { practice: 'Delegated task', phase: null, context: [] }),
      responsible: m?.owner?.name ?? null, responsibleId: m?.owner?.kind === 'responsible' ? m.owner.id : null,
      assigneeId: null, assignee: null, isNext: false, required: false, dueOn: null, ageDays: 0,
      blockers: [], evidence: [], document: null, canDecide: false, dependencyCount: 0, stale: false,
    };
  }

  // Left join allows the narrow task-only grant from migration 030. Do not return the matter ID,
  // practice, related work, or evidence to such an assignee, even if they have a billing header.
  const tasks = await q.query(`
    select t.id, t.xmin::text version, t.title, t.matter_id, t.due_on::text due, t.required, t.is_next,
      t.template_task_key task_key, t.assignee_id, p.display_name assignee, current_date - t.created_at::date age,
      extract(epoch from (now() - t.due_on::timestamptz))/3600 hours,
      array(select b.title from task_dependencies d join tasks b on b.id = d.depends_on
        where d.task_id = t.id and b.status = 'open' order by b.title, b.id) deps,
      (select count(*)::int from task_dependencies d join tasks b on b.id = d.task_id
        where d.depends_on = t.id and b.status = 'open') opens
    from tasks t left join persons p on p.id = t.assignee_id left join matters m on m.id = t.matter_id
    where t.status = 'open' and (t.matter_id = any($1::uuid[]) or
      (t.assignee_id = app_person() and (m.id is null or m.stage = any($2::text[]))))`, [ids, OPEN_STAGES]);
  for (const t of tasks) {
    const m = matters.get(t.matter_id);
    const key: string | undefined = m ? t.task_key ?? undefined : undefined;
    const review = key === 'lawyer_review' || (!!key && meta.get(t.matter_id)?.reviewKeys.includes(key)) ||
      (!!m && t.is_next && m.blockers.some(b => ['stale_approval', 'opening_review'].includes(b.code)));
    const docTask = Boolean(key?.startsWith('doc_'));
    const deps: string[] = t.deps;
    const blocks = m?.blockers.filter(b => b.severity === 'block' && !['candidate_deadline', 'open_tasks'].includes(b.code)
      && (canPortal || b.code !== 'client_waiting')) ?? [];
    add({
      ...base(m, key), kind: 'task', id: t.id, version: t.version, title: t.title, ageDays: t.age,
      assigneeId: t.assignee_id, assignee: t.assignee, required: t.required, isNext: t.is_next, dueOn: t.due,
      category: review ? 'Scheduled review' : 'Operational task',
      source: key ? `Workflow v${m!.practice?.version} · ${key.replaceAll('_', ' ')}` : 'Task record',
      verification: t.due ? 'Operational due date' : 'No due date',
      blockers: [...deps.map(title => `Requires ${title}`), ...(t.is_next ? blocks.map(b => b.text) : [])],
      dependencyCount: deps.length,
      evidence: docTask ? ['Document checklist pending'] : m?.evidence.map(e => `Matter record · ${e}`) ?? [],
    }, { threshold: threshold('task_overdue', t.hours), opens: t.opens, documentTask: docTask, blocked: blocks.length > 0 });
  }

  const docs = new Map((await q.query(`select id, matter_id, title, current_revision from documents
    where matter_id = any($1::uuid[]) and purged_at is null`, [ids])).map(d => [d.id, d]));
  function citation(matter: string, id: string, revision: number) {
    const doc = docs.get(id);
    if (!doc || doc.matter_id !== matter || !Number.isInteger(revision) || revision < 1 || revision > doc.current_revision) return null;
    return { id, title: doc.title as string, revision };
  }
  const deadlines = await q.query(`
    select d.id, d.xmin::text version, d.matter_id, d.status, d.title, d.due_on::text due, d.timezone, d.source,
      d.source_document_id doc, d.source_location location, d.source_revision rev, d.verified_at, d.verified_by,
      current_date - d.created_at::date age, extract(epoch from (now() - d.created_at))/3600 hours
    from deadlines d where d.matter_id = any($1::uuid[]) and d.status in ('candidate','verified')`, [ids]);
  for (const d of deadlines) {
    const m = matters.get(d.matter_id)!, info = meta.get(m.id)!;
    const day = localDay(clock.at, d.timezone);
    const document = citation(m.id, d.doc, d.rev);
    const verified = d.status === 'verified';
    const stale = !day || (verified && (!d.verified_by || !d.verified_at)) || (!d.doc && d.rev != null) ||
      (!!d.doc && (!document || docs.get(d.doc)?.current_revision !== d.rev));
    const jurisdiction = info.review === 'not_reviewed' ? ' · Workflow jurisdiction rules unreviewed' : '';
    const source = d.source === 'template' ? `Workflow v${m.practice?.version}` : d.source === 'agent' ? 'Agent extraction' : 'Manual entry';
    add({
      ...base(m), kind: d.status, id: d.id, version: d.version, title: d.title, dueOn: d.due, ageDays: d.age,
      category: stale ? 'Deadline under review' : verified ? 'Verified deadline' : 'Candidate deadline',
      source: [source, d.location, d.timezone].filter(Boolean).join(' · '),
      verification: (stale ? 'Source or verification requires fresh review' : verified ? 'Lawyer verified' : 'Needs lawyer confirmation') + jurisdiction,
      evidence: document ? [`${document.title} r${document.revision}`] : [],
      document, stale, canDecide: !stale && deadlineConfirmers(info.team, roles).includes(a.id),
      blockers: stale ? ['Recheck the date and its source with a lawyer'] : verified ? [] : ['Lawyer confirmation required'],
    }, { today: day ?? today, threshold: verified ? undefined : threshold('deadline_unverified', d.hours) });
  }
  const reviews = await q.query(`
    select x.id, x.xmin::text version, x.matter_id, x.kind, x.status, x.submitted_by, x.proposed_by_agent, x.evidence,
      current_date - x.created_at::date age, extract(epoch from (now() - x.created_at))/3600 hours
    from actions x where x.matter_id = any($1::uuid[]) and x.status = 'proposed'`, [ids]);
  for (const x of reviews) {
    const m = matters.get(x.matter_id)!;
    const refs = (x.evidence as { document_id: string; revision: number }[]).map(e => citation(m.id, e.document_id, e.revision));
    const stale = refs.some(ref => !ref || docs.get(ref.id)?.current_revision !== ref.revision);
    const reviewers = eligibleReviewers({ kind: x.kind, status: x.status, submitted_by: x.submitted_by,
      proposed_by_agent: x.proposed_by_agent }, meta.get(m.id)!.team, roles);
    add({
      ...base(m), kind: 'approval', id: x.id, version: x.version, ageDays: x.age,
      title: x.kind === 'open_matter' ? 'Review matter opening' : `Review ${x.kind.replaceAll('_', ' ')}`,
      category: 'Approval', source: x.proposed_by_agent ? 'Agent proposal' : 'Submitted action',
      verification: stale ? 'Evidence changed' : 'Decision pending',
      blockers: m.blockers.filter(b => ['stale_approval', 'opening_review'].includes(b.code)).map(b => b.text),
      evidence: refs.map(r => r ? `${r.title} r${r.revision}` : 'Source unavailable'),
      // decideAction transitions the opening workflow. Other proposals stay with their source review queue.
      document: refs[0] ?? null, stale, canDecide: x.kind === 'open_matter' && !stale && reviewers.includes(a.id),
    }, { threshold: threshold('approval_pending', x.hours) });
  }

  const commitments = canPortal ? await q.query(`
    select id, matter_id, title, due_on::text due, null::timestamptz appointment
      from portal_client_tasks where status = 'open' and matter_id = any($1::uuid[])
    union all
    select id, matter_id, 'Client appointment', null, requested_for
      from portal_appointments where status = 'confirmed' and requested_for >= now() and matter_id = any($1::uuid[])`, [ids]) : [];
  const firmToday = localDay(clock.at, clock.zone) ?? today;
  for (const c of commitments) {
    const m = matters.get(c.matter_id)!;
    add({
      ...base(m), kind: 'client', id: c.id, category: 'Client commitment', title: c.title,
      dueOn: c.appointment ? localDay(c.appointment, clock.zone) : c.due,
      source: c.appointment ? `Client portal · ${clock.zone}` : 'Client portal task',
      verification: c.appointment ? 'Confirmed appointment' : 'Open client task',
    }, { today: firmToday });
  }
  const waiting = new Map(canPortal ? (await q.query(`
    select matter_id, extract(epoch from (now() - min(created_at)))/3600 hours from (
      select matter_id, created_at from portal_messages where direction = 'from_client' and read_at is null
      union all select matter_id, created_at from portal_uploads where status = 'received'
      union all select matter_id, created_at from portal_appointments where status = 'requested'
    ) waiting where matter_id = any($1::uuid[]) group by matter_id`, [ids])).map(r => [r.matter_id, Number(r.hours)]) : []);
  for (const m of matters.values()) {
    // Dedicated deadline and approval cards already represent those gates. Group remaining
    // blockers by matter instead of creating a second task list or a card per invoice.
    const blocks = m.blockers.filter(b => b.severity === 'block' &&
      !['candidate_deadline', 'opening_review', 'stale_approval', 'client_waiting', 'open_tasks'].includes(b.code));
    if (blocks.length) add({
      ...base(m), kind: 'blocker', id: m.id, category: 'Matter blocker',
      title: blockerTitles[blocks[0].code] ?? 'Review the matter blocker',
      source: 'Matter workspace', verification: `Needs ${blocks[0].clearedBy}`,
      blockers: blocks.map(b => b.text), evidence: m.evidence,
    });
    const client = m.blockers.find(b => b.code === 'client_waiting');
    if (canPortal && client) {
      const hours = waiting.get(m.id) ?? 0;
      add({
        ...base(m), kind: 'client', id: m.id, category: 'Client request', title: client.text,
        source: 'Client portal', verification: 'Awaiting firm response', ageDays: Math.floor(hours / 24),
      }, { threshold: threshold('client_waiting', hours) });
    }
  }
  ranked.sort((x, y) => order.indexOf(x.item.band) - order.indexOf(y.item.band) || y.score - x.score || byDate(x.item, y.item));
  return { today, days, scope: firm ? 'firm' : 'mine', priorities: ranked.map(r => r.item), upcoming: upcoming.sort(byDate) };
}
