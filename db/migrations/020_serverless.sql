-- V01–V03 (Vercel): durable state that used to live on local disk or in process memory.

-- Encrypted document content (AES-256-GCM, sealed in the app; key outside the database).
-- No grants to fido_app and RLS on with no policy: app-role SQL can never read ciphertext.
create table document_blobs (
  firm_id uuid not null,
  storage_key text not null check (storage_key ~ '^[A-Za-z0-9][A-Za-z0-9/_.-]*$' and position('..' in storage_key) = 0),
  ciphertext bytea not null check (octet_length(ciphertext) >= 28),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size integer not null check (size >= 0),
  created_at timestamptz not null default now(),
  primary key (firm_id, storage_key)
);
alter table document_blobs enable row level security;
revoke all on document_blobs from fido_app;

-- Request metrics shared by every function instance, one row per minute and status class.
create table http_metrics (
  minute timestamptz not null,
  class text not null check (class ~ '^[1-5]xx$'),
  count bigint not null default 0,
  sum_seconds double precision not null default 0,
  buckets bigint[] not null,
  primary key (minute, class)
);
alter table http_metrics enable row level security;
revoke all on http_metrics from fido_app;

-- Cron and background drain runs: when they ran, how long, what they did (operations only, no content).
create table worker_runs (
  id bigint generated always as identity primary key,
  trigger text not null check (trigger in ('cron', 'after_write', 'manual')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  detail jsonb not null default '{}',
  trace_id text check (trace_id ~ '^[0-9a-f]{32}$')
);
alter table worker_runs enable row level security;
revoke all on worker_runs from fido_app;
