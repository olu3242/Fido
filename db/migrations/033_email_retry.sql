-- Extend the existing delivery ledger, without a second email queue or plaintext token store.
alter table platform_messages add column payload_enc text;
alter table platform_messages add column lead_id uuid references waitlist_registrations(id);
alter table platform_messages add column attempts int not null default 0;
alter table platform_messages add column lease_token uuid;
alter table platform_messages add column lease_until timestamptz;
alter table platform_messages add column last_attempt_at timestamptz;
alter table platform_messages add column provider_message_id text;
alter table platform_messages add column provider_identity text;
create index platform_messages_lead_idx on platform_messages(lead_id);

-- Preserve the existing anonymization and audit metadata, then remove encrypted retry material.
alter function waitlist_purge() rename to waitlist_purge_profiles;
revoke all on function waitlist_purge_profiles() from public, fido_app;
create function waitlist_purge() returns int language plpgsql security definer set search_path=public,pg_temp as $$
declare n int;
begin
  n := waitlist_purge_profiles();
  update platform_messages m set payload_enc=null,lease_token=null,lease_until=null
    where m.payload_enc is not null and (m.recipient='' or m.created_at<now()-interval '23 hours'
      or exists(select 1 from waitlist_registrations r where r.id=m.lead_id
        and (r.purged_at is not null or r.contact_consent_at is null)));
  return n;
end $$;
revoke all on function waitlist_purge() from public, fido_app;
