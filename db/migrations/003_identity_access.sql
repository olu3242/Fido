-- 003 (additive): identity, server-side sessions, staff MFA, invitations, firm onboarding,
-- platform administration and the public early-access waitlist.
--
-- Least privilege:
--   * identities, MFA factors, recovery codes and sessions: no fido_app grants at all. Only the
--     auth service (owner connection) touches them, and only by token hash.
--   * public waitlist writes and invitation acceptance go through security-definer functions;
--     fido_app reads waitlist data only when the session person is a platform administrator.
--   * platform administrators get no firm membership, so can_see_matter never admits them.

-- ---------- firms: lifecycle, jurisdiction, production gate ----------
alter table firms drop constraint firms_environment_check;
alter table firms add constraint firms_environment_check check (environment in ('demo','staging','production'));
alter table firms add column status text not null default 'active' check (status in ('onboarding','active','suspended','offboarded'));
alter table firms add column jurisdiction text check (jurisdiction ~ '^US-[A-Z]{2}$');
alter table firms add column onboarded_at timestamptz;
alter table firms add column created_by uuid;

-- Production firms (live client onboarding) stay disabled until release certification.
create or replace function firm_env_guard() returns trigger language plpgsql as $$
begin
  if new.environment = 'production' and (tg_op = 'INSERT' or old.environment <> 'production')
     and coalesce(current_setting('fido.production_onboarding', true), '') <> 'certified' then
    raise exception 'production firms are disabled until release certification';
  end if;
  return new;
end $$;
create trigger firm_env_guard before insert or update of environment on firms for each row execute function firm_env_guard();

create table offices (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  name text not null check (length(name) between 1 and 120),
  jurisdiction text not null check (jurisdiction ~ '^US-[A-Z]{2}$'),
  timezone text not null,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (firm_id, name)
);
create unique index one_primary_office on offices(firm_id) where is_primary and closed_at is null;
-- Organizational placement only: an office never confers matter access (can_see_matter ignores it).
alter table memberships add column office_id uuid references offices(id);

create table firm_practice_areas (
  firm_id uuid not null references firms(id),
  key text not null check (key in ('estate','imm','lit','family','crim','pi','corp','re')),
  enabled boolean not null,
  set_by uuid not null,
  set_at timestamptz not null default now(),
  primary key (firm_id, key)
);

-- Versioned firm policies (approvals, jurisdiction). Old versions are kept for audit.
create table firm_policies (
  firm_id uuid not null references firms(id),
  key text not null check (key in ('approvals','jurisdiction')),
  version int not null check (version > 0),
  value jsonb not null,
  set_by uuid not null,
  set_at timestamptz not null default now(),
  primary key (firm_id, key, version)
);

-- ---------- platform administration ----------
create table platform_staff (
  person_id uuid primary key references persons(id),
  role text not null check (role = 'platform_admin'),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);
create or replace function is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_staff s where s.person_id = app_person() and s.revoked_at is null)
$$;

-- ---------- identity, MFA, sessions (auth service only) ----------
create table identities (
  id uuid primary key,
  person_id uuid not null references persons(id),
  provider text not null,          -- 'oidc:<issuer>' or 'mock'
  subject text not null,
  email text not null,
  created_at timestamptz not null default now(),
  last_login_at timestamptz,
  unique (provider, subject)
);
create table mfa_factors (
  id uuid primary key,
  person_id uuid not null references persons(id),
  kind text not null check (kind = 'totp'),
  secret_enc text not null,        -- AES-256-GCM, key outside the database
  confirmed_at timestamptz,
  last_step bigint,                -- replay protection: a code's time step is usable once
  created_at timestamptz not null default now(),
  disabled_at timestamptz
);
create unique index one_active_factor on mfa_factors(person_id) where disabled_at is null;
create table mfa_recovery_codes (
  person_id uuid not null references persons(id),
  code_hash text not null,
  used_at timestamptz,
  primary key (person_id, code_hash)
);
create table auth_sessions (
  id text primary key,
  token_hash text not null,
  person_id uuid not null references persons(id),
  firm_id uuid references firms(id),          -- null: platform administration session
  method text not null check (method in ('demo','mock_idp','oidc')),
  mfa_verified_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text
);
create index auth_sessions_person on auth_sessions(person_id) where revoked_at is null;
alter table identities enable row level security;
alter table mfa_factors enable row level security;
alter table mfa_recovery_codes enable row level security;
alter table auth_sessions enable row level security;

-- Deactivating a membership revokes that person's sessions for the firm at once.
create or replace function membership_revoke_sessions() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'active' and old.status = 'active' then
    update auth_sessions set revoked_at = now(), revoked_reason = 'membership ' || new.status
     where person_id = new.person_id and firm_id = new.firm_id and revoked_at is null;
  end if;
  return new;
end $$;
create trigger membership_revoke_sessions after update of status on memberships for each row execute function membership_revoke_sessions();

-- ---------- invitations ----------
create table invitations (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  roles text[] not null check (cardinality(roles) > 0 and roles <@ array['owner','manager','lawyer','intake','paralegal','finance']),
  office_id uuid references offices(id),
  invited_by uuid not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_person uuid,
  revoked_at timestamptz,
  revoked_by uuid,
  created_at timestamptz not null default now()
);
create unique index one_open_invitation on invitations(firm_id, lower(email)) where accepted_at is null and revoked_at is null;

-- ---------- early-access waitlist (platform data, never mixed with firm data) ----------
create table waitlist_registrations (
  id uuid primary key,
  email text not null,
  email_norm text not null unique,
  full_name text not null check (length(full_name) <= 120),
  firm_name text not null check (length(firm_name) <= 160),
  firm_size text not null check (firm_size in ('solo','2-5','6-20','21-50','51+')),
  role text not null check (role in ('owner','partner','attorney','operations','it','other')),
  current_platform text not null check (current_platform in ('clio','mycase','practicepanther','smokeball','filevine','leap','cosmolex','other','none')),
  interests text[] not null default '{}' check (interests <@ array['early_access','demo','migration','ai','trust','design_partner']),
  jurisdiction text check (jurisdiction ~ '^US-[A-Z]{2}$'),
  practice_area text check (practice_area in ('estate','imm','lit','family','crim','pi','corp','re')),
  status text not null default 'registered' check (status in ('registered','email_verified','qualified','demo_scheduled','demo_completed',
    'migration_assessment','pilot_approved','invited','onboarding','activated','declined','withdrawn','unsubscribed')),
  contact_consent_at timestamptz,
  marketing_consent boolean not null default false,
  privacy_version text not null,
  firm_id uuid references firms(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  verified_at timestamptz,
  purged_at timestamptz
);
create table waitlist_tokens (
  id uuid primary key,
  registration_id uuid not null references waitlist_registrations(id),
  purpose text not null check (purpose in ('verify','unsubscribe')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create table waitlist_events (
  id bigserial primary key,
  registration_id uuid not null references waitlist_registrations(id),
  from_status text, to_status text not null,
  actor_person uuid, note text,
  at timestamptz not null default now()
);
create table waitlist_notes (
  id uuid primary key,
  registration_id uuid not null references waitlist_registrations(id),
  author uuid not null,
  body text not null check (length(body) between 1 and 2000),
  at timestamptz not null default now()
);
create table consent_events (
  id bigserial primary key,
  registration_id uuid not null references waitlist_registrations(id),
  kind text not null check (kind in ('contact','marketing')),
  granted boolean not null,
  source text not null,
  privacy_version text not null,
  at timestamptz not null default now()
);
create table rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits int not null,
  primary key (bucket, window_start)
);
-- Transactional email ledger. Bodies (which carry tokens) are never stored here.
create table platform_messages (
  id uuid primary key,
  kind text not null check (kind in ('waitlist_verify','staff_invitation')),
  recipient text not null,
  mode text not null check (mode in ('mock','live')),
  status text not null check (status in ('sent','failed')),
  idempotency_key text not null unique,
  error text,
  created_at timestamptz not null default now()
);

create trigger waitlist_events_append_only before update or delete on waitlist_events for each row execute function audit_append_only();
create trigger consent_events_append_only before update or delete on consent_events for each row execute function audit_append_only();

-- Lifecycle guard: only listed transitions; every change leaves an event.
create or replace function waitlist_transition_ok(f text, t text) returns boolean language sql immutable as $$
  select (f, t) in (
    ('registered','email_verified'),
    ('email_verified','qualified'), ('qualified','demo_scheduled'), ('qualified','migration_assessment'),
    ('demo_scheduled','demo_completed'), ('demo_completed','migration_assessment'), ('demo_completed','pilot_approved'),
    ('migration_assessment','pilot_approved'), ('qualified','pilot_approved'),
    ('pilot_approved','invited'), ('invited','onboarding'), ('onboarding','activated'))
  or (t = 'declined' and f not in ('activated','declined','withdrawn','unsubscribed'))
  or (t in ('withdrawn','unsubscribed') and f not in ('activated','unsubscribed'))
$$;
create or replace function waitlist_status_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status then
    if not waitlist_transition_ok(old.status, new.status) then
      raise exception 'waitlist: transition % -> % is not allowed', old.status, new.status;
    end if;
    -- these states are reached only through their own controlled paths, never by a direct edit
    if new.status in ('email_verified','invited','onboarding','activated','unsubscribed')
       and coalesce(current_setting('fido.wl_path', true), '') <> new.status then
      raise exception 'waitlist: % is set only by its own workflow', new.status;
    end if;
    insert into waitlist_events(registration_id, from_status, to_status, actor_person, note)
      values (new.id, old.status, new.status, app_person(), current_setting('fido.transition_note', true));
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger waitlist_status_guard before update on waitlist_registrations for each row execute function waitlist_status_guard();

-- Fixed-window rate limit. Returns true while the bucket is within max.
create or replace function rate_hit(p_bucket text, p_window_s int, p_max int) returns boolean
language plpgsql security definer set search_path = public as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_s) * p_window_s); n int;
begin
  insert into rate_limits(bucket, window_start, hits) values (p_bucket, w, 1)
    on conflict (bucket, window_start) do update set hits = rate_limits.hits + 1 returning hits into n;
  return n <= p_max;
end $$;

-- Public registration. Generic outcome only; the HTTP layer shows one message for all of them.
create or replace function waitlist_register(
  p_email text, p_email_norm text, p_full_name text, p_firm_name text, p_size text, p_role text, p_platform text,
  p_interests text[], p_jurisdiction text, p_practice text, p_marketing boolean, p_privacy text,
  p_verify_hash text, p_unsub_hash text) returns text
language plpgsql security definer set search_path = public as $$
declare r waitlist_registrations; rid uuid;
begin
  select * into r from waitlist_registrations where email_norm = p_email_norm for update;
  if found then
    if r.status = 'registered' then
      update waitlist_tokens set expires_at = least(expires_at, now()) where registration_id = r.id and purpose = 'verify' and used_at is null;
      insert into waitlist_tokens(id, registration_id, purpose, token_hash, expires_at)
        values (gen_random_uuid(), r.id, 'verify', p_verify_hash, now() + interval '24 hours');
      return 'resend';
    end if;
    return 'noop';
  end if;
  rid := gen_random_uuid();
  insert into waitlist_registrations(id, email, email_norm, full_name, firm_name, firm_size, role, current_platform, interests,
      jurisdiction, practice_area, contact_consent_at, marketing_consent, privacy_version)
    values (rid, p_email, p_email_norm, p_full_name, p_firm_name, p_size, p_role, p_platform, coalesce(p_interests, '{}'),
      p_jurisdiction, p_practice, now(), p_marketing, p_privacy);
  insert into waitlist_events(registration_id, from_status, to_status, note) values (rid, null, 'registered', 'public form');
  insert into consent_events(registration_id, kind, granted, source, privacy_version) values (rid, 'contact', true, 'public form', p_privacy);
  insert into consent_events(registration_id, kind, granted, source, privacy_version) values (rid, 'marketing', p_marketing, 'public form', p_privacy);
  insert into waitlist_tokens(id, registration_id, purpose, token_hash, expires_at) values
    (gen_random_uuid(), rid, 'verify', p_verify_hash, now() + interval '24 hours'),
    (gen_random_uuid(), rid, 'unsubscribe', p_unsub_hash, now() + interval '3 years');
  return 'created';
end $$;

-- Single-use, expiring verification. False for unknown, used, expired or wrong-purpose tokens.
create or replace function waitlist_verify(p_hash text) returns boolean
language plpgsql security definer set search_path = public as $$
declare t waitlist_tokens;
begin
  update waitlist_tokens set used_at = now()
   where token_hash = p_hash and purpose = 'verify' and used_at is null and expires_at > now()
  returning * into t;
  if not found then return false; end if;
  perform set_config('fido.wl_path', 'email_verified', true);
  update waitlist_registrations set status = 'email_verified', verified_at = now()
   where id = t.registration_id and status = 'registered';
  return true;
end $$;

-- Opt-out: withdraws contact and marketing consent. Repeatable; the token stays valid.
create or replace function waitlist_unsubscribe(p_hash text) returns boolean
language plpgsql security definer set search_path = public as $$
declare t waitlist_tokens; r waitlist_registrations;
begin
  select * into t from waitlist_tokens where token_hash = p_hash and purpose = 'unsubscribe' and expires_at > now();
  if not found then return false; end if;
  select * into r from waitlist_registrations where id = t.registration_id for update;
  if r.purged_at is not null or r.status = 'unsubscribed' then return true; end if;
  if r.status <> 'activated' then
    perform set_config('fido.wl_path', 'unsubscribed', true);
    update waitlist_registrations set status = 'unsubscribed' where id = r.id;
  end if;
  update waitlist_registrations set marketing_consent = false, contact_consent_at = null where id = r.id;
  insert into consent_events(registration_id, kind, granted, source, privacy_version) values
    (r.id, 'contact', false, 'unsubscribe link', r.privacy_version), (r.id, 'marketing', false, 'unsubscribe link', r.privacy_version);
  update waitlist_tokens set used_at = coalesce(used_at, now()) where id = t.id;
  return true;
end $$;

-- Retention: unverified registrations are anonymized after 30 days; declined, withdrawn and
-- unsubscribed after 180 days. Events and consent history remain (without contact details).
create or replace function waitlist_purge() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update waitlist_registrations set email = '', email_norm = 'purged:' || id, full_name = '', firm_name = '',
         jurisdiction = null, practice_area = null, purged_at = now()
   where purged_at is null and (
     (status = 'registered' and created_at < now() - interval '30 days') or
     (status in ('declined','withdrawn','unsubscribed') and updated_at < now() - interval '180 days'));
  get diagnostics n = row_count;
  delete from waitlist_tokens t using waitlist_registrations r where r.id = t.registration_id and r.purged_at is not null;
  delete from waitlist_notes nt using waitlist_registrations r where r.id = nt.registration_id and r.purged_at is not null;
  return n;
end $$;

-- Pilot invitation: a platform administrator turns an approved lead into a staging firm in
-- onboarding, with a single-use owner invitation. Never a production firm.
create or replace function platform_invite_pilot(p_registration uuid, p_firm_name text, p_owner_email text, p_token_hash text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r waitlist_registrations; fid uuid := gen_random_uuid();
begin
  if not is_platform_admin() then raise exception 'platform: not a platform administrator'; end if;
  select * into r from waitlist_registrations where id = p_registration for update;
  if not found or r.status <> 'pilot_approved' then raise exception 'platform: lead is not pilot-approved'; end if;
  insert into firms(id, name, environment, status, created_by) values (fid, p_firm_name, 'staging', 'onboarding', app_person());
  insert into invitations(id, firm_id, email, roles, invited_by, token_hash, expires_at)
    values (gen_random_uuid(), fid, p_owner_email, array['owner','lawyer'], app_person(), p_token_hash, now() + interval '7 days');
  perform set_config('fido.wl_path', 'invited', true);
  update waitlist_registrations set firm_id = fid, status = 'invited' where id = r.id;
  return fid;
end $$;

-- Invitation acceptance: atomic. The identity must carry the invited email. Creates the person
-- if new, links the identity, activates membership and grants exactly the invited roles.
create or replace function accept_invitation(p_token_hash text, p_provider text, p_subject text, p_email text, p_name text)
returns table(out_firm uuid, out_person uuid)
language plpgsql security definer set search_path = public as $$
declare i invitations; pid uuid; r text;
begin
  select * into i from invitations where token_hash = p_token_hash for update;
  if not found or i.accepted_at is not null or i.revoked_at is not null or i.expires_at <= now() then
    raise exception 'invitation: invalid, used, revoked or expired';
  end if;
  if lower(i.email) <> lower(p_email) then raise exception 'invitation: identity email does not match the invitation'; end if;
  select x.person_id into pid from identities x where x.provider = p_provider and x.subject = p_subject;
  if pid is null then select p.id into pid from persons p where lower(p.email) = lower(p_email); end if;
  if pid is null then
    pid := gen_random_uuid();
    insert into persons(id, display_name, email) values (pid, p_name, lower(p_email));
  end if;
  insert into identities(id, person_id, provider, subject, email) values (gen_random_uuid(), pid, p_provider, p_subject, lower(p_email))
    on conflict (provider, subject) do nothing;
  insert into memberships(firm_id, person_id, status, office_id) values (i.firm_id, pid, 'active', i.office_id)
    on conflict (firm_id, person_id) do update set status = 'active', changed_at = now();
  insert into profiles(firm_id, person_id) values (i.firm_id, pid) on conflict do nothing;
  foreach r in array i.roles loop
    insert into role_grants(id, firm_id, person_id, role, granted_by) values (gen_random_uuid(), i.firm_id, pid, r, i.invited_by)
      on conflict do nothing;
  end loop;
  update invitations set accepted_at = now(), accepted_person = pid where id = i.id;
  perform set_config('fido.wl_path', 'onboarding', true);
  update waitlist_registrations w set status = 'onboarding' where w.firm_id = i.firm_id and w.status = 'invited' and 'owner' = any(i.roles);
  insert into audit_events(firm_id, actor_person, action, subject_type, subject_id, data)
    values (i.firm_id, pid, 'invitation.accepted', 'invitation', i.id::text, jsonb_build_object('roles', i.roles, 'provider', p_provider));
  return query select i.firm_id, pid;
end $$;

-- A firm finishing onboarding activates its waitlist lead.
create or replace function firm_activated() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'active' and old.status = 'onboarding' then
    perform set_config('fido.wl_path', 'activated', true);
    update waitlist_registrations set status = 'activated' where firm_id = new.id and status = 'onboarding';
  end if;
  return new;
end $$;
create trigger firm_activated after update of status on firms for each row execute function firm_activated();

-- ---------- RLS + grants ----------
do $$
declare t text;
begin
  foreach t in array array['offices','firm_practice_areas','firm_policies','invitations'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I using (firm_id = app_firm()) with check (firm_id = app_firm())', t);
  end loop;
  foreach t in array array['waitlist_registrations','waitlist_tokens','waitlist_events','waitlist_notes','consent_events',
                           'rate_limits','platform_messages','platform_staff'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy platform on %I using (is_platform_admin()) with check (is_platform_admin())', t);
  end loop;
end $$;

grant select, insert, update on offices, firm_practice_areas to fido_app;
grant select, insert on firm_policies to fido_app;
grant select, insert on invitations to fido_app;
grant update (revoked_at, revoked_by) on invitations to fido_app;
grant select on waitlist_registrations, waitlist_events, waitlist_notes, consent_events, platform_messages, platform_staff to fido_app;
grant update (status) on waitlist_registrations to fido_app;
grant insert on waitlist_notes to fido_app;
grant update (office_id) on memberships to fido_app;
revoke update on firms from fido_app;
grant update (name, timezone, jurisdiction, status, onboarded_at) on firms to fido_app;

revoke all on function rate_hit(text,int,int), waitlist_register(text,text,text,text,text,text,text,text[],text,text,boolean,text,text,text),
  waitlist_verify(text), waitlist_unsubscribe(text), waitlist_purge(), platform_invite_pilot(uuid,text,text,text),
  accept_invitation(text,text,text,text,text) from public;
grant execute on function rate_hit(text,int,int), waitlist_register(text,text,text,text,text,text,text,text[],text,text,boolean,text,text,text),
  waitlist_verify(text), waitlist_unsubscribe(text), platform_invite_pilot(uuid,text,text,text) to fido_app;
