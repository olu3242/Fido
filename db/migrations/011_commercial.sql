-- 011 (additive): commercial readiness (B08). SaaS plans, subscriptions, seats, entitlements,
-- usage, trials/pilots, tenant lifecycle and data export. SaaS billing is the firm paying Fido:
-- these tables never reference invoices, payments or trust records (client money), and no
-- live SaaS billing provider is configured (mock only). Prices are not set (pending decision).

create table plans (
  key text primary key,
  name text not null,
  monthly_price_cents bigint check (monthly_price_cents >= 0),   -- null: pricing not decided
  seat_limit int not null check (seat_limit > 0),
  entitlements text[] not null check (entitlements <@ array['portal','agents','migration','billing','trust_native_synthetic','multi_office']::text[]),
  status text not null check (status in ('pilot','draft'))
);
insert into plans(key, name, monthly_price_cents, seat_limit, entitlements, status) values
  ('pilot', 'Pilot (staging, synthetic data)', 0, 25, array['portal','agents','migration','billing','trust_native_synthetic','multi_office'], 'pilot'),
  ('core_draft', 'Core (draft, pricing not set)', null, 10, array['portal','billing'], 'draft'),
  ('practice_draft', 'Practice (draft, pricing not set)', null, 50, array['portal','agents','migration','billing','trust_native_synthetic','multi_office'], 'draft');

create table subscriptions (
  firm_id uuid primary key references firms(id),
  plan_key text not null references plans(key),
  status text not null check (status in ('pilot','trialing','active','past_due','cancelled')),
  trial_ends_at timestamptz,
  seat_limit_override int check (seat_limit_override > 0),
  billing_mode text not null default 'mock' check (billing_mode in ('mock','live')),
  provider_ref text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create table subscription_events (
  id bigserial primary key,
  firm_id uuid not null references firms(id),
  kind text not null,
  data jsonb not null default '{}',
  actor uuid,
  at timestamptz not null default now()
);
create table usage_events (
  id bigserial primary key,
  firm_id uuid not null references firms(id),
  metric text not null check (metric in ('seats','open_matters','storage_bytes','agent_runs','portal_accounts')),
  quantity bigint not null,
  period date not null,
  recorded_at timestamptz not null default now(),
  unique (firm_id, metric, period)
);
create table firm_exports (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  requested_by uuid not null,
  manifest jsonb not null,
  sha256 text not null,
  created_at timestamptz not null default now()
);
create table tenant_status_events (
  id bigserial primary key,
  firm_id uuid not null references firms(id),
  from_status text not null,
  to_status text not null,
  reason text not null,
  actor uuid not null,
  at timestamptz not null default now()
);

-- Effective plan: a firm without a subscription row is on the pilot plan (demo and staging).
create or replace function firm_plan(p_firm uuid) returns table (plan_key text, status text, seat_limit int, entitlements text[], trial_ends_at timestamptz)
language sql stable security definer set search_path = public as $$
  select coalesce(s.plan_key, 'pilot'), coalesce(s.status, 'pilot'), coalesce(s.seat_limit_override, p.seat_limit), p.entitlements, s.trial_ends_at
    from firms f left join subscriptions s on s.firm_id = f.id join plans p on p.key = coalesce(s.plan_key, 'pilot') where f.id = p_firm
$$;
/** Entitled = the plan includes the feature, the subscription is in good standing, and the firm is active or onboarding. */
create or replace function firm_entitled(p_feature text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from firm_plan(app_firm()) fp join firms f on f.id = app_firm()
    where p_feature = any(fp.entitlements) and f.status in ('active','onboarding')
      and (fp.status in ('pilot','active') or (fp.status = 'trialing' and fp.trial_ends_at > now())))
$$;
create or replace function seats_used(p_firm uuid) returns int language sql stable security definer set search_path = public as $$
  select ((select count(*) from memberships where firm_id = p_firm and status = 'active')
        + (select count(*) from invitations where firm_id = p_firm and accepted_at is null and revoked_at is null and expires_at > now()))::int
$$;
-- Seats: a new invitation may not take the firm past its seat limit.
create or replace function seat_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare lim int;
begin
  select seat_limit into lim from firm_plan(new.firm_id);
  if seats_used(new.firm_id) >= lim then raise exception 'seats: the plan''s seat limit (%) is reached', lim; end if;
  return new;
end $$;
create trigger seat_guard before insert on invitations for each row execute function seat_guard();

-- Tenant lifecycle (platform administrators only). Offboarding requires a completed export unless a reason says otherwise.
create or replace function platform_set_firm_status(p_firm uuid, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare f firms;
begin
  if not is_platform_admin() then raise exception 'platform: not a platform administrator'; end if;
  if p_status not in ('active','suspended','offboarded') then raise exception 'platform: unknown status'; end if;
  if length(coalesce(trim(p_reason), '')) < 5 then raise exception 'platform: give the reason'; end if;
  select * into f from firms where id = p_firm for update;
  if not found then raise exception 'platform: firm not found'; end if;
  if f.status = 'offboarded' then raise exception 'platform: offboarded firms are not reactivated here'; end if;
  if p_status = 'active' and f.status <> 'suspended' then raise exception 'platform: only suspended firms are reactivated'; end if;
  if p_status = 'offboarded' and not exists (select 1 from firm_exports e where e.firm_id = p_firm) and p_reason not like 'no export:%' then
    raise exception 'platform: export the firm''s data first, or start the reason with "no export:"';
  end if;
  update firms set status = p_status where id = p_firm;
  insert into tenant_status_events(firm_id, from_status, to_status, reason, actor) values (p_firm, f.status, p_status, p_reason, app_person());
  if p_status <> 'active' then
    update auth_sessions set revoked_at = now(), revoked_reason = 'tenant ' || p_status where firm_id = p_firm and revoked_at is null;
    update portal_sessions set revoked_at = now() where firm_id = p_firm and revoked_at is null;
  end if;
end $$;
create or replace function platform_set_plan(p_firm uuid, p_plan text, p_status text, p_trial_days int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'platform: not a platform administrator'; end if;
  if p_status not in ('pilot','trialing','active','past_due','cancelled') then raise exception 'platform: unknown subscription status'; end if;
  if not exists (select 1 from plans where key = p_plan) then raise exception 'platform: unknown plan'; end if;
  insert into subscriptions(firm_id, plan_key, status, trial_ends_at, updated_by) values (p_firm, p_plan, p_status, case when p_status = 'trialing' then now() + make_interval(days => greatest(p_trial_days, 1)) end, app_person())
    on conflict (firm_id) do update set plan_key = excluded.plan_key, status = excluded.status, trial_ends_at = excluded.trial_ends_at, updated_by = excluded.updated_by, updated_at = now();
  insert into subscription_events(firm_id, kind, data, actor) values (p_firm, 'plan_set', jsonb_build_object('plan', p_plan, 'status', p_status, 'trial_days', p_trial_days, 'billing', 'mock'), app_person());
end $$;
/** Platform tenant list: metadata and counts only; never matter, client or document content. */
create or replace function platform_tenants() returns table (id uuid, name text, environment text, status text, plan_key text, sub_status text, seat_limit int, seats int,
  open_matters bigint, portal_accounts bigint, agent_runs_month bigint, storage_bytes bigint, created_at timestamptz, exports bigint)
language sql stable security definer set search_path = public as $$
  select f.id, f.name, f.environment, f.status, fp.plan_key, fp.status, fp.seat_limit, seats_used(f.id),
    (select count(*) from matters m where m.firm_id = f.id and m.stage not in ('closed','retention','declined')),
    (select count(*) from portal_accounts a where a.firm_id = f.id and a.status = 'active'),
    (select count(*) from agent_runs r where r.firm_id = f.id and r.started_at >= date_trunc('month', now())),
    (select coalesce(sum(r.size_bytes), 0)::bigint from document_revisions r where r.firm_id = f.id),
    f.created_at, (select count(*) from firm_exports e where e.firm_id = f.id)
  from firms f cross join lateral firm_plan(f.id) fp where is_platform_admin() order by f.created_at
$$;
create or replace function record_usage(p_period date) returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; t record;
begin
  for t in select * from platform_tenants_unchecked() loop
    insert into usage_events(firm_id, metric, quantity, period) values (t.id, 'seats', t.seats, p_period), (t.id, 'open_matters', t.open_matters, p_period),
      (t.id, 'storage_bytes', t.storage_bytes, p_period), (t.id, 'agent_runs', t.agent_runs_month, p_period), (t.id, 'portal_accounts', t.portal_accounts, p_period)
      on conflict (firm_id, metric, period) do update set quantity = excluded.quantity, recorded_at = now();
    n := n + 1;
  end loop;
  return n;
end $$;
create or replace function platform_tenants_unchecked() returns table (id uuid, seats int, open_matters bigint, portal_accounts bigint, agent_runs_month bigint, storage_bytes bigint)
language sql stable security definer set search_path = public as $$
  select f.id, seats_used(f.id), (select count(*) from matters m where m.firm_id = f.id and m.stage not in ('closed','retention','declined')),
    (select count(*) from portal_accounts a where a.firm_id = f.id and a.status = 'active'),
    (select count(*) from agent_runs r where r.firm_id = f.id and r.started_at >= date_trunc('month', now())),
    (select coalesce(sum(r.size_bytes), 0)::bigint from document_revisions r where r.firm_id = f.id) from firms f
$$;
revoke execute on function platform_tenants_unchecked() from public;
revoke execute on function record_usage(date) from public;

do $$
declare t text;
begin
  foreach t in array array['subscriptions','subscription_events','usage_events','firm_exports','tenant_status_events'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I using (firm_id = app_firm() or is_platform_admin()) with check (firm_id = app_firm())', t);
  end loop;
end $$;
grant select on plans, subscriptions, subscription_events, usage_events, tenant_status_events to fido_app;
grant select, insert on firm_exports to fido_app;
grant execute on function firm_plan(uuid), firm_entitled(text), seats_used(uuid), platform_set_firm_status(uuid, text, text), platform_set_plan(uuid, text, text, int), platform_tenants() to fido_app;

-- Export completeness: how many matters in this firm the caller cannot see (restricted walls).
create or replace function hidden_matter_count() returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from matters m where m.firm_id = app_firm() and not can_bill_matter(m.id)
$$;
grant execute on function hidden_matter_count() to fido_app;
