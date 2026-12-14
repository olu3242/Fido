-- Client portal sign-ins on the matter timeline: sign-ins are firm-level audit events (no matter), joined to
-- the matter through the account's grants. This index keeps that lookup off a full audit scan.
create index if not exists audit_portal_signins on audit_events (subject_id, at) where action = 'portal.signed_in' and matter_id is null;
