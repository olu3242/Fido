-- B37: controlled clause catalogue. Existing versions/document bytes remain unchanged.
-- Legacy active rows are visible for remediation but not eligible for new assembly until
-- a new independently reviewed revision is published.
alter table document_clauses drop constraint document_clauses_status_check;
alter table document_clauses add constraint document_clauses_status_check check(status in ('draft','active','retired'));
alter table document_clauses add column content_hash text,
  add column reviewed_by uuid, add column reviewed_at timestamptz, add column reviewed_hash text,
  add column published_by uuid, add column published_at timestamptz;
update document_clauses set content_hash=encode(sha256(convert_to(jsonb_build_array(key,version,title,body,condition)::text,'UTF8')),'hex');
alter table document_clauses alter column content_hash set not null;
alter table document_clauses add constraint clause_hash_format check(content_hash ~ '^[a-f0-9]{64}$'),
  add constraint clause_review_consistent check (
    (reviewed_by is null and reviewed_at is null and reviewed_hash is null)
    or (reviewed_by is not null and reviewed_at is not null and reviewed_hash is not null and reviewed_hash=content_hash and reviewed_by<>created_by)),
  add constraint clause_publication_consistent check (
    (published_by is null and published_at is null)
    or (published_by is not null and published_at is not null and reviewed_hash is not null and status in ('active','retired')));

-- Catalogue access is legal staff only, with active membership. System agents do not get
-- direct clause access or the ability to publish on an attorney's behalf.
drop policy tenant on document_clauses;
create policy clause_read on document_clauses for select to fido_app using(firm_id=app_firm() and exists(
  select 1 from memberships m join role_grants r using(firm_id,person_id)
  where m.firm_id=app_firm() and m.person_id=app_person() and m.status='active' and r.revoked_at is null
    and r.role in ('owner','manager','lawyer','paralegal')));
create policy clause_insert on document_clauses for insert to fido_app with check(
  firm_id=app_firm() and firm_admin() and created_by=app_person() and status='draft');
create policy clause_update on document_clauses for update to fido_app using(firm_id=app_firm() and exists(
  select 1 from memberships m join role_grants r using(firm_id,person_id)
  where m.firm_id=app_firm() and m.person_id=app_person() and m.status='active' and r.revoked_at is null
    and r.role in ('owner','manager','lawyer')))
  with check(firm_id=app_firm());
alter table document_clauses force row level security;
grant update(status,reviewed_by,reviewed_at,reviewed_hash,published_by,published_at) on document_clauses to fido_app;
create or replace function clause_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare attorney boolean; reviewer_current boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.firm_id::text || ':clause:' || new.key,0));
  if tg_op='INSERT' then
    if new.status<>'draft' or new.created_by is distinct from app_person() or not firm_admin()
      or new.reviewed_by is not null or new.reviewed_at is not null or new.reviewed_hash is not null
      or new.published_by is not null or new.published_at is not null then raise exception 'clause: only an unreviewed draft may be created'; end if;
    new.content_hash=encode(sha256(convert_to(jsonb_build_array(new.key,new.version,new.title,new.body,new.condition)::text,'UTF8')),'hex');
    if new.condition is not null and (jsonb_typeof(new.condition)<>'object'
       or new.condition - 'practice_area' - 'has_adverse_parties' - 'jurisdiction' <> '{}'::jsonb
       or (new.condition ? 'practice_area' and coalesce(new.condition->>'practice_area','') not in
         ('estate_flat_fee','immigration','civil_litigation','family_law','criminal_defense','personal_injury','corporate','real_estate'))
       or (new.condition ? 'has_adverse_parties' and jsonb_typeof(new.condition->'has_adverse_parties')<>'boolean')
       or (new.condition ? 'jurisdiction' and coalesce(new.condition->>'jurisdiction','') not in
       ('US','US-AL','US-AK','US-AZ','US-AR','US-CA','US-CO','US-CT','US-DE','US-DC','US-FL','US-GA','US-HI','US-ID','US-IL','US-IN','US-IA','US-KS','US-KY','US-LA','US-ME','US-MD','US-MA','US-MI','US-MN','US-MS','US-MO','US-MT','US-NE','US-NV','US-NH','US-NJ','US-NM','US-NY','US-NC','US-ND','US-OH','US-OK','US-OR','US-PA','US-RI','US-SC','US-SD','US-TN','US-TX','US-UT','US-VT','US-VA','US-WA','US-WV','US-WI','US-WY','US-AS','US-GU','US-MP','US-PR','US-VI'))) then raise exception 'clause: invalid structured condition'; end if;
    return new;
  end if;
  if row(new.firm_id,new.key,new.version,new.title,new.body,new.condition,new.content_hash,new.created_by,new.created_at)
    is distinct from row(old.firm_id,old.key,old.version,old.title,old.body,old.condition,old.content_hash,old.created_by,old.created_at)
    then raise exception 'clause: revisions are immutable; create a new draft'; end if;
  if old.status='retired' then raise exception 'clause: retired versions remain retired'; end if;
  if row(new.reviewed_by,new.reviewed_at,new.reviewed_hash) is distinct from row(old.reviewed_by,old.reviewed_at,old.reviewed_hash) then
    select exists(select 1 from memberships m join role_grants r using(firm_id,person_id)
      where m.firm_id=app_firm() and m.person_id=app_person() and m.status='active' and r.role='lawyer' and r.revoked_at is null) into attorney;
    if old.status<>'draft' or new.status<>'draft' or old.reviewed_by is not null
      or new.reviewed_by is distinct from app_person() or new.reviewed_by=old.created_by or not attorney
      or new.reviewed_hash is distinct from old.content_hash or new.reviewed_at is null then
      raise exception 'clause: independent active attorney must review the exact draft'; end if;
    new.reviewed_at=now();
  end if;
  if new.status='active' and old.status='draft' then
    select exists(select 1 from memberships m join role_grants r using(firm_id,person_id)
      where m.firm_id=app_firm() and m.person_id=old.reviewed_by and m.status='active' and r.role='lawyer' and r.revoked_at is null) into reviewer_current;
    if not firm_admin() or not reviewer_current or old.reviewed_by=old.created_by or old.reviewed_hash is distinct from old.content_hash
      or new.published_by is distinct from app_person() or new.published_at is null
      or exists(select 1 from document_clauses c where c.firm_id=old.firm_id and c.key=old.key and c.version>old.version) then
      raise exception 'clause: publish requires current independent attorney review of the latest exact draft'; end if;
    new.published_at=now();
  elsif row(new.published_by,new.published_at) is distinct from row(old.published_by,old.published_at) then
    raise exception 'clause: publication record is immutable';
  end if;
  if new.status<>old.status and not (old.status='draft' and new.status='active') then
    if new.status<>'retired' or not firm_admin() then raise exception 'clause: only maintainers retire versions'; end if;
  end if;
  return new;
end $$;
create trigger document_clause_guard before insert or update on document_clauses for each row execute function clause_guard();
revoke all on function clause_guard() from public;
grant execute on function clause_guard() to fido_app;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if exists(select 1 from pg_roles where rolname=r) then
      execute format('revoke all on function clause_guard() from %I',r);
    end if;
  end loop;
end $$;
