-- B39-A follow-up: pg_dump also needs full visibility of dashboard preferences.
-- Restore the schema-owner exemption, not an application-role exemption.
-- Keep personal-owner RLS, all grants, layout data and the primary key unchanged.
do $fido_preferences_recovery$
declare prefs record; request_role record;
begin
  select c.relowner, c.relrowsecurity, c.relforcerowsecurity into strict prefs
    from pg_class c where c.oid='public.owner_dashboard_preferences'::regclass;
  select oid, rolsuper, rolbypassrls, rolcreaterole into strict request_role
    from pg_roles where rolname='fido_app';
  if not prefs.relrowsecurity or not prefs.relforcerowsecurity
      or request_role.rolsuper or request_role.rolbypassrls or request_role.rolcreaterole
      or pg_has_role(request_role.oid,prefs.relowner,'MEMBER')
      or (select count(*) from pg_policy where polrelid='public.owner_dashboard_preferences'::regclass) <> 1
      or not exists (select 1 from pg_policy where polrelid='public.owner_dashboard_preferences'::regclass
        and polname='personal_owner' and polcmd='*'
        and polroles=array[request_role.oid]::oid[]) then
    raise exception 'Fido personal preference recovery: unexpected role or policy boundary';
  end if;
end $fido_preferences_recovery$;

alter table public.owner_dashboard_preferences no force row level security;
