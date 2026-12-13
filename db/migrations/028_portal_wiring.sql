-- 028: wire the client portal into the rest of Fido.
-- 1. Client activity (a message, a file, an appointment request) notifies the matter team in-app. Only
--    current team members who can see the matter are notified (restricted walls hold), the text carries no
--    client content, and an unread notification of the same kind is not repeated.
-- 2. A firm escalation policy can fire when a client item waits too long (trigger 'client_waiting').
create or replace function portal_notify_team() returns trigger
language plpgsql security definer set search_path = public as $$
declare what text; num text; msg text; p record;
begin
  if tg_table_name = 'portal_messages' then
    if new.direction <> 'from_client' then return new; end if;
    what := 'new client message';
  elsif tg_table_name = 'portal_uploads' then what := 'client file to review';
  else what := 'appointment request';
  end if;
  select m.number into num from matters m where m.id = new.matter_id;
  msg := 'Client portal: ' || what || ' on ' || num;
  for p in
    select distinct ma.person_id from matter_assignments ma
     where ma.matter_id = new.matter_id and ma.ended_at is null and ma.kind in ('responsible','assigned','team','backup')
       and can_see_matter(new.matter_id, ma.person_id)
  loop
    if not exists (select 1 from notifications n where n.recipient_id = p.person_id and n.matter_id = new.matter_id and n.status = 'pending' and n.body = msg) then
      insert into notifications(id, firm_id, recipient_id, matter_id, urgent, body) values (gen_random_uuid(), new.firm_id, p.person_id, new.matter_id, false, msg);
    end if;
  end loop;
  return new;
end $$;
create trigger portal_message_notify after insert on portal_messages for each row execute function portal_notify_team();
create trigger portal_upload_notify after insert on portal_uploads for each row execute function portal_notify_team();
create trigger portal_appointment_notify after insert on portal_appointments for each row execute function portal_notify_team();

-- Whether the matter's client can see invoices in the portal (finance cannot read portal grants under RLS;
-- this answers only yes/no for a matter in the caller's firm).
create or replace function portal_shows_invoices(m uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from portal_grants g join portal_accounts pa on pa.id = g.account_id join matters mt on mt.id = g.matter_id
   where g.matter_id = m and mt.firm_id = app_firm() and g.firm_id = app_firm() and g.revoked_at is null and 'invoices' = any(g.scopes)
     and pa.status <> 'disabled' and pa.client_id = mt.client_id)
$$;
grant execute on function portal_shows_invoices(uuid) to fido_app;

-- The compliance agent (system context) counts client items waiting at closeout. portal_appointments was the
-- remaining portal table without an app_system() read clause (portal_messages got one in 019). Reads only;
-- the write check is unchanged.
drop policy appts on portal_appointments;
create policy appts on portal_appointments
  using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id) or (account_id = app_portal() and portal_can(account_id, matter_id, 'scheduling'))))
  with check (firm_id = app_firm() and (can_see_matter(matter_id) or (account_id = app_portal() and portal_can(account_id, matter_id, 'scheduling'))));

-- Recipients read their own inbox (policy 'recipient'); marking read is a status change, nothing else.
create index if not exists notifications_inbox on notifications (recipient_id, status, created_at desc);

alter table escalation_policies drop constraint escalation_policies_trigger_check;
alter table escalation_policies add constraint escalation_policies_trigger_check
  check (trigger in ('approval_pending','deadline_unverified','task_overdue','client_waiting'));

create or replace function run_escalations() returns int
language plpgsql security definer set search_path = public as $$
declare pol record; s record; r record; n int := 0; prev text := current_setting('app.firm_id', true);
begin
  for pol in select * from escalation_policies where active order by firm_id loop
    perform set_config('app.firm_id', pol.firm_id::text, true);
    for s in
      select a.id subject, a.matter_id, 'Approval waiting over ' || pol.after_hours || 'h: ' || a.kind label
        from actions a where pol.trigger = 'approval_pending' and a.firm_id = pol.firm_id and a.status = 'proposed' and a.created_at < now() - make_interval(hours => pol.after_hours)
      union all
      select d.id, d.matter_id, 'Candidate deadline unverified over ' || pol.after_hours || 'h: ' || d.title
        from deadlines d where pol.trigger = 'deadline_unverified' and d.firm_id = pol.firm_id and d.status = 'candidate' and d.created_at < now() - make_interval(hours => pol.after_hours)
      union all
      select t.id, t.matter_id, 'Task overdue over ' || pol.after_hours || 'h: ' || t.title
        from tasks t where pol.trigger = 'task_overdue' and t.firm_id = pol.firm_id and t.status = 'open' and t.due_on is not null
         and t.due_on::timestamptz + make_interval(hours => pol.after_hours) < now()
      union all
      select x.id, x.matter_id, 'Client waiting over ' || pol.after_hours || 'h: ' || x.what
        from (select pm.id, pm.matter_id, pm.firm_id, pm.created_at, 'unread client message' what from portal_messages pm where pm.direction = 'from_client' and pm.read_at is null
              union all select pu.id, pu.matter_id, pu.firm_id, pu.created_at, 'client file to review' from portal_uploads pu where pu.status = 'received'
              union all select pa.id, pa.matter_id, pa.firm_id, pa.created_at, 'appointment request' from portal_appointments pa where pa.status = 'requested') x
       where pol.trigger = 'client_waiting' and x.firm_id = pol.firm_id and x.created_at < now() - make_interval(hours => pol.after_hours)
    loop
      for r in
        select distinct x.person_id from (
          select g.person_id from role_grants g join memberships ms on ms.person_id = g.person_id and ms.firm_id = g.firm_id and ms.status = 'active'
           where pol.notify_role in ('owner','manager') and g.firm_id = pol.firm_id and g.role = pol.notify_role and g.revoked_at is null
          union
          select ma.person_id from matter_assignments ma
           where pol.notify_role = 'responsible_lawyer' and ma.matter_id = s.matter_id and ma.kind = 'responsible' and ma.ended_at is null) x
         where can_see_matter(s.matter_id, x.person_id)
      loop
        insert into escalations(firm_id, policy_id, subject_id, matter_id, recipient_id) values (pol.firm_id, pol.id, s.subject, s.matter_id, r.person_id)
          on conflict do nothing;
        if found then
          insert into notifications(id, firm_id, recipient_id, matter_id, urgent, body) values (gen_random_uuid(), pol.firm_id, r.person_id, s.matter_id, true, 'Escalation: ' || s.label);
          insert into audit_events(firm_id, actor_person, actor_agent, action, subject_type, subject_id, matter_id, data)
            values (pol.firm_id, null, 'escalation-policy', 'escalation.sent', pol.trigger, s.subject::text, s.matter_id, jsonb_build_object('policy', pol.id, 'recipient', r.person_id));
          n := n + 1;
        end if;
      end loop;
    end loop;
  end loop;
  perform set_config('app.firm_id', coalesce(prev, ''), true);
  return n;
end $$;
