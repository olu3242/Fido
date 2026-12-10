-- 010 (additive): agentic runtime (B07). Agents propose; deterministic commands execute after a
-- human approves the exact proposal. Events come from a transactional outbox fed by the audit log
-- (same transaction as the change). Jobs are leased, retried with backoff, dead-lettered, and
-- every proposal is idempotent per job so retries never duplicate effects.

-- Agent registry (platform-wide definitions; tenants enable, revoke and budget them).
create table agents (
  key text primary key,
  name text not null,
  purpose text not null,
  tools text[] not null,
  triggers text[] not null,
  proposal_kinds text[] not null,
  version text not null
);
create table firm_agents (
  firm_id uuid not null references firms(id),
  agent_key text not null references agents(key),
  enabled boolean not null default true,
  revoked_at timestamptz,
  revoked_by uuid,
  monthly_budget_micros bigint not null default 5000000 check (monthly_budget_micros >= 0),
  primary key (firm_id, agent_key)
);
create table agent_evals (
  id uuid primary key,
  agent_key text not null references agents(key),
  version text not null,
  case_key text not null,
  passed boolean not null,
  detail jsonb not null default '{}',
  run_at timestamptz not null default now()
);

-- Transactional outbox: every audited change becomes an event in the same transaction.
create table outbox (
  id bigserial primary key,
  firm_id uuid not null references firms(id),
  topic text not null,
  matter_id uuid,
  subject_id text not null,
  data jsonb not null default '{}',
  actor_agent text,
  created_at timestamptz not null default now(),
  dispatched_at timestamptz
);
create index outbox_pending on outbox(id) where dispatched_at is null;
create or replace function audit_to_outbox() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into outbox(firm_id, topic, matter_id, subject_id, data, actor_agent) values (new.firm_id, new.action, new.matter_id, new.subject_id, new.data, new.actor_agent);
  return new;
end $$;
create trigger audit_outbox after insert on audit_events for each row execute function audit_to_outbox();

alter table jobs add column agent_key text references agents(key);
alter table jobs add column matter_id uuid;
alter table jobs add column outbox_id bigint;
alter table jobs add column lease_owner text;
alter table jobs add column checkpoint jsonb not null default '{}';
alter table jobs add column dead_reason text;

create table agent_runs (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  job_id uuid not null references jobs(id),
  agent_key text not null,
  attempt int not null,
  worker text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  outcome text check (outcome in ('ok','error','timeout','refused','budget')),
  model text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_micros bigint not null default 0,
  error text
);
create table agent_tool_calls (
  id bigserial primary key,
  firm_id uuid not null references firms(id),
  run_id uuid not null references agent_runs(id),
  agent_key text not null,
  tool text not null,
  allowed boolean not null,
  at timestamptz not null default now()
);
create table agent_proposals (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  agent_key text not null references agents(key),
  agent_version text not null,
  job_id uuid references jobs(id),
  matter_id uuid references matters(id),
  kind text not null,
  payload jsonb not null,
  evidence jsonb not null default '[]',
  proposal_hash text not null,
  rationale text not null,
  flags text[] not null default '{}',
  reviewer_roles text[] not null,
  status text not null default 'proposed' check (status in ('proposed','approved','rejected','invalidated','executed','failed')),
  status_reason text,
  idempotency_key text not null,
  decided_by uuid,
  decided_hash text,
  decided_at timestamptz,
  receipt jsonb,
  created_at timestamptz not null default now(),
  unique (firm_id, idempotency_key)
);
create table worker_heartbeats (
  worker text primary key,
  beat_at timestamptz not null default now(),
  detail jsonb not null default '{}'
);

-- RLS: tenants see their own agents, runs and proposals; matter-bound proposals follow the wall.
do $$
declare t text;
begin
  foreach t in array array['firm_agents','outbox','agent_runs','agent_tool_calls','agent_proposals'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
create policy tenant on firm_agents using (firm_id = app_firm() or app_worker()) with check (firm_id = app_firm() or app_worker());
create policy worker on outbox using (app_worker() or (firm_id = app_firm() and app_system())) with check (firm_id = app_firm() or app_worker());
create policy tenant on agent_runs using (firm_id = app_firm() or app_worker()) with check (firm_id = app_firm() or app_worker());
create policy tenant on agent_tool_calls using (firm_id = app_firm() or app_worker()) with check (firm_id = app_firm() or app_worker());
-- Billing kinds follow billing access (finance reviews them without seeing legal content).
create policy wall on agent_proposals using (firm_id = app_firm() and (app_system() or matter_id is null or can_see_matter(matter_id)
  or (kind in ('draft_invoice','earned_fee_transfer') and can_bill_matter(matter_id)))) with check (firm_id = app_firm());
grant select on agents, agent_evals to fido_app;
grant select, insert, update on firm_agents, agent_runs, agent_proposals to fido_app;
grant select, insert on agent_tool_calls to fido_app;
grant select, update on outbox to fido_app;
grant insert on outbox to fido_app;
grant usage, select on sequence outbox_id_seq, agent_tool_calls_id_seq to fido_app;
grant select, insert, update on worker_heartbeats to fido_app;

-- Proposal integrity: once decided, the payload, evidence and hash never change; executed is final.
create or replace function proposal_guard() returns trigger language plpgsql as $$
begin
  if (new.payload, new.evidence, new.proposal_hash, new.kind, new.matter_id, new.agent_key) is distinct from (old.payload, old.evidence, old.proposal_hash, old.kind, old.matter_id, old.agent_key) then
    raise exception 'agents: proposals are immutable; a changed proposal is a new proposal';
  end if;
  if old.status in ('executed','rejected','invalidated') and new.status is distinct from old.status then
    raise exception 'agents: % proposals are final', old.status;
  end if;
  if new.status in ('approved','executed') and (new.decided_by is null or new.decided_hash is distinct from new.proposal_hash) then
    raise exception 'agents: approval must name a person and bind the exact proposal';
  end if;
  return new;
end $$;
create trigger proposal_guard before update on agent_proposals for each row execute function proposal_guard();
grant update (agents_paused_at, agents_paused_by) on firms to fido_app;
