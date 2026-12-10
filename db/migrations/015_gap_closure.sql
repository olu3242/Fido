-- B12 gap closure. Additive.
-- G26 office-scoped access (opt-in, narrows manager visibility only), G04 public intake staging,
-- G19 escalation policies, G20 saved reports (definitions only; data is read under the caller's RLS),
-- G21 clause library, G39 platform alerts.

-- ---------- policies: new versioned keys ----------
alter table firm_policies drop constraint firm_policies_key_check;
alter table firm_policies add constraint firm_policies_key_check check (key in ('approvals','jurisdiction','access','intake'));

-- ---------- G26 office-scoped access ----------
alter table matters add column office_id uuid references offices(id);

-- Same rules as before, plus: when the firm's access policy sets office_scoped, a manager's blanket
-- access to non-restricted matters is limited to matters of their own office (or with no office).
-- Owners keep firm-wide oversight of non-restricted matters. Assignments and grants are unchanged.
-- Restricted matters stay assignee/grantee-only for everyone.
create or replace function can_see_matter(m uuid, p uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from matters mt
    join memberships ms on ms.firm_id = mt.firm_id and ms.person_id = coalesce(p, app_person()) and ms.status = 'active'
    where mt.id = m and mt.firm_id = app_firm() and (
      exists (select 1 from matter_assignments a where a.matter_id = mt.id and a.person_id = ms.person_id and a.ended_at is null)
      or exists (select 1 from matter_grants g where g.matter_id = mt.id and g.person_id = ms.person_id and g.revoked_at is null)
      or (not mt.restricted and exists (
            select 1 from role_grants r where r.firm_id = mt.firm_id and r.person_id = ms.person_id and r.revoked_at is null
              and (r.role = 'owner' or (r.role = 'manager' and (
                    mt.office_id is null or mt.office_id is not distinct from ms.office_id
                    or not coalesce((select (fp.value->>'office_scoped')::boolean from firm_policies fp
                                      where fp.firm_id = mt.firm_id and fp.key = 'access' order by fp.version desc limit 1), false))))))
    ))
$$;

-- ---------- G04 public intake (staging; untrusted until intake staff accept it) ----------
create table public_intake_submissions (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references firms(id),
  name text not null check (length(name) between 2 and 120),
  email text not null check (length(email) between 3 and 254),
  email_norm text not null,
  phone text check (length(phone) <= 40),
  practice_area text check (length(practice_area) <= 60),
  summary text not null check (length(summary) between 10 and 1000),
  consent_version text not null,
  status text not null default 'new' check (status in ('new','accepted','declined','spam')),
  matter_id uuid references matters(id),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text check (length(decision_note) <= 500),
  created_at timestamptz not null default now(),
  check ((status = 'accepted') = (matter_id is not null))
);
create unique index public_intake_open_dedup on public_intake_submissions(firm_id, email_norm) where status = 'new';

-- Public entry point. The token hash is the latest 'intake' policy of a firm that enabled public intake.
-- Production firms are refused until production certification. Outcome strings are generic.
create or replace function public_intake_submit(p_token_hash text, p_name text, p_email text, p_phone text,
  p_area text, p_summary text, p_consent text) returns text
language plpgsql security definer set search_path = public as $$
declare f uuid; env text;
begin
  select x.firm_id into f from (
    select distinct on (fp.firm_id) fp.firm_id, fp.value from firm_policies fp where fp.key = 'intake' order by fp.firm_id, fp.version desc) x
   where coalesce((x.value->>'enabled')::boolean, false) and x.value->>'token_hash' = p_token_hash;
  if f is null then return 'unavailable'; end if;
  select environment into env from firms where id = f;
  if env = 'production' then return 'unavailable'; end if;
  insert into public_intake_submissions(firm_id, name, email, email_norm, phone, practice_area, summary, consent_version)
    values (f, p_name, p_email, lower(trim(p_email)), nullif(p_phone, ''), nullif(p_area, ''), p_summary, p_consent)
    on conflict (firm_id, email_norm) where status = 'new' do nothing;
  return case when found then 'received' else 'duplicate' end;
end $$;

-- ---------- G19 escalation policies ----------
create table escalation_policies (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references firms(id),
  trigger text not null check (trigger in ('approval_pending','deadline_unverified','task_overdue')),
  after_hours int not null check (after_hours between 1 and 720),
  notify_role text not null check (notify_role in ('owner','manager','responsible_lawyer')),
  active boolean not null default true,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create table escalations (
  firm_id uuid not null references firms(id),
  policy_id uuid not null references escalation_policies(id),
  subject_id uuid not null,
  matter_id uuid not null references matters(id),
  recipient_id uuid not null references persons(id),
  created_at timestamptz not null default now(),
  primary key (policy_id, subject_id, recipient_id)
);

-- Worker sweep. Recipients must be able to see the matter (restricted matters and office scope hold),
-- each (policy, subject, recipient) escalates once, and agents are never recipients.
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

-- ---------- G20 saved reports ----------
create table saved_reports (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references firms(id),
  name text not null check (length(name) between 3 and 80),
  dataset text not null check (dataset in ('matters','tasks','invoices','time_entries')),
  columns text[] not null check (cardinality(columns) between 1 and 12),
  filters jsonb not null default '{}',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (firm_id, name)
);

-- ---------- G21 clause library ----------
create table document_clauses (
  firm_id uuid not null references firms(id),
  key text not null check (key ~ '^[a-z0-9_]{3,40}$'),
  version int not null check (version > 0),
  title text not null check (length(title) between 3 and 160),
  body text not null check (length(body) between 1 and 20000),
  condition jsonb,
  status text not null check (status in ('active','retired')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (firm_id, key, version)
);
create unique index one_active_clause on document_clauses(firm_id, key) where status = 'active';

-- ---------- G39 platform alerts (platform staff only) ----------
create table ops_alerts (
  id bigserial primary key,
  kind text not null check (kind in ('worker_stale','jobs_dead','security_spike','webhook_rejections','server_errors')),
  severity text not null check (severity in ('warning','critical')),
  detail jsonb not null default '{}',
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  delivery text not null check (delivery in ('not_configured','sent','failed')),
  delivery_detail text
);
create unique index one_open_alert on ops_alerts(kind) where resolved_at is null;

-- ---------- RLS + grants ----------
alter table public_intake_submissions enable row level security;
create policy intake on public_intake_submissions using (firm_id = app_firm() and exists (
  select 1 from role_grants r join memberships ms on ms.person_id = r.person_id and ms.firm_id = r.firm_id and ms.status = 'active'
   where r.firm_id = app_firm() and r.person_id = app_person() and r.revoked_at is null and r.role in ('intake','manager','owner')))
  with check (firm_id = app_firm());
alter table escalation_policies enable row level security;
create policy admin_read on escalation_policies for select using (firm_id = app_firm());
create policy admin_write on escalation_policies for insert with check (firm_id = app_firm() and firm_admin());
create policy admin_update on escalation_policies for update using (firm_id = app_firm() and firm_admin());
alter table escalations enable row level security;
create policy wall on escalations using (firm_id = app_firm() and can_see_matter(matter_id));
alter table saved_reports enable row level security;
create policy tenant on saved_reports using (firm_id = app_firm()) with check (firm_id = app_firm());
alter table document_clauses enable row level security;
create policy tenant on document_clauses using (firm_id = app_firm()) with check (firm_id = app_firm());
alter table ops_alerts enable row level security;
create policy platform on ops_alerts using (is_platform_admin()) with check (is_platform_admin());

grant select on public_intake_submissions to fido_app;
grant update (status, matter_id, decided_by, decided_at, decision_note) on public_intake_submissions to fido_app;
grant select, insert on escalation_policies to fido_app;
grant update (active) on escalation_policies to fido_app;
grant select on escalations to fido_app;
grant select, insert, delete on saved_reports to fido_app;
grant select, insert on document_clauses to fido_app;
grant update (status) on document_clauses to fido_app;
grant select on ops_alerts to fido_app;
grant execute on function public_intake_submit(text, text, text, text, text, text, text) to fido_app;
