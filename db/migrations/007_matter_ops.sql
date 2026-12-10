-- 007 (additive): matter operations (B04). Task dependencies and recurrence, internal notes,
-- document templates and upload metadata, source-linked deadlines with reminders, legal holds,
-- retention schedule and purge. Holds and dependencies are enforced in the database.

-- ---------- tasks ----------
alter table tasks add column recurrence text check (recurrence in ('weekly','monthly','quarterly'));
alter table tasks add column recurrence_of uuid references tasks(id);
alter table tasks add column created_by uuid;
create table task_dependencies (
  firm_id uuid not null references firms(id),
  task_id uuid not null references tasks(id),
  depends_on uuid not null references tasks(id),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (task_id, depends_on),
  check (task_id <> depends_on)
);
alter table task_dependencies enable row level security;
create policy wall on task_dependencies using (firm_id = app_firm() and exists (select 1 from tasks t where t.id = task_id)) with check (firm_id = app_firm());
grant select, insert, delete on task_dependencies to fido_app;

create or replace function task_dependency_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'done' and old.status <> 'done' and exists (
      select 1 from task_dependencies d join tasks b on b.id = d.depends_on where d.task_id = new.id and b.status = 'open') then
    raise exception 'tasks: blocked by an open prerequisite task';
  end if;
  return new;
end $$;
create trigger task_dependency_guard before update of status on tasks for each row execute function task_dependency_guard();
-- No cycles: a new edge may not close a loop.
create or replace function task_cycle_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (with recursive up(id) as (select new.depends_on union select d.depends_on from task_dependencies d join up on d.task_id = up.id)
             select 1 from up where id = new.task_id) then
    raise exception 'tasks: dependency would create a cycle';
  end if;
  if (select matter_id from tasks where id = new.task_id) is distinct from (select matter_id from tasks where id = new.depends_on) then
    raise exception 'tasks: dependencies stay within one matter';
  end if;
  return new;
end $$;
create trigger task_cycle_guard before insert on task_dependencies for each row execute function task_cycle_guard();

-- ---------- internal notes (never shown to clients) ----------
create table matter_notes (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  body text not null check (length(body) between 1 and 20000),
  privileged boolean not null default true,
  created_by uuid not null references persons(id),
  created_at timestamptz not null default now()
);
alter table matter_notes enable row level security;
create policy wall on matter_notes using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
grant select, insert on matter_notes to fido_app;

-- ---------- documents ----------
alter table documents add column created_by uuid;
alter table documents add column purged_at timestamptz;
create table document_templates (
  firm_id uuid not null references firms(id),
  key text not null,
  version int not null,
  title text not null,
  kind text not null,
  body text not null,
  status text not null check (status in ('active','retired')),
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (firm_id, key, version)
);
alter table document_templates enable row level security;
create policy tenant on document_templates using (firm_id = app_firm()) with check (firm_id = app_firm());
grant select, insert on document_templates to fido_app;
grant update (status) on document_templates to fido_app;

-- ---------- deadlines ----------
alter table deadlines add column created_by uuid;
create table deadline_reminders (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  deadline_id uuid not null references deadlines(id),
  matter_id uuid not null references matters(id),
  recipient_id uuid not null references persons(id),
  remind_on date not null,
  status text not null default 'scheduled' check (status in ('scheduled','sent','cancelled')),
  sent_at timestamptz,
  unique (deadline_id, recipient_id, remind_on)
);
alter table deadline_reminders enable row level security;
create policy wall on deadline_reminders using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
grant select, insert, update on deadline_reminders to fido_app;

-- ---------- legal holds and retention ----------
create table legal_holds (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  reason text not null check (length(btrim(reason)) >= 5),
  placed_by uuid not null references persons(id),
  placed_at timestamptz not null default now(),
  released_by uuid references persons(id),
  released_at timestamptz,
  release_reason text
);
create unique index one_active_hold on legal_holds(matter_id) where released_at is null;
alter table legal_holds enable row level security;
create policy wall on legal_holds using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm());
grant select, insert on legal_holds to fido_app;
grant update (released_by, released_at, release_reason) on legal_holds to fido_app;

alter table matters add column retention_until date;
create table retention_purges (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  documents_purged int not null,
  purged_by uuid not null,
  purged_at timestamptz not null default now()
);
alter table retention_purges enable row level security;
create policy tenant on retention_purges using (firm_id = app_firm()) with check (firm_id = app_firm());
grant select on retention_purges to fido_app;

-- Purge marks a retained matter's documents purged (blobs are deleted by the caller after commit).
-- Refused under an active legal hold, before the retention date, or outside retention.
create or replace function matter_purge(p_matter uuid) returns setof text
language plpgsql security definer set search_path = public as $$
declare m matters; n int;
begin
  select * into m from matters where id = p_matter and firm_id = app_firm() for update;
  if not found or not can_see_matter(p_matter) then raise exception 'retention: matter not available'; end if;
  if m.stage <> 'retention' then raise exception 'retention: only matters in retention are purged'; end if;
  if m.retention_until is null or m.retention_until > current_date then raise exception 'retention: the retention period has not ended (%)', m.retention_until; end if;
  if exists (select 1 from legal_holds h where h.matter_id = m.id and h.released_at is null) then raise exception 'retention: an active legal hold prevents purge'; end if;
  return query select r.storage_key from document_revisions r join documents d on d.id = r.document_id where d.matter_id = m.id and d.purged_at is null;
  update documents set purged_at = now() where matter_id = m.id and purged_at is null;
  get diagnostics n = row_count;
  insert into retention_purges(id, firm_id, matter_id, documents_purged, purged_by) values (gen_random_uuid(), m.firm_id, m.id, n, app_person());
end $$;
revoke all on function matter_purge(uuid) from public;
grant execute on function matter_purge(uuid) to fido_app;
-- Documents under hold cannot be marked purged by any other path.
create or replace function document_hold_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.purged_at is not null and old.purged_at is null and exists (select 1 from legal_holds h where h.matter_id = new.matter_id and h.released_at is null) then
    raise exception 'retention: an active legal hold prevents purge';
  end if;
  return new;
end $$;
create trigger document_hold_guard before update of purged_at on documents for each row execute function document_hold_guard();
grant update (purged_at) on documents to fido_app;
