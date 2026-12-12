-- 023: collected-funds rule (G15). A deposit can carry a date its funds clear; until that date, and unless a
-- reconciliation has matched it to the bank statement, those funds stay on the client ledger but cannot be paid out.
-- Policy deposit_hold_days sets the default hold (0 = funds clear on deposit, the previous behaviour).
alter table trust_policies add column if not exists deposit_hold_days int not null default 0 check (deposit_hold_days between 0 and 30);
alter table trust_transactions add column if not exists clears_on date;
alter table trust_transactions add constraint trust_tx_clears_on check (clears_on is null or (kind = 'deposit' and clears_on >= effective_on));

-- Posted deposits on one client ledger whose funds have not cleared: before their clears_on date, not matched to a
-- statement line, not reversed. Runs with the caller's rights (RLS applies); the ledger check below runs as definer.
create or replace function trust_uncleared_cents(p_bank uuid, p_matter uuid) returns bigint
language sql stable set search_path = public as $$
  select coalesce(sum(t.amount_cents), 0)::bigint from trust_transactions t join trust_journal_entries je on je.transaction_id = t.id
   where t.kind = 'deposit' and t.clears_on > current_date and je.bank_account_id = p_bank and je.matter_id = p_matter
     and not exists (select 1 from trust_recon_matches rm where rm.entry_id = je.id)
     and not exists (select 1 from trust_journal_entries r where r.reverses_entry_id = je.id)
$$;

create or replace function trust_check_entry(e_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e record; n int; total bigint; bad int; acct record; bal bigint; held bigint;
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
    -- Collected-funds rule: money leaves only from cleared funds. A bounced deposit is undone by a reversal, which is not an outflow here.
    if e.kind in ('disbursement','earned_fee_transfer','refund') then
      select trust_uncleared_cents(e.bank_account_id, e.matter_id) into held;
      if bal - held < 0 then raise exception 'trust ledger: uncleared funds (available would be % cents; % cents still clearing)', bal - held, held; end if;
    end if;
  end loop;
end $$;

-- clears_on joins the immutable payload of a proposal.
create or replace function trust_tx_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'trust ledger: proposals are never deleted'; end if;
  if (new.kind, new.matter_id, new.bank_account_id, new.amount_cents, new.currency, new.effective_on, new.payee, new.invoice_id,
      new.reverses_entry_id, new.reference, new.memo, new.idempotency_key, new.tx_hash, new.proposed_by, new.proposed_by_agent, new.firm_id, new.clears_on)
     is distinct from
     (old.kind, old.matter_id, old.bank_account_id, old.amount_cents, old.currency, old.effective_on, old.payee, old.invoice_id,
      old.reverses_entry_id, old.reference, old.memo, old.idempotency_key, old.tx_hash, old.proposed_by, old.proposed_by_agent, old.firm_id, old.clears_on) then
    raise exception 'trust ledger: a proposal''s content cannot change; submit a new proposal';
  end if;
  if old.status in ('posted','rejected') then raise exception 'trust ledger: % proposals are final', old.status; end if;
  if new.status = 'posted' and new.entry_id is null then raise exception 'trust ledger: posted proposal needs its entry'; end if;
  return new;
end $$;
