-- B39-A: restore the same schema-owner recovery model used by the other tenant tables.
-- pg_dump runs with row_security=off and requires the schema owner to see all rows.
-- Keep RLS enabled, the three governance policies, grants and the transition guard unchanged.
-- A request role must never own, inherit the owner, or be able to bypass RLS.
do $fido_clause_recovery$
declare clause_table record; request_role record;
begin
  select c.relowner, c.relrowsecurity, c.relforcerowsecurity into strict clause_table
    from pg_class c where c.oid='public.document_clauses'::regclass;
  select oid, rolsuper, rolbypassrls, rolcreaterole into strict request_role
    from pg_roles where rolname='fido_app';
  if not clause_table.relrowsecurity or not clause_table.relforcerowsecurity
      or request_role.rolsuper or request_role.rolbypassrls or request_role.rolcreaterole
      or pg_has_role(request_role.oid, clause_table.relowner, 'MEMBER')
      or (select count(*) from pg_policy
          where polrelid='public.document_clauses'::regclass
          and polname in ('clause_read','clause_insert','clause_update')) <> 3 then
    raise exception 'Fido clause recovery: unexpected request-role or policy boundary';
  end if;
end $fido_clause_recovery$;

alter table public.document_clauses no force row level security;
