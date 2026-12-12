-- 025: opening trust balances (MIG19). A firm moving to Fido carries each client's trust balance over from its
-- previous system as one approved entry per client ledger, dated the cutover day. The money was already in the
-- bank, so reconciliation treats an opening entry (and a reversal of one) as reflected in the bank's balance:
-- it is never an outstanding item and never matched to a statement line. A person proposes it citing its
-- source, a different trust approver approves it, always (whatever the policy's kinds), and agents cannot
-- propose it. Migration still never posts: it only prefills proposals for people to approve.
alter table trust_transactions drop constraint trust_transactions_kind_check;
alter table trust_transactions add constraint trust_transactions_kind_check
  check (kind in ('deposit','disbursement','earned_fee_transfer','refund','reversal','opening_balance'));
alter table trust_transactions add constraint trust_opening_source
  check (kind <> 'opening_balance' or (proposed_by is not null and proposed_by_agent is null and length(btrim(coalesce(reference, ''))) >= 3));
create unique index if not exists trust_one_live_opening on trust_transactions(bank_account_id, matter_id)
  where kind = 'opening_balance' and status in ('proposed','approved');

create or replace function trust_is_opening(p_entry uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trust_journal_entries e left join trust_journal_entries o on o.id = e.reverses_entry_id
                  where e.id = p_entry and (e.kind = 'opening_balance' or o.kind = 'opening_balance'))
$$;
grant execute on function trust_is_opening(uuid) to fido_app;

create or replace function trust_check_entry(e_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e record; n int; total bigint; bad int; acct record; bal bigint; held bigint; first_other date; last_open date;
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
  -- Opening balances (025): carried over from the firm's previous system as of the cutover date, before any
  -- other activity on the account and before its first closed period; one live opening per client ledger.
  if e.kind = 'opening_balance' then
    if exists (select 1 from trust_periods p where p.bank_account_id = e.bank_account_id and p.closed_at is not null) then
      raise exception 'trust ledger: opening balance refused: the account already has a closed period';
    end if;
    select min(x.effective_on) into first_other from trust_journal_entries x
     where x.bank_account_id = e.bank_account_id and not trust_is_opening(x.id);
    if first_other is not null and e.effective_on > first_other then
      raise exception 'trust ledger: opening balance refused: it is dated % but the account has activity from %', e.effective_on, first_other;
    end if;
    if exists (select 1 from trust_journal_entries x where x.bank_account_id = e.bank_account_id and x.matter_id = e.matter_id
                and x.kind = 'opening_balance' and x.id <> e.id and not exists (select 1 from trust_journal_entries r where r.reverses_entry_id = x.id)) then
      raise exception 'trust ledger: opening balance refused: this client ledger already has one';
    end if;
    if not exists (select 1 from trust_journal_lines l join trust_ledger_accounts a on a.id = l.account_id
                    where l.entry_id = e_id and a.kind = 'bank' and l.amount_cents > 0) then
      raise exception 'trust ledger: opening balance refused: it must add funds to the bank account';
    end if;
  elsif not trust_is_opening(e_id) then
    select max(x.effective_on) into last_open from trust_journal_entries x
     where x.bank_account_id = e.bank_account_id and x.kind = 'opening_balance';
    if last_open is not null and e.effective_on < last_open then
      raise exception 'trust ledger: entries cannot be dated before the account''s opening balances (%)', last_open;
    end if;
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
       and e.id not in (select entry_id from trust_recon_matches) and not trust_is_opening(e.id)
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
   where e.bank_account_id = s.bank_account_id and e.effective_on <= s.period_end and e.id not in (select entry_id from trust_recon_matches)
     and not trust_is_opening(e.id);
  update trust_reconciliations set outstanding_net_cents = outstanding where id = r_id;
  perform trust_recon_evaluate(r_id);
  return r_id;
end $$;
