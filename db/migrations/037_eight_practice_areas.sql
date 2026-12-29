-- B32: expand the catalog without altering historical template IDs, hashes,
-- published versions, existing matter bindings or firm enablement choices.
alter table practice_catalog drop constraint practice_catalog_area_key_check;
alter table practice_catalog add constraint practice_catalog_area_key_check
  check (area_key in ('estate','imm','lit','family','crim','pi','corp','re'));
-- Existing firms receive discoverable catalog entries, not auto-published workflows.
insert into practice_catalog(firm_id,key,area_key,name,description)
select f.id,x.key,x.area,x.name,x.description from firms f cross join (values
  ('estate_flat_fee','estate','Estate Planning & Probate','Configurable estate planning and probate practice.'),
  ('immigration','imm','Immigration','Configurable immigration practice.'),
  ('civil_litigation','lit','Civil Litigation','Configurable civil litigation practice.'),
  ('family_law','family','Family Law','Configurable family law practice.'),
  ('criminal_defense','crim','Criminal Defense','Configurable criminal defense practice.'),
  ('personal_injury','pi','Personal Injury','Configurable personal injury practice.'),
  ('corporate','corp','Corporate','Configurable corporate practice.'),
  ('real_estate','re','Real Estate','Configurable real estate practice.')
) x(key,area,name,description) on conflict do nothing;
