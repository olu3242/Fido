-- 027 (additive): client portal v2. Clients can send files to the firm, but a file never enters
-- the matter by itself: it waits in portal_uploads until a member of the matter team accepts it
-- (then it becomes a new matter document through the normal upload path) or rejects it with a
-- reason. Read state on portal messages, client cancellation of an appointment request, the firm
-- name for the portal header, and the last sign-in time for staff. Grants gain the 'uploads' scope.

alter table portal_grants drop constraint if exists portal_grants_scopes_check;
alter table portal_grants add constraint portal_grants_scopes_check
  check (scopes <@ array['progress','messages','documents','tasks','invoices','signatures','scheduling','trust','uploads']::text[] and cardinality(scopes) > 0);

alter table portal_accounts add column if not exists last_sign_in_at timestamptz;
alter table portal_messages add column if not exists read_at timestamptz;

-- ---------- client uploads ----------
create table portal_uploads (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  account_id uuid not null references portal_accounts(id),
  filename text not null check (length(filename) between 1 and 160),
  content_type text not null,
  size_bytes int not null check (size_bytes > 0 and size_bytes <= 5242880),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_key text not null,
  note text check (note is null or length(note) <= 500),
  status text not null default 'received' check (status in ('received','accepted','rejected')),
  reason text check (reason is null or length(reason) between 3 and 500),
  decided_by uuid references persons(id),
  decided_at timestamptz,
  document_id uuid references documents(id),
  revision int,
  created_at timestamptz not null default now(),
  check ((status = 'received') = (decided_by is null and decided_at is null)),
  check ((status = 'accepted') = (document_id is not null and revision is not null)),
  check ((status = 'rejected') = (reason is not null)),
  foreign key (document_id, revision) references document_revisions(document_id, revision)
);
create index portal_uploads_firm on portal_uploads(firm_id);
create index portal_uploads_matter on portal_uploads(matter_id, status);
create index portal_uploads_account on portal_uploads(account_id);
create index portal_uploads_decided_by on portal_uploads(decided_by);
create index portal_uploads_document on portal_uploads(document_id, revision);

-- What the client sent is fixed. A decision is made once, by a person, never by the client.
create or replace function portal_upload_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'portal upload: uploads are kept, never deleted'; end if;
  if (new.id, new.firm_id, new.matter_id, new.account_id, new.filename, new.content_type, new.size_bytes, new.sha256, new.storage_key, new.note, new.created_at)
     is distinct from (old.id, old.firm_id, old.matter_id, old.account_id, old.filename, old.content_type, old.size_bytes, old.sha256, old.storage_key, old.note, old.created_at) then
    raise exception 'portal upload: what the client sent cannot change';
  end if;
  if old.status <> 'received' then raise exception 'portal upload: already decided'; end if;
  if app_portal() is not null then raise exception 'portal upload: the firm decides, not the client'; end if;
  if new.decided_by is distinct from app_person() and not app_system() then raise exception 'portal upload: decided by the signed-in person only'; end if;
  return new;
end $$;
create trigger portal_upload_guard before update or delete on portal_uploads for each row execute function portal_upload_guard();

alter table portal_uploads enable row level security;
create policy uploads on portal_uploads
  using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id) or (account_id = app_portal() and portal_can(account_id, matter_id, 'uploads'))))
  with check (firm_id = app_firm() and (app_system() or can_see_matter(matter_id)
    or (account_id = app_portal() and status = 'received' and portal_can(account_id, matter_id, 'uploads'))));
grant select, insert on portal_uploads to fido_app;
grant update (status, reason, decided_by, decided_at, document_id, revision) on portal_uploads to fido_app;

-- ---------- appointments: the client may withdraw a request that is still waiting ----------
alter table portal_appointments drop constraint if exists portal_appointments_status_check;
alter table portal_appointments add constraint portal_appointments_status_check check (status in ('requested','confirmed','declined','cancelled'));
create or replace function portal_appointment_guard() returns trigger language plpgsql as $$
begin
  if (new.id, new.firm_id, new.matter_id, new.account_id, new.requested_for, new.note, new.created_at)
     is distinct from (old.id, old.firm_id, old.matter_id, old.account_id, old.requested_for, old.note, old.created_at) then
    raise exception 'portal appointment: the request itself cannot change';
  end if;
  if new.status = old.status then return new; end if;
  if old.status <> 'requested' then raise exception 'portal appointment: already decided'; end if;
  if app_portal() is not null then
    if new.status <> 'cancelled' or new.decided_by is distinct from old.decided_by then raise exception 'portal appointment: a client can only cancel a waiting request'; end if;
  elsif new.status not in ('confirmed','declined') then raise exception 'portal appointment: the firm confirms or declines';
  end if;
  return new;
end $$;
create trigger portal_appointment_guard before update on portal_appointments for each row execute function portal_appointment_guard();

-- ---------- read state (only read_at may ever change on a message) ----------
create or replace function portal_message_guard() returns trigger language plpgsql as $$
begin
  if (new.id, new.firm_id, new.matter_id, new.account_id, new.direction, new.author_person, new.body, new.created_at)
     is distinct from (old.id, old.firm_id, old.matter_id, old.account_id, old.direction, old.author_person, old.body, old.created_at) then
    raise exception 'portal message: messages cannot be edited';
  end if;
  if old.read_at is not null and new.read_at is distinct from old.read_at then raise exception 'portal message: read time is set once'; end if;
  return new;
end $$;
create trigger portal_message_guard before update on portal_messages for each row execute function portal_message_guard();

/** The client has seen the firm's messages on this matter (only with the messages scope). */
create or replace function portal_mark_read(p_matter uuid) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if app_portal() is null or not portal_can(app_portal(), p_matter, 'messages') then return 0; end if;
  update portal_messages set read_at = now() where matter_id = p_matter and account_id = app_portal() and firm_id = app_firm()
     and direction = 'to_client' and read_at is null;
  get diagnostics n = row_count; return n;
end $$;
/** A member of the matter team has read the client's messages on this matter. */
create or replace function portal_staff_mark_read(p_matter uuid) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if app_person() is null or not can_see_matter(p_matter) then return 0; end if;
  update portal_messages set read_at = now() where matter_id = p_matter and firm_id = app_firm() and direction = 'from_client' and read_at is null;
  get diagnostics n = row_count; return n;
end $$;

-- ---------- portal header ----------
create or replace function portal_firm() returns text language sql stable security definer set search_path = public as $$
  select f.name from firms f join portal_accounts a on a.firm_id = f.id where a.id = app_portal() and f.id = app_firm() and a.status = 'active'
$$;
/** Whether the account ever accepted the portal terms (staff cannot read consents directly). */
create or replace function portal_accepted(p_account uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from portal_consents where account_id = p_account and firm_id = app_firm() and kind = 'portal_terms' and granted)
$$;

grant execute on function portal_mark_read(uuid), portal_staff_mark_read(uuid), portal_firm(), portal_accepted(uuid) to fido_app;
