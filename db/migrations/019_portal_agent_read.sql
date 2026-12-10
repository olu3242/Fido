-- B18 finding (medium): portal_messages was the one matter-scoped table whose RLS policy had no
-- app_system() clause, so the Communication agent (system context) could never read a client message on
-- live data; its release-gate evaluation passed only on fixtures. Reads only: the write check is unchanged,
-- and the agent's tool still excludes restricted matters and reads client-to-firm messages only.
drop policy msgs on portal_messages;
create policy msgs on portal_messages
  using (firm_id = app_firm() and (app_system() or can_see_matter(matter_id) or (account_id = app_portal() and portal_can(account_id, matter_id, 'messages'))))
  with check (firm_id = app_firm() and ((direction = 'to_client' and author_person = app_person() and can_see_matter(matter_id))
                                    or (direction = 'from_client' and account_id = app_portal() and portal_can(account_id, matter_id, 'messages'))));
