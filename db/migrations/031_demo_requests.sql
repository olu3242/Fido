-- B11: minimal demo requests reuse the existing platform-only lead lifecycle. Optional names
-- remain empty when not supplied; software is explicitly unknown, never inferred from email.
alter table waitlist_registrations add column demo_persona text check (demo_persona in ('owner','lawyer','paralegal','finance'));
alter table waitlist_registrations add column demo_bottleneck text check (demo_bottleneck in ('intake','coordination','time_billing','governance'));
alter table waitlist_registrations drop constraint waitlist_registrations_current_platform_check;
alter table waitlist_registrations add constraint waitlist_registrations_current_platform_check
  check (current_platform in ('clio','mycase','practicepanther','smokeball','filevine','leap','cosmolex','other','none','unknown'));
alter table waitlist_migration_interest drop constraint waitlist_migration_interest_source_platform_check;
alter table waitlist_migration_interest add constraint waitlist_migration_interest_source_platform_check
  check (source_platform in ('clio','mycase','practicepanther','smokeball','filevine','leap','cosmolex','other','none','unknown'));
alter table platform_messages drop constraint platform_messages_kind_check;
alter table platform_messages add constraint platform_messages_kind_check
  check (kind in ('waitlist_verify','staff_invitation','client_invoice','portal_invitation','demo_scheduled','demo_review'));
-- Both public forms serialize the same normalized address before the first lookup. Keeping the
-- original registration semantics here also prevents the legacy form losing an insert race to
-- the demo form (or another legacy submission). Existing grants survive CREATE OR REPLACE.
create or replace function waitlist_register(
  p_email text, p_email_norm text, p_full_name text, p_firm_name text, p_size text, p_role text, p_platform text,
  p_interests text[], p_jurisdiction text, p_practice text, p_marketing boolean, p_privacy text,
  p_verify_hash text, p_unsub_hash text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare r waitlist_registrations; rid uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_email_norm, 11031));
  select * into r from waitlist_registrations where email_norm = p_email_norm for update;
  if found then
    if r.status = 'registered' then
      update waitlist_tokens set expires_at = least(expires_at, now()) where registration_id = r.id and purpose = 'verify' and used_at is null;
      insert into waitlist_tokens(id, registration_id, purpose, token_hash, expires_at)
        values (gen_random_uuid(), r.id, 'verify', p_verify_hash, now() + interval '24 hours');
      return 'resend';
    end if;
    return 'noop';
  end if;
  rid := gen_random_uuid();
  insert into waitlist_registrations(id, email, email_norm, full_name, firm_name, firm_size, role, current_platform, interests,
      jurisdiction, practice_area, contact_consent_at, marketing_consent, privacy_version)
    values (rid, p_email, p_email_norm, p_full_name, p_firm_name, p_size, p_role, p_platform, coalesce(p_interests, '{}'),
      p_jurisdiction, p_practice, now(), p_marketing, p_privacy);
  insert into waitlist_events(registration_id, from_status, to_status, note) values (rid, null, 'registered', 'public form');
  insert into consent_events(registration_id, kind, granted, source, privacy_version) values (rid, 'contact', true, 'public form', p_privacy);
  insert into consent_events(registration_id, kind, granted, source, privacy_version) values (rid, 'marketing', p_marketing, 'public form', p_privacy);
  insert into waitlist_tokens(id, registration_id, purpose, token_hash, expires_at) values
    (gen_random_uuid(), rid, 'verify', p_verify_hash, now() + interval '24 hours'),
    (gen_random_uuid(), rid, 'unsubscribe', p_unsub_hash, now() + interval '3 years');
  return 'created';
end $$;

-- A bounded public-write capability, just like waitlist_register. It cannot list leads, change
-- qualification, reactivate withdrawn consent, or replace an existing identity/profile.
create or replace function waitlist_request_demo(
  p_email text, p_norm text, p_name text, p_size text, p_persona text, p_bottleneck text,
  p_privacy text, p_verify_hash text, p_unsub_hash text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare outcome text; r waitlist_registrations; first_request boolean;
begin
  if p_email is null or p_norm is null or p_name is null or p_persona is null or p_bottleneck is null or p_size is null
     or p_email <> lower(p_email) or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][a-z]{2,}$'
     or p_norm <> split_part(split_part(p_email, '@', 1), '+', 1) || '@' || split_part(p_email, '@', 2)
     or length(p_email) > 254 or length(p_name) > 120 or p_persona not in ('owner','lawyer','paralegal','finance')
     or p_bottleneck not in ('intake','coordination','time_billing','governance')
     or p_size not in ('solo','2-5','6-20','21-50','51+') then raise exception 'waitlist: invalid demo request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_norm, 11031));
  begin
    outcome := waitlist_register(p_email, p_norm, p_name, '', p_size,
      case p_persona when 'owner' then 'owner' when 'lawyer' then 'attorney' when 'finance' then 'operations' else 'other' end,
      'unknown', array['demo'], null, null, false, p_privacy, p_verify_hash, p_unsub_hash);
  exception when unique_violation then
    -- A simultaneous legacy waitlist form may have won its insert without this advisory lock.
    outcome := waitlist_register(p_email, p_norm, p_name, '', p_size,
      case p_persona when 'owner' then 'owner' when 'lawyer' then 'attorney' when 'finance' then 'operations' else 'other' end,
      'unknown', array['demo'], null, null, false, p_privacy, p_verify_hash, p_unsub_hash);
  end;
  select * into r from waitlist_registrations where email_norm = p_norm for update;
  if r.purged_at is not null or r.contact_consent_at is null
     or r.status in ('withdrawn','unsubscribed','declined') then return jsonb_build_object('outcome','noop'); end if;
  first_request := r.demo_persona is null;
  if first_request then
    update waitlist_registrations set demo_persona = p_persona, demo_bottleneck = p_bottleneck,
      interests = case when 'demo' = any(interests) then interests else array_append(interests, 'demo') end where id = r.id;
    insert into waitlist_events(registration_id, from_status, to_status, note)
      values (r.id, r.status, r.status, 'request-demo form; persona=' || p_persona || '; bottleneck=' || p_bottleneck);
    insert into consent_events(registration_id, kind, granted, source, privacy_version)
      values (r.id, 'contact', true, 'request-demo form', p_privacy);
  end if;
  return jsonb_build_object('outcome',outcome, 'registration', case when first_request then r.id else null end);
end $$;
revoke all on function waitlist_request_demo(text,text,text,text,text,text,text,text,text) from public;
grant execute on function waitlist_request_demo(text,text,text,text,text,text,text,text,text) to fido_app;

-- Apply the existing lead-retention eligibility to platform-origin contact ledgers as well.
-- Match message kinds and normalized lead address (or the exact staff-review idempotency key),
-- never firm/client mail. Keep IDs, idempotency keys, timestamps, delivery modes and outcomes.
create or replace function waitlist_purge() returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare lead_row record; n int := 0;
begin
  for lead_row in select id, email_norm from waitlist_registrations
    where purged_at is null and (
      (status = 'registered' and created_at < now() - interval '30 days') or
      (status in ('declined','withdrawn','unsubscribed') and updated_at < now() - interval '180 days'))
    for update
  loop
    update mock_provider_state mp set data = jsonb_build_object(
      'kind', mp.data->>'kind', 'to', '', 'subject', 'Lead contact redacted',
      'text', 'Lead contact details and links removed by retention.', 'redacted', true)
    where mp.provider = 'email' and exists (
      select 1 from platform_messages pm where pm.idempotency_key = mp.idempotency_key and (
        (pm.kind in ('waitlist_verify','demo_scheduled') and
          split_part(split_part(lower(pm.recipient), '@', 1), '+', 1) || '@' || split_part(lower(pm.recipient), '@', 2) = lead_row.email_norm)
        or (pm.kind = 'demo_review' and pm.idempotency_key = 'demo-review:' || lead_row.id::text)));
    update platform_messages pm set recipient = '', error = case when error is null then null else 'Redacted by lead retention' end
    where (pm.kind in ('waitlist_verify','demo_scheduled') and
        split_part(split_part(lower(pm.recipient), '@', 1), '+', 1) || '@' || split_part(lower(pm.recipient), '@', 2) = lead_row.email_norm)
      or (pm.kind = 'demo_review' and pm.idempotency_key = 'demo-review:' || lead_row.id::text);
    update waitlist_registrations set email = '', email_norm = 'purged:' || id, full_name = '', firm_name = '',
      jurisdiction = null, practice_area = null, purged_at = now() where id = lead_row.id;
    n := n + 1;
  end loop;
  delete from waitlist_tokens t using waitlist_registrations r where r.id = t.registration_id and r.purged_at is not null;
  delete from waitlist_notes nt using waitlist_registrations r where r.id = nt.registration_id and r.purged_at is not null;
  delete from waitlist_demos d using waitlist_registrations r where r.id = d.registration_id and r.purged_at is not null;
  delete from waitlist_migration_interest mi using waitlist_registrations r where r.id = mi.registration_id and r.purged_at is not null;
  return n;
end $$;
