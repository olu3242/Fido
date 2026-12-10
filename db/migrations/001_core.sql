-- Fido core schema. Synthetic data only.
-- Tenant isolation + matter wall are enforced by RLS for role fido_app.
-- The application opens every transaction with SET LOCAL ROLE fido_app and
-- app.firm_id / app.person_id / app.system / app.worker settings (src/db/client.ts).

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'fido_app') then create role fido_app nologin; end if;
end $$;

create table firms (
  id uuid primary key,
  name text not null,
  environment text not null default 'demo' check (environment in ('demo','production')),
  paused_at timestamptz,
  paused_by uuid,
  created_at timestamptz not null default now()
);

-- Identity (global), membership, role, profile, assignment are separate tables.
create table persons (
  id uuid primary key,
  display_name text not null,
  email text not null unique,
  created_at timestamptz not null default now()
);

create table memberships (
  firm_id uuid not null references firms(id),
  person_id uuid not null references persons(id),
  status text not null default 'active' check (status in ('active','revoked')),
  revoked_at timestamptz,
  primary key (firm_id, person_id)
);

create table role_grants (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  person_id uuid not null references persons(id),
  role text not null check (role in ('owner','manager','lawyer','staff','billing')),
  granted_by uuid,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index role_grants_active on role_grants(firm_id, person_id, role) where revoked_at is null;

create table profiles (
  firm_id uuid not null references firms(id),
  person_id uuid not null references persons(id),
  title text,
  bar_number text,
  jurisdictions text[] not null default '{}',
  primary key (firm_id, person_id)
);

create table clients (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  name text not null,
  email text,
  created_at timestamptz not null default now()
);

create table matters (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  client_id uuid not null references clients(id),
  title text not null,
  practice_area text,
  adverse_parties text[] not null default '{}',
  status text not null default 'intake'
    check (status in ('intake','conflicts_cleared','engagement_sent','open','closing','closed','declined')),
  restricted boolean not null default false,
  engagement_confirmation text check (engagement_confirmation in ('confirmed','simulated')),
  created_by uuid,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closeout jsonb
);

create table matter_assignments (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  person_id uuid not null references persons(id),
  kind text not null check (kind in ('responsible','team')),
  assigned_by uuid,
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index one_responsible on matter_assignments(matter_id) where kind = 'responsible' and revoked_at is null;

create table matter_grants (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  person_id uuid not null references persons(id),
  granted_by uuid not null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table intake_requests (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  request_key text not null,
  payload jsonb not null,
  matter_id uuid references matters(id),
  submitted_by uuid,
  created_at timestamptz not null default now(),
  unique (firm_id, request_key)
);

create table conflict_checks (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  hits jsonb not null,
  run_by uuid,
  cleared_by uuid,
  cleared_at timestamptz,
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

create table document_revisions (
  firm_id uuid not null references firms(id),
  document_id uuid not null references documents(id),
  revision int not null,
  storage_key text not null,
  sha256 text not null,
  size_bytes int not null,
  content_type text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (document_id, revision)
);

create table deadlines (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  title text not null,
  due_on date not null,
  status text not null check (status in ('candidate','verified','rejected','invalidated','done')),
  source text not null check (source in ('agent','manual')),
  source_document_id uuid references documents(id),
  source_revision int,
  evidence_excerpt text,
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

-- Agents propose; commands execute. An action is a proposal of one exact effect.
create table actions (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  kind text not null,
  payload jsonb not null,
  action_hash text not null,
  evidence jsonb not null default '[]',
  evidence_hash text not null,
  proposed_by_person uuid,
  proposed_by_agent text,
  rationale text,
  status text not null check (status in ('proposed','approved','rejected','invalidated','executing','executed','failed','blocked')),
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
  approver_role text not null,
  decision text not null check (decision in ('approve','reject')),
  action_hash text not null,
  evidence_hash text not null,
  created_at timestamptz not null default now(),
  superseded_at timestamptz,
  superseded_reason text
);

-- Operating and trust balances are separate accounts; an entry touches exactly one.
create table ledger_entries (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  account text not null check (account in ('operating','trust')),
  amount_cents bigint not null check (amount_cents <> 0),
  kind text not null check (kind in ('deposit','payment','transfer_in','transfer_out','refund')),
  ref text,
  confirmation text not null check (confirmation in ('confirmed','simulated')),
  created_by uuid,
  created_at timestamptz not null default now()
);

create table invoices (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  amount_cents bigint not null check (amount_cents > 0),
  description text not null,
  status text not null check (status in ('draft','sent','paid','paid_simulated','void')),
  drafted_by uuid,
  checkout_url text,
  created_at timestamptz not null default now()
);

create table payments (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  invoice_id uuid not null references invoices(id),
  provider text not null,
  mode text not null check (mode in ('mock','live')),
  external_ref text not null,
  amount_cents bigint not null,
  confirmation text not null check (confirmation in ('confirmed','simulated')),
  verified_via text not null,
  created_at timestamptz not null default now(),
  unique (provider, external_ref)
);

create table notifications (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  recipient_id uuid not null references persons(id),
  matter_id uuid references matters(id),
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

-- Command idempotency: same key returns the same result, never a second effect.
create table command_log (
  firm_id uuid not null references firms(id),
  idempotency_key text not null,
  command text not null,
  person_id uuid,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (firm_id, idempotency_key)
);

-- Ledger of every provider call, by mode. mock is never confirmation.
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
-- Restricted matters: only assignees and explicit grantees, regardless of firm role.
create or replace function can_see_matter(m uuid, p uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from matters mt
    join memberships ms on ms.firm_id = mt.firm_id and ms.person_id = coalesce(p, app_person()) and ms.status = 'active'
    where mt.id = m and mt.firm_id = app_firm() and (
      exists (select 1 from matter_assignments a where a.matter_id = mt.id and a.person_id = ms.person_id and a.revoked_at is null)
      or exists (select 1 from matter_grants g where g.matter_id = mt.id and g.person_id = ms.person_id and g.revoked_at is null)
      or (not mt.restricted and exists (
            select 1 from role_grants r where r.firm_id = mt.firm_id and r.person_id = ms.person_id
              and r.revoked_at is null and r.role in ('owner','manager','billing')))
    ))
$$;

do $$
declare t text;
begin
  foreach t in array array['memberships','role_grants','profiles','clients','intake_requests','command_log',
                           'provider_calls','audit_events','notifications'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I using (firm_id = app_firm()) with check (firm_id = app_firm())', t);
  end loop;
  -- matter-scoped tables: tenant + wall (system context inside a firm skips the wall, never the tenant)
  foreach t in array array['matter_assignments','matter_grants','conflict_checks','documents','document_revisions',
                           'deadlines','actions','approvals','ledger_entries','invoices','payments'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

alter table firms enable row level security;
create policy tenant on firms using (id = app_firm() or app_worker());
alter table matters enable row level security;
create policy wall on matters using (firm_id = app_firm() and (app_system() or can_see_matter(id))) with check (firm_id = app_firm());
create policy wall on matter_assignments using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
create policy wall on matter_grants using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
create policy wall on conflict_checks using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
create policy wall on documents using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
create policy wall on document_revisions using (firm_id = app_firm() and (app_system() or exists (select 1 from documents d where d.id = document_id))) with check (firm_id = app_firm());
create policy wall on deadlines using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
create policy wall on actions using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
create policy wall on approvals using (firm_id = app_firm() and (app_system() or exists (select 1 from actions a where a.id = action_id))) with check (firm_id = app_firm());
create policy wall on ledger_entries using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
create policy wall on invoices using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
create policy wall on payments using (firm_id = app_firm() and (app_system() or exists (select 1 from invoices i where i.id = invoice_id))) with check (firm_id = app_firm());
alter table jobs enable row level security;
create policy tenant on jobs using (firm_id = app_firm() or app_worker()) with check (firm_id = app_firm() or app_worker());
-- persons: visible if they share a firm with the current context (or worker).
alter table persons enable row level security;
create policy shared_firm on persons using (app_worker() or exists (
  select 1 from memberships m where m.person_id = persons.id and m.firm_id = app_firm()));
-- mock provider state simulates an external system; not tenant data.

grant usage on schema public to fido_app;
grant select, insert, update on all tables in schema public to fido_app;
grant delete on mock_provider_state to fido_app;
grant usage, select on all sequences in schema public to fido_app;
revoke update, delete on audit_events from fido_app;
