-- Fido 002: native trust accounting foundation (W08). Additive; 001 is unchanged.
-- ADR-003: one authority per trust bank account (external XOR native). Live funds are disabled by a
-- check constraint until independent certification; only a new migration can lift it.
-- Invariants live in the database, not only in services: balanced double entry, no client below zero,
-- one currency per account, immutable postings (corrections are reversals), closed periods are locked,
-- reconciliation must agree three ways before a period closes.
-- Sign convention: amount_cents > 0 is a debit. Bank control balance = sum(bank lines);
-- a client's trust balance (funds held) = -sum(client lines).

-- ---------- policy (jurisdiction-specific settings are data, never hardcoded) ----------
create table trust_policies (
  firm_id uuid primary key references firms(id),
  jurisdiction text not null,
  approver_roles text[] not null default '{owner,finance}',
  independent_approval_kinds text[] not null default '{disbursement,earned_fee_transfer,refund,reversal}',
  reconciliation_days int not null default 30 check (reconciliation_days between 1 and 92),
  policy_version int not null default 1,
  updated_at timestamptz not null default now()
);

create table trust_bank_accounts (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  name text not null,
  institution_ref text not null,  -- masked sample reference; never a full account number
  currency char(3) not null default 'USD',
  authority text not null check (authority in ('external','native')),
  funds_mode text not null default 'synthetic' check (funds_mode = 'synthetic'),
  created_by uuid not null references persons(id),
  created_at timestamptz not null default now(),
  unique (firm_id, name)
);

-- External-authority snapshots (001) can now name the bank account they describe.
alter table trust_snapshots add column bank_account_id uuid references trust_bank_accounts(id);

create table trust_ledger_accounts (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  bank_account_id uuid not null references trust_bank_accounts(id),
  kind text not null check (kind in ('bank','client')),
  matter_id uuid references matters(id),
  client_id uuid references clients(id),
  created_at timestamptz not null default now(),
  check ((kind = 'bank' and matter_id is null and client_id is null) or (kind = 'client' and matter_id is not null and client_id is not null))
);
create unique index trust_bank_ledger on trust_ledger_accounts(bank_account_id) where kind = 'bank';
create unique index trust_client_ledger on trust_ledger_accounts(bank_account_id, matter_id) where kind = 'client';

create table trust_periods (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  bank_account_id uuid not null references trust_bank_accounts(id),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  reconciliation_id uuid,
  closed_by uuid references persons(id),
  closed_at timestamptz,
  unique (bank_account_id, starts_on)
);

-- Proposals. The only trust table whose rows change, and only status / entry link.
create table trust_transactions (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  bank_account_id uuid not null references trust_bank_accounts(id),
  kind text not null check (kind in ('deposit','disbursement','earned_fee_transfer','refund','reversal')),
  matter_id uuid not null references matters(id),
  amount_cents bigint not null check (amount_cents > 0),
  currency char(3) not null,
  effective_on date not null,
  payee text,
  invoice_id uuid references invoices(id),
  reverses_entry_id uuid,
  reference text,
  memo text not null,
  idempotency_key text not null,
  tx_hash text not null,
  proposed_by uuid references persons(id),
  proposed_by_agent text,
  status text not null default 'proposed' check (status in ('proposed','approved','posted','rejected')),
  entry_id uuid,
  created_at timestamptz not null default now(),
  unique (firm_id, idempotency_key),
  check (num_nonnulls(proposed_by, proposed_by_agent) = 1),
  check (kind <> 'earned_fee_transfer' or invoice_id is not null),
  check (kind <> 'reversal' or reverses_entry_id is not null),
  check (kind not in ('disbursement','refund') or payee is not null)
);

create table trust_approvals (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  transaction_id uuid not null references trust_transactions(id),
  tx_hash text not null,
  approver_id uuid not null references persons(id),
  decision text not null check (decision in ('approve','reject')),
  reason text,
  policy_version int not null,
  decided_at timestamptz not null default now()
);

create table trust_journal_entries (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  bank_account_id uuid not null references trust_bank_accounts(id),
  matter_id uuid not null references matters(id),
  transaction_id uuid not null unique references trust_transactions(id),
  kind text not null,
  effective_on date not null,
  memo text not null,
  reverses_entry_id uuid unique references trust_journal_entries(id),
  posted_by uuid not null references persons(id),
  approved_by uuid references persons(id),
  provenance jsonb not null default '{}',
  posted_at timestamptz not null default now()
);
alter table trust_transactions add constraint trust_tx_entry foreign key (entry_id) references trust_journal_entries(id);
alter table trust_transactions add constraint trust_tx_reverses foreign key (reverses_entry_id) references trust_journal_entries(id);

create table trust_journal_lines (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  entry_id uuid not null references trust_journal_entries(id),
  account_id uuid not null references trust_ledger_accounts(id),
  matter_id uuid not null references matters(id),  -- denormalized so RLS can apply the matter wall
  amount_cents bigint not null check (amount_cents <> 0),
  currency char(3) not null
);
create index trust_lines_account on trust_journal_lines(account_id);
create index trust_lines_entry on trust_journal_lines(entry_id);

-- ---------- bank statements and reconciliation ----------
create table trust_bank_statements (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  bank_account_id uuid not null references trust_bank_accounts(id),
  period_end date not null,
  closing_balance_cents bigint not null,
  source_sha256 text not null,
  imported_by uuid not null references persons(id),
  imported_at timestamptz not null default now(),
  unique (bank_account_id, period_end)
);
create table trust_statement_lines (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  statement_id uuid not null references trust_bank_statements(id),
  posted_on date not null,
  amount_cents bigint not null check (amount_cents <> 0),  -- + credit to the bank account, - debit
  description text not null,
  external_ref text
);
create table trust_reconciliations (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  bank_account_id uuid not null references trust_bank_accounts(id),
  statement_id uuid not null references trust_bank_statements(id),
  as_of date not null,
  statement_balance_cents bigint not null,
  outstanding_net_cents bigint not null,      -- deposits in transit minus outstanding disbursements
  control_balance_cents bigint not null,
  client_sum_cents bigint not null,
  status text not null check (status in ('balanced','exceptions')),
  performed_by uuid not null references persons(id),
  performed_at timestamptz not null default now()
);
alter table trust_periods add constraint trust_period_recon foreign key (reconciliation_id) references trust_reconciliations(id);
create table trust_recon_matches (
  reconciliation_id uuid not null references trust_reconciliations(id),
  firm_id uuid not null references firms(id),
  statement_line_id uuid not null unique references trust_statement_lines(id),
  entry_id uuid not null unique references trust_journal_entries(id)
);
create table trust_recon_exceptions (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  reconciliation_id uuid not null references trust_reconciliations(id),
  kind text not null check (kind in ('unrecorded_bank_item','difference')),
  amount_cents bigint not null,
  detail text not null,
  resolution text check (resolution in ('bank_error')),
  resolution_note text,
  resolved_by uuid references persons(id),
  resolved_at timestamptz
);

-- ---------- helpers ----------
-- Caller holds one of the firm's trust approver roles with an active membership.
create or replace function trust_staff(p uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships m
    join role_grants r on r.firm_id = m.firm_id and r.person_id = m.person_id and r.revoked_at is null
    left join trust_policies tp on tp.firm_id = m.firm_id
    where m.firm_id = app_firm() and m.person_id = coalesce(p, app_person()) and m.status = 'active'
      and r.role = any(coalesce(tp.approver_roles, '{owner,finance}')))
$$;

create or replace function trust_immutable() returns trigger language plpgsql as $$
begin raise exception 'trust ledger: % is immutable; post a reversal instead', tg_table_name; end $$;
create trigger trust_entries_immutable before update or delete on trust_journal_entries for each row execute function trust_immutable();
create trigger trust_lines_immutable before update or delete on trust_journal_lines for each row execute function trust_immutable();
create trigger trust_ledger_immutable before update or delete on trust_ledger_accounts for each row execute function trust_immutable();
create trigger trust_statements_immutable before update or delete on trust_bank_statements for each row execute function trust_immutable();
create trigger trust_statement_lines_immutable before update or delete on trust_statement_lines for each row execute function trust_immutable();
create trigger trust_matches_immutable before update or delete on trust_recon_matches for each row execute function trust_immutable();
create trigger trust_approvals_immutable before update or delete on trust_approvals for each row execute function trust_immutable();

-- Proposals: payload never changes; status only moves forward; posted/rejected are final.
create or replace function trust_tx_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'trust ledger: proposals are never deleted'; end if;
  if (new.kind, new.matter_id, new.bank_account_id, new.amount_cents, new.currency, new.effective_on, new.payee, new.invoice_id,
      new.reverses_entry_id, new.reference, new.memo, new.idempotency_key, new.tx_hash, new.proposed_by, new.proposed_by_agent, new.firm_id)
     is distinct from
     (old.kind, old.matter_id, old.bank_account_id, old.amount_cents, old.currency, old.effective_on, old.payee, old.invoice_id,
      old.reverses_entry_id, old.reference, old.memo, old.idempotency_key, old.tx_hash, old.proposed_by, old.proposed_by_agent, old.firm_id) then
    raise exception 'trust ledger: a proposal''s content cannot change; submit a new proposal';
  end if;
  if old.status in ('posted','rejected') then raise exception 'trust ledger: % proposals are final', old.status; end if;
  if new.status = 'posted' and new.entry_id is null then raise exception 'trust ledger: posted proposal needs its entry'; end if;
  return new;
end $$;
create trigger trust_tx_guard before update or delete on trust_transactions for each row execute function trust_tx_guard();

-- One authority per bank account, fixed once anything depends on it.
create or replace function trust_bank_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'trust ledger: bank accounts are never deleted'; end if;
  if (new.authority, new.currency, new.firm_id) is distinct from (old.authority, old.currency, old.firm_id) and (
       exists (select 1 from trust_journal_entries e where e.bank_account_id = old.id)
       or exists (select 1 from trust_snapshots s where s.bank_account_id = old.id)) then
    raise exception 'trust ledger: authority and currency are fixed once entries or snapshots exist (certified cutover required)';
  end if;
  return new;
end $$;
create trigger trust_bank_guard before update or delete on trust_bank_accounts for each row execute function trust_bank_guard();

create or replace function trust_snapshot_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.bank_account_id is not null and (select authority from trust_bank_accounts where id = new.bank_account_id) <> 'external' then
    raise exception 'trust ledger: account is natively authoritative; external snapshots would create a second authority';
  end if;
  return new;
end $$;
create trigger trust_snapshot_guard before insert or update on trust_snapshots for each row execute function trust_snapshot_guard();

-- The core check, run for every entry at commit (or earlier with SET CONSTRAINTS ... IMMEDIATE).
-- Locks each client ledger in the entry, so concurrent postings against the same funds serialize.
create or replace function trust_check_entry(e_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e record; n int; total bigint; bad int; acct record; bal bigint;
begin
  select je.*, b.authority, b.currency bank_currency into e
    from trust_journal_entries je join trust_bank_accounts b on b.id = je.bank_account_id where je.id = e_id;
  if not found then return; end if;
  if e.authority <> 'native' then raise exception 'trust ledger: account % is held by an external authority; native postings are refused', e.bank_account_id; end if;
  select count(*), coalesce(sum(amount_cents), 0), count(*) filter (where currency <> e.bank_currency)
    into n, total, bad from trust_journal_lines where entry_id = e_id;
  if n < 2 then raise exception 'trust ledger: entry % needs at least two lines', e_id; end if;
  if total <> 0 then raise exception 'trust ledger: entry % is unbalanced by % cents', e_id, total; end if;
  if bad > 0 then raise exception 'trust ledger: entry % mixes currencies', e_id; end if;
  if exists (select 1 from trust_journal_lines l join trust_ledger_accounts a on a.id = l.account_id
              where l.entry_id = e_id and (a.bank_account_id <> e.bank_account_id or a.firm_id <> e.firm_id
                   or (a.kind = 'client' and a.matter_id <> l.matter_id))) then
    raise exception 'trust ledger: entry % touches an account outside its bank account', e_id;
  end if;
  if exists (select 1 from trust_periods p where p.bank_account_id = e.bank_account_id and p.closed_at is not null
              and e.effective_on between p.starts_on and p.ends_on) then
    raise exception 'trust ledger: period containing % is closed', e.effective_on;
  end if;
  for acct in select distinct a.id from trust_journal_lines l join trust_ledger_accounts a on a.id = l.account_id
               where l.entry_id = e_id and a.kind = 'client' order by a.id loop
    perform 1 from trust_ledger_accounts where id = acct.id for update;
    select -coalesce(sum(amount_cents), 0) into bal from trust_journal_lines where account_id = acct.id;
    if bal < 0 then raise exception 'trust ledger: insufficient client funds (balance would be % cents)', bal; end if;
  end loop;
end $$;

create or replace function trust_entry_check_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin perform trust_check_entry(new.id); return null; end $$;
create or replace function trust_line_check_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin perform trust_check_entry(new.entry_id); return null; end $$;
create constraint trigger trust_entry_balanced after insert on trust_journal_entries
  deferrable initially deferred for each row execute function trust_entry_check_trg();
create constraint trigger trust_lines_balanced after insert on trust_journal_lines
  deferrable initially deferred for each row execute function trust_line_check_trg();

-- Periods close only on a balanced reconciliation that covers them, and never reopen.
create or replace function trust_period_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'trust ledger: periods are never deleted'; end if;
  if old.closed_at is not null then raise exception 'trust ledger: period is closed'; end if;
  if (new.starts_on, new.ends_on, new.bank_account_id) is distinct from (old.starts_on, old.ends_on, old.bank_account_id) then
    raise exception 'trust ledger: period dates are fixed';
  end if;
  if new.closed_at is not null and not exists (
       select 1 from trust_reconciliations r where r.id = new.reconciliation_id and r.status = 'balanced'
         and r.bank_account_id = new.bank_account_id and r.as_of = new.ends_on) then
    raise exception 'trust ledger: a period closes only on a balanced three-way reconciliation as of its last day';
  end if;
  return new;
end $$;
create trigger trust_period_guard before update or delete on trust_periods for each row execute function trust_period_guard();


-- Totals for reporting and reconciliation. Includes restricted matters but returns only sums and a count,
-- never identifiers. Trust staff only.
create or replace function trust_totals(b uuid, as_of date default null)
returns table (control_cents bigint, client_sum_cents bigint, hidden_client_ledgers int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not trust_staff() then raise exception 'trust ledger: trust totals are limited to trust approvers'; end if;
  return query
    select coalesce(sum(l.amount_cents) filter (where a.kind = 'bank'), 0)::bigint,
           (-coalesce(sum(l.amount_cents) filter (where a.kind = 'client'), 0))::bigint,
           (select count(*)::int from trust_ledger_accounts ca where ca.bank_account_id = b and ca.kind = 'client' and not can_bill_matter(ca.matter_id))
      from trust_ledger_accounts a
      left join trust_journal_lines l on l.account_id = a.id
      left join trust_journal_entries e on e.id = l.entry_id
     where a.bank_account_id = b and a.firm_id = app_firm() and (as_of is null or e.effective_on is null or e.effective_on <= as_of);
end $$;

-- Three-way reconciliation inside the database, so restricted-matter detail never leaves it.
-- Matches statement lines to unmatched bank-side book lines (reference first, then equal amount within
-- five days), then compares adjusted bank balance, control ledger and the sum of client ledgers.
create or replace function trust_reconcile(stmt uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare s record; r_id uuid := gen_random_uuid(); sl record; m uuid; outstanding bigint; t record; unmatched int; st text;
begin
  if not trust_staff() then raise exception 'trust ledger: reconciliation is limited to trust approvers'; end if;
  select * into s from trust_bank_statements where id = stmt and firm_id = app_firm();
  if not found then raise exception 'trust ledger: statement not found'; end if;
  select * into t from trust_totals(s.bank_account_id, s.period_end);
  insert into trust_reconciliations(id, firm_id, bank_account_id, statement_id, as_of, statement_balance_cents, outstanding_net_cents,
                                    control_balance_cents, client_sum_cents, status, performed_by)
    values (r_id, s.firm_id, s.bank_account_id, s.id, s.period_end, s.closing_balance_cents, 0, t.control_cents, t.client_sum_cents, 'exceptions', app_person());
  for sl in select * from trust_statement_lines where statement_id = s.id and id not in (select statement_line_id from trust_recon_matches) order by posted_on, id loop
    select e.id into m from trust_journal_entries e join trust_journal_lines l on l.entry_id = e.id
       join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'bank'
     where e.bank_account_id = s.bank_account_id and e.effective_on <= s.period_end and l.amount_cents = sl.amount_cents
       and e.id not in (select entry_id from trust_recon_matches)
       and (e.provenance->>'reference' = sl.external_ref or abs(e.effective_on - sl.posted_on) <= 5)
     order by (e.provenance->>'reference' is not distinct from sl.external_ref) desc, abs(e.effective_on - sl.posted_on), e.id limit 1;
    if m is null then
      insert into trust_recon_exceptions(id, firm_id, reconciliation_id, kind, amount_cents, detail)
        values (gen_random_uuid(), s.firm_id, r_id, 'unrecorded_bank_item', sl.amount_cents, 'Bank line ' || sl.posted_on || ' "' || sl.description || '" has no ledger entry');
    else
      insert into trust_recon_matches(reconciliation_id, firm_id, statement_line_id, entry_id) values (r_id, s.firm_id, sl.id, m);
    end if;
  end loop;
  select coalesce(sum(l.amount_cents), 0) into outstanding from trust_journal_entries e join trust_journal_lines l on l.entry_id = e.id
    join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'bank'
   where e.bank_account_id = s.bank_account_id and e.effective_on <= s.period_end and e.id not in (select entry_id from trust_recon_matches);
  update trust_reconciliations set outstanding_net_cents = outstanding where id = r_id;
  perform trust_recon_evaluate(r_id);
  return r_id;
end $$;

-- Balanced only if every exception is explained and the three balances agree after bank-error adjustments.
create or replace function trust_recon_evaluate(r_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare r record; adj bigint; open_n int; diff bigint; st text;
begin
  select * into r from trust_reconciliations where id = r_id and firm_id = app_firm();
  select coalesce(sum(amount_cents) filter (where resolution = 'bank_error'), 0), count(*) filter (where resolved_at is null and kind <> 'difference')
    into adj, open_n from trust_recon_exceptions where reconciliation_id = r_id;
  diff := (r.statement_balance_cents - adj + r.outstanding_net_cents) - r.control_balance_cents;
  delete from trust_recon_exceptions where reconciliation_id = r_id and kind = 'difference' and resolved_at is null;
  if diff <> 0 then
    insert into trust_recon_exceptions(id, firm_id, reconciliation_id, kind, amount_cents, detail)
      values (gen_random_uuid(), r.firm_id, r_id, 'difference', diff, 'Adjusted bank balance differs from the trust control ledger');
  end if;
  if r.control_balance_cents <> r.client_sum_cents then
    insert into trust_recon_exceptions(id, firm_id, reconciliation_id, kind, amount_cents, detail)
      values (gen_random_uuid(), r.firm_id, r_id, 'difference', r.control_balance_cents - r.client_sum_cents, 'Control ledger differs from the sum of client ledgers');
  end if;
  st := case when diff = 0 and r.control_balance_cents = r.client_sum_cents and open_n = 0 then 'balanced' else 'exceptions' end;
  update trust_reconciliations set status = st where id = r_id;
  return st;
end $$;
-- The evaluator clears its own unresolved 'difference' rows before recomputing; allow exactly that.
create or replace function trust_exception_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.kind = 'difference' and old.resolved_at is null then return old; end if;
    raise exception 'trust ledger: reconciliation exceptions are resolved, never removed';
  end if;
  if old.resolved_at is not null
     or (new.kind, new.amount_cents, new.detail, new.reconciliation_id) is distinct from (old.kind, old.amount_cents, old.detail, old.reconciliation_id) then
    raise exception 'trust ledger: reconciliation exceptions are resolved, never edited';
  end if;
  return new;
end $$;
create trigger trust_exception_guard before update or delete on trust_recon_exceptions for each row execute function trust_exception_guard();

-- ---------- RLS ----------
do $$
declare t text;
begin
  foreach t in array array['trust_policies','trust_bank_accounts','trust_periods'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I using (firm_id = app_firm()) with check (firm_id = app_firm())', t);
  end loop;
  foreach t in array array['trust_bank_statements','trust_statement_lines','trust_reconciliations','trust_recon_matches','trust_recon_exceptions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy staff on %I using (firm_id = app_firm() and (app_system() or trust_staff())) with check (firm_id = app_firm())', t);
  end loop;
  foreach t in array array['trust_transactions','trust_journal_entries','trust_journal_lines'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy wall on %I using (firm_id = app_firm() and (app_system() or can_bill_matter(matter_id))) with check (firm_id = app_firm())', t);
  end loop;
end $$;
alter table trust_ledger_accounts enable row level security;
create policy wall on trust_ledger_accounts using (firm_id = app_firm() and (kind = 'bank' or app_system() or can_bill_matter(matter_id))) with check (firm_id = app_firm());
alter table trust_approvals enable row level security;
create policy wall on trust_approvals using (firm_id = app_firm() and exists (select 1 from trust_transactions t where t.id = transaction_id)) with check (firm_id = app_firm());

grant select, insert on trust_policies, trust_bank_accounts, trust_ledger_accounts, trust_periods, trust_transactions, trust_approvals,
  trust_journal_entries, trust_journal_lines, trust_bank_statements, trust_statement_lines, trust_reconciliations,
  trust_recon_matches, trust_recon_exceptions to fido_app;
grant update on trust_policies, trust_periods, trust_transactions, trust_recon_exceptions to fido_app;
grant update (authority, name) on trust_bank_accounts to fido_app;
revoke all on function trust_reconcile(uuid), trust_recon_evaluate(uuid), trust_totals(uuid, date), trust_check_entry(uuid) from public;
grant execute on function trust_reconcile(uuid), trust_recon_evaluate(uuid), trust_totals(uuid, date), trust_staff(uuid) to fido_app;
