-- 014 (additive): configurable, versioned practice-area workflow templates (B11, G28).
-- A template version is a draft until a firm owner other than its author publishes it; then it is
-- immutable. Each matter is bound to the version it started on and keeps it when newer versions
-- are published or the old one is retired. Entering a stage applies that stage's tasks (with roles
-- and dependencies), document checklist items and candidate deadlines exactly once, in the
-- database, whichever command moved the stage. Required tasks are waived only through a recorded
-- exception. Deadlines from templates stay candidates until a lawyer verifies them.

create table workflow_templates (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references firms(id),
  key text not null check (key ~ '^[a-z][a-z0-9_]{2,40}$'),
  version int not null check (version >= 1),
  name text not null check (length(name) between 3 and 120),
  practice_area text not null,
  jurisdiction text not null check (jurisdiction ~ '^US(-[A-Z]{2})?$'),
  status text not null default 'draft' check (status in ('draft','published','retired')),
  definition jsonb not null,
  definition_hash text not null,
  created_by uuid not null references persons(id),
  created_at timestamptz not null default now(),
  published_by uuid references persons(id),
  published_at timestamptz,
  retired_at timestamptz,
  unique (firm_id, key, version),
  check ((status = 'draft') = (published_at is null))
);
create unique index workflow_one_published on workflow_templates(firm_id, key) where status = 'published';

create or replace function workflow_template_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status <> 'draft' and (new.definition is distinct from old.definition or new.definition_hash is distinct from old.definition_hash
      or new.name is distinct from old.name or new.key is distinct from old.key or new.version is distinct from old.version
      or new.practice_area is distinct from old.practice_area or new.jurisdiction is distinct from old.jurisdiction) then
    raise exception 'workflow: a published or retired version is immutable; create a new version';
  end if;
  if old.status = 'retired' and new.status <> 'retired' then raise exception 'workflow: a retired version stays retired'; end if;
  if old.status = 'published' and new.status = 'draft' then raise exception 'workflow: a published version cannot return to draft'; end if;
  if old.status = 'draft' and new.status = 'published' then
    if new.published_by is distinct from app_person() or new.published_by = old.created_by
       or not exists (select 1 from role_grants r where r.firm_id = new.firm_id and r.person_id = new.published_by and r.role = 'owner' and r.revoked_at is null) then
      raise exception 'workflow: a firm owner other than the author publishes, in their own name';
    end if;
  end if;
  return new;
end $$;
create trigger workflow_template_guard before update on workflow_templates for each row execute function workflow_template_guard();

alter table matters add column workflow_template_id uuid references workflow_templates(id);
alter table tasks add column template_task_key text;
alter table tasks add column required boolean not null default false;

alter table deadlines drop constraint deadlines_source_check;
alter table deadlines add constraint deadlines_source_check check (source in ('agent','manual','template'));

-- Each stage of a matter's template is applied once.
create table workflow_stage_runs (
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  template_id uuid not null references workflow_templates(id),
  stage text not null,
  applied_at timestamptz not null default now(),
  result jsonb not null default '{}',
  primary key (matter_id, stage)
);

-- Recorded exceptions: the only way to waive a required template task.
create table workflow_exceptions (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  task_id uuid not null unique references tasks(id),
  exception_key text not null,
  reason text not null check (length(reason) >= 10),
  approved_by uuid not null references persons(id),
  created_at timestamptz not null default now()
);

create or replace function required_task_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.required and new.status = 'cancelled' and old.status <> 'cancelled'
     and not exists (select 1 from workflow_exceptions e where e.task_id = new.id) then
    raise exception 'tasks: a required workflow task is waived only through a recorded exception';
  end if;
  return new;
end $$;
create trigger required_task_guard before update of status on tasks for each row execute function required_task_guard();

-- Resolve a template role to a person on the matter (or in the firm), falling back to the responsible lawyer.
create or replace function workflow_assignee(p_matter uuid, p_role text) returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    case p_role
      when 'responsible_lawyer' then (select person_id from matter_assignments where matter_id = p_matter and kind = 'responsible' and ended_at is null limit 1)
      when 'reviewing_lawyer' then (select person_id from matter_assignments where matter_id = p_matter and kind = 'reviewing' and ended_at is null limit 1)
      when 'intake' then (select person_id from matter_assignments where matter_id = p_matter and kind = 'intake' and ended_at is null limit 1)
      when 'paralegal' then (select a.person_id from matter_assignments a join role_grants r on r.person_id = a.person_id and r.firm_id = a.firm_id and r.role = 'paralegal' and r.revoked_at is null
                             where a.matter_id = p_matter and a.ended_at is null limit 1)
      when 'manager' then (select r.person_id from role_grants r join matters m on m.firm_id = r.firm_id join memberships ms on ms.person_id = r.person_id and ms.firm_id = r.firm_id and ms.status = 'active'
                           where m.id = p_matter and r.role = 'manager' and r.revoked_at is null order by r.granted_at limit 1)
      when 'finance' then (select r.person_id from role_grants r join matters m on m.firm_id = r.firm_id join memberships ms on ms.person_id = r.person_id and ms.firm_id = r.firm_id and ms.status = 'active'
                           where m.id = p_matter and r.role = 'finance' and r.revoked_at is null order by r.granted_at limit 1)
    end,
    (select person_id from matter_assignments where matter_id = p_matter and kind = 'responsible' and ended_at is null limit 1))
$$;

create or replace function workflow_apply_stage(p_matter uuid, p_stage text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m matters; t workflow_templates; st jsonb; x jsonb; dep text; ids jsonb := '{}'; n_t int := 0; n_d int := 0; tid uuid; tz text;
begin
  select * into m from matters where id = p_matter;
  if m.workflow_template_id is null then return null; end if;
  select * into t from workflow_templates where id = m.workflow_template_id;
  select s into st from jsonb_array_elements(t.definition->'stages') s where s->>'stage' = p_stage limit 1;
  if st is null then return null; end if;
  insert into workflow_stage_runs(firm_id, matter_id, template_id, stage) values (m.firm_id, m.id, t.id, p_stage) on conflict do nothing;
  if not found then return null; end if;  -- already applied (re-entry after reopen, retries)
  tz := coalesce(t.definition->>'timezone', 'America/Chicago');
  for x in select * from jsonb_array_elements(coalesce(st->'tasks', '[]')) union all
           select jsonb_build_object('key', 'doc_' || (d->>'key'), 'title', 'Prepare document: ' || (d->>'title'), 'role', coalesce(d->>'role', 'responsible_lawyer'),
                                     'due_days', d->'due_days', 'required', coalesce(d->'required', 'true'::jsonb))
             from jsonb_array_elements(coalesce(st->'documents', '[]')) d loop
    tid := gen_random_uuid();
    insert into tasks(id, firm_id, matter_id, title, assignee_id, due_on, created_by, template_task_key, required)
      values (tid, m.firm_id, m.id, left(x->>'title', 200), workflow_assignee(m.id, coalesce(x->>'role', 'responsible_lawyer')),
              case when x ? 'due_days' and x->>'due_days' is not null then current_date + (x->>'due_days')::int end,
              coalesce(app_person(), m.id), x->>'key', coalesce((x->>'required')::boolean, false));
    ids := ids || jsonb_build_object(x->>'key', tid);
    n_t := n_t + 1;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(st->'tasks', '[]')) loop
    for dep in select jsonb_array_elements_text(coalesce(x->'depends_on', '[]')) loop
      if ids ? dep then
        insert into task_dependencies(firm_id, task_id, depends_on, created_by) values (m.firm_id, (ids->>(x->>'key'))::uuid, (ids->>dep)::uuid, coalesce(app_person(), m.id));
      end if;
    end loop;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(st->'deadlines', '[]')) loop
    insert into deadlines(id, firm_id, matter_id, title, due_on, timezone, status, source, evidence_excerpt)
      values (gen_random_uuid(), m.firm_id, m.id, left(x->>'title', 200), current_date + (x->>'days')::int, tz, 'candidate', 'template',
              format('From workflow template %s v%s, stage %s. Candidate until a lawyer verifies it.', t.key, t.version, p_stage));
    n_d := n_d + 1;
  end loop;
  update workflow_stage_runs set result = jsonb_build_object('tasks', n_t, 'deadlines', n_d) where matter_id = m.id and stage = p_stage;
  insert into audit_events(firm_id, actor_person, actor_agent, action, subject_type, subject_id, matter_id, data)
    values (m.firm_id, app_person(), 'workflow-template', 'workflow.stage_applied', 'matter', m.id::text, m.id,
            jsonb_build_object('template', t.key, 'version', t.version, 'stage', p_stage, 'tasks', n_t, 'deadlines', n_d));
  return jsonb_build_object('tasks', n_t, 'deadlines', n_d);
end $$;

create or replace function workflow_on_stage() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.workflow_template_id is not null and new.stage is distinct from old.stage then perform workflow_apply_stage(new.id, new.stage); end if;
  return null;
end $$;
create trigger workflow_on_stage after update of stage on matters for each row execute function workflow_on_stage();

do $$
declare t text;
begin
  foreach t in array array['workflow_templates','workflow_stage_runs','workflow_exceptions'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
-- Templates: every member of the firm reads them; owners and managers write drafts (status changes are guarded above).
create policy tenant_read on workflow_templates for select using (firm_id = app_firm());
create policy admin_write on workflow_templates for insert with check (firm_id = app_firm() and firm_admin());
create policy admin_update on workflow_templates for update using (firm_id = app_firm() and firm_admin()) with check (firm_id = app_firm());
create policy wall on workflow_stage_runs using (firm_id = app_firm() and can_see_matter(matter_id)) with check (firm_id = app_firm());
create policy wall on workflow_exceptions using (firm_id = app_firm() and can_see_matter(matter_id)) with check (firm_id = app_firm());
grant select, insert on workflow_templates, workflow_exceptions to fido_app;
grant select on workflow_stage_runs to fido_app;
grant update (definition, definition_hash, name, status, published_by, published_at, retired_at) on workflow_templates to fido_app;
