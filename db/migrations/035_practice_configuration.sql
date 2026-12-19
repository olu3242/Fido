-- B23–B24: practice metadata extends the existing immutable workflow version.
-- Existing matters and workflow histories are deliberately not rebound or rewritten.
alter table saved_reports drop constraint saved_reports_dataset_check;
alter table saved_reports add constraint saved_reports_dataset_check
  check(dataset in ('matters','tasks','invoices','time_entries','practice_dimensions'));
create table practice_catalog (
  firm_id uuid not null references firms(id),
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  area_key text not null check (area_key in ('estate','imm','lit')),
  name text not null, description text not null,
  status text not null default 'active' check (status in ('active','retired')),
  primary key(firm_id,key)
);
insert into firm_practice_areas(firm_id,key,enabled,set_by)
  select f.id, 'estate', true, coalesce((select r.person_id from role_grants r where r.firm_id=f.id and r.role='owner' and r.revoked_at is null order by r.granted_at limit 1), f.id)
  from firms f where exists(select 1 from practice_templates t where t.firm_id=f.id and t.key='estate_flat_fee' and t.status='pilot')
  on conflict do nothing;
insert into practice_catalog(firm_id,key,area_key,name,description)
  select f.id, x.key,x.area,x.name,x.description from firms f cross join (values
    ('estate_flat_fee','estate','Estate Planning & Probate','Configurable estate planning and probate practice.'),
    ('immigration','imm','Immigration','Configurable immigration practice.'),
    ('civil_litigation','lit','Civil Litigation','Configurable civil litigation practice.')) x(key,area,name,description);
alter table practice_catalog enable row level security;
create policy tenant_read on practice_catalog for select using(firm_id=app_firm());
create policy admin_write on practice_catalog for all using(firm_id=app_firm() and firm_admin()) with check(firm_id=app_firm() and firm_admin());
grant select,insert,update on practice_catalog to fido_app;
create function practice_lock_selection(p_template uuid,p_hash text) returns boolean language plpgsql security definer set search_path=public as $$
declare t workflow_templates; p practice_catalog; ok boolean;
begin
 if not exists(select 1 from memberships m join role_grants r using(firm_id,person_id) where m.firm_id=app_firm() and m.person_id=app_person() and m.status='active' and r.revoked_at is null and r.role in ('owner','manager','intake')) then return false; end if;
 select * into t from workflow_templates where id=p_template and firm_id=app_firm() for share;
 if t.id is null or t.status<>'published' or t.definition_hash is distinct from p_hash then return false; end if;
 select * into p from practice_catalog where firm_id=app_firm() and key=t.practice_area and status='active' for share;
 if p.key is null then return false; end if;
 select enabled into ok from firm_practice_areas where firm_id=app_firm() and key=p.area_key for share;
 return coalesce(ok,false);
end $$;
revoke all on function practice_lock_selection(uuid,text) from public;
grant execute on function practice_lock_selection(uuid,text) to fido_app;
-- A worker or authorized reviewer locks governance without acquiring draft-edit authority.
-- FOR SHARE from a normal SELECT would be filtered by the templates' admin UPDATE RLS.
create function practice_lock_policy(p_matter uuid default null) returns void language plpgsql security definer set search_path=public as $$
declare c record; t record;
begin
 if app_firm() is null then return; end if;
 if not app_system() and not exists(select 1 from memberships m where m.firm_id=app_firm() and m.person_id=app_person() and m.status='active') then return; end if;
 if p_matter is not null and not app_system() and not can_bill_matter(p_matter) then return; end if;
 for c in select distinct p.key,p.area_key from practice_catalog p join workflow_templates w on w.firm_id=p.firm_id and w.practice_area=p.key
   where p.firm_id=app_firm() and ((p_matter is null and w.status='published') or w.id=(select m.workflow_template_id from matters m where m.id=p_matter and m.firm_id=app_firm())) order by p.key loop
   perform pg_advisory_xact_lock_shared(hashtextextended('fido:practice:'||app_firm()::text||':'||c.key,0));
   perform 1 from practice_catalog where firm_id=app_firm() and key=c.key for share;
   perform 1 from firm_practice_areas where firm_id=app_firm() and key=c.area_key for share;
 end loop;
 for t in select w.id from workflow_templates w where w.firm_id=app_firm() and ((p_matter is null and w.status='published') or w.id=(select m.workflow_template_id from matters m where m.id=p_matter and m.firm_id=app_firm())) order by w.id loop
   perform 1 from workflow_templates where id=t.id and firm_id=app_firm() for share;
 end loop;
end $$;
revoke all on function practice_lock_policy(uuid) from public;
grant execute on function practice_lock_policy(uuid) to fido_app;

alter table workflow_templates add column editors uuid[] not null default '{}';
alter table workflow_templates add column reviewed_hash text;
alter table workflow_templates add column reviewed_by uuid references persons(id);
alter table workflow_templates add column reviewed_at timestamptz;
update workflow_templates set editors=array[created_by];
alter table workflow_templates add constraint workflow_firm_id_id unique(firm_id,id);
alter table matters add constraint matter_firm_id_id unique(firm_id,id);
alter table matters add constraint matter_workflow_tenant_fk foreign key(firm_id,workflow_template_id) references workflow_templates(firm_id,id);
alter table migration_projects add column workflow_template_id uuid references workflow_templates(id);
alter table migration_projects add column configuration_hash text;
alter table migration_projects add column practice_values jsonb not null default '{}' check(jsonb_typeof(practice_values)='object');
grant update(workflow_template_id,configuration_hash,practice_values) on migration_projects to fido_app;
alter table migration_projects add constraint migration_workflow_tenant_fk foreign key(firm_id,workflow_template_id) references workflow_templates(firm_id,id);
-- Project JSON is shared by owners/managers. Unlike per-field matter rows it cannot
-- safely contain values visible to only one of those roles, even for an owner caller.
create function migration_practice_guard() returns trigger language plpgsql security definer set search_path=public as $$
declare t workflow_templates; f jsonb; entry record; changed boolean;
begin
 if tg_op='UPDATE' then
   changed := new.workflow_template_id is distinct from old.workflow_template_id or new.configuration_hash is distinct from old.configuration_hash or new.practice_values is distinct from old.practice_values;
   if not changed then return new; end if;
   if old.status not in('draft','staged','dry_run_ok','approved') then raise exception 'migration: selected practice configuration is immutable after import'; end if;
 end if;
 if new.workflow_template_id is null then
   if new.configuration_hash is not null or new.practice_values<>'{}'::jsonb then raise exception 'migration: select an exact practice version before providing values'; end if;
   return new;
 end if;
 select * into t from workflow_templates where id=new.workflow_template_id and firm_id=new.firm_id for share;
 if t.id is null or t.status<>'published' or new.configuration_hash is distinct from t.definition_hash then raise exception 'migration: exact published tenant configuration/hash required'; end if;
 if not exists(select 1 from practice_catalog c join firm_practice_areas fa on fa.firm_id=c.firm_id and fa.key=c.area_key where c.firm_id=new.firm_id and c.key=t.practice_area and c.status='active' and fa.enabled) then raise exception 'migration: practice is disabled or unavailable'; end if;
 if exists(select 1 from jsonb_array_elements(t.definition->'practice'->'fields') x where x ? 'default' and not coalesce(x->>'sensitivity'='standard' and x->'readRoles' ?& array['owner','manager'] and x->'writeRoles' ?& array['owner','manager'],false)) then raise exception 'migration: shared configuration cannot contain private or role-limited defaults'; end if;
 for entry in select key,value from jsonb_each(new.practice_values) loop
   select x into f from jsonb_array_elements(t.definition->'practice'->'fields') x where x->>'key'=entry.key;
   if f is null or not coalesce(f->>'sensitivity'='standard' and f->'readRoles' ?& array['owner','manager'] and f->'writeRoles' ?& array['owner','manager'],false) then raise exception 'migration: shared values require standard owner-and-manager fields'; end if;
   if jsonb_typeof(entry.value) not in('string','number','boolean','null') then raise exception 'migration: scalar field values required'; end if;
   if entry.value<>'null'::jsonb and entry.value<>'""'::jsonb then
     if (f->>'type' in('text','longtext','email','date','enum') and jsonb_typeof(entry.value)<>'string') or (f->>'type' in('integer','decimal','money') and jsonb_typeof(entry.value)<>'number') or (f->>'type'='boolean' and jsonb_typeof(entry.value)<>'boolean') then raise exception 'migration: wrong practice value type'; end if;
     if f->>'type' in('integer','money') and (entry.value#>>'{}')::numeric<>trunc((entry.value#>>'{}')::numeric) then raise exception 'migration: integer required'; end if;
     if jsonb_typeof(entry.value)='string' and length(entry.value#>>'{}')>coalesce((f->>'maxLength')::int,case when f->>'type'='longtext' then 8000 else 500 end) then raise exception 'migration: field value too long'; end if;
     if f->>'type'='enum' and not(f->'options' ? (entry.value#>>'{}')) then raise exception 'migration: invalid enum value'; end if;
   end if;
 end loop;
 return new;
end $$;
create trigger migration_practice_guard before insert or update of workflow_template_id,configuration_hash,practice_values on migration_projects for each row execute function migration_practice_guard();
create unique index practice_one_published on workflow_templates(firm_id,practice_area)
  where status='published' and definition ? 'practice';

create or replace function workflow_template_guard() returns trigger language plpgsql security definer set search_path=public as $$
declare changed boolean;
begin
  if new.definition ? 'practice' and (new.definition->'practice'->>'key') is distinct from new.practice_area then raise exception 'workflow: practice key must match the catalog binding'; end if;
  if tg_op='INSERT' then
    if new.status <> 'draft' then raise exception 'workflow: insert a draft, then independently review and publish'; end if;
    if app_person() is not null and new.created_by is distinct from app_person() then raise exception 'workflow: author must be the current person'; end if;
    new.editors := array[new.created_by]; new.reviewed_hash:=null; new.reviewed_by:=null; new.reviewed_at:=null;
    return new;
  end if;
  if old.definition ? 'practice' and not(new.definition ? 'practice') then raise exception 'workflow: practice metadata cannot be removed from a configuration'; end if;
  if new.firm_id is distinct from old.firm_id or new.id is distinct from old.id or new.created_by is distinct from old.created_by
      or new.key is distinct from old.key or new.version is distinct from old.version or new.practice_area is distinct from old.practice_area then
    raise exception 'workflow: version identity and author are immutable';
  end if;
  changed := new.definition is distinct from old.definition or new.definition_hash is distinct from old.definition_hash or new.name is distinct from old.name or new.jurisdiction is distinct from old.jurisdiction;
  if old.status <> 'draft' and changed then raise exception 'workflow: a published or retired version is immutable; create a new version'; end if;
  if old.status <> 'draft' and (new.published_by is distinct from old.published_by or new.published_at is distinct from old.published_at or new.reviewed_hash is distinct from old.reviewed_hash or new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at) then raise exception 'workflow: publication and review history are immutable'; end if;
  if old.status='retired' and new.status<>'retired' then raise exception 'workflow: a retired version stays retired'; end if;
  if old.status='published' and new.status='draft' then raise exception 'workflow: a published version cannot return to draft'; end if;
  if changed then
    new.editors := case when app_person() is null or app_person()=any(old.editors) then old.editors else array_append(old.editors,app_person()) end;
    new.reviewed_hash:=null; new.reviewed_by:=null; new.reviewed_at:=null;
  else
    new.editors:=old.editors;
    if new.reviewed_hash is distinct from old.reviewed_hash or new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at then
      if old.status<>'draft' or new.reviewed_hash is distinct from old.definition_hash or new.reviewed_by is distinct from app_person()
        or new.reviewed_by=any(old.editors) or not exists(select 1 from role_grants r join memberships m using(firm_id,person_id)
          where r.firm_id=new.firm_id and r.person_id=app_person() and r.role='owner' and r.revoked_at is null and m.status='active') then
        raise exception 'workflow: independent active owner reviews the exact unedited hash';
      end if;
    end if;
  end if;
  if old.status='draft' and new.status='published' then
    if new.published_by is distinct from app_person() or new.published_by=any(new.editors)
      or not exists(select 1 from role_grants r join memberships m using(firm_id,person_id) where r.firm_id=new.firm_id and r.person_id=app_person() and r.role='owner' and r.revoked_at is null and m.status='active') then
      raise exception 'workflow: a firm owner other than the author or any editor publishes, in their own name';
    end if;
    if new.definition ? 'practice' and (changed or old.reviewed_hash is distinct from old.definition_hash or old.reviewed_by is distinct from app_person()) then
      raise exception 'workflow: independently review this exact practice definition before publication';
    end if;
  end if;
  return new;
end $$;
drop trigger workflow_template_guard on workflow_templates;
create trigger workflow_template_guard before insert or update on workflow_templates for each row execute function workflow_template_guard();
grant update(reviewed_hash,reviewed_by,reviewed_at) on workflow_templates to fido_app;

create function practice_matter_binding_guard() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.workflow_template_id is distinct from old.workflow_template_id then raise exception 'practice: an existing matter keeps its bound workflow version'; end if;
  if new.template_key is distinct from old.template_key or new.template_version is distinct from old.template_version then raise exception 'practice: historical template binding is immutable'; end if;
  return new;
end $$;
create trigger practice_matter_binding_guard before update of workflow_template_id,template_key,template_version on matters for each row execute function practice_matter_binding_guard();

create table matter_practice_data (
  firm_id uuid not null, matter_id uuid primary key, template_id uuid not null, revision int not null default 1 check(revision>0),
  foreign key(firm_id,matter_id) references matters(firm_id,id), foreign key(firm_id,template_id) references workflow_templates(firm_id,id),
  unique(firm_id,matter_id,template_id)
);
create table practice_records (
  id uuid primary key default gen_random_uuid(), firm_id uuid not null, matter_id uuid not null, template_id uuid not null,
  object_key text not null, revision int not null default 1 check(revision>0), created_by uuid not null references persons(id), created_at timestamptz not null default now(),
  foreign key(firm_id,matter_id,template_id) references matter_practice_data(firm_id,matter_id,template_id),
  unique(firm_id,matter_id,template_id,id)
);
create table practice_field_values (
  id uuid primary key default gen_random_uuid(), firm_id uuid not null, matter_id uuid not null, template_id uuid not null, record_id uuid,
  field_key text not null, value jsonb not null check(jsonb_typeof(value) in ('string','number','boolean','null')),
  foreign key(firm_id,matter_id,template_id) references matter_practice_data(firm_id,matter_id,template_id),
  foreign key(firm_id,matter_id,template_id,record_id) references practice_records(firm_id,matter_id,template_id,id) on delete cascade
);
create unique index practice_matter_field on practice_field_values(matter_id,field_key) where record_id is null;
create unique index practice_record_field on practice_field_values(record_id,field_key) where record_id is not null;
create table practice_relationships (
  firm_id uuid not null, matter_id uuid not null, template_id uuid not null, key text not null, from_id uuid not null, to_id uuid not null,
  primary key(matter_id,key,from_id,to_id),
  foreign key(firm_id,matter_id,template_id,from_id) references practice_records(firm_id,matter_id,template_id,id) on delete cascade,
  foreign key(firm_id,matter_id,template_id,to_id) references practice_records(firm_id,matter_id,template_id,id) on delete cascade
);
create function practice_roles_allowed(p_roles jsonb) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from role_grants r join memberships m using(firm_id,person_id) where r.firm_id=app_firm() and r.person_id=app_person()
 and r.revoked_at is null and m.status='active' and p_roles ? r.role)
$$;
create function practice_object_allowed(p_template uuid,p_key text,p_write boolean default false) returns boolean language sql stable security definer set search_path=public as $$
 select coalesce((select practice_roles_allowed(o->case when p_write then 'writeRoles' else 'readRoles' end)
 from workflow_templates t,jsonb_array_elements(t.definition->'practice'->'objects') o where t.id=p_template and t.firm_id=app_firm() and o->>'key'=p_key),false)
$$;
create function practice_field_allowed(p_template uuid,p_record uuid,p_key text,p_write boolean default false) returns boolean language plpgsql stable security definer set search_path=public as $$
declare p jsonb; o jsonb; f jsonb; rk text;
begin
 select definition->'practice' into p from workflow_templates where id=p_template and firm_id=app_firm();
 if p_record is null then o:=p; else
   select object_key into rk from practice_records where id=p_record and template_id=p_template and firm_id=app_firm();
   select x into o from jsonb_array_elements(p->'objects') x where x->>'key'=rk;
   if not practice_roles_allowed(o->case when p_write then 'writeRoles' else 'readRoles' end) then return false; end if;
 end if;
 select x into f from jsonb_array_elements(o->'fields') x where x->>'key'=p_key;
 return coalesce(practice_roles_allowed(f->case when p_write then 'writeRoles' else 'readRoles' end),false);
end $$;
create function practice_data_guard() returns trigger language plpgsql security definer set search_path=public as $$
declare m matters; p jsonb; o jsonb; f jsonb; rel jsonb; a practice_records; b practice_records;
begin
 select * into m from matters where id=new.matter_id and firm_id=new.firm_id for no key update;
 if m.id is null or m.workflow_template_id is distinct from new.template_id then raise exception 'practice: exact bound tenant/version required'; end if;
 select definition->'practice' into p from workflow_templates where id=new.template_id and firm_id=new.firm_id;
 if p is null then raise exception 'practice: bound workflow has no practice extensions'; end if;
 if tg_op='UPDATE' and (new.firm_id is distinct from old.firm_id or new.matter_id is distinct from old.matter_id or new.template_id is distinct from old.template_id) then raise exception 'practice: extension identity is immutable'; end if;
 if tg_table_name='matter_practice_data' then
   if tg_op='UPDATE' and new.revision<>old.revision+1 then raise exception 'practice: revision must advance monotonically'; end if;
 elsif tg_table_name='practice_records' then
   if tg_op='UPDATE' and (new.object_key is distinct from old.object_key or new.id is distinct from old.id or new.created_by is distinct from old.created_by) then raise exception 'practice: object identity is immutable'; end if;
   if not practice_object_allowed(new.template_id,new.object_key,true) then raise exception 'practice: object write denied'; end if;
   if tg_op='UPDATE' and new.revision<>old.revision+1 then raise exception 'practice: record revision must advance monotonically'; end if;
 elsif tg_table_name='practice_field_values' then
   if tg_op='UPDATE' and (new.record_id is distinct from old.record_id or new.field_key is distinct from old.field_key) then raise exception 'practice: field identity is immutable'; end if;
   if not practice_field_allowed(new.template_id,new.record_id,new.field_key,true) then raise exception 'practice: field write denied'; end if;
   if new.record_id is null then o:=p; else select x into o from jsonb_array_elements(p->'objects') x join practice_records r on r.id=new.record_id and x->>'key'=r.object_key; end if;
   select x into f from jsonb_array_elements(o->'fields') x where x->>'key'=new.field_key;
   if new.value<>'null'::jsonb and new.value<>'""'::jsonb then
     if (f->>'type' in ('text','longtext','email','date','enum') and jsonb_typeof(new.value)<>'string')
       or (f->>'type' in ('integer','decimal','money') and jsonb_typeof(new.value)<>'number')
       or (f->>'type'='boolean' and jsonb_typeof(new.value)<>'boolean') then raise exception 'practice: field value has wrong type'; end if;
     if f->>'type' in ('integer','money') and (new.value#>>'{}')::numeric<>trunc((new.value#>>'{}')::numeric) then raise exception 'practice: integer required'; end if;
     if jsonb_typeof(new.value)='string' and length(new.value#>>'{}')>coalesce((f->>'maxLength')::int,case when f->>'type'='longtext' then 8000 else 500 end) then raise exception 'practice: field value too long'; end if;
     if f->>'type'='enum' and not (f->'options' ? (new.value#>>'{}')) then raise exception 'practice: invalid enum value'; end if;
     if f->>'type' in ('integer','decimal','money') and ((f ? 'min' and (new.value#>>'{}')::numeric<(f->>'min')::numeric) or (f ? 'max' and (new.value#>>'{}')::numeric>(f->>'max')::numeric)) then raise exception 'practice: value outside numeric bounds'; end if;
     if f->>'type'='date' and ((new.value#>>'{}') !~ '^\d{4}-\d{2}-\d{2}$' or (new.value#>>'{}')::date::text <> new.value#>>'{}') then raise exception 'practice: invalid date'; end if;
     if f->>'type'='email' and (new.value#>>'{}') !~ '^[^[:space:]@]{1,64}@[^[:space:]@]{1,190}\.[[:alpha:]]{2,}$' then raise exception 'practice: invalid email'; end if;
   end if;
 elsif tg_table_name='practice_relationships' then
   select x into rel from jsonb_array_elements(p->'relationships') x where x->>'key'=new.key;
   select * into a from practice_records where id=new.from_id and matter_id=new.matter_id;
   select * into b from practice_records where id=new.to_id and matter_id=new.matter_id;
   if rel is null or a.object_key is distinct from rel->>'from' or b.object_key is distinct from rel->>'to' or not practice_object_allowed(new.template_id,a.object_key,true) or not practice_object_allowed(new.template_id,b.object_key,true) then raise exception 'practice: relationship endpoints denied'; end if;
   if (rel ? 'maxFrom' and (select count(*) from practice_relationships where matter_id=new.matter_id and key=new.key and from_id=new.from_id)>=(rel->>'maxFrom')::int)
      or (rel ? 'maxTo' and (select count(*) from practice_relationships where matter_id=new.matter_id and key=new.key and to_id=new.to_id)>=(rel->>'maxTo')::int) then raise exception 'practice: relationship cardinality exceeded'; end if;
 end if;
 return new;
end $$;
do $$ declare t text; begin
 foreach t in array array['matter_practice_data','practice_records','practice_field_values','practice_relationships'] loop
   execute format('alter table %I enable row level security',t);
   execute format('create trigger practice_guard before insert or update on %I for each row execute function practice_data_guard()',t);
 end loop;
end $$;
create policy wall on matter_practice_data using(firm_id=app_firm() and can_see_matter(matter_id)) with check(firm_id=app_firm() and can_see_matter(matter_id));
-- Workers need the generation fence, never extension values. Without this narrow
-- metadata read, a system snapshot silently sees NULL/0 and misses concurrent edits.
create policy system_revision on matter_practice_data for select using(firm_id=app_firm() and app_system()
  and exists(select 1 from matters m where m.id=matter_id and m.firm_id=app_firm() and not m.restricted));
create policy read_wall on practice_records for select using(firm_id=app_firm() and can_see_matter(matter_id) and practice_object_allowed(template_id,object_key));
create policy write_wall on practice_records for all using(firm_id=app_firm() and can_see_matter(matter_id) and practice_object_allowed(template_id,object_key,true)) with check(firm_id=app_firm() and can_see_matter(matter_id) and practice_object_allowed(template_id,object_key,true));
create policy read_wall on practice_field_values for select using(firm_id=app_firm() and can_see_matter(matter_id) and practice_field_allowed(template_id,record_id,field_key));
create policy write_wall on practice_field_values for all using(firm_id=app_firm() and can_see_matter(matter_id) and practice_field_allowed(template_id,record_id,field_key,true)) with check(firm_id=app_firm() and can_see_matter(matter_id) and practice_field_allowed(template_id,record_id,field_key,true));
create policy wall on practice_relationships using(firm_id=app_firm() and can_see_matter(matter_id) and exists(select 1 from practice_records where id=from_id) and exists(select 1 from practice_records where id=to_id)) with check(firm_id=app_firm() and can_see_matter(matter_id));
grant select,insert,update on matter_practice_data to fido_app;
grant select,insert,update,delete on practice_records,practice_field_values,practice_relationships to fido_app;

-- A separate read-only projection: portal sessions never receive staff metadata or raw rows.
create function portal_practice_data(p_matter uuid) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare t workflow_templates; p jsonb; fs jsonb; os jsonb; ls jsonb; vals jsonb; recs jsonb;
begin
 if not coalesce(portal_can(app_portal(),p_matter,'progress'),false) then return null; end if;
 select w.* into t from matters m join workflow_templates w on w.id=m.workflow_template_id and w.firm_id=m.firm_id where m.id=p_matter and m.firm_id=app_firm();
 p:=t.definition->'practice'; if p is null then return null; end if;
 select coalesce(jsonb_agg(f-array['readRoles','writeRoles','default','required','searchable','min','max','maxLength']),'[]') into fs from jsonb_array_elements(p->'fields') f where f->>'portal'='true' and f->>'sensitivity'='standard' and not (f ? 'visibleWhen' or f ? 'requiredWhen');
 select coalesce(jsonb_agg(jsonb_build_object('key',o->>'key','label',o->>'label','fields',(select jsonb_agg(f-array['readRoles','writeRoles','default','required','searchable','min','max','maxLength']) from jsonb_array_elements(o->'fields') f where f->>'portal'='true' and f->>'sensitivity'='standard' and not(f ? 'visibleWhen' or f ? 'requiredWhen')))),'[]') into os
 from jsonb_array_elements(p->'objects') o where exists(select 1 from jsonb_array_elements(o->'fields') f where f->>'portal'='true' and f->>'sensitivity'='standard' and not(f ? 'visibleWhen' or f ? 'requiredWhen'));
 select coalesce(jsonb_agg(jsonb_build_object('key',l->>'key','label',l->>'label','kind',l->>'kind',
   'fields',coalesce((select jsonb_agg(k) from jsonb_array_elements_text(l->'fields') k where exists(select 1 from jsonb_array_elements(fs) f where f->>'key'=k)),'[]'),
   'objects',coalesce((select jsonb_agg(k) from jsonb_array_elements_text(l->'objects') k where exists(select 1 from jsonb_array_elements(os) o where o->>'key'=k)),'[]'))),'[]') into ls
 from jsonb_array_elements(p->'layouts') l where not(l ? 'when') and not(l ? 'roles');
 select coalesce(jsonb_object_agg(v.field_key,v.value),'{}') into vals from practice_field_values v where v.matter_id=p_matter and v.record_id is null and exists(select 1 from jsonb_array_elements(fs) f where f->>'key'=v.field_key);
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'objectKey',r.object_key,'revision',r.revision,'values',coalesce((select jsonb_object_agg(v.field_key,v.value) from practice_field_values v where v.record_id=r.id and exists(select 1 from jsonb_array_elements(os) o,jsonb_array_elements(o->'fields') f where o->>'key'=r.object_key and f->>'key'=v.field_key)),'{}'))),'[]') into recs
 from practice_records r where r.matter_id=p_matter and exists(select 1 from jsonb_array_elements(os) o where o->>'key'=r.object_key);
 return jsonb_build_object('matterId',p_matter,'templateId',t.id,'hash',t.definition_hash,'revision',coalesce((select revision from matter_practice_data where matter_id=p_matter),1),
   'practice',jsonb_build_object('schema',1,'key',p->>'key','name',p->>'name','description',p->>'description','fields',fs,'objects',os,'layouts',ls,'relationships','[]'::jsonb,'phases',p->'phases','terminology',p->'terminology'),
   'values',vals,'records',recs,'relationships','[]'::jsonb);
end $$;
revoke all on function portal_practice_data(uuid) from public;
grant execute on function portal_practice_data(uuid) to fido_app;
