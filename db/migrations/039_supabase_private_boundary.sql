-- B33: private server-only application schema. Existing PostgreSQL tenant policies stay intact.
-- The three shared catalogs are intentionally readable by the request role; owner-only
-- operational tables have no request policy. Application data is never a direct Supabase API.
alter table agents enable row level security;
create policy fido_catalog_read on agents for select to fido_app using (true);
alter table agent_evals enable row level security;
create policy fido_catalog_read on agent_evals for select to fido_app using (true);
alter table plans enable row level security;
create policy fido_catalog_read on plans for select to fido_app using (true);
alter table mock_provider_state enable row level security;
alter table worker_heartbeats enable row level security;
alter table schema_migrations enable row level security;

-- This project is dedicated to Fido and uses Auth only through the Supabase auth schema.
-- On Supabase, remove API-role access and preserve exactly the prior fido_app function access.
-- On ordinary PostgreSQL/PGlite the provider-specific portion is skipped.
do $fido_private$
declare fn record;
begin
  if to_regnamespace('auth') is null or not exists (
    select 1 from pg_roles where rolname='anon'
  ) or not exists (select 1 from pg_roles where rolname='authenticated')
    or not exists (select 1 from pg_roles where rolname='service_role') then return; end if;
  -- This migration must be owned by the server-only application schema owner, never an API role.
  if current_user in ('anon','authenticated','service_role','fido_app') then
    raise exception 'Fido private boundary needs the application migration owner';
  end if;
  for fn in select p.oid, p.oid::regprocedure as signature
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.prokind='f' and p.proowner=(select oid from pg_roles where rolname=current_user)
  loop
    if has_function_privilege('fido_app',fn.oid,'EXECUTE') then
      execute format('grant execute on function %s to fido_app',fn.signature);
    end if;
    execute format('revoke all on function %s from public, anon, authenticated, service_role',fn.signature);
  end loop;
  revoke all on all tables in schema public from public, anon, authenticated, service_role;
  revoke all on all sequences in schema public from public, anon, authenticated, service_role;
  revoke all on schema public from public, anon, authenticated, service_role;
  grant usage on schema public to fido_app;
  alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
  alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
  alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
  alter default privileges revoke execute on functions from public;
  if exists (select 1 from pg_roles where rolname in ('anon','authenticated','service_role')
      and has_schema_privilege(rolname,'public','USAGE')) then
    raise exception 'Fido application schema still accessible to an API role';
  end if;
end $fido_private$;
