-- Fido core schema (PRD v0.1). Synthetic data only.
-- Tenant isolation and the restricted-matter wall are enforced by RLS for role fido_app.
-- Every app transaction runs SET LOCAL ROLE fido_app with app.firm_id / app.person_id /
-- app.system / app.worker set by src/db/client.ts. Privileged (owner) connections are used
-- only for migrations, seeding and the demo sign-in directory.

-- fido_app is the RLS-bound role every app transaction runs as. If the migrating owner may not
-- create roles (common on managed Postgres), an administrator runs, once:
--   create role fido_app nologin;  grant fido_app to <owner role>;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'fido_app') then
    begin
      create role fido_app nologin;
    exception when duplicate_object or unique_violation then
      null; -- created concurrently by another database's migration on the same cluster
    when insufficient_privilege then
      raise exception 'role fido_app is missing. As an administrator run: create role fido_app nologin; grant fido_app to %;', current_user;
    end;
  end if;
  -- the migrating (owner) role must be able to SET ROLE fido_app; superusers already can
  if not pg_has_role(current_user, 'fido_app', 'MEMBER') then
    begin
      execute format('grant fido_app to %I', current_user);
    exception when insufficient_privilege then
      raise exception 'As an administrator run: grant fido_app to %;', current_user;
    end;
  end if;
end $$;

create table firms (
  id uuid primary key,
  name text not null,
  environment text not null default 'demo' check (environment in ('demo','production')),
  timezone text not null default 'America/New_York',
  agents_paused_at timestamptz,
  agents_paused_by uuid,
  created_at timestamptz not null default now()
);

-- Identity, membership, practice group, role, assignment and profile are separate records (PRD §2).
create table persons (
  id uuid primary key,
  display_name text not null,
  email text not null unique,
  created_at timestamptz not null default now()
);

create table memberships (
  firm_id uuid not null references firms(id),
  person_id uuid not null references persons(id),
  status text not null default 'active' check (status in ('invited','active','deactivated')),
  changed_at timestamptz not null default now(),
  primary key (firm_id, person_id)
);

create table practice_groups (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  name text not null
);
create table practice_group_members (
  firm_id uuid not null references firms(id),
  group_id uuid not null references practice_groups(id),
  person_id uuid not null references persons(id),
  primary key (group_id, person_id)
);

create table role_grants (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  person_id uuid not null references persons(id),
  role text not null check (role in ('owner','manager','lawyer','intake','paralegal','finance')),
  granted_by uuid,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index role_grants_active on role_grants(firm_id, person_id, role) where revoked_at is null;

-- Preferences never change permissions, approval authority or urgent alerts.
create table profiles (
  firm_id uuid not null references firms(id),
  person_id uuid not null references persons(id),
  title text,
  bar_number text,
  jurisdictions text[] not null default '{}',
  timezone text,
  language text not null default 'en',
  routine_notifications text not null default 'digest' check (routine_notifications in ('digest','instant','minimal')),
  primary key (firm_id, person_id)
);

create table practice_templates (
  firm_id uuid not null references firms(id),
  key text not null,
  version int not null,
  name text not null,
  status text not null check (status in ('pilot','illustrative','roadmap')),
  definition jsonb not null,
  primary key (firm_id, key, version)
);

create table clients (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  name text not null,
  email text,
  created_at timestamptz not null default now()
);

-- Workflow stage is separate from billing state and holds (PRD §3).
create table matters (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  number text not null,
  client_id uuid not null references clients(id),
  title text not null,
  template_key text not null,
  template_version int not null,
  fee_type text not null default 'flat' check (fee_type in ('flat')),
  parties text[] not null default '{}',
  adverse_parties text[] not null default '{}',
  stage text not null default 'inquiry' check (stage in
    ('inquiry','triage','conflict_review','engagement','opening','active','closing','closed','reopened','retention','declined')),
  billing_state text not null default 'none' check (billing_state in
    ('none','invoiced','payment_pending_verification','paid','paid_simulated','refunded','disputed')),
  hold text,
  restricted boolean not null default false,
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  closed_at timestamptz,
  unique (firm_id, number)
);

create table matter_assignments (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  person_id uuid not null references persons(id),
  kind text not null check (kind in ('responsible','reviewing','assigned','backup','intake','team')),
  assigned_by uuid,
  assigned_at timestamptz not null default now(),
  ended_at timestamptz,
  ended_reason text
);
create unique index one_responsible on matter_assignments(matter_id) where kind = 'responsible' and ended_at is null;

create table matter_grants (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  person_id uuid not null references persons(id),
  granted_by uuid not null,
  reason text not null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid
);

create table tasks (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  title text not null,
  assignee_id uuid references persons(id),
  due_on date,
  status text not null default 'open' check (status in ('open','done','cancelled')),
  is_next boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index one_next_task on tasks(matter_id) where is_next and status = 'open';

create table intake_requests (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  request_key text not null,
  payload jsonb not null,
  matter_id uuid references matters(id),
  created_at timestamptz not null default now(),
  unique (firm_id, request_key)
);

create table conflict_checks (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  party_list text[] not null,
  hits jsonb not null,
  status text not null check (status in ('pending_decision','cleared','declined','invalidated')),
  decided_by uuid,
  decided_at timestamptz,
  invalidated_reason text,
  created_at timestamptz not null default now()
);

create table documents (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  kind text not null,
  title text not null,
  current_revision int not null default 0,
  created_at timestamptz not null default now()
);

-- Content lives in private encrypted storage; rows hold the key and digest only.
create table document_revisions (
  firm_id uuid not null references firms(id),
  document_id uuid not null references documents(id),
  revision int not null,
  storage_key text not null,
  sha256 text not null,
  size_bytes int not null,
  content_type text not null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (document_id, revision)
);

-- Candidate deadlines stay candidate until a lawyer verifies (R15–R17, R40).
create table deadlines (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  title text not null,
  due_on date not null,
  timezone text not null,
  status text not null check (status in ('candidate','verified','rejected','invalidated','done')),
  source text not null check (source in ('agent','manual')),
  source_document_id uuid references documents(id),
  source_revision int,
  source_location text,
  evidence_excerpt text,
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

-- Agents propose; commands execute. An action is one exact proposed effect (R48–R51).
create table actions (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  kind text not null,
  payload jsonb not null,
  action_hash text not null,
  evidence jsonb not null default '[]',
  evidence_hash text not null,
  trig text not null,
  rule_version text not null,
  submitted_by uuid,
  proposed_by_agent text,
  rationale text,
  status text not null check (status in ('proposed','approved','rejected','returned','invalidated','executing','executed','failed','blocked')),
  status_reason text,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table approvals (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  action_id uuid not null references actions(id),
  approver_id uuid not null references persons(id),
  decision text not null check (decision in ('approve','reject','return')),
  action_hash text not null,
  evidence_hash text not null,
  evidence jsonb not null,
  note text,
  created_at timestamptz not null default now(),
  superseded_at timestamptz,
  superseded_reason text
);

-- Flat-fee billing in the operating account only.
create table invoices (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  number text not null,
  amount_cents bigint not null check (amount_cents > 0),
  currency text not null default 'USD',
  description text not null,
  status text not null check (status in ('draft','sent','paid','paid_simulated','void','refunded','disputed')),
  created_at timestamptz not null default now(),
  unique (firm_id, number)
);

create table payments (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  invoice_id uuid not null references invoices(id),
  provider text not null,
  mode text not null check (mode in ('mock','live')),
  external_ref text not null,
  amount_cents bigint not null,
  currency text not null,
  status text not null check (status in ('reported','verified','simulated','rejected')),
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider, external_ref)
);

-- Trust balances are held by a firm-approved external authority in the pilot (R25–R26).
-- Fido stores read-only snapshots, never mixed with operating records.
create table trust_snapshots (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  authority text not null,
  balance_cents bigint not null,
  currency text not null default 'USD',
  as_of timestamptz not null,
  mode text not null check (mode in ('mock','live'))
);

create table notifications (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  recipient_id uuid not null references persons(id),
  matter_id uuid references matters(id),
  urgent boolean not null default false,
  body text not null,
  status text not null default 'pending' check (status in ('pending','delivered','suppressed')),
  status_reason text,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);

-- Durable worker queue.
create table jobs (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  kind text not null,
  payload jsonb not null,
  idempotency_key text not null,
  acting_person uuid,
  status text not null default 'queued' check (status in ('queued','running','succeeded','uncertain','dead','cancelled')),
  attempts int not null default 0,
  max_attempts int not null default 5,
  run_after timestamptz not null default now(),
  locked_until timestamptz,
  last_error text,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (firm_id, idempotency_key)
);
create index jobs_claim on jobs(status, run_after);

create table command_log (
  firm_id uuid not null references firms(id),
  idempotency_key text not null,
  command text not null,
  person_id uuid,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (firm_id, idempotency_key)
);

-- Every provider call, by mode. A mock result, redirect or UI state is never confirmation.
create table provider_calls (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  provider text not null,
  mode text not null check (mode in ('mock','live')),
  operation text not null,
  idempotency_key text not null,
  request jsonb not null,
  response jsonb,
  outcome text not null check (outcome in ('ok','error','uncertain')),
  created_at timestamptz not null default now()
);

-- Simulated external system state for mock providers (lets reconciliation look up by key).
create table mock_provider_state (
  provider text not null,
  idempotency_key text not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  primary key (provider, idempotency_key)
);

create table audit_events (
  id bigserial primary key,
  firm_id uuid not null references firms(id),
  actor_person uuid,
  actor_agent text,
  action text not null,
  subject_type text not null,
  subject_id text not null,
  matter_id uuid,
  data jsonb not null default '{}',
  at timestamptz not null default now()
);
create index audit_matter on audit_events(matter_id, at);

create or replace function audit_append_only() returns trigger language plpgsql as $$
begin raise exception 'audit_events is append-only'; end $$;
create trigger audit_no_update before update or delete on audit_events for each row execute function audit_append_only();

-- ---------- RLS ----------
create or replace function app_firm() returns uuid language sql stable as
  $$ select nullif(current_setting('app.firm_id', true), '')::uuid $$;
create or replace function app_person() returns uuid language sql stable as
  $$ select nullif(current_setting('app.person_id', true), '')::uuid $$;
create or replace function app_system() returns boolean language sql stable as
  $$ select coalesce(current_setting('app.system', true), '') = 'on' $$;
create or replace function app_worker() returns boolean language sql stable as
  $$ select coalesce(current_setting('app.worker', true), '') = 'on' $$;

-- Single source of truth for matter visibility (ethical wall).
-- Restricted matters: only current assignees and explicit grantees, whatever their firm role.
-- Other matters: also owner and manager of the same firm.
create or replace function can_see_matter(m uuid, p uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from matters mt
    join memberships ms on ms.firm_id = mt.firm_id and ms.person_id = coalesce(p, app_person()) and ms.status = 'active'
    where mt.id = m and mt.firm_id = app_firm() and (
      exists (select 1 from matter_assignments a where a.matter_id = mt.id and a.person_id = ms.person_id and a.ended_at is null)
      or exists (select 1 from matter_grants g where g.matter_id = mt.id and g.person_id = ms.person_id and g.revoked_at is null)
      or (not mt.restricted and exists (
            select 1 from role_grants r where r.firm_id = mt.firm_id and r.person_id = ms.person_id
              and r.revoked_at is null and r.role in ('owner','manager')))
    ))
$$;

-- Billing access (narrower): the matter header, invoices, payments and trust snapshots.
-- Finance gets it on non-restricted matters; anyone with full access has it too.
create or replace function can_bill_matter(m uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select can_see_matter(m) or exists (
    select 1 from matters mt
    join memberships ms on ms.firm_id = mt.firm_id and ms.person_id = app_person() and ms.status = 'active'
    join role_grants r on r.firm_id = mt.firm_id and r.person_id = ms.person_id and r.revoked_at is null and r.role = 'finance'
    where mt.id = m and mt.firm_id = app_firm() and not mt.restricted)
$$;

-- Authorized firm report for owner/manager: how many restricted matters exist that the caller
-- cannot open. Returns a count only, never identifiers or detail. Role is checked in the app.
create or replace function restricted_hidden_count() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from matters m where m.firm_id = app_firm() and m.restricted and not can_see_matter(m.id)
$$;

do $$
declare t text;
begin
  foreach t in array array['memberships','practice_groups','practice_group_members','role_grants','profiles',
                           'practice_templates','clients','command_log','provider_calls'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I using (firm_id = app_firm()) with check (firm_id = app_firm())', t);
  end loop;
  -- matter-scoped: tenant always; the wall unless a system context inside the same firm
  foreach t in array array['matter_assignments','matter_grants','conflict_checks','documents',
                           'deadlines','actions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy wall on %I using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm())', t);
  end loop;
end $$;

alter table firms enable row level security;
create policy tenant on firms using (id = app_firm() or app_worker());
alter table matters enable row level security;
create policy wall on matters using (firm_id = app_firm() and (app_system() or can_bill_matter(id))) with check (firm_id = app_firm());
alter table invoices enable row level security;
create policy billing on invoices using (firm_id = app_firm() and (app_system() or can_bill_matter(matter_id))) with check (firm_id = app_firm());
alter table trust_snapshots enable row level security;
create policy billing on trust_snapshots using (firm_id = app_firm() and (app_system() or can_bill_matter(matter_id))) with check (firm_id = app_firm());
-- tasks: full matter access, or the task is assigned to the caller
alter table tasks enable row level security;
create policy wall on tasks using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id) or assignee_id = app_person())) with check (firm_id = app_firm());
alter table document_revisions enable row level security;
create policy wall on document_revisions using (firm_id = app_firm() and exists (select 1 from documents d where d.id = document_id)) with check (firm_id = app_firm());
alter table approvals enable row level security;
create policy wall on approvals using (firm_id = app_firm() and exists (select 1 from actions a where a.id = action_id)) with check (firm_id = app_firm());
alter table payments enable row level security;
create policy wall on payments using (firm_id = app_firm() and exists (select 1 from invoices i where i.id = invoice_id)) with check (firm_id = app_firm());
-- rows that may point at a matter: the wall applies when they do
alter table audit_events enable row level security;
create policy wall on audit_events using (firm_id = app_firm() and (matter_id is null or app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
alter table intake_requests enable row level security;
create policy wall on intake_requests using (firm_id = app_firm() and (matter_id is null or app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
-- notifications: only the recipient (or a system context) reads them
alter table notifications enable row level security;
create policy recipient on notifications using (firm_id = app_firm() and (app_system() or recipient_id = app_person())) with check (firm_id = app_firm());
alter table jobs enable row level security;
create policy tenant on jobs using (firm_id = app_firm() or app_worker()) with check (firm_id = app_firm() or app_worker());
alter table persons enable row level security;
create policy shared_firm on persons using (app_worker() or exists (
  select 1 from memberships m where m.person_id = persons.id and m.firm_id = app_firm()));
-- mock_provider_state simulates an external system and is not tenant data: no app grants.

grant usage on schema public to fido_app;
grant select, insert, update on all tables in schema public to fido_app;
revoke all on mock_provider_state from fido_app;
grant usage, select on all sequences in schema public to fido_app;
revoke update, delete on audit_events from fido_app;
