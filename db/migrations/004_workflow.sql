-- 004 (additive): transactional lifecycle (PRD §3): intake, routing, conflicts, engagement,
-- signing evidence, atomic opening, tasks, deadline confirmation, closing and reopening.
-- Stage changes are guarded in the database; commands are idempotent through command_log.

-- ---------- matter numbering ----------
create table firm_counters (
  firm_id uuid not null references firms(id),
  key text not null,
  value int not null,
  primary key (firm_id, key)
);
alter table firm_counters enable row level security;
create policy tenant on firm_counters using (firm_id = app_firm()) with check (firm_id = app_firm());
-- counters change only through next_matter_number()
grant select on firm_counters to fido_app;

-- Allocates the next matter number for the caller's firm. Security definer: the maximum is taken
-- over every matter in the firm, not only those the caller can see through the wall.
create or replace function next_matter_number() returns text
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  if app_firm() is null then raise exception 'workflow: no firm context'; end if;
  insert into firm_counters(firm_id, key, value)
    select app_firm(), 'matter', coalesce(max(substring(number from '\d+$')::int), 1000) from matters where firm_id = app_firm()
    on conflict (firm_id, key) do nothing;
  update firm_counters set value = value + 1 where firm_id = app_firm() and key = 'matter' returning value into v;
  return 'M-' || v;
end $$;
revoke all on function next_matter_number() from public;
grant execute on function next_matter_number() to fido_app;

alter table matters add column stage_changed_at timestamptz;
alter table conflict_checks add column created_by uuid;
alter table conflict_checks add column party_hash text;
alter table conflict_checks add column decision_note text;
alter table intake_requests add column created_by uuid;
alter table tasks add column completed_by uuid;
alter table tasks add column completed_at timestamptz;

-- ---------- stage guard ----------
create or replace function matter_transition_ok(f text, t text) returns boolean language sql immutable as $$
  select (f, t) in (
    ('inquiry','triage'), ('triage','conflict_review'), ('conflict_review','engagement'),
    ('engagement','conflict_review'), ('engagement','active'),
    ('active','closing'), ('closing','active'), ('closing','closed'),
    ('closed','reopened'), ('reopened','active'), ('closed','retention'))
  or (t = 'declined' and f in ('inquiry','triage','conflict_review','engagement'))
$$;
create or replace function matter_stage_guard() returns trigger language plpgsql as $$
begin
  if new.stage is distinct from old.stage then
    if not matter_transition_ok(old.stage, new.stage) then
      raise exception 'workflow: stage % -> % is not allowed', old.stage, new.stage;
    end if;
    -- opening and closing happen only inside their own commands
    if (new.stage = 'active' and old.stage = 'engagement' and coalesce(current_setting('fido.cmd', true), '') <> 'open_matter')
       or (new.stage = 'closed' and coalesce(current_setting('fido.cmd', true), '') <> 'close_matter') then
      raise exception 'workflow: % is reached only through its command', new.stage;
    end if;
    new.stage_changed_at := now();
  end if;
  return new;
end $$;
create trigger matter_stage_guard before update of stage on matters for each row execute function matter_stage_guard();

-- ---------- party matching (conflicts) ----------
create table party_aliases (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  name text not null,
  alias text not null,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
alter table party_aliases enable row level security;
create policy tenant on party_aliases using (firm_id = app_firm()) with check (firm_id = app_firm());
grant select, insert on party_aliases to fido_app;

create or replace function norm_party(s text) returns text language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(lower(coalesce(s, '')), '[^a-z0-9 ]+', ' ', 'g'), '\s+', ' ', 'g'))
$$;
-- Common English nickname → given name. A canonical first token makes "Ben Rivera" match "Benjamin Rivera".
create or replace function canon_party(s text) returns text language sql immutable as $$
  with t as (select string_to_array(norm_party(s), ' ') w)
  select case when cardinality(w) = 0 or w[1] is null then '' else
    array_to_string(array[coalesce((select g from (values
      ('ben','benjamin'),('benny','benjamin'),('bill','william'),('will','william'),('billy','william'),('liz','elizabeth'),('beth','elizabeth'),
      ('betty','elizabeth'),('bob','robert'),('rob','robert'),('bobby','robert'),('kate','katherine'),('katie','katherine'),('kathy','katherine'),
      ('mike','michael'),('dave','david'),('jim','james'),('jimmy','james'),('tom','thomas'),('tommy','thomas'),('dan','daniel'),('danny','daniel'),
      ('chris','christopher'),('alex','alexander'),('sam','samuel'),('joe','joseph'),('tony','anthony'),('nick','nicholas'),('matt','matthew'),
      ('steve','steven'),('rick','richard'),('dick','richard'),('ted','edward'),('ed','edward'),('jen','jennifer'),('jenny','jennifer'),
      ('peggy','margaret'),('maggie','margaret'),('meg','margaret'),('sue','susan'),('patty','patricia'),('pat','patricia')) n(k, g) where k = w[1]), w[1])]
      || w[2:cardinality(w)], ' ') end
  from t
$$;

-- Conflict search for one matter against every other matter and client of the firm, including
-- restricted matters. Hits on matters the caller cannot open are reported without identifying
-- detail, and the responsible lawyer of that matter is notified instead. Callable only by
-- someone who can see the searched matter.
create or replace function conflict_search(p_matter uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m matters; hits jsonb := '[]'; r record; names text[];
begin
  select * into m from matters where id = p_matter and firm_id = app_firm();
  if not found or not can_see_matter(p_matter) then raise exception 'workflow: matter not available'; end if;
  names := m.parties || m.adverse_parties;
  for r in
    with mine as (select unnest(names) party),
    others as (
      select o.id, o.number, o.restricted, unnest(o.parties) other_party, 'party' role, o.stage from matters o where o.firm_id = m.firm_id and o.id <> m.id
      union all select o.id, o.number, o.restricted, unnest(o.adverse_parties), 'adverse party', o.stage from matters o where o.firm_id = m.firm_id and o.id <> m.id
      union all select o.id, o.number, o.restricted, c.name, 'client', o.stage from matters o join clients c on c.id = o.client_id where o.firm_id = m.firm_id and o.id <> m.id),
    aliases as (select norm_party(a.name) n, norm_party(a.alias) al from party_aliases a where a.firm_id = m.firm_id)
    select distinct mine.party, o.other_party, o.id, o.number, o.restricted, o.role, o.stage
      from mine join others o on canon_party(regexp_replace(o.other_party, '\s*\(.*\)$', '')) = canon_party(mine.party)
        or exists (select 1 from aliases x where (x.n = norm_party(mine.party) and x.al = norm_party(o.other_party)) or (x.al = norm_party(mine.party) and x.n = norm_party(o.other_party)))
  loop
    if can_see_matter(r.id) then
      hits := hits || jsonb_build_object('party', r.party, 'matched', r.other_party, 'matter', r.number, 'role', r.role || case when r.stage in ('closed','retention') then ' (closed matter)' else '' end);
    else
      hits := hits || jsonb_build_object('party', r.party, 'matched', null, 'matter', null, 'role', 'restricted matter: details withheld; its responsible lawyer was notified');
      insert into notifications(id, firm_id, recipient_id, matter_id, urgent, body)
        select gen_random_uuid(), m.firm_id, a.person_id, r.id, true, 'Conflict search on another matter matched a party on ' || r.number || '. Review whether a conflict exists.'
          from matter_assignments a where a.matter_id = r.id and a.kind = 'responsible' and a.ended_at is null;
    end if;
  end loop;
  return hits;
end $$;
revoke all on function conflict_search(uuid) from public;
grant execute on function conflict_search(uuid) to fido_app;

-- ---------- consultations (calendar provider: mock or live) ----------
create table consultations (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  lawyer_id uuid not null references persons(id),
  starts_at timestamptz not null,
  timezone text not null,
  mode text not null check (mode in ('mock','live')),
  provider_ref text,
  status text not null check (status in ('scheduled','held','cancelled')),
  created_by uuid not null,
  created_at timestamptz not null default now()
);

-- ---------- e-signature envelopes (signing provider: mock or live) ----------
-- A completed envelope is evidence only for the exact document revision it was sent for.
create table signing_envelopes (
  id uuid primary key,
  firm_id uuid not null references firms(id),
  matter_id uuid not null references matters(id),
  document_id uuid not null references documents(id),
  revision int not null,
  provider text not null,
  mode text not null check (mode in ('mock','live')),
  provider_ref text not null,
  signers text[] not null check (cardinality(signers) > 0),
  status text not null check (status in ('sent','completed','voided')),
  evidence jsonb,
  sent_by uuid not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  voided_reason text,
  unique (provider, provider_ref)
);

do $$
declare t text;
begin
  foreach t in array array['consultations','signing_envelopes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy wall on %I using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id))) with check (firm_id = app_firm())', t);
    execute format('grant select, insert, update on %I to fido_app', t);
  end loop;
end $$;
-- documents and revisions are written by commands as fido_app
grant insert on documents, document_revisions to fido_app;
