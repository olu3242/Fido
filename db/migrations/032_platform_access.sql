-- Personal identity provider sessions and audited, bounded synthetic persona children.
alter table auth_sessions drop constraint auth_sessions_method_check;
alter table auth_sessions add constraint auth_sessions_method_check
  check (method in ('demo', 'mock_idp', 'oidc', 'supabase'));

create table persona_lab_sessions (
  id uuid primary key,
  controller_session_id text not null references auth_sessions(id),
  staff_session_id text unique references auth_sessions(id),
  portal_token_hash text unique references portal_sessions(token_hash),
  persona text not null,
  target_role text not null,
  target_person_id uuid references persons(id),
  target_firm_id uuid not null references firms(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_reason text,
  check ((staff_session_id is null) <> (portal_token_hash is null))
);
create index persona_lab_controller_idx on persona_lab_sessions(controller_session_id);
create index persona_lab_target_person_idx on persona_lab_sessions(target_person_id);
create index persona_lab_target_firm_idx on persona_lab_sessions(target_firm_id);
alter table persona_lab_sessions enable row level security;
revoke all on persona_lab_sessions from public, fido_app;

-- Owner-created approvals are never publicly writable and contain no reusable bearer secret.
create table platform_access_approvals (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  email_norm text not null check (email_norm = lower(btrim(email_norm))),
  display_name text not null check (length(btrim(display_name)) between 1 and 120),
  approved_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  bound_at timestamptz,
  bound_person uuid references persons(id),
  bound_subject text,
  unique (provider, email_norm),
  check ((bound_at is null and bound_person is null and bound_subject is null)
    or (bound_at is not null and bound_person is not null and bound_subject is not null))
);
create unique index platform_access_bound_subject on platform_access_approvals(provider, bound_subject)
  where bound_subject is not null;
create index platform_access_bound_person on platform_access_approvals(bound_person);
alter table platform_access_approvals enable row level security;
revoke all on platform_access_approvals from public, fido_app;

-- Privileged auth service only. The function call is one transaction on a pooled connection.
create function platform_access_bind(p_provider text, p_subject text, p_email text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare a platform_access_approvals%rowtype; pid uuid; existing_identity identities%rowtype;
  staff platform_staff%rowtype;
begin
  if p_provider is null or p_provider !~ '^supabase:https?://' or p_subject is null
    or p_subject !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or p_email is null or p_email <> lower(btrim(p_email)) or length(p_email) > 254 then return null; end if;
  select * into a from platform_access_approvals where provider = p_provider and email_norm = p_email for update;
  if not found or a.revoked_at is not null then return null; end if;
  if a.bound_at is not null then
    if a.bound_subject <> p_subject then return null; end if;
    select i.person_id into pid from identities i
      join persons p on p.id = i.person_id and p.email = p_email
      join platform_staff s on s.person_id = i.person_id and s.role = 'platform_admin' and s.revoked_at is null
      where i.provider = p_provider and i.subject = p_subject and i.email = p_email and i.person_id = a.bound_person
      for update of i, s;
    if pid is null then return null; end if;
    update identities set last_login_at = now() where provider = p_provider and subject = p_subject;
    return pid;
  end if;
  if a.expires_at <= now() then return null; end if;
  -- Serialize different-provider approvals for the same unique person email as well.
  perform pg_advisory_xact_lock(hashtextextended('fido-platform-email:' || p_email, 0));
  select * into existing_identity from identities where provider = p_provider and subject = p_subject for update;
  select id into pid from persons where email = p_email for update;
  if existing_identity.id is not null and (pid is null or existing_identity.person_id <> pid or existing_identity.email <> p_email) then return null; end if;
  if pid is not null and exists (select 1 from identities where person_id = pid and (provider <> p_provider or subject <> p_subject)) then return null; end if;
  if pid is not null then
    select * into staff from platform_staff where person_id = pid for update;
    if found and (staff.revoked_at is not null or staff.role <> 'platform_admin') then return null; end if;
  else
    pid := gen_random_uuid();
    insert into persons(id, display_name, email) values (pid, a.display_name, p_email);
  end if;
  insert into identities(id, person_id, provider, subject, email, last_login_at)
    values (gen_random_uuid(), pid, p_provider, p_subject, p_email, now())
    on conflict (provider, subject) do nothing;
  -- A competing subject binding must never leave a partial person or grant behind.
  if not exists (select 1 from identities where provider = p_provider and subject = p_subject and person_id = pid and email = p_email) then
    raise exception using errcode = 'P0001', message = 'Platform binding refused';
  end if;
  insert into platform_staff(person_id, role) values (pid, 'platform_admin') on conflict (person_id) do nothing;
  select * into staff from platform_staff where person_id = pid for update;
  if staff.revoked_at is not null or staff.role <> 'platform_admin' then
    raise exception using errcode = 'P0001', message = 'Platform binding refused';
  end if;
  update platform_access_approvals set bound_at = now(), bound_person = pid, bound_subject = p_subject where id = a.id;
  update identities set last_login_at = now() where provider = p_provider and subject = p_subject;
  return pid;
exception when unique_violation or sqlstate 'P0001' then
  return null;
end $$;
revoke all on function platform_access_bind(text, text, text) from public, fido_app;
