-- 024: client trust statement in the portal (G10/G14). Trust stays out of the portal unless the firm grants the
-- explicit 'trust' scope on a matter. The client then sees that matter's native client ledger: posted entries only,
-- with date, kind, memo, payee, amount and whether deposited funds are still clearing. Never proposals, approvers,
-- staff names, other matters, firm totals or external-authority snapshots.
alter table portal_grants drop constraint if exists portal_grants_scopes_check;
alter table portal_grants add constraint portal_grants_scopes_check
  check (scopes <@ array['progress','messages','documents','tasks','invoices','signatures','scheduling','trust']::text[] and cardinality(scopes) > 0);

create or replace function portal_trust_ledger(p_matter uuid)
returns table (entry_id uuid, account text, effective_on date, kind text, memo text, payee text, change_cents bigint, clears_on date, held boolean, posted_at timestamptz)
language sql stable security definer set search_path = public as $$
  select je.id, b.name, je.effective_on, je.kind, je.memo, je.provenance->>'payee', (-l.amount_cents)::bigint,
         t.clears_on,
         (je.kind = 'deposit' and t.clears_on > current_date and not exists (select 1 from trust_recon_matches rm where rm.entry_id = je.id)
            and not exists (select 1 from trust_journal_entries r where r.reverses_entry_id = je.id)),
         je.posted_at
    from trust_journal_entries je
    join trust_journal_lines l on l.entry_id = je.id
    join trust_ledger_accounts a on a.id = l.account_id and a.kind = 'client' and a.matter_id = p_matter
    join trust_bank_accounts b on b.id = je.bank_account_id and b.authority = 'native'
    join trust_transactions t on t.id = je.transaction_id
   where je.matter_id = p_matter and je.firm_id = app_firm() and app_portal() is not null and portal_can(app_portal(), p_matter, 'trust')
   order by b.name, je.effective_on, je.posted_at, je.id
$$;
