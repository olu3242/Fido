// Read models for seeded workspaces. Every function runs inside db.tx() with the caller's
// firm + person, so RLS decides visibility; role checks gate firm-level reports.
import type { Db, Q, Row } from '../db/client.ts';
import * as Practice from '../practice/data.ts';
import {
  deadlineConfirmers, eligibleReviewers, OPEN_STAGES, PRE_ROUTING, workspacesFor,
  type Assignment, type PersonRoles, type Role, type Workspace,
} from '../domain/policy.ts';

export type Session = { firmId: string; personId: string };
export class Forbidden extends Error { status = 403; }

export const inSession = <T>(db: Db, s: Session, fn: (q: Q) => Promise<T>) =>
  db.tx({ firmId: s.firmId, personId: s.personId }, fn);

// ---------- actor ----------
export type Actor = {
  id: string; name: string; title: string | null; firmId: string; firmName: string; environment: string;
  agentsPaused: boolean; roles: Role[]; workspaces: Workspace[]; notifications: string;
  /** unread in-app notifications for this person (RLS: recipient only) */
  unread?: number;
};

export async function loadActor(q: Q, personId: string): Promise<Actor | null> {
  const [p] = await q.query(`
    select p.id, p.display_name, pr.title, pr.routine_notifications, f.id firm_id, f.name firm_name, f.environment, f.agents_paused_at
      from persons p
      join memberships m on m.person_id = p.id and m.firm_id = app_firm() and m.status = 'active'
      join firms f on f.id = app_firm()
      left join profiles pr on pr.person_id = p.id and pr.firm_id = app_firm()
     where p.id = $1`, [personId]);
  if (!p) return null;
  const roles = (await q.query<{ role: Role }>(`select role from role_grants where person_id = $1 and revoked_at is null order by role`, [personId])).map(r => r.role);
  const [{ n: unread }] = await q.query<{ n: number }>(`select count(*)::int n from notifications n where ${visibleNotification} and n.status = 'pending'`, [personId]);
  return {
    id: p.id, name: p.display_name, title: p.title, firmId: p.firm_id, firmName: p.firm_name, environment: p.environment,
    agentsPaused: !!p.agents_paused_at, roles, workspaces: workspacesFor(roles), notifications: p.routine_notifications ?? 'digest', unread: Number(unread),
  };
}

async function roleMap(q: Q): Promise<PersonRoles> {
  const m: PersonRoles = new Map();
  for (const r of await q.query<{ person_id: string; role: Role }>(`select person_id, role from role_grants where revoked_at is null`)) {
    m.set(r.person_id, [...(m.get(r.person_id) ?? []), r.role]);
  }
  return m;
}
async function names(q: Q): Promise<Map<string, string>> {
  return new Map((await q.query<{ id: string; display_name: string }>('select id, display_name from persons')).map(r => [r.id, r.display_name]));
}

// ---------- matter summaries + blockers ----------
export type Blocker = { code: string; severity: 'block' | 'warn'; text: string; clearedBy: string };
export type MatterSummary = {
  id: string; number: string; title: string; client: string; stage: string; billing_state: string; restricted: boolean;
  /** full: matter detail; billing: header + billing records only (finance) */
  access: 'full' | 'billing';
  owner: { id: string; name: string; kind: 'responsible' | 'intake' } | null;
  next: { title: string; due_on: string | null; assignee: string | null; overdue: boolean } | null;
  blockers: Blocker[]; evidence: string[];
  /** client portal items waiting on the firm (full access only) */
  portal: ClientWaiting | null;
  practice?: { key: string; name: string; version: number };
};
export type ClientWaiting = { unread: number; uploads: number; appointments: number };
export const waitingTotal = (c: ClientWaiting | null) => c ? c.unread + c.uploads + c.appointments : 0;
export const waitingText = (c: ClientWaiting) => [
  c.unread && `${c.unread} unread message${c.unread == 1 ? '' : 's'}`,
  c.uploads && `${c.uploads} file${c.uploads == 1 ? '' : 's'} to review`,
  c.appointments && `${c.appointments} appointment request${c.appointments == 1 ? '' : 's'}`].filter(Boolean).join(' · ');

/** What clients are waiting on, per matter, from the portal tables. RLS limits rows to matters the caller can see. */
export async function clientWaiting(q: Q, ids: string[]): Promise<Map<string, ClientWaiting>> {
  const rows = await q.query(`select m.id,
      (select count(*)::int from portal_messages x where x.matter_id = m.id and x.direction = 'from_client' and x.read_at is null) unread,
      (select count(*)::int from portal_uploads u where u.matter_id = m.id and u.status = 'received') uploads,
      (select count(*)::int from portal_appointments p where p.matter_id = m.id and p.status = 'requested') appointments
    from matters m where m.id = any($1::uuid[]) and can_see_matter(m.id)`, [ids]);
  return new Map(rows.map(r => [r.id, { unread: Number(r.unread), uploads: Number(r.uploads), appointments: Number(r.appointments) }]));
}

const today = () => new Date().toISOString().slice(0, 10);
const fmtMoney = (c: number | string) => `$${(Number(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

/** Visible matters (RLS) with the four answers: owner, next action, blockers, evidence. */
export async function matterSummaries(q: Q, opts: { ids?: string[]; includeClosed?: boolean } = {}): Promise<MatterSummary[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.ids) { params.push(opts.ids); where.push(`m.id = any($${params.length}::uuid[])`); }
  if (!opts.includeClosed) where.push(`m.stage not in ('closed','declined','retention')`);
  const rows = await q.query(`
    select m.id, m.number, m.title, m.stage, m.billing_state, m.restricted, m.hold, c.name client, f.environment,
           can_see_matter(m.id) full_access, m.template_key practice_key,
           coalesce(wt.name, pt.name) practice_name, coalesce(wt.version, m.template_version) practice_version
      from matters m join clients c on c.id = m.client_id join firms f on f.id = m.firm_id
      join practice_templates pt on pt.firm_id = m.firm_id and pt.key = m.template_key and pt.version = m.template_version
      left join workflow_templates wt on wt.id = m.workflow_template_id and wt.firm_id = m.firm_id
     ${where.length ? 'where ' + where.join(' and ') : ''} order by m.number`, params);
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const [nm, roles] = [await names(q), await roleMap(q)];
  const by = <T extends Row>(list: T[]) => {
    const m = new Map<string, T[]>(); for (const x of list) m.set(x.matter_id, [...(m.get(x.matter_id) ?? []), x]); return m;
  };
  const assigns = by(await q.query<Assignment & { matter_id: string }>(`select matter_id, person_id, kind, ended_at from matter_assignments where matter_id = any($1::uuid[])`, [ids]));
  const nextTasks = by(await q.query(`select matter_id, title, due_on::text, assignee_id from tasks where matter_id = any($1::uuid[]) and is_next and status = 'open'`, [ids]));
  const openTasks = by(await q.query(`select matter_id, count(*)::int n from tasks where matter_id = any($1::uuid[]) and status = 'open' group by matter_id`, [ids]));
  const conflicts = by(await q.query(`select matter_id, jsonb_array_length(hits) hits from conflict_checks where matter_id = any($1::uuid[]) and status = 'pending_decision'`, [ids]));
  const actions = by(await q.query(`select a.matter_id, a.id, a.kind, a.status, a.submitted_by, a.proposed_by_agent, a.evidence, a.created_at,
        exists (select 1 from approvals p where p.action_id = a.id and p.superseded_at is not null) had_superseded
      from actions a where a.matter_id = any($1::uuid[]) order by a.created_at`, [ids]));
  const deadlines = by(await q.query(`select matter_id, title, due_on::text from deadlines where matter_id = any($1::uuid[]) and status = 'candidate'`, [ids]));
  const payments = by(await q.query(`select i.matter_id, i.number, p.status, p.mode from payments p join invoices i on i.id = p.invoice_id where i.matter_id = any($1::uuid[])`, [ids]));
  const trust = by(await q.query(`select distinct on (matter_id) matter_id, balance_cents, authority from trust_snapshots where matter_id = any($1::uuid[]) order by matter_id, as_of desc`, [ids]));
  const native = by(await q.query(`select a.matter_id, (-coalesce(sum(l.amount_cents), 0))::bigint balance_cents from trust_ledger_accounts a
    join trust_journal_lines l on l.account_id = a.id where a.kind = 'client' and a.matter_id = any($1::uuid[]) group by a.matter_id`, [ids]));
  const docs = new Map((await q.query(`select d.id, d.title, d.current_revision from documents d where d.matter_id = any($1::uuid[])`, [ids])).map(d => [d.id, d]));
  const waiting = await clientWaiting(q, ids);
  const latestDocs = by(await q.query(`select distinct on (matter_id) matter_id, title, current_revision from documents where matter_id = any($1::uuid[]) order by matter_id, created_at desc`, [ids]));

  return rows.map(r => {
    const practice = { key: r.practice_key as string, name: r.practice_name as string, version: Number(r.practice_version) };
    if (!r.full_access) {
      const b: Blocker[] = [];
      for (const p of payments.get(r.id) ?? []) {
        if (p.status === 'reported') b.push({ code: 'payment_unverified', severity: 'block', text: `Payment for ${p.number} reported, not verified by finance`, clearedBy: 'Finance' });
        if (p.status === 'simulated') b.push({ code: 'payment_simulated', severity: r.environment === 'demo' ? 'warn' : 'block', text: `Payment for ${p.number} verified only in mock mode; not provider confirmation`, clearedBy: 'Finance (live provider)' });
      }
      return { id: r.id, number: r.number, title: r.title, client: r.client, stage: r.stage, billing_state: r.billing_state, restricted: r.restricted, access: 'billing' as const, owner: null, next: null, blockers: b, evidence: [], portal: null, practice };
    }
    const a = assigns.get(r.id) ?? [];
    const cur = a.filter(x => !x.ended_at);
    const resp = cur.find(x => x.kind === 'responsible');
    const intake = cur.find(x => x.kind === 'intake');
    const owner = resp ? { id: resp.person_id, name: nm.get(resp.person_id)!, kind: 'responsible' as const }
      : PRE_ROUTING.includes(r.stage) && intake ? { id: intake.person_id, name: nm.get(intake.person_id)!, kind: 'intake' as const } : null;
    const nt = nextTasks.get(r.id)?.[0];
    const next = nt ? { title: nt.title, due_on: nt.due_on, assignee: nt.assignee_id ? nm.get(nt.assignee_id) ?? null : null, overdue: !!nt.due_on && nt.due_on < today() } : null;
    const respName = resp ? nm.get(resp.person_id)! : 'Responsible lawyer';
    const b: Blocker[] = [];
    if (!resp && OPEN_STAGES.includes(r.stage)) {
      b.push(PRE_ROUTING.includes(r.stage)
        ? { code: 'needs_routing', severity: 'block', text: 'Intake not yet routed to a responsible lawyer', clearedBy: 'Practice manager' }
        : { code: 'no_owner', severity: 'block', text: 'No responsible lawyer', clearedBy: 'Practice manager' });
    }
    for (const c of conflicts.get(r.id) ?? []) b.push({ code: 'conflict_decision', severity: 'block', text: `Conflict review: ${c.hits} possible match${c.hits == 1 ? '' : 'es'} await a lawyer decision`, clearedBy: respName });
    const acts = actions.get(r.id) ?? [];
    let evidence: string[] = [];
    for (const act of acts.filter(x => x.status === 'proposed' && x.kind === 'open_matter')) {
      const stale = acts.some(x => x.kind === act.kind && x.status === 'invalidated' && x.had_superseded);
      const who = eligibleReviewers(act as any, a, roles).map(p => nm.get(p)).join(', ') || 'No eligible reviewer assigned';
      b.push(stale
        ? { code: 'stale_approval', severity: 'block', text: 'Matter opening: evidence changed after approval', clearedBy: who }
        : { code: 'opening_review', severity: 'block', text: 'Matter opening awaits lawyer review', clearedBy: who });
    }
    const pending = acts.filter(x => x.status === 'proposed').at(-1);
    if (pending) evidence = (pending.evidence as { document_id: string; revision: number }[]).map(e => `${docs.get(e.document_id)?.title ?? 'Document'} r${e.revision}`);
    else if (latestDocs.get(r.id)?.[0]) { const d = latestDocs.get(r.id)![0]; evidence = [`${d.title} r${d.current_revision}`]; }
    for (const d of deadlines.get(r.id) ?? []) {
      const who = deadlineConfirmers(a, roles).map(p => nm.get(p))[0] ?? 'A lawyer on the matter';
      b.push({ code: 'candidate_deadline', severity: 'block', text: `Candidate deadline awaiting lawyer confirmation: ${d.title} (${d.due_on})`, clearedBy: who });
    }
    for (const p of payments.get(r.id) ?? []) {
      if (p.status === 'reported') b.push({ code: 'payment_unverified', severity: 'block', text: `Payment for ${p.number} reported, not verified by finance`, clearedBy: 'Finance' });
      if (p.status === 'simulated') b.push({ code: 'payment_simulated', severity: r.environment === 'demo' ? 'warn' : 'block', text: `Payment for ${p.number} verified only in mock mode; not provider confirmation`, clearedBy: 'Finance (live provider)' });
    }
    if (r.stage === 'closing') {
      const t = trust.get(r.id)?.[0];
      if (t && Number(t.balance_cents) !== 0) b.push({ code: 'trust_balance', severity: 'block', text: `${t.authority} reports a trust balance of ${fmtMoney(t.balance_cents)}`, clearedBy: 'Finance' });
      const nt = native.get(r.id)?.[0];
      if (nt && Number(nt.balance_cents) !== 0) b.push({ code: 'trust_ledger_balance', severity: 'block', text: `Fido trust ledger holds ${fmtMoney(nt.balance_cents)} for this matter`, clearedBy: 'Trust approver' });
      const open = openTasks.get(r.id)?.[0]?.n ?? 0;
      if (open) b.push({ code: 'open_tasks', severity: 'block', text: `${open} open task${open == 1 ? '' : 's'} before closure`, clearedBy: respName });
    }
    const cw = waiting.get(r.id) ?? null;
    if (waitingTotal(cw)) b.push(r.stage === 'closing'
      ? { code: 'client_waiting', severity: 'block', text: `Client portal before closure: ${waitingText(cw!)}`, clearedBy: respName }
      : { code: 'client_waiting', severity: 'warn', text: `Client portal: ${waitingText(cw!)}`, clearedBy: respName });
    if (r.hold) b.push({ code: 'hold', severity: 'block', text: `Hold: ${r.hold}`, clearedBy: respName });
    if (next?.overdue) b.push({ code: 'overdue', severity: 'warn', text: `Next action overdue since ${next.due_on}`, clearedBy: next.assignee ?? respName });
    return { id: r.id, number: r.number, title: r.title, client: r.client, stage: r.stage, billing_state: r.billing_state, restricted: r.restricted, access: 'full' as const, owner, next, blockers: b, evidence, portal: cw, practice };
  });
}

/** Matters where a client is waiting on the firm in the portal, most items first. */
export const waitingOn = (ms: MatterSummary[]) => ms.filter(m => waitingTotal(m.portal)).sort((a, b) => waitingTotal(b.portal) - waitingTotal(a.portal));

/** BR1: no open matter without an owner and a next action. */
export const br1Violations = (ms: MatterSummary[]) =>
  ms.filter(m => m.access === 'full' && OPEN_STAGES.includes(m.stage) && (!m.owner || !m.next)).map(m => ({ id: m.id, number: m.number, missing: [!m.owner && 'owner', !m.next && 'next action'].filter(Boolean) as string[] }));

function requireRole(actor: Actor, role: Role) { if (!actor.roles.includes(role)) throw new Forbidden(`requires ${role} role`); }

// ---------- dashboards ----------
export async function ownerDashboard(q: Q, actor: Actor) {
  requireRole(actor, 'owner');
  const ms = await matterSummaries(q);
  const stages: Record<string, number> = {};
  for (const m of ms) stages[m.stage] = (stages[m.stage] ?? 0) + 1;
  const [{ n: restrictedHidden }] = await q.query<{ n: number }>('select restricted_hidden_count() n');
  const [{ n: staleCaught }] = await q.query<{ n: number }>(`select count(*)::int n from approvals where superseded_at is not null`);
  const [{ n: agentProposals }] = await q.query<{ n: number }>(`select count(*)::int n from actions where status = 'proposed' and proposed_by_agent is not null`);
  return { matters: ms, stages, restrictedHidden, staleCaught, agentProposals, br1: br1Violations(ms), blocked: ms.filter(m => m.blockers.some(b => b.severity === 'block')), clients: waitingOn(ms) };
}

export async function managerDashboard(q: Q, actor: Actor) {
  requireRole(actor, 'manager');
  const ms = await matterSummaries(q);
  const nm = await names(q), roles = await roleMap(q);
  const lawyers = [...roles].filter(([, r]) => r.includes('lawyer')).map(([id]) => id);
  const load = await q.query<{ person_id: string; kind: string; n: number }>(`
    select a.person_id, a.kind, count(*)::int n from matter_assignments a join matters m on m.id = a.matter_id
     where a.ended_at is null and m.stage not in ('closed','declined','retention') group by 1, 2`);
  const staffing = lawyers.map(id => ({
    id, name: nm.get(id)!,
    responsible: load.find(l => l.person_id === id && l.kind === 'responsible')?.n ?? 0,
    reviewing: load.find(l => l.person_id === id && l.kind === 'reviewing')?.n ?? 0,
    assigned: load.find(l => l.person_id === id && l.kind === 'assigned')?.n ?? 0,
  })).sort((a, b) => a.name.localeCompare(b.name));
  const [{ n: restrictedHidden }] = await q.query<{ n: number }>('select restricted_hidden_count() n');
  return {
    routing: ms.filter(m => m.blockers.some(b => b.code === 'needs_routing' || b.code === 'no_owner')),
    overdue: ms.filter(m => m.next?.overdue),
    staffing, restrictedHidden, br1: br1Violations(ms), matters: ms, clients: waitingOn(ms),
  };
}

export async function lawyerWorkspace(q: Q, actor: Actor) {
  requireRole(actor, 'lawyer');
  const mine = await q.query<{ matter_id: string; kinds: string[] }>(`
    select matter_id, array_agg(distinct kind) kinds from matter_assignments where person_id = $1 and ended_at is null group by matter_id`, [actor.id]);
  const ms = await matterSummaries(q, { ids: mine.map(m => m.matter_id) });
  const kinds = new Map(mine.map(m => [m.matter_id, m.kinds]));
  const reviews = await reviewQueue(q, actor);
  const deadlines = (await q.query(`
    select d.id, d.title, d.due_on::text, d.source_location, d.evidence_excerpt, d.source_revision, m.id matter_id, m.number, doc.title doc_title
      from deadlines d join matters m on m.id = d.matter_id left join documents doc on doc.id = d.source_document_id
     where d.status = 'candidate' order by d.due_on`)).filter(d => kinds.has(d.matter_id));
  const tasks = await myTasks(q, actor.id);
  return { matters: ms.map(m => ({ ...m, myRoles: kinds.get(m.id) ?? [] })), reviews, deadlines, tasks, clients: waitingOn(ms) };
}

/** Proposed actions this person is eligible to decide (independence by person ID). */
export async function reviewQueue(q: Q, actor: Actor) {
  const roles = await roleMap(q), nm = await names(q);
  const acts = await q.query(`
    select a.id, a.kind, a.status, a.submitted_by, a.proposed_by_agent, a.rationale, a.evidence, a.created_at, a.matter_id, m.number, m.title
      from actions a join matters m on m.id = a.matter_id where a.status = 'proposed' order by a.created_at`);
  const assigns = await q.query<Assignment & { matter_id: string }>(`select matter_id, person_id, kind, ended_at from matter_assignments where matter_id = any($1::uuid[])`, [acts.map(a => a.matter_id)]);
  return acts.filter(a => eligibleReviewers(a as any, assigns.filter(x => x.matter_id === a.matter_id), roles).includes(actor.id))
    .map(a => ({ ...a, submitter: a.submitted_by ? nm.get(a.submitted_by) : null }) as Row);
}

export async function myTasks(q: Q, personId: string) {
  return q.query(`select t.id, t.title, t.due_on::text, m.id matter_id, m.number, m.title matter_title, (t.due_on < current_date) overdue
                    from tasks t join matters m on m.id = t.matter_id where t.assignee_id = $1 and t.status = 'open' order by t.due_on nulls last`, [personId]);
}

export async function intakeQueue(q: Q, actor: Actor) {
  requireRole(actor, 'intake');
  const mine = await q.query<{ matter_id: string }>(`select matter_id from matter_assignments where person_id = $1 and kind = 'intake' and ended_at is null`, [actor.id]);
  return { matters: await matterSummaries(q, { ids: mine.map(m => m.matter_id) }), reviews: await reviewQueue(q, actor), tasks: await myTasks(q, actor.id) };
}

export async function paralegalWorkspace(q: Q, actor: Actor) {
  requireRole(actor, 'paralegal');
  const mine = await q.query<{ matter_id: string }>(`select distinct matter_id from matter_assignments where person_id = $1 and ended_at is null`, [actor.id]);
  return { tasks: await myTasks(q, actor.id), clients: waitingOn(await matterSummaries(q, { ids: mine.map(m => m.matter_id) })) };
}

export async function financeQueue(q: Q, actor: Actor) {
  requireRole(actor, 'finance');
  const invoices = await q.query(`
    select i.id, i.number, i.amount_cents, i.currency, i.status, i.description, m.id matter_id, m.number matter_number, m.title matter_title,
           p.status payment_status, p.mode payment_mode, p.external_ref
      from invoices i join matters m on m.id = i.matter_id left join payments p on p.invoice_id = i.id order by i.number`);
  const trust = await q.query(`
    select distinct on (t.matter_id) t.matter_id, t.authority, t.balance_cents, t.as_of, t.mode, m.number, m.title
      from trust_snapshots t join matters m on m.id = t.matter_id order by t.matter_id, t.as_of desc`);
  return { verify: invoices.filter(i => i.payment_status === 'reported'), invoices, trust, tasks: await myTasks(q, actor.id) };
}

// ---------- matter workspace ----------
export async function matterWorkspace(q: Q, matterId: string) {
  const [summary] = await matterSummaries(q, { ids: [matterId], includeClosed: true });
  if (!summary) return null; // invisible and nonexistent look the same
  const nm = await names(q);
  if (summary.access === 'billing') {
    const invoices = await q.query(`select i.*, p.status payment_status, p.mode payment_mode, p.external_ref from invoices i left join payments p on p.invoice_id = i.id where i.matter_id = $1`, [matterId]);
    const trust = await q.query(`select * from trust_snapshots where matter_id = $1 order by as_of desc`, [matterId]);
    const trustLedger = await q.query(`select b.id, b.name, (-coalesce(sum(l.amount_cents), 0))::bigint balance_cents, count(l.id)::int lines
      from trust_ledger_accounts a join trust_bank_accounts b on b.id = a.bank_account_id
      left join trust_journal_lines l on l.account_id = a.id
     where a.kind = 'client' and a.matter_id = $1 group by b.id, b.name order by b.name`, [matterId]);
    return { summary, matter: null, team: [], tasks: [], documents: [], deadlines: [], actions: [], conflicts: [], invoices, trust, trustLedger, timeline: [], practice: null };
  }
  const [m] = await q.query(`select m.*, t.name template_name, c.email client_email from matters m
      join practice_templates t on t.firm_id = m.firm_id and t.key = m.template_key and t.version = m.template_version
      join clients c on c.id = m.client_id where m.id = $1`, [matterId]);
  const team = (await q.query(`select person_id, kind, assigned_at, ended_at, ended_reason from matter_assignments where matter_id = $1 order by ended_at nulls first, assigned_at`, [matterId]))
    .map(a => ({ ...a, name: nm.get(a.person_id) ?? 'Former member' }) as Row);
  const tasks = (await q.query(`select id, title, assignee_id, due_on::text, status, is_next, required, template_task_key from tasks where matter_id = $1 order by status, is_next desc, due_on nulls last`, [matterId]))
    .map(t => ({ ...t, assignee: t.assignee_id ? nm.get(t.assignee_id) : null }) as Row);
  const documents = await q.query(`select d.id, d.title, d.kind, d.current_revision,
        (select json_agg(json_build_object('revision', r.revision, 'note', r.note, 'size', r.size_bytes, 'sha256', r.sha256, 'at', r.created_at, 'by', r.created_by) order by r.revision desc)
           from document_revisions r where r.document_id = d.id) revisions
      from documents d where d.matter_id = $1 order by d.created_at`, [matterId]);
  for (const d of documents) for (const r of d.revisions ?? []) r.by_name = nm.get(r.by) ?? null;
  const deadlines = (await q.query(`select d.*, d.due_on::text due, doc.title doc_title from deadlines d left join documents doc on doc.id = d.source_document_id where d.matter_id = $1 order by d.due_on`, [matterId]))
    .map(d => ({ ...d, verified_by_name: d.verified_by ? nm.get(d.verified_by) : null }) as Row);
  const docTitles = new Map(documents.map(d => [d.id, d.title]));
  const actions = (await q.query(`select a.*, (select json_agg(p order by p.created_at) from approvals p where p.action_id = a.id) approvals from actions a where a.matter_id = $1 order by a.created_at`, [matterId]))
    .map(a => ({
      ...a, submitter: a.submitted_by ? nm.get(a.submitted_by) : null,
      evidence: (a.evidence as any[]).map(e => ({ ...e, title: docTitles.get(e.document_id) ?? 'Document' })),
      approvals: (a.approvals ?? []).map((p: any) => ({ ...p, approver: nm.get(p.approver_id) })),
    }) as Row);
  const conflicts = await q.query(`select * from conflict_checks where matter_id = $1 order by created_at`, [matterId]);
  const invoices = await q.query(`select i.*, p.status payment_status, p.mode payment_mode, p.external_ref from invoices i left join payments p on p.invoice_id = i.id where i.matter_id = $1`, [matterId]);
  const trust = await q.query(`select * from trust_snapshots where matter_id = $1 order by as_of desc`, [matterId]);
  const trustLedger = await q.query(`select b.id, b.name, (-coalesce(sum(l.amount_cents), 0))::bigint balance_cents, count(l.id)::int lines
      from trust_ledger_accounts a join trust_bank_accounts b on b.id = a.bank_account_id
      left join trust_journal_lines l on l.account_id = a.id
     where a.kind = 'client' and a.matter_id = $1 group by b.id, b.name order by b.name`, [matterId]);
  // Matter events, plus client portal sign-ins (firm-level events) by accounts that held an active grant on
  // this matter at that moment: a sign-in before the grant or after its revocation is not shown here.
  const timeline = (await q.query(`select * from (
      select id, action, subject_type, actor_person, actor_agent, data, at from audit_events where matter_id = $1
      union all
      select distinct e.id, e.action, e.subject_type, e.actor_person, e.actor_agent, e.data || jsonb_build_object('client', a.email), e.at
        ${portalTimelineSignIns} and g.matter_id = $1) t
     order by at desc, id desc`, [matterId]))
    .map(e => ({ ...e, actor: e.actor_person ? nm.get(e.actor_person) ?? 'Former member' : e.action === 'portal.signed_in' ? 'the client (portal)' : e.actor_agent, detail: describe(e.data, docTitles) }) as Row);
  const [{ person_id }] = await q.query(`select app_person() person_id`);
  const actor = person_id ? await loadActor(q, person_id) : null;
  const practice = actor ? await Practice.read(q, actor, matterId) : null;
  return { summary, matter: m, team, tasks, documents, deadlines, actions, conflicts, invoices, trust, trustLedger, timeline,
    practice: practice ? { ...practice, matterId, stage:m.stage, tasks } : null };
}

/** Human-readable audit detail: document IDs become titles + revisions; no raw identifiers. */
function describe(data: Record<string, unknown> | null, docTitles: Map<string, string>): string {
  if (!data) return '';
  return Object.entries(data).map(([k, v]) => {
    if (Array.isArray(v) && v.every(x => x && typeof x === 'object' && 'document_id' in x)) {
      return `${k}: ${v.map((x: any) => `${docTitles.get(x.document_id) ?? 'document'} r${x.revision}`).join(', ')}`;
    }
    if (k.endsWith('_id') || k === 'document_id') return null;
    return `${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.join(', ') : String(v)}`;
  }).filter(Boolean).join(' · ');
}

// Shared with the command feed. A portal sign-in belongs only to matters granted at that instant.
export const portalTimelineSignIns = `from audit_events e
  join portal_accounts a on a.id::text = e.subject_id and a.firm_id = e.firm_id
  join portal_grants g on g.account_id = a.id and g.firm_id = e.firm_id
    and g.granted_at <= e.at and (g.revoked_at is null or g.revoked_at > e.at)
  where e.firm_id = app_firm() and e.matter_id is null and e.action = 'portal.signed_in' and e.subject_type = 'portal_account'`;

// ---------- in-app notifications ----------
// Apply the same current wall to the badge, the inbox and mark-read. RLS on notifications
// checks the recipient but does not itself recheck matter permission after revocation.
const visibleNotification = `n.firm_id = app_firm() and n.recipient_id = app_person() and n.recipient_id = $1
  and (n.matter_id is null or can_see_matter(n.matter_id))
  and exists (select 1 from role_grants r join memberships ms on ms.firm_id = r.firm_id and ms.person_id = r.person_id
    where r.firm_id = n.firm_id and r.person_id = n.recipient_id and r.revoked_at is null and ms.status = 'active'
      and (n.body not like 'Client portal:%' and n.body not like 'Escalation: Client waiting%' or r.role in ('owner','manager','lawyer','paralegal'))
      and (n.body not like 'A payment dispute was opened.%' or r.role = 'finance'))`;

// Never forward user-authored task, deadline or client text to a preview.
const noticeLabel = `case
  when n.body like 'Client portal: new client message%' then 'New client message'
  when n.body like 'Client portal: client file to review%' then 'Client file to review'
  when n.body like 'Client portal: appointment request%' then 'Client appointment requested'
  when n.body like 'Escalation: Candidate deadline unverified%' then 'Candidate awaiting verification'
  when n.body like 'Escalation: Approval waiting%' then 'Approval waiting'
  when n.body like 'Escalation: Task overdue%' then 'Overdue task'
  when n.body like 'Escalation: Client waiting%' then 'Client waiting for a response'
  when n.body like 'Reminder:%' then 'Deadline reminder'
  when n.body like 'Conflict search on another matter%' then 'Conflict review needed'
  when n.body = 'A task was assigned to you.' then 'Task assigned to you'
  when n.body like 'A payment dispute was opened.%' then 'Review payment dispute in billing'
  else 'New notification' end`;

/** The caller's own notifications (RLS policy 'recipient'); restricted matters stay hidden if access ended since. */
export async function inbox(q: Q, actor: Actor, preview = false) {
  return q.query(`select n.id, case when m.restricted or $2::boolean then ${noticeLabel} else n.body end body,
        n.urgent, n.status, n.created_at, n.matter_id, case when not m.restricted then m.number end number,
        count(*) filter (where n.status = 'pending') over ()::int unread
      from notifications n left join matters m on m.id = n.matter_id and m.firm_id = n.firm_id
     where ${visibleNotification} and (not $2 or n.status = 'pending')
     order by n.status = 'pending' desc, ($2 and n.urgent) desc, n.created_at desc, n.id desc limit 50`, [actor.id, preview]);
}
/** Marks the caller's pending notifications read (one, or all). Returns how many changed. */
export async function markInboxRead(q: Q, actor: Actor, id?: string) {
  const r = await q.query(`update notifications n set status = 'delivered', delivered_at = now(), status_reason = 'read in app'
     where ${visibleNotification} and n.status = 'pending' and ($2::uuid is null or n.id = $2::uuid) returning n.id`, [actor.id, id ?? null]);
  return r.length;
}

// ---------- search + downloads ----------
export async function search(q: Q, text: string) {
  const like = '%' + text.replace(/[\\%_]/g, c => '\\' + c) + '%';
  const matters = await q.query(`select m.id, m.number, m.title, m.stage, c.name client from matters m join clients c on c.id = m.client_id
     where m.number ilike $1 or m.title ilike $1 or c.name ilike $1 or array_to_string(m.parties, ' ') ilike $1 order by m.number limit 25`, [like]);
  const documents = await q.query(`select d.id, d.title, d.current_revision, m.id matter_id, m.number from documents d join matters m on m.id = d.matter_id
     where d.title ilike $1 order by m.number limit 25`, [like]);
  const [{ person_id }] = await q.query(`select app_person() person_id`);
  const actor = person_id ? await loadActor(q, person_id) : null;
  const practiceFields = actor ? await Practice.search(q, actor, text) : [];
  return { matters, documents, practiceFields };
}

/** Returns the revision row only if the caller can see the document (RLS); audit the access. */
export async function documentRevisionForDownload(q: Q, actor: Actor, documentId: string, revision: number) {
  const [r] = await q.query(`select r.storage_key, r.content_type, r.sha256, r.revision, d.title, d.matter_id, d.firm_id
      from document_revisions r join documents d on d.id = r.document_id where r.document_id = $1 and r.revision = $2`, [documentId, revision]);
  if (!r) return null;
  await q.query(`insert into audit_events(firm_id,actor_person,action,subject_type,subject_id,matter_id,data) values (app_firm(),$1,'document.downloaded','document',$2,$3,$4)`,
    [actor.id, documentId, r.matter_id, JSON.stringify({ revision })]);
  return r;
}
