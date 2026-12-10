-- 009 (additive): client portal (B05). Clients are not staff: they have portal accounts, not
-- persons or memberships, and see only what an active, scoped grant exposes. Every portal read
-- goes through security-definer functions that re-check the grant on each call, so revoking a
-- grant or disabling an account takes effect on the next request. Staff RLS is unchanged:
-- a portal session carries no app.person_id, so can_see_matter() is false for it everywhere.

create or replace function app_portal() returns uuid language sql stable as
  $$ select nullif(current_setting('app.portal_account', true), '')::uuid $$;

create table portal_accounts (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  client_id uuid not null references clients(id),
  email text not null,
  display_name text not null,
  status text not null default 'invited' check (status in ('invited','active','disabled')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  disabled_at timestamptz,
  unique (firm_id, email)
);
create table portal_tokens (
  token_hash text primary key,
  firm_id uuid not null references firms(id),
  account_id uuid not null references portal_accounts(id),
  purpose text not null check (purpose in ('invitation','sign_in')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create table portal_sessions (
  token_hash text primary key,
  firm_id uuid not null references firms(id),
  account_id uuid not null references portal_accounts(id),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create table portal_grants (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  account_id uuid not null references portal_accounts(id),
  matter_id uuid not null references matters(id),
  scopes text[] not null check (scopes <@ array['progress','messages','documents','tasks','invoices','signatures','scheduling']::text[] and cardinality(scopes) > 0),
  granted_by uuid not null,
  granted_at timestamptz not null default now(),
  revoked_by uuid,
  revoked_at timestamptz
);
create unique index portal_grant_active on portal_grants(account_id, matter_id) where revoked_at is null;
create table portal_document_shares (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  account_id uuid not null references portal_accounts(id),
  matter_id uuid not null references matters(id),
  document_id uuid not null references documents(id),
  revision int not null,
  shared_by uuid not null,
  shared_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key (document_id, revision) references document_revisions(document_id, revision)
);
create table portal_messages (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  account_id uuid not null references portal_accounts(id),
  direction text not null check (direction in ('to_client','from_client')),
  author_person uuid references persons(id),
  body text not null check (length(body) between 1 and 5000),
  created_at timestamptz not null default now(),
  check ((direction = 'to_client') = (author_person is not null))
);
create table portal_client_tasks (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  account_id uuid not null references portal_accounts(id),
  title text not null check (length(title) between 3 and 200),
  due_on date,
  status text not null default 'open' check (status in ('open','done')),
  created_by uuid not null,
  completed_at timestamptz
);
create table portal_appointments (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  account_id uuid not null references portal_accounts(id),
  requested_for timestamptz not null,
  note text,
  status text not null default 'requested' check (status in ('requested','confirmed','declined')),
  decided_by uuid,
  created_at timestamptz not null default now()
);
create table portal_consents (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  account_id uuid not null references portal_accounts(id),
  kind text not null check (kind in ('electronic_communications','portal_terms')),
  granted boolean not null,
  text_version text not null,
  at timestamptz not null default now()
);
create table portal_signatures (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  envelope_id uuid not null references signing_envelopes(id),
  account_id uuid not null references portal_accounts(id),
  revision int not null,
  mode text not null check (mode in ('mock','live')),
  signed_at timestamptz not null default now(),
  unique (envelope_id, account_id)
);

/** The one portal authorization check: active account, active grant on the matter, scope included. */
create or replace function portal_can(p_account uuid, p_matter uuid, p_scope text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from portal_grants g join portal_accounts a on a.id = g.account_id
    where g.account_id = p_account and g.matter_id = p_matter and g.revoked_at is null
      and a.status = 'active' and a.firm_id = app_firm() and g.firm_id = app_firm() and p_scope = any(g.scopes))
$$;

-- Portal-visible projections. Only client-facing fields; never notes, internal tasks,
-- deadlines, conflicts, audit, trust, team, or unshared documents.
create or replace function portal_matters() returns table (id uuid, number text, title text, stage text, scopes text[])
language sql stable security definer set search_path = public as $$
  select m.id, m.number, m.title, m.stage, g.scopes from portal_grants g join portal_accounts a on a.id = g.account_id join matters m on m.id = g.matter_id
   where g.account_id = app_portal() and g.revoked_at is null and a.status = 'active' and g.firm_id = app_firm()
   order by m.number
$$;
create or replace function portal_documents(p_matter uuid) returns table (share_id uuid, title text, revision int, content_type text, size_bytes int, shared_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, d.title, s.revision, r.content_type, r.size_bytes, s.shared_at from portal_document_shares s
    join documents d on d.id = s.document_id join document_revisions r on r.document_id = s.document_id and r.revision = s.revision
   where s.account_id = app_portal() and s.matter_id = p_matter and s.revoked_at is null and d.purged_at is null
     and portal_can(app_portal(), p_matter, 'documents')
   order by s.shared_at desc
$$;
create or replace function portal_document_blob(p_share uuid) returns table (storage_key text, content_type text, title text, revision int)
language sql stable security definer set search_path = public as $$
  select r.storage_key, r.content_type, d.title, s.revision from portal_document_shares s
    join documents d on d.id = s.document_id join document_revisions r on r.document_id = s.document_id and r.revision = s.revision
   where s.id = p_share and s.account_id = app_portal() and s.revoked_at is null and d.purged_at is null
     and portal_can(app_portal(), s.matter_id, 'documents')
$$;
create or replace function portal_invoices(p_matter uuid) returns table (id uuid, number text, status text, amount_cents bigint, due_on date, currency text)
language sql stable security definer set search_path = public as $$
  select i.id, i.number, i.status, i.amount_cents, i.due_on, i.currency from invoices i
   where i.matter_id = p_matter and i.status not in ('draft','approved','void') and portal_can(app_portal(), p_matter, 'invoices')
   order by i.created_at desc
$$;
create or replace function portal_envelopes(p_matter uuid) returns table (id uuid, title text, revision int, status text, mode text, signed boolean)
language sql stable security definer set search_path = public as $$
  select e.id, d.title, e.revision, e.status, e.mode, exists (select 1 from portal_signatures ps where ps.envelope_id = e.id and ps.account_id = app_portal())
    from signing_envelopes e join documents d on d.id = e.document_id
   where e.matter_id = p_matter and portal_can(app_portal(), p_matter, 'signatures') order by e.created_at desc
$$;

-- RLS: staff see portal rows on matters they can see; a portal session sees only its own rows on granted scopes.
do $$
declare t text;
begin
  foreach t in array array['portal_accounts','portal_tokens','portal_sessions','portal_grants','portal_document_shares','portal_messages',
                           'portal_client_tasks','portal_appointments','portal_consents','portal_signatures'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
create policy staff on portal_accounts using (firm_id = app_firm() and (app_system() or (app_person() is not null and exists (select 1 from memberships ms where ms.person_id = app_person() and ms.firm_id = app_firm() and ms.status = 'active')) or id = app_portal())) with check (firm_id = app_firm());
create policy system on portal_tokens using (firm_id = app_firm() and app_system()) with check (firm_id = app_firm() and app_system());
-- Staff may issue a token (insert) but never read one back.
create policy issue on portal_tokens for insert with check (firm_id = app_firm());
create policy system on portal_sessions using (firm_id = app_firm() and app_system()) with check (firm_id = app_firm() and app_system());
create policy staff on portal_grants using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id) or account_id = app_portal())) with check (firm_id = app_firm() and (app_system() or can_see_matter(matter_id)));
create policy staff on portal_document_shares using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm() and can_see_matter(matter_id));
create policy msgs on portal_messages
  using (firm_id = app_firm() and (can_see_matter(matter_id) or (account_id = app_portal() and portal_can(account_id, matter_id, 'messages'))))
  with check (firm_id = app_firm() and ((direction = 'to_client' and author_person = app_person() and can_see_matter(matter_id))
                                    or (direction = 'from_client' and account_id = app_portal() and portal_can(account_id, matter_id, 'messages'))));
create policy tasks on portal_client_tasks
  using (firm_id = app_firm() and (can_see_matter(matter_id) or (account_id = app_portal() and portal_can(account_id, matter_id, 'tasks'))))
  with check (firm_id = app_firm() and (can_see_matter(matter_id) or (account_id = app_portal() and portal_can(account_id, matter_id, 'tasks'))));
create policy appts on portal_appointments
  using (firm_id = app_firm() and (can_see_matter(matter_id) or (account_id = app_portal() and portal_can(account_id, matter_id, 'scheduling'))))
  with check (firm_id = app_firm() and (can_see_matter(matter_id) or (account_id = app_portal() and portal_can(account_id, matter_id, 'scheduling'))));
create policy consent on portal_consents using (firm_id = app_firm() and (app_system() or account_id = app_portal())) with check (firm_id = app_firm() and (app_system() or account_id = app_portal()));
create policy sigs on portal_signatures using (firm_id = app_firm() and (app_system() or can_see_matter((select matter_id from signing_envelopes e where e.id = envelope_id)))) with check (firm_id = app_firm() and app_system());

grant select, insert, update on portal_accounts, portal_tokens, portal_sessions, portal_grants, portal_document_shares, portal_appointments to fido_app;
grant select, insert on portal_client_tasks to fido_app;
grant update (status, completed_at) on portal_client_tasks to fido_app;
grant select, insert on portal_messages, portal_consents, portal_signatures to fido_app;
-- Client-portal functions run for fido_app only through a portal context.
grant execute on function portal_can(uuid, uuid, text), portal_matters(), portal_documents(uuid), portal_document_blob(uuid), portal_invoices(uuid), portal_envelopes(uuid) to fido_app;

-- Staff cannot read portal sessions; disabling an account ends them through this function only.
create or replace function portal_end_sessions(p_account uuid) returns void language sql security definer set search_path = public as $$
  update portal_sessions set revoked_at = now() where account_id = p_account and firm_id = app_firm() and revoked_at is null
    and exists (select 1 from portal_accounts a where a.id = p_account and a.firm_id = app_firm() and a.status = 'disabled')
$$;
grant execute on function portal_end_sessions(uuid) to fido_app;

-- Current consent to electronic notices, readable by staff deciding whether to email.
create or replace function portal_consented(p_account uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select granted from portal_consents where account_id = p_account and firm_id = app_firm() and kind = 'electronic_communications' order by at desc limit 1), false)
$$;
grant execute on function portal_consented(uuid) to fido_app;
