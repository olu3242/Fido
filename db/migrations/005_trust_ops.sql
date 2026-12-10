-- 005 (additive): trust operations (B03). Controlled reopening of a closed trust period.
-- A closed period reopens only through a reopening that a trust approver requested with a
-- reason and that a different person holding the owner role approved (two-person rule,
-- independence by person ID). The original close stays in history on the reopening row.
-- Re-closing needs a new balanced three-way reconciliation, as before.

create table trust_period_reopenings (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  period_id uuid not null references trust_periods(id),
  reason text not null check (length(btrim(reason)) >= 10),
  requested_by uuid not null references persons(id),
  requested_at timestamptz not null default now(),
  status text not null default 'requested' check (status in ('requested','approved','rejected','applied')),
  decided_by uuid references persons(id),
  decided_at timestamptz,
  decision_note text,
  applied_at timestamptz,
  prior_closed_at timestamptz,
  prior_closed_by uuid,
  prior_reconciliation_id uuid
);
create unique index one_open_reopening on trust_period_reopenings(period_id) where status in ('requested','approved');

create or replace function trust_reopening_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'trust ledger: reopenings are never deleted'; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'requested' or new.decided_by is not null or new.applied_at is not null then
      raise exception 'trust ledger: a reopening starts as a request';
    end if;
    if not app_system() and new.requested_by is distinct from app_person() then
      raise exception 'trust ledger: a reopening is requested in the requester''s own name';
    end if;
    if not exists (select 1 from trust_periods p where p.id = new.period_id and p.closed_at is not null) then
      raise exception 'trust ledger: only a closed period can be reopened';
    end if;
    return new;
  end if;
  if (new.period_id, new.reason, new.requested_by, new.requested_at) is distinct from (old.period_id, old.reason, old.requested_by, old.requested_at) then
    raise exception 'trust ledger: a reopening request is immutable';
  end if;
  if old.status = 'requested' and new.status in ('approved','rejected') then
    if new.decided_by is distinct from app_person() or new.decided_by = old.requested_by then
      raise exception 'trust ledger: a reopening is decided by a different person, in their own name';
    end if;
    if new.status = 'approved' and not exists (select 1 from role_grants r join memberships m on m.person_id = r.person_id and m.firm_id = r.firm_id and m.status = 'active'
        where r.person_id = new.decided_by and r.firm_id = new.firm_id and r.role = 'owner' and r.revoked_at is null) then
      raise exception 'trust ledger: only a firm owner approves a reopening';
    end if;
    new.decided_at := now();
    return new;
  end if;
  if old.status = 'approved' and new.status = 'applied' then
    if coalesce(current_setting('fido.trust_reopen', true), '') <> old.id::text then
      raise exception 'trust ledger: a reopening is applied only by trust_apply_reopening()';
    end if;
    return new;
  end if;
  raise exception 'trust ledger: reopening % -> % is not allowed', old.status, new.status;
end $$;
create trigger trust_reopening_guard before insert or update or delete on trust_period_reopenings for each row execute function trust_reopening_guard();

-- Periods: the 002 guard, extended with one exit from "closed": an approved, independent reopening.
create or replace function trust_period_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare ro trust_period_reopenings;
begin
  if tg_op = 'DELETE' then raise exception 'trust ledger: periods are never deleted'; end if;
  if (new.starts_on, new.ends_on, new.bank_account_id) is distinct from (old.starts_on, old.ends_on, old.bank_account_id) then
    raise exception 'trust ledger: period dates are fixed';
  end if;
  if old.closed_at is not null then
    select * into ro from trust_period_reopenings r where r.period_id = old.id and r.status = 'approved'
      and r.id::text = coalesce(current_setting('fido.trust_reopen', true), '');
    if not found or new.closed_at is not null or new.reconciliation_id is not null or ro.decided_by = ro.requested_by then
      raise exception 'trust ledger: period is closed';
    end if;
    return new;
  end if;
  if new.closed_at is not null and not exists (
       select 1 from trust_reconciliations r where r.id = new.reconciliation_id and r.status = 'balanced'
         and r.bank_account_id = new.bank_account_id and r.as_of = new.ends_on) then
    raise exception 'trust ledger: a period closes only on a balanced three-way reconciliation as of its last day';
  end if;
  return new;
end $$;

-- The only path that reopens a period. Re-checks the approval at effect time.
create or replace function trust_apply_reopening(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare ro trust_period_reopenings; p trust_periods;
begin
  select * into ro from trust_period_reopenings where id = p_id and firm_id = app_firm() for update;
  if not found then raise exception 'trust ledger: reopening not found'; end if;
  if ro.status <> 'approved' then raise exception 'trust ledger: reopening is %', ro.status; end if;
  if not exists (select 1 from role_grants r join memberships m on m.person_id = r.person_id and m.firm_id = r.firm_id and m.status = 'active'
      where r.person_id = ro.decided_by and r.firm_id = ro.firm_id and r.role = 'owner' and r.revoked_at is null) then
    raise exception 'trust ledger: the approver no longer holds the owner role';
  end if;
  if not trust_staff(app_person()) then raise exception 'trust ledger: trust approver role required'; end if;
  select * into p from trust_periods where id = ro.period_id for update;
  perform set_config('fido.trust_reopen', ro.id::text, true);
  update trust_periods set closed_at = null, closed_by = null, reconciliation_id = null where id = p.id;
  update trust_period_reopenings set status = 'applied', applied_at = now(), prior_closed_at = p.closed_at, prior_closed_by = p.closed_by,
    prior_reconciliation_id = p.reconciliation_id where id = ro.id;
  perform set_config('fido.trust_reopen', '', true);
end $$;
revoke all on function trust_apply_reopening(uuid) from public;
grant execute on function trust_apply_reopening(uuid) to fido_app;

alter table trust_period_reopenings enable row level security;
create policy trust on trust_period_reopenings using (firm_id = app_firm() and (app_system() or trust_staff(app_person()))) with check (firm_id = app_firm());
grant select, insert on trust_period_reopenings to fido_app;
grant update (status, decided_by, decision_note) on trust_period_reopenings to fido_app;
