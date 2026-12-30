-- B48: explicit, audited disposition of tracked work already covered by an approved
-- configured flat fee. No historical backfill, extra invoice lines, charges, or provider calls.
alter table public.time_entries drop constraint time_entries_status_check;
alter table public.time_entries add constraint time_entries_status_check
  check (status in ('unbilled','billed','written_off','included_flat_fee'));
alter table public.time_entries add column included_reason text,
  add column included_by uuid,
  add column included_at timestamptz,
  add column included_invoice_version int,
  add column included_invoice_hash text;
alter table public.time_entries add constraint time_flat_fee_inclusion_metadata check (
  (status = 'included_flat_fee' and billable and invoice_id is not null and included_by is not null
    and included_at is not null and included_invoice_version is not null and included_invoice_version > 0 and included_invoice_hash is not null
    and length(included_invoice_hash)=64 and included_reason is not null and length(included_reason) between 5 and 300)
  or (status <> 'included_flat_fee' and included_reason is null and included_by is null
    and included_at is null and included_invoice_version is null and included_invoice_hash is null)
);

-- Retain the existing RLS and request role. An invoker-only guard also enforces the
-- transition and appends its audit event for direct SQL in the authorized request role.
create function public.guard_flat_fee_time_inclusion() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, pg_temp as $$
declare approved record;
begin
  if tg_op = 'INSERT' then
    if new.status = 'included_flat_fee' then
      raise exception 'billing: record time before including it in a flat fee';
    end if;
    return new;
  end if;
  if old.status = 'included_flat_fee' then
    if new is distinct from old then raise exception 'billing: included time history is immutable'; end if;
    return new;
  end if;
  if new.status <> 'included_flat_fee' then return new; end if;
  if old.status <> 'unbilled' or not old.billable or old.invoice_id is not null
    or (new.id,new.firm_id,new.matter_id,new.person_id,new.work_date,new.minutes,new.description,
        new.rate_cents,new.amount_cents,new.billable,new.created_at)
       is distinct from
       (old.id,old.firm_id,old.matter_id,old.person_id,old.work_date,old.minutes,old.description,
        old.rate_cents,old.amount_cents,old.billable,old.created_at) then
    raise exception 'billing: only unchanged unbilled billable time can be included';
  end if;
  if old.firm_id is distinct from app_firm() or app_person() is null or app_system()
    or not can_bill_matter(old.matter_id)
    or not exists(select 1 from public.role_grants r join public.memberships ms
        on ms.firm_id=r.firm_id and ms.person_id=r.person_id and ms.status='active'
        where r.firm_id=old.firm_id and r.person_id=app_person() and r.revoked_at is null
          and r.role in ('owner','finance')) then
    raise exception 'billing: authorized finance or owner must record flat-fee inclusion';
  end if;
  if new.included_reason is null or length(btrim(new.included_reason)) not between 5 and 300 then
    raise exception 'billing: document the flat-fee inclusion reason';
  end if;
  select i.version, i.version_hash into approved
    from public.invoices i
    join public.matters m on m.id=i.matter_id and m.firm_id=i.firm_id
    join public.workflow_templates w on w.id=m.workflow_template_id and w.firm_id=m.firm_id
    where i.id=new.invoice_id and i.firm_id=old.firm_id and i.matter_id=old.matter_id
      and m.stage in ('active','closing','reopened')
      and w.definition ? 'practice' and w.definition->'billing'->>'type'='flat'
      and i.billing_type='flat' and i.status in ('sent','partially_paid','paid','paid_simulated')
      and i.version_hash is not null and i.approved_hash=i.version_hash
      and i.version_hash=new.included_invoice_hash
    for update of i;
  if not found then raise exception 'billing: use the exact approved, sent flat-fee invoice on this matter'; end if;
  new.included_reason := btrim(new.included_reason);
  new.included_by := app_person();
  new.included_at := now();
  new.included_invoice_version := approved.version;
  new.included_invoice_hash := approved.version_hash;
  insert into public.audit_events(firm_id,actor_person,action,subject_type,subject_id,matter_id,data)
    values(old.firm_id,app_person(),'billing.time_included_flat_fee','time_entry',old.id::text,old.matter_id,
      jsonb_build_object('invoice',new.invoice_id,'version',approved.version,'hash',approved.version_hash,
        'reason',new.included_reason,'minutes',old.minutes,'rate_cents',old.rate_cents,
        'tracked_value_cents',old.amount_cents,'additional_charge_cents',0));
  return new;
end $$;
revoke all on function public.guard_flat_fee_time_inclusion() from public;
grant execute on function public.guard_flat_fee_time_inclusion() to fido_app;
create trigger time_flat_fee_inclusion_guard before insert or update on public.time_entries
  for each row execute function public.guard_flat_fee_time_inclusion();
