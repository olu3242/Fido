-- 013 (additive): operational readiness (B10). Security events are written by the server
-- (owner connection) and read only through a platform-administrator summary: the app role
-- has no access, and no event holds request bodies, credentials or matter content.

create table security_events (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('forbidden','csrf_or_origin','rate_limited','webhook_rejected','session_rejected','server_error')),
  status int not null,
  method text not null,
  path text not null check (length(path) <= 200),
  client_hash text
);
create index security_events_at on security_events(at);
alter table security_events enable row level security;  -- no policy for fido_app: invisible to tenants

-- Platform operations summary: counts only, no tenant content.
create or replace function platform_ops_summary(p_hours int default 24) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'platform: not a platform administrator'; end if;
  return jsonb_build_object(
    'security', coalesce((select jsonb_object_agg(kind, n) from (select kind, count(*) n from security_events where at > now() - make_interval(hours => p_hours) group by kind) s), '{}'),
    'workers', coalesce((select jsonb_agg(jsonb_build_object('worker', worker, 'beat_at', beat_at, 'age_s', extract(epoch from now() - beat_at)::int)) from worker_heartbeats), '[]'),
    'outbox_pending', (select count(*) from outbox where dispatched_at is null),
    'jobs', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from jobs group by status) j), '{}'),
    'migrations', (select count(*) from schema_migrations));
end $$;
grant execute on function platform_ops_summary(int) to fido_app;
