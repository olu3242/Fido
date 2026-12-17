-- Browser-bound sign-in continuation is navigation state, never an authorization grant.
-- Plain browser proofs are held only in HttpOnly cookies; the owner service stores hashes.
create table auth_continuations (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{24}$'),
  browser_hash text not null,
  destination text not null check (length(destination) between 4 and 2048),
  person_id uuid references persons(id),
  initial_session_id text references auth_sessions(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 hour',
  consumed_at timestamptz,
  check ((person_id is null) = (initial_session_id is null)),
  check (expires_at > created_at and expires_at <= created_at + interval '1 hour')
);
create index auth_continuations_person_idx on auth_continuations(person_id);
create index auth_continuations_session_idx on auth_continuations(initial_session_id);
create index auth_continuations_expiry_idx on auth_continuations(expires_at);
alter table auth_continuations enable row level security;
revoke all on auth_continuations from public, fido_app;
