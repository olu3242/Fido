-- PostgreSQL 16+: a non-superuser CREATEROLE owner that creates fido_app is granted membership
-- with SET FALSE (createrole_self_grant is empty by default). pg_has_role(..., 'MEMBER') is then
-- true but SET ROLE fido_app is denied, so 001's check passed without a usable grant. This is
-- the default on managed PostgreSQL. Grant SET explicitly; superusers need nothing.
do $$ begin
  if current_setting('server_version_num')::int >= 160000
     and not (select rolsuper from pg_roles where rolname = current_user)
     and not pg_has_role(current_user, 'fido_app', 'SET') then
    begin
      execute format('grant fido_app to %I with set true, inherit false', current_user);
    exception when insufficient_privilege then
      raise exception 'As an administrator run: grant fido_app to % with set true;', current_user;
    end;
  end if;
end $$;
