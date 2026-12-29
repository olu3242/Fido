-- B36: one personal dashboard layout per firm/owner. No matter data or authority is stored here.
create table owner_dashboard_preferences (
  firm_id uuid not null,
  person_id uuid not null,
  layout jsonb not null check (jsonb_typeof(layout)='object' and coalesce(layout->>'version'='1',false)
    and (case when jsonb_typeof(layout->'widgets')='array' then jsonb_array_length(layout->'widgets') between 1 and 10 else false end)
    and octet_length(layout::text) <= 6000),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  primary key(firm_id, person_id),
  foreign key(firm_id, person_id) references memberships(firm_id, person_id)
);
alter table owner_dashboard_preferences enable row level security;
alter table owner_dashboard_preferences force row level security;
create policy personal_owner on owner_dashboard_preferences for all to fido_app
  using (firm_id=app_firm() and person_id=app_person()
    and exists (select 1 from memberships m where m.firm_id=app_firm() and m.person_id=app_person() and m.status='active')
    and exists (select 1 from role_grants r where r.firm_id=app_firm() and r.person_id=app_person() and r.role='owner' and r.revoked_at is null))
  with check (firm_id=app_firm() and person_id=app_person()
    and exists (select 1 from memberships m where m.firm_id=app_firm() and m.person_id=app_person() and m.status='active')
    and exists (select 1 from role_grants r where r.firm_id=app_firm() and r.person_id=app_person() and r.role='owner' and r.revoked_at is null));
revoke all on owner_dashboard_preferences from public;
grant select, insert, update on owner_dashboard_preferences to fido_app;
do $private$ declare api_role text; begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if exists (select 1 from pg_roles where rolname=api_role) then
      execute format('revoke all on owner_dashboard_preferences from %I',api_role);
    end if;
  end loop;
end $private$;
