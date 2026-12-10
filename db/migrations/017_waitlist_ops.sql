-- B17: early-access operations. Demo scheduling, migration-interest assessment (categorical only, so no
-- client or matter information can be collected through the public pipeline), and purge coverage.
-- Platform-administrator RLS, like the other waitlist tables. Additive.

create table waitlist_demos (
  id uuid primary key,
  registration_id uuid not null references waitlist_registrations(id),
  scheduled_for timestamptz not null,
  duration_min int not null check (duration_min between 15 and 120),
  channel text not null check (channel in ('video','phone')),
  status text not null default 'scheduled' check (status in ('scheduled','completed','no_show','cancelled')),
  scheduled_by uuid not null references persons(id),
  outcome_note text check (length(outcome_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One open slot per lead: rescheduling cancels the old one first.
create unique index waitlist_demo_open on waitlist_demos(registration_id) where status = 'scheduled';

create table waitlist_migration_interest (
  registration_id uuid primary key references waitlist_registrations(id),
  source_platform text not null check (source_platform in ('clio','mycase','practicepanther','smokeball','filevine','leap','cosmolex','other','none')),
  matters_estimate text not null check (matters_estimate in ('lt100','100-1k','1k-10k','10k+','unknown')),
  documents_estimate text not null check (documents_estimate in ('lt10gb','10-100gb','100gb+','unknown')),
  data_kinds text[] not null default '{}' check (data_kinds <@ array['contacts','matters','documents','time_billing','trust_history','calendar']),
  export_available text not null check (export_available in ('yes','no','unknown')),
  target_window text not null check (target_window in ('lt1m','1-3m','3-6m','later','unknown')),
  recorded_by uuid not null references persons(id),
  recorded_at timestamptz not null default now()
);

alter table platform_messages drop constraint if exists platform_messages_kind_check;
alter table platform_messages add constraint platform_messages_kind_check check (kind in ('waitlist_verify','staff_invitation','client_invoice','portal_invitation','demo_scheduled'));

do $$
declare t text;
begin
  foreach t in array array['waitlist_demos','waitlist_migration_interest'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy platform on %I using (is_platform_admin()) with check (is_platform_admin())', t);
  end loop;
end $$;
grant select, insert on waitlist_demos, waitlist_migration_interest to fido_app;
grant update (status, outcome_note, updated_at) on waitlist_demos to fido_app;
grant update (source_platform, matters_estimate, documents_estimate, data_kinds, export_available, target_window, recorded_by, recorded_at) on waitlist_migration_interest to fido_app;

-- Purge covers the new tables: a purged lead keeps no demo notes and no migration profile.
create or replace function waitlist_purge() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update waitlist_registrations set email = '', email_norm = 'purged:' || id, full_name = '', firm_name = '',
         jurisdiction = null, practice_area = null, purged_at = now()
   where purged_at is null and (
     (status = 'registered' and created_at < now() - interval '30 days') or
     (status in ('declined','withdrawn','unsubscribed') and updated_at < now() - interval '180 days'));
  get diagnostics n = row_count;
  delete from waitlist_tokens t using waitlist_registrations r where r.id = t.registration_id and r.purged_at is not null;
  delete from waitlist_notes nt using waitlist_registrations r where r.id = nt.registration_id and r.purged_at is not null;
  delete from waitlist_demos d using waitlist_registrations r where r.id = d.registration_id and r.purged_at is not null;
  delete from waitlist_migration_interest mi using waitlist_registrations r where r.id = mi.registration_id and r.purged_at is not null;
  return n;
end $$;
