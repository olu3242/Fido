-- Task delegation grants access to the assigned task, not to its matter's legal contents.
-- Restricted matters still require current matter access; inactive members get no fallback.
create function task_matter_available(p_matter uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from matters m join memberships ms on ms.firm_id = m.firm_id
      and ms.person_id = app_person() and ms.status = 'active'
    where m.id = p_matter and m.firm_id = app_firm()
      and (not m.restricted or can_see_matter(m.id)))
$$;
revoke all on function task_matter_available(uuid) from public;
grant execute on function task_matter_available(uuid) to fido_app;
drop policy wall on tasks;
create policy wall on tasks
  using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id)
    or (assignee_id = app_person() and task_matter_available(matter_id))))
  with check (firm_id = app_firm() and (app_system() or can_see_matter(matter_id)
    or (assignee_id = app_person() and task_matter_available(matter_id))));

-- Acquire the matter-before-task lock for an already authorized task without widening
-- matters RLS or returning legal contents. Recheck access after waiting for the lock.
create function task_lock_matter(p_task uuid) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare m uuid;
begin
  select t.matter_id into m from tasks t where t.id = p_task and t.firm_id = app_firm()
    and (can_see_matter(t.matter_id) or (t.assignee_id = app_person() and task_matter_available(t.matter_id)));
  if not found then return null; end if;
  perform 1 from matters where id = m and firm_id = app_firm() for update;
  if not found or not exists (
    select 1 from tasks t where t.id = p_task and t.firm_id = app_firm() and t.matter_id = m
      and (can_see_matter(t.matter_id) or (t.assignee_id = app_person() and task_matter_available(t.matter_id)))) then return null; end if;
  return m;
end $$;
revoke all on function task_lock_matter(uuid) from public;
grant execute on function task_lock_matter(uuid) to fido_app;

-- Completing a delegated next action cannot expose other tasks or staff assignments. This
-- bounded repair maintains BR1 after an authorized completion in this very transaction;
-- it returns no confidential data and cannot alter another firm's or a hidden matter.
create function task_advance_next(p_task uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tasks%rowtype; s text; n uuid; responsible uuid;
begin
  select * into t from tasks where id = p_task and firm_id = app_firm()
    and status = 'done' and completed_by = app_person() and completed_at = now();
  if not found or not task_matter_available(t.matter_id) then
    raise exception 'tasks: an authorized task completion is required';
  end if;
  select stage into s from matters where id = t.matter_id and firm_id = app_firm() for update;
  if s not in ('inquiry','triage','conflict_review','engagement','opening','active','closing','reopened') then return; end if;
  if exists (select 1 from tasks where matter_id = t.matter_id and status = 'open' and is_next) then return; end if;
  select id into n from tasks where matter_id = t.matter_id and status = 'open'
    order by due_on nulls last, created_at, id limit 1;
  if n is not null then
    update tasks set is_next = true where id = n;
  else
    select a.person_id into responsible from matter_assignments a
      join memberships m on m.firm_id = a.firm_id and m.person_id = a.person_id and m.status = 'active'
      join role_grants r on r.firm_id = a.firm_id and r.person_id = a.person_id and r.role = 'lawyer' and r.revoked_at is null
      where a.matter_id = t.matter_id and a.kind = 'responsible' and a.ended_at is null limit 1;
    insert into tasks(id, firm_id, matter_id, title, assignee_id, due_on, is_next)
      values (gen_random_uuid(), t.firm_id, t.matter_id, 'Decide the next step', responsible, current_date + 2, true);
  end if;
end $$;
revoke all on function task_advance_next(uuid) from public;
grant execute on function task_advance_next(uuid) to fido_app;
