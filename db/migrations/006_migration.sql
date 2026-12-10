-- 006 (additive): Fido Migrate foundation (MIG). Source files are staged as data, validated,
-- dry-run without touching live tables, approved against the exact staged plan by a
-- different owner, imported idempotently (one link per source record), reconciled, and
-- rolled back while nothing has happened on the imported records. Trust balances from a
-- source system are staged and reported only: a migration never posts to the native ledger
-- and never changes trust authority.

create table migration_projects (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  name text not null check (length(name) between 2 and 120),
  source text not null check (source in ('clio_csv','universal_csv')),
  status text not null default 'draft' check (status in ('draft','staged','dry_run_ok','approved','imported','rolled_back','cut_over')),
  plan_hash text,
  approved_hash text,
  approved_by uuid references persons(id),
  approved_at timestamptz,
  created_by uuid not null references persons(id),
  created_at timestamptz not null default now(),
  cut_over_by uuid references persons(id),
  cut_over_at timestamptz
);

create table migration_rows (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  project_id uuid not null references migration_projects(id),
  entity text not null check (entity in ('client','matter','trust_balance')),
  row_no int not null,
  source_id text not null,
  data jsonb not null,
  errors text[] not null default '{}',
  unique (project_id, entity, source_id)
);

-- One live record per source record, per firm and source system: re-imports are no-ops.
create table migration_links (
  firm_id uuid not null references firms(id),
  source text not null,
  entity text not null check (entity in ('client','matter')),
  source_id text not null,
  target_id uuid not null,
  project_id uuid not null references migration_projects(id),
  created_at timestamptz not null default now(),
  primary key (firm_id, source, entity, source_id)
);

create table migration_runs (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  project_id uuid not null references migration_projects(id),
  kind text not null check (kind in ('dry_run','import','reconcile','rollback','cutover')),
  plan_hash text,
  result jsonb not null,
  run_by uuid not null references persons(id),
  run_at timestamptz not null default now()
);

alter table matters add column imported_by_project uuid references migration_projects(id);
alter table matters add column source_ref text;
alter table clients add column imported_by_project uuid references migration_projects(id);

-- Only firm owners and practice managers see migration data (it holds client information).
create or replace function firm_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from role_grants r join memberships m on m.person_id = r.person_id and m.firm_id = r.firm_id and m.status = 'active'
    where r.firm_id = app_firm() and r.person_id = app_person() and r.revoked_at is null and r.role in ('owner','manager'))
$$;
do $$
declare t text;
begin
  foreach t in array array['migration_projects','migration_rows','migration_links','migration_runs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy admin on %I using (firm_id = app_firm() and (app_system() or firm_admin())) with check (firm_id = app_firm() and (app_system() or firm_admin()))', t);
  end loop;
end $$;
grant select, insert on migration_projects, migration_rows, migration_links, migration_runs to fido_app;
grant update (status, plan_hash, approved_hash, approved_by, approved_at, cut_over_by, cut_over_at) on migration_projects to fido_app;
grant delete, update (errors) on migration_rows to fido_app;

-- Approval: an owner who did not create the project, in their own name, binding the staged plan hash.
create or replace function migration_project_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.approved_by is distinct from old.approved_by or new.approved_hash is distinct from old.approved_hash then
    if new.approved_by is not null and (new.approved_by is distinct from app_person() or new.approved_by = old.created_by
        or not exists (select 1 from role_grants r where r.person_id = new.approved_by and r.firm_id = new.firm_id and r.role = 'owner' and r.revoked_at is null)) then
      raise exception 'migration: approval is by a firm owner other than the project creator, in their own name';
    end if;
  end if;
  if old.status = 'cut_over' then raise exception 'migration: project is cut over'; end if;
  if old.status = 'rolled_back' and new.status <> 'rolled_back' then raise exception 'migration: project was rolled back'; end if;
  return new;
end $$;
create trigger migration_project_guard before update on migration_projects for each row execute function migration_project_guard();

-- Rollback: removes what this project created, only if nothing has happened on it since.
create or replace function migration_rollback(p_project uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p migration_projects; busy int; n_m int; n_c int;
begin
  if not firm_admin() then raise exception 'migration: owner or manager required'; end if;
  select * into p from migration_projects where id = p_project and firm_id = app_firm() for update;
  if not found then raise exception 'migration: project not found'; end if;
  if p.status <> 'imported' then raise exception 'migration: only an imported, not cut-over project rolls back (status %)', p.status; end if;
  select count(*) into busy from matters m where m.imported_by_project = p.id and (
       m.stage not in ('active','closed') or m.restricted
    or exists (select 1 from documents d where d.matter_id = m.id)
    or exists (select 1 from actions a where a.matter_id = m.id)
    or exists (select 1 from invoices i where i.matter_id = m.id)
    or exists (select 1 from trust_journal_lines l where l.matter_id = m.id)
    or exists (select 1 from trust_transactions t where t.matter_id = m.id)
    or exists (select 1 from matter_assignments a where a.matter_id = m.id)
    or exists (select 1 from tasks t where t.matter_id = m.id and (t.status <> 'open' or t.title not like 'Imported:%')));
  if busy > 0 then raise exception 'migration: % imported matter(s) have activity since import; rollback refused', busy; end if;
  delete from tasks t using matters m where t.matter_id = m.id and m.imported_by_project = p.id;
  delete from matters where imported_by_project = p.id;
  get diagnostics n_m = row_count;
  delete from clients c where c.imported_by_project = p.id and not exists (select 1 from matters m where m.client_id = c.id);
  get diagnostics n_c = row_count;
  delete from migration_links where project_id = p.id;
  update migration_projects set status = 'rolled_back' where id = p.id;
  return jsonb_build_object('matters_removed', n_m, 'clients_removed', n_c);
end $$;
revoke all on function migration_rollback(uuid) from public;
grant execute on function migration_rollback(uuid) to fido_app;
