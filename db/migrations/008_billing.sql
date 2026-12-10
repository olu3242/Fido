-- 008 (additive): billing and payments (B06). Operating-account billing only: client trust funds
-- stay in the trust ledger and reach operating only through an approved earned-fee transfer.
-- Rates keep history; invoices are versioned and approved against an exact version hash;
-- provider events are deduplicated by (provider, event id) before any effect.

create table billing_rates (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  person_id uuid references persons(id),
  matter_id uuid references matters(id),
  rate_cents bigint not null check (rate_cents > 0),
  effective_from date not null,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
alter table matters drop constraint if exists matters_fee_type_check;
alter table matters add constraint matters_fee_type_check check (fee_type in ('flat','hourly'));

create table time_entries (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  person_id uuid not null references persons(id),
  work_date date not null,
  minutes int not null check (minutes between 1 and 1440),
  description text not null check (length(description) between 3 and 1000),
  rate_cents bigint not null check (rate_cents >= 0),
  amount_cents bigint not null check (amount_cents >= 0),
  billable boolean not null default true,
  status text not null default 'unbilled' check (status in ('unbilled','billed','written_off')),
  invoice_id uuid,
  created_at timestamptz not null default now()
);
create table expenses (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  incurred_on date not null,
  amount_cents bigint not null check (amount_cents > 0),
  description text not null check (length(description) between 3 and 1000),
  status text not null default 'unbilled' check (status in ('unbilled','billed','written_off')),
  invoice_id uuid,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

alter table invoices drop constraint if exists invoices_status_check;
alter table invoices add constraint invoices_status_check check (status in ('draft','approved','sent','partially_paid','paid','paid_simulated','void','refunded','disputed'));
alter table invoices add column version int not null default 1;
alter table invoices add column billing_type text not null default 'flat' check (billing_type in ('flat','hourly'));
alter table invoices add column version_hash text;
alter table invoices add column created_by uuid;
alter table invoices add column approved_by uuid;
alter table invoices add column approved_hash text;
alter table invoices add column approved_at timestamptz;
alter table invoices add column sent_at timestamptz;
alter table invoices add column due_on date;
create table invoice_lines (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  invoice_id uuid not null references invoices(id),
  version int not null,
  kind text not null check (kind in ('flat','time','expense')),
  ref_id uuid,
  description text not null,
  amount_cents bigint not null check (amount_cents >= 0)
);
create table credit_notes (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  invoice_id uuid not null references invoices(id),
  amount_cents bigint not null check (amount_cents > 0),
  reason text not null,
  requested_by uuid not null,
  approved_by uuid,
  status text not null default 'requested' check (status in ('requested','approved','rejected')),
  created_at timestamptz not null default now()
);

-- Payments: one row per provider-reported money movement. Refunds are their own rows.
alter table payments add column kind text not null default 'payment' check (kind in ('payment','refund'));
alter table payments add column method text not null default 'card' check (method in ('card','ach','trust','check'));
alter table payments add column intent_id uuid;
alter table payments add column provider_event text;
alter table payments add column reject_reason text;
create table payment_intents (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  invoice_id uuid not null references invoices(id),
  amount_cents bigint not null check (amount_cents > 0),
  currency text not null,
  provider text not null,
  mode text not null check (mode in ('mock','live')),
  provider_ref text not null unique,
  status text not null default 'created' check (status in ('created','succeeded','failed','cancelled')),
  idempotency_key text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (firm_id, idempotency_key)
);
create table refund_requests (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  payment_id uuid not null references payments(id),
  amount_cents bigint not null check (amount_cents > 0),
  reason text not null,
  requested_by uuid not null,
  approved_by uuid,
  status text not null default 'requested' check (status in ('requested','approved','submitted','completed','rejected')),
  provider_ref text,
  created_at timestamptz not null default now()
);
create table disputes (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  payment_id uuid not null references payments(id),
  amount_cents bigint not null,
  provider_ref text not null unique,
  status text not null default 'open' check (status in ('open','won','lost')),
  opened_at timestamptz not null default now(),
  resolved_at timestamptz
);
create table settlements (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  provider text not null,
  payout_ref text not null unique,
  paid_on date not null,
  amount_cents bigint not null,
  fees_cents bigint not null,
  payment_refs text[] not null,
  status text not null check (status in ('matched','exceptions')),
  detail jsonb not null default '{}'
);
-- Webhook inbox. Not tenant data until processed; app role has no access (handler uses the owner connection).
create table provider_events (
  provider text not null,
  event_id text not null,
  firm_id uuid,
  type text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  result jsonb,
  primary key (provider, event_id)
);

do $$
declare t text;
begin
  foreach t in array array['time_entries','expenses','invoice_lines','credit_notes','payment_intents','refund_requests','disputes'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
alter table billing_rates enable row level security;
create policy tenant on billing_rates using (firm_id = app_firm()) with check (firm_id = app_firm());
create policy billing on time_entries using (firm_id = app_firm() and (app_system() or can_bill_matter(matter_id) or person_id = app_person())) with check (firm_id = app_firm());
create policy billing on expenses using (firm_id = app_firm() and (app_system() or can_bill_matter(matter_id))) with check (firm_id = app_firm());
create policy billing on invoice_lines using (firm_id = app_firm() and exists (select 1 from invoices i where i.id = invoice_id)) with check (firm_id = app_firm());
create policy billing on credit_notes using (firm_id = app_firm() and exists (select 1 from invoices i where i.id = invoice_id)) with check (firm_id = app_firm());
create policy billing on payment_intents using (firm_id = app_firm() and (app_system() or exists (select 1 from invoices i where i.id = invoice_id))) with check (firm_id = app_firm());
create policy billing on refund_requests using (firm_id = app_firm() and exists (select 1 from payments p where p.id = payment_id)) with check (firm_id = app_firm());
create policy billing on disputes using (firm_id = app_firm() and (app_system() or exists (select 1 from payments p where p.id = payment_id))) with check (firm_id = app_firm());
alter table settlements enable row level security;
create policy finance on settlements using (firm_id = app_firm()) with check (firm_id = app_firm());
alter table provider_events enable row level security;
grant select, insert on billing_rates, time_entries, expenses, invoice_lines, credit_notes, payment_intents, refund_requests, disputes, settlements to fido_app;
grant update on time_entries, expenses, credit_notes, payment_intents, refund_requests, disputes to fido_app;
revoke all on provider_events from fido_app;

-- Rates are history: never edited, superseded by a later effective date.
create or replace function billing_immutable() returns trigger language plpgsql as $$
begin raise exception 'billing: % rows are immutable', tg_table_name; end $$;
create trigger billing_rates_immutable before update or delete on billing_rates for each row execute function billing_immutable();
create trigger invoice_lines_immutable before update or delete on invoice_lines for each row execute function billing_immutable();

-- An approved or sent invoice changes only through payment/void transitions; lines and totals are frozen.
create or replace function invoice_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status <> 'draft' and (new.amount_cents, new.version, new.matter_id, new.currency) is distinct from (old.amount_cents, old.version, old.matter_id, old.currency) then
    raise exception 'billing: only draft invoices change amount or version';
  end if;
  if new.status = 'approved' and old.status = 'draft' then
    if new.approved_by is null or new.approved_by = new.created_by or new.approved_hash is distinct from new.version_hash then
      raise exception 'billing: approval is by someone other than the creator, on the exact version';
    end if;
  end if;
  if new.status = 'sent' and old.status not in ('approved','sent','partially_paid','disputed') then raise exception 'billing: only approved invoices are sent'; end if;
  return new;
end $$;
create trigger invoice_guard before update on invoices for each row execute function invoice_guard();

-- Invoice delivery and (B05) portal invitations use the same transactional email ledger.
alter table platform_messages drop constraint if exists platform_messages_kind_check;
alter table platform_messages add constraint platform_messages_kind_check check (kind in ('waitlist_verify','staff_invitation','client_invoice','portal_invitation'));
