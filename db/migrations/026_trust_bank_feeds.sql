-- 026: bank feeds for native trust accounts (G15). A feed brings the bank's recent activity in between
-- statements so a trust approver sees unrecorded items early. Feed lines are evidence, never a ledger: they
-- post nothing, never clear held deposits, never stand in for a statement, and never close a period. Only an
-- imported statement reconciles. No live provider is selected, so the only provider is 'mock', whose lines
-- are synthetic and labelled so. A live provider is added here only once it is selected and certified.
create table trust_bank_feeds (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  bank_account_id uuid not null unique references trust_bank_accounts(id),
  provider text not null check (provider in ('mock')),
  mode text not null check (mode in ('mock')),
  status text not null default 'active' check (status in ('active','paused')),
  cursor text,
  last_synced_at timestamptz,
  last_status text check (last_status in ('ok','failed')),
  last_error text,
  connected_by uuid not null references persons(id),
  connected_at timestamptz not null default now()
);

create table trust_feed_lines (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  feed_id uuid not null references trust_bank_feeds(id),
  provider_txn_id text not null check (length(provider_txn_id) between 1 and 120),
  posted_on date not null,
  amount_cents bigint not null check (amount_cents <> 0),
  description text not null check (length(description) between 1 and 200),
  pending boolean not null,
  mode text not null check (mode in ('mock')),
  removed_at timestamptz,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (feed_id, provider_txn_id)
);
create index trust_feed_lines_feed_posted on trust_feed_lines (feed_id, posted_on);

-- Every sync is recorded, failed ones too. One record per idempotency key: a replayed request is a no-op.
create table trust_feed_syncs (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  feed_id uuid not null references trust_bank_feeds(id),
  idempotency_key text not null,
  status text not null check (status in ('ok','failed')),
  pages int not null default 0,
  added int not null default 0,
  modified int not null default 0,
  removed int not null default 0,
  cursor_before text,
  cursor_after text,
  error text,
  run_by uuid references persons(id),
  run_at timestamptz not null default now(),
  unique (feed_id, idempotency_key)
);
create index trust_feed_syncs_feed on trust_feed_syncs (feed_id, run_at desc);
create index trust_feed_lines_firm_id_fk_idx on trust_feed_lines (firm_id);
create index trust_feed_syncs_firm_id_fk_idx on trust_feed_syncs (firm_id);
create index trust_bank_feeds_firm_id_fk_idx on trust_bank_feeds (firm_id);
create index trust_bank_feeds_connected_by_fk_idx on trust_bank_feeds (connected_by);
create index trust_feed_syncs_run_by_fk_idx on trust_feed_syncs (run_by);

-- A feed line keeps its identity; only what the bank later reports about it (posting, correction, removal) changes.
create or replace function trust_feed_line_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'trust ledger: feed lines are marked removed, never deleted'; end if;
  if (new.id, new.firm_id, new.feed_id, new.provider_txn_id, new.mode, new.first_seen_at) is distinct from
     (old.id, old.firm_id, old.feed_id, old.provider_txn_id, old.mode, old.first_seen_at) then
    raise exception 'trust ledger: a feed line''s identity cannot change';
  end if;
  return new;
end $$;
create trigger trust_feed_line_guard before update or delete on trust_feed_lines for each row execute function trust_feed_line_guard();
create trigger trust_feed_syncs_immutable before update or delete on trust_feed_syncs for each row execute function trust_immutable();

-- A feed attaches only to a native account of the same firm.
create or replace function trust_feed_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from trust_bank_accounts b where b.id = new.bank_account_id and b.firm_id = new.firm_id and b.authority = 'native') then
    raise exception 'trust ledger: a bank feed attaches only to a native trust account of the same firm';
  end if;
  if tg_op = 'UPDATE' and (new.bank_account_id, new.firm_id, new.provider, new.mode, new.connected_by, new.connected_at)
     is distinct from (old.bank_account_id, old.firm_id, old.provider, old.mode, old.connected_by, old.connected_at) then
    raise exception 'trust ledger: a feed''s account, provider and mode are fixed; disconnect and connect again';
  end if;
  return new;
end $$;
create trigger trust_feed_guard before insert or update on trust_bank_feeds for each row execute function trust_feed_guard();

-- Bank lines are firm-level, like statement lines: trust approvers only.
do $$
declare t text;
begin
  foreach t in array array['trust_bank_feeds','trust_feed_lines','trust_feed_syncs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy staff on %I using (firm_id = app_firm() and (app_system() or trust_staff())) with check (firm_id = app_firm() and (app_system() or trust_staff()))', t);
  end loop;
end $$;
grant select, insert on trust_bank_feeds, trust_feed_lines, trust_feed_syncs to fido_app;
grant update (status, cursor, last_synced_at, last_status, last_error) on trust_bank_feeds to fido_app;
grant update (posted_on, amount_cents, description, pending, removed_at, updated_at) on trust_feed_lines to fido_app;

-- Which feed lines already have a ledger entry: a bank-side entry of the same amount, by reference or within
-- five days. Runs as definer so restricted matters stay closed: it returns only whether a line is recorded and,
-- when the caller may open that matter, its number. Openings are never matched (they predate the feed).
create or replace function trust_feed_status(p_feed uuid)
returns table (line_id uuid, recorded boolean, matter_number text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not trust_staff() then raise exception 'trust ledger: bank feeds are limited to trust approvers'; end if;
  return query
    select fl.id, m.id is not null, case when m.id is not null and can_bill_matter(m.matter_id) then mt.number end
      from trust_feed_lines fl join trust_bank_feeds f on f.id = fl.feed_id
      left join lateral (
        select e.id, e.matter_id from trust_journal_entries e join trust_journal_lines l on l.entry_id = e.id
          join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'bank'
         where e.bank_account_id = f.bank_account_id and l.amount_cents = fl.amount_cents and not trust_is_opening(e.id)
           and (e.provenance->>'reference' is not null and e.provenance->>'reference' = fl.provider_txn_id or abs(e.effective_on - fl.posted_on) <= 5)
         order by abs(e.effective_on - fl.posted_on), e.id limit 1) m on true
      left join matters mt on mt.id = m.matter_id
     where fl.feed_id = p_feed and f.firm_id = app_firm() and fl.removed_at is null;
end $$;
revoke all on function trust_feed_status(uuid) from public;
grant execute on function trust_feed_status(uuid) to fido_app;
