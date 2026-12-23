// Shared agent runtime (B07): outbox → dispatch → leased jobs → scoped tools → proposals →
// human review bound to the exact proposal → deterministic command execution → receipt.
// Queue mechanics run on the owner connection (platform worker); everything an agent reads goes
// through a declared tool in a firm-scoped transaction and is logged.
import { sweep as sweepEscalations } from '../ops/escalations.ts';
import { evaluateAlerts } from '../ops/health.ts';
import { randomUUID } from 'node:crypto';
import type { Db, Q } from '../db/client.ts';
import type { BlobStore } from '../storage/blob.ts';
import { canonical, sha256 } from '../core/ids.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { Conflict, Invalid, Stale, audit } from '../workflow/commands.ts';
import * as W from '../workflow/commands.ts';
import * as O from '../workflow/ops.ts';
import * as B from '../billing/billing.ts';
import * as T from '../trust/ledger.ts';
import * as P from '../portal/portal.ts';
import { AGENTS, EXECUTABLE, agentByKey, evalEvent, type AgentDef, type AgentEvent, type Proposal, type Tools } from './registry.ts';
import { costOf, mockModel, model as defaultModel, ModelCompletionError, type Model, type ModelUsage } from './model.ts';
import type { Message } from '../platform/email.ts';
import * as PracticePolicy from './practice.ts';

export class ToolDenied extends Error { status = 403; }
const has = (a: Actor, ...r: string[]) => r.some(x => a.roles.includes(x as any));
export const proposalHash = (agent: string, version: string, p: Pick<Proposal, 'kind' | 'matterId' | 'payload' | 'evidence'>) =>
  sha256(canonical({ agent, version, kind: p.kind, matter: p.matterId, payload: p.payload, evidence: p.evidence }));

// ---------- registry, evaluation, release gate ----------
export async function syncAgents(db: Db) {
  for (const a of AGENTS) await db.admin.query(`with gate as materialized (select pg_advisory_xact_lock(hashtextextended($8, 0)))
    insert into agents(key, name, purpose, tools, triggers, proposal_kinds, version) select $1,$2,$3,$4,$5,$6,$7 from gate
    on conflict (key) do update set name = excluded.name, purpose = excluded.purpose, tools = excluded.tools, triggers = excluded.triggers, proposal_kinds = excluded.proposal_kinds, version = excluded.version`,
    [a.key, a.name, a.purpose, a.tools, a.triggers, a.kinds, a.version, `fido:agent-release:${a.key}`]);
}
/** Runs every agent's evaluation cases against stub tools and records the results for the release gate. */
export async function evaluateAll(db: Db, defs: AgentDef[] = AGENTS) {
  await syncAgents(db);
  const out: { agent: string; case: string; passed: boolean }[] = [];
  for (const a of defs) for (const c of a.evals) {
    const calls: string[] = [];
    const tools: Tools = Object.fromEntries(a.tools.map(t => [t, async () => { calls.push(t); return c.fixtures[t] ?? null; }]));
    let passed = false, detail: any = {};
    try {
      // Fixture evaluation never selects a live provider or interprets an execution hold
      // as a failed safety case. Actual jobs still obey FIDO_AI_MODE independently.
      const ps = await a.run({ event: evalEvent(c.event), tools, model: mockModel });
      passed = c.check(ps) && ps.every(p => a.kinds.includes(p.kind));
      detail = { proposals: ps.length, calls };
    } catch (e) { detail = { error: (e as Error).message }; }
    await db.admin.query(`with gate as materialized (select pg_advisory_xact_lock(hashtextextended($7, 0)))
      insert into agent_evals(id, agent_key, version, case_key, passed, detail) select $1,$2,$3,$4,$5,$6 from gate`, [randomUUID(), a.key, a.version, c.key, passed, JSON.stringify(detail), `fido:agent-release:${a.key}`]);
    out.push({ agent: a.key, case: c.key, passed });
  }
  return out;
}
/** An agent runs only if its current version's latest result for every case passed. */
export async function releaseGate(db: Db): Promise<Set<string>> {
  const rows = await db.admin.query(`select distinct on (e.agent_key, e.case_key) e.agent_key, e.case_key, e.passed from agent_evals e join agents a on a.key = e.agent_key and a.version = e.version order by e.agent_key, e.case_key, e.run_at desc`);
  const ok = new Set<string>();
  for (const a of AGENTS) {
    const latest = new Map(rows.filter(x => x.agent_key === a.key).map(x => [x.case_key, x.passed]));
    if (a.evals.length && a.evals.every(c => latest.get(c.key) === true)) ok.add(a.key);
  }
  return ok;
}

/** Dispatch permission can be withdrawn while a job or proposal waits for a person/model. */
async function hasCurrentRelease(q: Q, key: string, forEffect = true): Promise<boolean> {
  // Shared through publication/effect commit; authoritative registry/evaluation writes take
  // the exclusive lock. A newer failure cannot slip between this check and its effect.
  if (forEffect) await q.query(`select pg_advisory_xact_lock_shared(hashtextextended($1, 0))`, [`fido:agent-release:${key}`]);
  const a = agentByKey(key);
  if (!a?.evals.length) return false;
  const rows = await q.query(`select distinct on (e.case_key) e.case_key, e.passed from agent_evals e
    join agents a on a.key = e.agent_key and a.version = e.version
    where a.key = $1 and a.version = $2 order by e.case_key, e.run_at desc`, [key, a.version]);
  const latest = new Map(rows.map(e => [e.case_key, e.passed]));
  return a.evals.every(c => latest.get(c.key) === true);
}

// ---------- dispatch ----------
export async function emitDaily(db: Db, date: string) {
  // The lock and existence check must share a transaction. Separate autocommit invocations can
  // both observe an absent event and dispatch duplicate scheduled work for the same firm/day.
  await db.tx({ firmId: null, worker: true }, async q => {
    await q.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`fido:schedule.daily:${date}`]);
    await q.query(`insert into outbox(firm_id, topic, subject_id) select f.id, 'schedule.daily', $1 from firms f
      where f.status = 'active' and not exists (select 1 from outbox o where o.firm_id = f.id and o.topic = 'schedule.daily' and o.subject_id = $1)`, [date]);
  });
}
export async function dispatch(db: Db, limit = 500) {
  const gate = await releaseGate(db);
  // Firms whose plan does not include agents (or that are suspended) get no agent work.
  const events = await db.admin.query(`select o.*, m.restricted, exists (select 1 from firm_plan(o.firm_id) fp join firms f on f.id = o.firm_id where 'agents' = any(fp.entitlements)
      and f.status in ('active','onboarding') and (fp.status in ('pilot','active') or (fp.status = 'trialing' and fp.trial_ends_at > now()))) entitled,
      wt.definition->'ai_agents' ai_agents
    from outbox o left join matters m on m.id = o.matter_id left join workflow_templates wt on wt.id = m.workflow_template_id where o.dispatched_at is null order by o.id limit $1`, [limit]);
  let created = 0;
  for (const e of events) {
    // Agents never react to their own events, and never see restricted matters.
    if (!e.restricted && e.entitled) for (const a of AGENTS.filter(x => x.triggers.includes(e.topic) && gate.has(x.key) && e.actor_agent !== x.key
        && (!Array.isArray(e.ai_agents) || e.ai_agents.includes(x.key)))) {  // B11: the matter's workflow version limits which agents act on it
      const event: AgentEvent = { id: String(e.id), firmId: e.firm_id, topic: e.topic, matterId: e.matter_id, subjectId: e.subject_id, data: e.data };
      created += await firmTx(db,e.firm_id,async q=>{
        // Keep catalog enablement locked until the queued row exists. A concurrent
        // disable/revoke then cancels it rather than missing a late insertion.
        if(!(await PracticePolicy.policy(q,a.key,e.matter_id,e.topic,true)).allowed)return 0;
        if(a.key==='migration'&&!(await PracticePolicy.projectPolicy(q,e.subject_id,e.topic,true)).allowed)return 0;
        await q.query(`insert into firm_agents(firm_id,agent_key) values(app_firm(),$1) on conflict do nothing`,[a.key]);
        const [fa]=await q.query(`select enabled,revoked_at from firm_agents where agent_key=$1 for share`,[a.key]);
        if(!fa?.enabled||fa.revoked_at)return 0;
        const r=await q.query(`insert into jobs(id,firm_id,kind,payload,idempotency_key,agent_key,matter_id,outbox_id,max_attempts)
          values($1,app_firm(),'agent',$2,$3,$4,$5,$6,4) on conflict(firm_id,idempotency_key) do nothing returning id`,
          [randomUUID(),JSON.stringify({event}),`evt:${e.id}:${a.key}`,a.key,e.matter_id,e.id]);return r.length;
      });
    }
    await db.admin.query(`update outbox set dispatched_at = now() where id = $1`, [e.id]);
  }
  return { events: events.length, jobs: created };
}

// ---------- tools ----------
const firmTx = <T>(db: Db, firmId: string, fn: (q: Q) => Promise<T>) => db.tx({ firmId, system: true }, fn);
function toolImpls(db: Db, blobs: BlobStore, firmId: string, job: any): Record<string, (...a: any[]) => Promise<any>> {
  const t = <T>(name:string,fn: (q: Q) => Promise<T>) => firmTx(db, firmId,async q=>{
    // The fast proxy check is not the authority boundary: controls can change between
    // transactions. Retain governance/resource locks through the actual scoped read.
    await currentRun(q,job,job.agent_key,true);
    const policy=await PracticePolicy.policy(q,job.agent_key,job.matter_id,job.payload.event?.topic);
    if(!policy.tools.includes(name))throw new ToolDenied('The current practice does not permit this tool.');
    if(job.agent_key==='migration'&&!(await PracticePolicy.projectPolicy(q,job.payload.event?.subjectId,job.payload.event?.topic)).tools.includes(name))throw new ToolDenied('The selected project practice does not permit this tool.');
    return fn(q);
  });
  return {
    'matter.read': (id: string) => t('matter.read',async q => {
      const [m]=await q.query(`select m.number,m.title,m.stage,m.fee_type,c.name client,w.id workflow_id,w.key workflow_key,w.version workflow_version,w.name workflow_name,w.definition workflow_definition,w.definition->'practice'->>'name' practice_name
        from matters m join clients c on c.id=m.client_id left join workflow_templates w on w.id=m.workflow_template_id and w.firm_id=m.firm_id where m.id=$1 and m.id=$2 and not m.restricted`,[id,job.matter_id]);
      if(!m)return null;
      const tasks=await q.query(`select title from tasks where matter_id=$1 order by created_at limit 1000`,[id]);
      const active=m.workflow_definition?.stages?.find((s:any)=>s.stage==='active');
      return {number:m.number,title:m.title,stage:m.stage,fee_type:m.fee_type,client:m.client,existing_task_titles:tasks.map(t=>t.title),
        workflow:m.workflow_id?{id:m.workflow_id,key:m.workflow_key,version:m.workflow_version,name:m.workflow_name,practice:m.practice_name,
          managed:!!m.workflow_definition?.practice||!!(active?.tasks?.length||active?.documents?.length)}:null};
    }),
    'workload.read': () => t('workload.read',q => PracticePolicy.workload(q,job.agent_key,job.payload.event?.topic)),
    'conflict.read': (id: string) => t('conflict.read',async q => { const [c] = await q.query(`select c.hits, c.party_list from conflict_checks c join matters m on m.id = c.matter_id where c.id = $1 and m.id=$2 and not m.restricted`, [id,job.matter_id]); return c ? { hits: c.hits, parties: c.party_list } : null; }),
    'document.read': (id: string) => t('document.read',async q => {
      const [d] = await q.query(`select d.id, d.matter_id, d.title, d.current_revision revision, r.storage_key, r.content_type from documents d join matters m on m.id = d.matter_id
        join document_revisions r on r.document_id = d.id and r.revision = d.current_revision where d.id = $1 and m.id=$2 and not m.restricted and d.purged_at is null`, [id,job.matter_id]);
      if (!d) return null;
      const text = /^text\//.test(d.content_type) ? (await blobs.get(firmId, d.storage_key)).toString('utf8').slice(0, 20000) : null;  // no PDF/DOCX extraction yet
      return { id: d.id, matter_id: d.matter_id, title: d.title, revision: d.revision, text };
    }),
    'billing.unbilled': (id: string) => t('billing.unbilled',async q => (await q.query(`select (coalesce((select sum(amount_cents) from time_entries where matter_id = $1 and status = 'unbilled' and billable), 0)
        + coalesce((select sum(amount_cents) from expenses where matter_id = $1 and status = 'unbilled'), 0))::bigint::int cents,
      ((select count(*) from time_entries where matter_id = $1 and status = 'unbilled') + (select count(*) from expenses where matter_id = $1 and status = 'unbilled'))::int entries,
      exists (select 1 from invoices where matter_id = $1 and status = 'draft') open_draft
      where exists(select 1 from matters where id=$1 and not restricted)`, [id]))[0]),
    'invoice.read': (id: string) => t('invoice.read',async q => { const [i] = await q.query(`select i.id, i.matter_id from invoices i join matters m on m.id = i.matter_id where i.id = $1 and m.id=$2 and not m.restricted`, [id,job.matter_id]); return i ? { ...i, due_cents: (await B.balance(q, id)).dueCents } : null; }),
    'trust.balance': (matterId: string) => t('trust.balance',async q => (await q.query(`select a.bank_account_id, (-coalesce(sum(l.amount_cents), 0))::bigint::int balance_cents from trust_ledger_accounts a
        join trust_bank_accounts b on b.id = a.bank_account_id and b.authority = 'native' join matters m on m.id=a.matter_id and not m.restricted left join trust_journal_lines l on l.account_id = a.id
      where a.kind = 'client' and a.matter_id = $1 group by a.bank_account_id having -coalesce(sum(l.amount_cents), 0) > 0 order by 2 desc limit 1`, [matterId]))[0] ?? null),
    'portal.message.read': (id: string) => t('portal.message.read',async q => (await q.query(`select pm.account_id, pm.matter_id, pm.body from portal_messages pm join matters m on m.id = pm.matter_id where pm.id = $1 and m.id=$2 and not m.restricted and pm.direction = 'from_client'`, [id,job.matter_id]))[0] ?? null),
    'closeout.read': (id: string) => t('closeout.read',async q => {
      const [r] = await q.query(`select (select count(*)::int from tasks where matter_id = $1 and status = 'open' and not is_next) tasks,
        (select count(*)::int from deadlines where matter_id = $1 and status in ('candidate','verified')) deadlines,
        (select count(*)::int from invoices where matter_id = $1 and status in ('draft','approved','sent','partially_paid','disputed')) invoices,
        (select count(*)::int from payments p join invoices i on i.id = p.invoice_id where i.matter_id = $1 and p.status = 'reported') payments,
        ((select count(*) from portal_messages where matter_id = $1 and direction = 'from_client' and read_at is null)
          + (select count(*) from portal_uploads where matter_id = $1 and status = 'received')
          + (select count(*) from portal_appointments where matter_id = $1 and status = 'requested'))::int client
        where exists(select 1 from matters where id=$1 and not restricted)`, [id]);
      if(!r)return [];
      return [r.tasks && `${r.tasks} open task(s)`, r.deadlines && `${r.deadlines} open deadline(s)`, r.invoices && `${r.invoices} unpaid or disputed invoice(s)`, r.payments && `${r.payments} unverified payment(s)`,
        r.client && `${r.client} client portal item(s) waiting on the firm`].filter(Boolean);
    }),
    'migration.read': (id: string) => t('migration.read',async q => {
      return (await q.query(`select max(entity) entity, count(*)::int rows, count(*) filter (where cardinality(errors) > 0)::int error_rows,
        (array_agg(errors[1]) filter (where cardinality(errors) > 0))[1:3] sample_errors from migration_rows where project_id = $1`, [id]))[0];
    }),
    'firm.read': () => t('firm.read',async q => {
      const [f] = await q.query(`select status, (select count(*)::int from offices) offices, (select count(*)::int from firm_practice_areas where enabled) areas from firms where id = app_firm()`);
      return { status: f.status, missing: [f.offices ? null : 'office', f.areas ? null : 'practice areas'].filter(Boolean) };
    }),
  };
}

// ---------- worker ----------
export type RunOpts = { worker?: string; leaseMs?: number; timeoutMs?: number; model?: Model; faultAfterPersist?: (job: any) => boolean; noBackoff?: boolean };
async function lease(db: Db, worker: string, leaseMs: number, skip: string[] = []) {
  const [j] = await db.admin.query(`update jobs set status = 'running', attempts = attempts + 1, lease_owner = $1, locked_until = now() + make_interval(secs => $2), updated_at = now()
    where id = (select j.id from jobs j join firms f on f.id = j.firm_id where j.kind = 'agent' and f.agents_paused_at is null and f.status in ('active','onboarding')
                  and ((j.status = 'queued' and j.run_after <= now()) or (j.status = 'running' and j.locked_until < now())) and j.id <> all($3::uuid[])
                order by j.run_after, j.created_at for update of j skip locked limit 1) returning *`, [worker, leaseMs / 1000, skip]);
  return j ?? null;
}
// A timed-out or replaced worker must never overwrite the newer attempt or revive a cancellation.
const finish = (db: Db, job: any, status: string, extra: { error?: string; dead?: string; result?: any; backoffS?: number } = {}) =>
  db.admin.query(`update jobs set status = $2, last_error = $3, dead_reason = $4, result = coalesce($5, result), locked_until = null,
    run_after = case when $2 = 'queued' then now() + make_interval(secs => $6) else run_after end, updated_at = now()
    where id = $1 and status = 'running' and attempts = $7 and lease_owner = $8 and locked_until > clock_timestamp()`,
    [job.id, status, extra.error ?? null, extra.dead ?? null, extra.result ? JSON.stringify(extra.result) : null, extra.backoffS ?? 0, job.attempts, job.lease_owner]);

class RunStopped extends Error {
  readonly retry: boolean;
  constructor(message: string, retry = false) { super(message); this.retry = retry; }
}
/** Repeat governance checks at tool use and publication. Locks serialize publication with pause,
 * revocation, lease takeover and restriction changes; no database transaction spans a model call. */
async function currentRun(q: Q, job: any, key: string, lock = false) {
  if (process.env.FIDO_AI_MODE === 'off') throw new RunStopped('AI execution is disabled.', true);
  if (!(await PracticePolicy.policy(q, key, job.matter_id, job.payload.event?.topic, lock)).allowed)
    throw new RunStopped('the bound practice no longer permits this agent or trigger');
  if(key==='migration'&&!(await PracticePolicy.projectPolicy(q,job.payload.event?.subjectId,job.payload.event?.topic,lock)).allowed)
    throw new RunStopped('the selected project practice no longer permits migration assistance');
  const [f] = await q.query(`select status, agents_paused_at from firms where id = app_firm()${lock ? ' for share' : ''}`);
  if (!f || !['active', 'onboarding'].includes(f.status)) throw new RunStopped('firm is no longer active');
  if (f.agents_paused_at) throw new RunStopped('firm paused agents', true);
  if (!await hasCurrentRelease(q, key)) throw new RunStopped('agent release gate no longer passes');
  const [fa] = await q.query(`select enabled, revoked_at from firm_agents where firm_id = app_firm() and agent_key = $1${lock ? ' for share' : ''}`, [key]);
  if (!fa || !fa.enabled || fa.revoked_at) throw new RunStopped('agent revoked or disabled for this firm');
  const [j] = await q.query(`select status, attempts, lease_owner, locked_until > clock_timestamp() valid_lease from jobs where id = $1${lock ? ' for update' : ''}`, [job.id]);
  if (!j || j.status !== 'running' || j.attempts !== job.attempts || j.lease_owner !== job.lease_owner || !j.valid_lease) throw new RunStopped('worker no longer owns this job lease');
  if (job.matter_id) {
    const [m] = await q.query(`select restricted from matters where id = $1${lock ? ' for share' : ''}`, [job.matter_id]);
    if (!m || m.restricted) throw new RunStopped('matter is no longer available to agents');
  }
}

export async function runJob(db: Db, blobs: BlobStore, job: any, o: RunOpts = {}) {
  if (process.env.FIDO_AI_MODE === 'off')
    return finish(db, job, 'queued', { error: 'AI execution is disabled.', backoffS: 60 });
  const a = agentByKey(job.agent_key)!;
  let m: Model;
  try { m = o.model ?? defaultModel(); }
  catch {
    return finish(db, job, 'dead', { dead: 'model_configuration', error: 'AI model configuration is unavailable. Operator review is required.' });
  }
  const [fa] = await db.admin.query(`select f.agents_paused_at, fa.enabled, fa.revoked_at, fa.monthly_budget_micros from firms f join firm_agents fa on fa.firm_id = f.id and fa.agent_key = $2 where f.id = $1`, [job.firm_id, a.key]);
  if (!fa || !fa.enabled || fa.revoked_at) return finish(db, job, 'cancelled', { error: 'agent revoked or disabled for this firm' });
  if (fa.agents_paused_at) return finish(db, job, 'queued', { error: 'firm paused agents', backoffS: 60 });
  const [{ spent }] = await db.admin.query(`select coalesce(sum(cost_micros), 0)::bigint spent from agent_runs where firm_id = $1 and agent_key = $2 and started_at >= date_trunc('month', now())`, [job.firm_id, a.key]);
  if (Number(spent) >= Number(fa.monthly_budget_micros)) return finish(db, job, 'dead', { dead: 'budget_exceeded', error: 'monthly agent budget reached' });

  const runId = randomUUID();
  await db.admin.query(`insert into agent_runs(id, firm_id, job_id, agent_key, attempt, worker, model) values ($1,$2,$3,$4,$5,$6,$7)`, [runId, job.firm_id, job.id, a.key, job.attempts, o.worker ?? 'worker', m.name]);
  let active = true;
  const impl = toolImpls(db, blobs, job.firm_id,job);
  const recordModelUsage = (c: ModelUsage) => db.admin.query(`update agent_runs set input_tokens = input_tokens + $2, output_tokens = output_tokens + $3, cost_micros = cost_micros + $4 where id = $1`, [runId, c.inputTokens, c.outputTokens, costOf(c)]);
  const log = (tool: string, allowed: boolean) => db.admin.query(`insert into agent_tool_calls(firm_id, run_id, agent_key, tool, allowed) values ($1,$2,$3,$4,$5)`, [job.firm_id, runId, a.key, tool, allowed]);
  const tools: Tools = new Proxy({}, { get: (_t, name: string) => async (...args: any[]) => {
    if (!active) throw new RunStopped('agent run has ended');
    if (!a.tools.includes(name)) { await log(name, false); throw new ToolDenied(`agent ${a.key} has no tool ${name}`); }
    const matterTools=['matter.read','billing.unbilled','trust.balance','closeout.read'];
    const subjectTools=['conflict.read','document.read','invoice.read','portal.message.read','migration.read'];
    if(matterTools.includes(name)&&(!job.matter_id||args[0]!==job.matter_id)||subjectTools.includes(name)&&args[0]!==job.payload.event?.subjectId) {
      await log(name,false); throw new ToolDenied('Tool resource is outside the triggering matter or event.');
    }
    await firmTx(db, job.firm_id, q => currentRun(q, job, a.key));
    const policy = await firmTx(db, job.firm_id, q => PracticePolicy.policy(q, a.key, job.matter_id, job.payload.event?.topic));
    if (!policy.tools.includes(name)) { await log(name, false); throw new ToolDenied('The bound practice does not permit this tool.'); }
    if(a.key==='migration'&&!(await firmTx(db,job.firm_id,q=>PracticePolicy.projectPolicy(q,job.payload.event?.subjectId,job.payload.event?.topic))).tools.includes(name)){await log(name,false);throw new ToolDenied('The selected project practice does not permit this tool.');}
    if (name === 'model') {
      // Provider work intentionally spans no database transaction. Usage is retained
      // even if revocation happens in flight; publication rechecks locked authority.
      await log(name, true);
      let c;
      try { c = await m.complete(args[0], args[1]); }
      catch (e) {
        if (e instanceof ModelCompletionError) await recordModelUsage(e.usage);
        throw e;
      }
      // The provider may finish after our deadline. Successful and refused response usage
      // still belongs to this run/budget, even when there is no publishable text.
      await recordModelUsage(c);
      if (!active) throw new RunStopped('agent run has ended');
      return c;
    }
    try {const result=await impl[name](...args);await log(name,true);return result;}
    catch(e){await log(name,false);throw e;}
  } });
  const end = (outcome: string, error?: string) => db.admin.query(`update agent_runs set finished_at = now(), outcome = $2, error = $3 where id = $1`, [runId, outcome, error ?? null]);
  let timer: any;
  try {
    await firmTx(db, job.firm_id, q => currentRun(q, job, a.key));
    const practiceBasis = await firmTx(db, job.firm_id, q => PracticePolicy.snapshot(q, job.matter_id,a.key,job.payload.event?.topic,job.payload.event?.subjectId));
    const event: AgentEvent = job.payload.event;
    const ps = await Promise.race([a.run({ event, tools, model: m }), new Promise<never>((_, rej) => { timer = setTimeout(() => { active = false; rej(Object.assign(new Error('agent run timed out'), { timeout: true })); }, o.timeoutMs ?? 10_000); })]);
    clearTimeout(timer);
    const bad = ps.find(p => !a.kinds.includes(p.kind));
    if (bad) { await end('refused', `proposal kind ${bad.kind} not allowed`); return finish(db, job, 'dead', { dead: 'refused', error: `proposal kind ${bad.kind} not allowed for ${a.key}` }); }
    const ids = await firmTx(db, job.firm_id, async q => {
      await currentRun(q, job, a.key, true);
      if (!PracticePolicy.sameSnapshot(practiceBasis, await PracticePolicy.snapshot(q, job.matter_id,a.key,job.payload.event?.topic,job.payload.event?.subjectId)))
        throw new RunStopped('practice data changed during agent execution');
      const practice = a.key==='migration'?await PracticePolicy.projectPolicy(q,job.payload.event?.subjectId,job.payload.event?.topic):await PracticePolicy.policy(q, a.key, job.matter_id, job.payload.event?.topic);
      const out: string[] = [];
      for (const p of ps) {
        if (p.matterId !== job.matter_id) throw new ToolDenied('Proposal is outside its triggering matter.');
        if (practice.requireEvidence && !p.evidence.length) throw new ToolDenied('This practice requires source evidence for the proposal.');
        if (practiceBasis) p.payload = { ...p.payload, _practice_context: practiceBasis };
        // A permitted source can change while the model is awaiting a response. Refuse its
        // old text before it enters the reviewer queue; retain these locks through publication.
        for (const e of p.evidence) {
          const [d] = await q.query(`select matter_id, current_revision, purged_at from documents where id = $1 for share`, [e.document_id]);
          if (!d || d.matter_id !== p.matterId || d.purged_at || d.current_revision !== e.revision)
            throw new RunStopped('source document is no longer available at the proposed revision');
        }
        const id = randomUUID();
        const r = await q.query(`insert into agent_proposals(id, firm_id, agent_key, agent_version, job_id, matter_id, kind, payload, evidence, proposal_hash, rationale, flags, reviewer_roles, idempotency_key)
          values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) on conflict (firm_id, idempotency_key) do nothing returning id`,
          [id, a.key, a.version, job.id, p.matterId, p.kind, JSON.stringify(p.payload), JSON.stringify(p.evidence), proposalHash(a.key, a.version, p), p.rationale.slice(0, 1000), p.flags ?? [], p.reviewerRoles, `${job.idempotency_key}:${p.key}`]);
        if (r.length) { out.push(id); await audit(q, null, 'agent.proposed', 'agent_proposal', id, p.matterId, { agent: a.key, kind: p.kind, flags: p.flags ?? [] }, a.key); }
      }
      return out;
    });
    if (o.faultAfterPersist?.(job)) throw new Error('simulated crash after persisting proposals');
    await end('ok');
    await finish(db, job, 'succeeded', { result: { proposals: ids.length } });
    return { proposals: ids };
  } catch (e) {
    clearTimeout(timer);
    const err = e as any;
    await end(err.timeout ? 'timeout' : err instanceof ToolDenied || err instanceof RunStopped || err instanceof ModelCompletionError ? 'refused' : 'error', String(err.message).slice(0, 300));
    if (err instanceof RunStopped) return finish(db, job, err.retry ? 'queued' : 'cancelled', { error: err.message, backoffS: err.retry ? 60 : 0 });
    if (err instanceof ToolDenied || err instanceof ModelCompletionError) return finish(db, job, 'dead', { dead: 'refused', error: err.message });
    if (job.attempts >= job.max_attempts) return finish(db, job, 'dead', { dead: 'retries_exhausted', error: String(err.message).slice(0, 300) });
    return finish(db, job, 'queued', { error: String(err.message).slice(0, 300), backoffS: o.noBackoff ? 0 : Math.min(300, 2 ** job.attempts) });
  } finally { active = false; }
}
export async function runOnce(db: Db, blobs: BlobStore, o: RunOpts & { batch?: number } = {}) {
  const worker = o.worker ?? 'worker-' + process.pid;
  if (process.env.FIDO_AI_MODE === 'off') {
    const d = { events: 0, jobs: 0 };
    await db.admin.query(`insert into worker_heartbeats(worker, beat_at, detail) values ($1, now(), $2)
      on conflict (worker) do update set beat_at = now(), detail = excluded.detail`, [worker, JSON.stringify({ dispatched: d, ran: 0, ai: 'off' })]);
    return { ...d, ran: 0 };
  }
  let selectedModel: Model;
  try { selectedModel = o.model ?? defaultModel(); }
  catch { throw Object.assign(new Error('AI model configuration is unavailable. Operator review is required.'), { status: 409 }); }
  await syncAgents(db);
  const d = await dispatch(db);
  let ran = 0;
  const seen: string[] = [];  // one attempt per job per tick: retries wait for the next tick
  for (let i = 0; i < (o.batch ?? 20); i++) {
    const j = await lease(db, worker, o.leaseMs ?? 30_000, seen);
    if (!j) break;
    seen.push(j.id);
    await runJob(db, blobs, j, { ...o, worker, model: selectedModel });
    ran++;
  }
  await db.admin.query(`insert into worker_heartbeats(worker, beat_at, detail) values ($1, now(), $2) on conflict (worker) do update set beat_at = now(), detail = excluded.detail`, [worker, JSON.stringify({ dispatched: d, ran })]);
  return { ...d, ran };
}
/** One worker tick: daily events and usage, dispatch, run leased jobs; escalation/alert sweep when asked.
 *  Safe to run concurrently from several processes or functions: jobs are leased, dispatch is idempotent. */
export async function tickOnce(db: Db, blobs: BlobStore, o: { sweep?: boolean; worker?: string } = {}) {
  const day = new Date().toISOString().slice(0, 10); await emitDaily(db, day); await db.admin.query(`select record_usage($1)`, [day]);
  const r = await runOnce(db, blobs, { worker: o.worker });
  // B12: escalation policies (G19) and platform alert rules (G39).
  if (o.sweep) {
    await sweepEscalations(db);
    // A serverless invocation is still in progress here; evaluate it after workerRun records its outcome.
    if (!process.env.VERCEL) await evaluateAlerts(db, { workerExpected: true });
  }
  return r;
}
/** V04: bounded, resumable work for serverless (cron or after a write). Stops when idle or when the time
 *  budget is spent; whatever is left stays queued or leased and is picked up by the next call. */
export async function drain(db: Db, blobs: BlobStore, o: { budgetMs: number; worker?: string; sweep?: boolean }) {
  const until = Date.now() + o.budgetMs;
  const out = { ticks: 0, events: 0, jobs: 0, ran: 0, budget_exhausted: false };
  for (;;) {
    const r = await tickOnce(db, blobs, { worker: o.worker, sweep: o.sweep && out.ticks === 0 });
    out.ticks++; out.events += r.events; out.jobs += r.jobs; out.ran += r.ran;
    if (!r.events && !r.ran) break;
    if (Date.now() >= until) { out.budget_exhausted = true; break; }
  }
  return out;
}
export function startWorker(db: Db, blobs: BlobStore, everyMs = 2000) {
  let busy = false, lastSweep = 0, stopping = false, inflight: Promise<void> = Promise.resolve();
  const t = setInterval(() => { if (busy || stopping) return; inflight = tick(); }, everyMs);
  const tick = async () => {
    busy = true;
    try {
      const sweep = Date.now() - lastSweep >= 60_000; if (sweep) lastSweep = Date.now();
      await tickOnce(db, blobs, { sweep });
    }
    catch (e) { console.error(JSON.stringify({ level: 'error', msg: 'agent worker tick failed', error: (e as Error).message })); }
    finally { busy = false; }
  };
  t.unref?.();
  /** B14: stop scheduling, then wait for the in-flight tick, so a deploy never cuts a job mid-transaction. */
  return async () => { stopping = true; clearInterval(t); await inflight; };
}

// ---------- review and execution ----------
export async function reviewQueue(q: Q, a: Actor) {
  return q.query(`select p.*, m.number matter from agent_proposals p left join matters m on m.id = p.matter_id where p.status = 'proposed' and p.reviewer_roles && $1::text[] order by p.created_at`, [a.roles]);
}
/** Read-only previews and decisions check the same sources. Only execution takes effect locks. */
export async function proposalIssue(q: Q, p: Awaited<ReturnType<typeof reviewQueue>>[number], lock = false): Promise<string | null> {
  if (!await hasCurrentRelease(q, p.agent_key, lock)) return 'the agent release gate no longer passes';
  const [origin] = await q.query(`select payload->'event'->>'topic' topic,payload->'event'->>'subjectId' subject_id from jobs where id=$1`, [p.job_id]);
  const practice = await PracticePolicy.policy(q, p.agent_key, p.matter_id, origin?.topic);
  if (!practice.allowed) return 'the practice no longer permits this agent or trigger';
  const projectPractice=p.agent_key==='migration'?await PracticePolicy.projectPolicy(q,origin?.subject_id,origin?.topic,lock):null;
  if(projectPractice&&!projectPractice.allowed)return 'the selected project practice no longer permits migration assistance';
  const priorTools = await q.query(`select distinct c.tool from agent_tool_calls c join agent_runs r on r.id=c.run_id where r.job_id=$1 and c.allowed`, [p.job_id]);
  if (priorTools.some(c => !practice.tools.includes(c.tool)||projectPractice&&!projectPractice.tools.includes(c.tool))) return 'the practice no longer permits a tool used by this proposal';
  const currentPractice = await PracticePolicy.snapshot(q, p.matter_id,p.agent_key,origin?.topic,origin?.subject_id);
  if (!PracticePolicy.sameSnapshot(p.payload._practice_context ?? null, currentPractice)) return 'practice configuration or data changed';
  if ((practice.requireEvidence||projectPractice?.requireEvidence) && !p.evidence.length) return 'the practice requires current source evidence';
  const [agent] = await q.query(`select version from agents where key = $1`, [p.agent_key]);
  if (!agent || agent.version !== p.agent_version) return 'the agent version changed';
  if (p.matter_id) {
    const [m] = await q.query(`select restricted from matters where id = $1${lock ? ' for update' : ''}`, [p.matter_id]);
    if (!m || m.restricted) return 'the matter is no longer available to agents';
  }
  for (const e of p.evidence as { document_id: string; revision: number }[]) {
    const [d] = await q.query(`select matter_id,current_revision, purged_at from documents where id = $1${lock ? ' for share' : ''}`, [e.document_id]);
    if (!d || d.matter_id!==p.matter_id || d.purged_at || d.current_revision !== e.revision) return 'its source document is outside the matter, unavailable or has a newer revision';
  }
  return null;
}

/** Approve executes the deterministic command as the approving person; the agent's provenance is recorded. */
export async function decide(q: Q, a: Actor, blobs: BlobStore, proposalId: string, decision: 'approve' | 'reject', expectedHash: string, note = ''): Promise<{ receipt: any; message?: Message | null }> {
  if(!['approve','reject'].includes(decision)) throw new Invalid('Choose approve or reject.');
  const [candidate] = await q.query(`select * from agent_proposals where id = $1`, [proposalId]);
  if (!candidate) throw new Forbidden('Proposal not available.');
  await PracticePolicy.policy(q, candidate.agent_key, candidate.matter_id, undefined, true);
  // Match pause/revocation's lock order (governance before proposals), and retain these locks
  // while the approving person's command awaits database/storage work.
  const [f] = await q.query(`select agents_paused_at from firms where id = app_firm() for share`);
  const [fa] = await q.query(`select revoked_at, enabled from firm_agents where agent_key = $1 for share`, [candidate.agent_key]);
  if (candidate.matter_id) await q.query(`select id from matters where id=$1 for no key update`, [candidate.matter_id]);
  const [p] = await q.query(`select * from agent_proposals where id = $1 for update`, [proposalId]);
  if (!p) throw new Forbidden('Proposal not available.');
  if (!p.reviewer_roles.some((r: string) => a.roles.includes(r as any))) throw new Forbidden('This proposal is reviewed by another role.');
  if (p.status !== 'proposed') throw new Conflict(`Proposal is ${p.status}.`);
  if (expectedHash !== p.proposal_hash) throw new Stale('The proposal changed since you reviewed it.');
  if (decision === 'reject') {
    await q.query(`update agent_proposals set status = 'rejected', decided_by = $2, decided_hash = $3, decided_at = now(), status_reason = $4 where id = $1`, [proposalId, a.id, p.proposal_hash, note.slice(0, 300) || null]);
    await audit(q, a, 'agent.proposal_rejected', 'agent_proposal', proposalId, p.matter_id, { agent: p.agent_key, kind: p.kind });
    return { receipt: { rejected: true } };
  }
  if (f.agents_paused_at) throw new Conflict('Agents are paused for this firm. Resume them, or do the work manually.');
  const invalidate = async (why: string) => {
    await q.query(`update agent_proposals set status = 'invalidated', status_reason = $2 where id = $1`, [proposalId, why]);
    await audit(q, a, 'agent.proposal_invalidated', 'agent_proposal', proposalId, p.matter_id, { agent: p.agent_key, reason: why });
    throw new Stale(`This proposal is out of date: ${why}.`);
  };
  if (!fa || fa.revoked_at || !fa.enabled) await invalidate('the agent was revoked');
  const issue = await proposalIssue(q, p, true);
  if (issue) await invalidate(issue);
  if (!EXECUTABLE.includes(p.kind) && !['conflict_summary', 'document_summary', 'compliance_flag', 'insight', 'mapping_suggestion', 'onboarding_checklist'].includes(p.kind)) throw new Invalid('Unknown proposal kind.');
  await q.query(`update agent_proposals set status = 'approved', decided_by = $2, decided_hash = $3, decided_at = now() where id = $1`, [proposalId, a.id, p.proposal_hash]);
  const x = p.payload;
  let receipt: any = { acknowledged: true }, message: Message | null = null;
  switch (p.kind) {
    case 'route_inquiry': await W.routeInquiry(q, a, p.matter_id, x.responsible, x.reviewing); receipt = { routed: x.responsible, reviewing: x.reviewing }; break;
    case 'draft_engagement': await W.reviseEngagement(q, blobs, a, p.matter_id, x.text, 'Drafted by Engagement agent (mock model); reviewed and saved by staff'); receipt = { engagement_revision: true }; break;
    case 'create_tasks': {
      const [m]=await q.query(`select t.definition from matters m left join workflow_templates t on t.id=m.workflow_template_id where m.id=$1`,[p.matter_id]);
      const active=m?.definition?.stages?.find((s:any)=>s.stage==='active');
      if(m?.definition?.practice||active?.tasks?.length||active?.documents?.length) await invalidate('the bound workflow already initializes its configured tasks');
      if(!Array.isArray(x.titles)||x.titles.length>20||x.titles.some((t:unknown)=>typeof t!=='string'||!t.trim()||t.length>200)) throw new Invalid('Invalid checklist task titles.');
      const ids = [],existing=[]; for (const title of x.titles) {
        const [prior]=await q.query(`select id from tasks where matter_id=$1 and title=$2 limit 1`,[p.matter_id,title]);
        if(prior)existing.push(prior.id);else ids.push(await W.createTask(q, a, p.matter_id, title, null, null, false));
      } receipt = { tasks: ids,existing }; break;
    }
    case 'candidate_deadline': receipt = { deadline: await O.proposeDeadline(q, a, p.matter_id, { title: x.title, dueOn: x.dueOn, documentId: x.documentId, revision: x.revision, location: x.location, excerpt: x.excerpt }), status: 'candidate' }; break;
    case 'draft_invoice': receipt = { invoice: (await B.draftInvoice(q, a, p.matter_id, { type: 'hourly' })).id, status: 'draft' }; break;
    case 'earned_fee_transfer': {
      const t = await T.propose(q, { agent: p.agent_key, acceptedBy: a }, { bankAccountId: x.bankAccountId, kind: 'earned_fee_transfer', matterId: p.matter_id, amountCents: x.amountCents, effectiveOn: new Date().toISOString().slice(0, 10),
        memo: `Earned fee for invoice (proposed by Trust agent, accepted by staff)`, invoiceId: x.invoiceId, idempotencyKey: `agent:${proposalId}` });
      receipt = { trust_transaction: t.id, status: 'proposed', note: 'needs independent trust approval and posting' }; break;
    }
    case 'reply_draft': message = await P.messageClient(q, a, p.matter_id, x.accountId, x.text); receipt = { message_sent: true }; break;
  }
  receipt = { ...receipt, by: a.id, at: new Date().toISOString(), agent: p.agent_key, proposal_hash: p.proposal_hash, note: note.slice(0, 300) || undefined };
  await q.query(`update agent_proposals set status = 'executed', receipt = $2 where id = $1`, [proposalId, JSON.stringify(receipt)]);
  await audit(q, a, 'agent.proposal_executed', 'agent_proposal', proposalId, p.matter_id, { agent: p.agent_key, kind: p.kind, receipt }, p.agent_key);
  return { receipt, message };
}

// ---------- controls ----------
export async function setPaused(q: Q, a: Actor, paused: boolean) {
  if (!has(a, 'owner')) throw new Forbidden('Owners pause and resume agents.');
  await q.query(`update firms set agents_paused_at = $1, agents_paused_by = $2 where id = app_firm()`, [paused ? new Date().toISOString() : null, paused ? a.id : null]);
  await audit(q, a, paused ? 'agents.paused' : 'agents.resumed', 'firm', a.firmId, null, {});
}
export async function revokeAgent(q: Q, a: Actor, key: string, revoke: boolean) {
  if (!has(a, 'owner')) throw new Forbidden('Owners revoke and restore agents.');
  if (!agentByKey(key)) throw new Invalid('Unknown agent.');
  await q.query(`insert into firm_agents(firm_id, agent_key) values (app_firm(), $1) on conflict do nothing`, [key]);
  await q.query(`update firm_agents set revoked_at = $2, revoked_by = $3 where firm_id = app_firm() and agent_key = $1`, [key, revoke ? new Date().toISOString() : null, revoke ? a.id : null]);
  if (revoke) {
    await q.query(`update jobs set status = 'cancelled', last_error = 'agent revoked', locked_until = null where agent_key = $1 and status in ('queued','running')`, [key]);
    await q.query(`update agent_proposals set status = 'invalidated', status_reason = 'agent revoked' where agent_key = $1 and status = 'proposed'`, [key]);
  }
  await audit(q, a, revoke ? 'agent.revoked' : 'agent.restored', 'agent', key, null, {});
}
export async function requeue(q: Q, a: Actor, jobId: string) {
  if (!has(a, 'owner', 'manager')) throw new Forbidden('Owners and managers retry dead-lettered work.');
  const r = await q.query(`update jobs set status = 'queued', attempts = 0, dead_reason = null, run_after = now(), last_error = null where id = $1 and status = 'dead' returning id`, [jobId]);
  if (!r.length) throw new Conflict('Only dead-lettered jobs are retried.');
}
export async function overview(q: Q) {
  return {
    agents: await q.query(`select a.key, a.name, a.purpose, a.version, a.tools, a.triggers, fa.revoked_at, coalesce(fa.enabled, true) enabled, coalesce(fa.monthly_budget_micros, 5000000) budget,
        (select coalesce(sum(cost_micros), 0)::bigint from agent_runs r where r.agent_key = a.key and r.started_at >= date_trunc('month', now())) spent,
        (select bool_and(passed) from (select distinct on (case_key) passed from agent_evals e where e.agent_key = a.key and e.version = a.version order by case_key, run_at desc) x) eval_ok
      from agents a left join firm_agents fa on fa.agent_key = a.key and fa.firm_id = app_firm() order by a.key`),
    dead: await q.query(`select id, agent_key, dead_reason, last_error, attempts, updated_at from jobs where kind = 'agent' and status = 'dead' order by updated_at desc limit 20`),
    runs: await q.query(`select agent_key, outcome, attempt, cost_micros, error, started_at from agent_runs order by started_at desc limit 20`),
    recent: await q.query(`select p.agent_key, p.kind, p.status, p.status_reason, p.receipt, m.number matter from agent_proposals p left join matters m on m.id = p.matter_id where p.status <> 'proposed' order by p.decided_at desc nulls last, p.created_at desc limit 20`),
  };
}
