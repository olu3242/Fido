-- 012 (additive): migration operations (B09). Quarantine of unresolved rows, dedup against
-- existing clients by email, incremental updates of previously imported records with
-- conflict detection, and rollback that reverses updates as well as creations. Trust
-- balances stay report-only; trust authority never changes through migration.

alter table migration_projects add column quarantine boolean not null default false;
grant update (quarantine) on migration_projects to fido_app;

-- The source data last imported for each linked record: incremental runs compare against it.
alter table migration_links add column source_data jsonb;
grant update (source_data) on migration_links to fido_app;

-- Rows that could not be imported. They are kept, visible, and must be resolved before cutover.
create table migration_quarantine (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references firms(id),
  project_id uuid not null references migration_projects(id),
  entity text not null check (entity in ('client','matter','trust_balance')),
  source_id text not null,
  row_no int not null,
  errors text[] not null,
  data jsonb not null,
  status text not null default 'open' check (status in ('open','resolved','discarded')),
  resolution text,
  resolved_by uuid references persons(id),
  resolved_at timestamptz,
  resolved_by_project uuid references migration_projects(id),
  unique (project_id, entity, source_id),
  check ((status = 'open') = (resolved_at is null)),
  check (status <> 'discarded' or length(coalesce(resolution, '')) >= 5)
);

-- Field-level changes an incremental import made to existing records, for reconciliation and rollback.
create table migration_changes (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references firms(id),
  project_id uuid not null references migration_projects(id),
  entity text not null check (entity in ('client','matter')),
  source_id text not null,
  target_id uuid not null,
  before jsonb not null,
  after jsonb not null,
  link_before jsonb,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['migration_quarantine','migration_changes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy admin on %I using (firm_id = app_firm() and (app_system() or firm_admin())) with check (firm_id = app_firm() and (app_system() or firm_admin()))', t);
  end loop;
end $$;
grant select, insert on migration_quarantine, migration_changes to fido_app;
grant update (status, resolution, resolved_by, resolved_at, resolved_by_project) on migration_quarantine to fido_app;

alter table migration_runs drop constraint migration_runs_kind_check;
alter table migration_runs add constraint migration_runs_kind_check check (kind in ('dry_run','import','reconcile','rollback','cutover','quarantine'));

-- Rollback, extended: also restores fields that the project updated (only if unchanged since),
-- removes links it added to existing clients (dedup), and withdraws its quarantine rows.
create or replace function migration_rollback(p_project uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p migration_projects; busy int; n_m int; n_c int; n_u int := 0; ch record; cur jsonb;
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
  if exists (select 1 from migration_changes c join migration_projects o on o.id = c.project_id
      where c.project_id <> p.id and o.status <> 'rolled_back'
        and (c.target_id in (select id from matters where imported_by_project = p.id) or c.target_id in (select id from clients where imported_by_project = p.id))) then
    raise exception 'migration: a later import updated records from this project; roll that one back first';
  end if;
  -- Updated fields are restored only where they still hold what the import wrote.
  for ch in select * from migration_changes where project_id = p.id order by created_at desc loop
    if ch.entity = 'client' then select jsonb_build_object('name', name, 'email', email) into cur from clients where id = ch.target_id;
    else select jsonb_build_object('title', title) into cur from matters where id = ch.target_id; end if;
    if cur is distinct from ch.after then raise exception 'migration: a record updated by this import changed since; rollback refused'; end if;
  end loop;
  for ch in select * from migration_changes where project_id = p.id order by created_at desc loop
    if ch.entity = 'client' then update clients set name = ch.before->>'name', email = ch.before->>'email' where id = ch.target_id;
    else update matters set title = ch.before->>'title' where id = ch.target_id; end if;
    update migration_links set source_data = ch.link_before
      where firm_id = ch.firm_id and source = p.source and entity = ch.entity and source_id = ch.source_id;
    n_u := n_u + 1;
  end loop;
  delete from tasks t using matters m where t.matter_id = m.id and m.imported_by_project = p.id;
  delete from matters where imported_by_project = p.id;
  get diagnostics n_m = row_count;
  delete from clients c where c.imported_by_project = p.id and not exists (select 1 from matters m where m.client_id = c.id);
  get diagnostics n_c = row_count;
  delete from migration_links where project_id = p.id;
  update migration_quarantine set status = 'discarded', resolution = 'project rolled back', resolved_at = now(), resolved_by = app_person()
    where project_id = p.id and status = 'open';
  update migration_quarantine set status = 'open', resolution = null, resolved_at = null, resolved_by = null, resolved_by_project = null
    where resolved_by_project = p.id;
  update migration_projects set status = 'rolled_back' where id = p.id;
  return jsonb_build_object('matters_removed', n_m, 'clients_removed', n_c, 'updates_reverted', n_u);
end $$;
revoke all on function migration_rollback(uuid) from public;
grant execute on function migration_rollback(uuid) to fido_app;
