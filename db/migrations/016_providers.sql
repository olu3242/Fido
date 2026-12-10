-- B13 provider webhooks: one inbox row per (provider, event id), so a redelivered or replayed event has one
-- effect. Platform-only; payload bodies are not stored (hash only). SaaS subscription events carry their
-- event time so out-of-order deliveries never roll a firm's plan state backwards.
create table provider_webhook_events (
  provider text not null check (provider in ('stripe','resend','docusign')),
  event_id text not null check (length(event_id) between 1 and 200),
  type text not null check (length(type) <= 120),
  payload_sha256 text not null,
  outcome text not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);
alter table provider_webhook_events enable row level security;
create policy platform on provider_webhook_events using (is_platform_admin()) with check (is_platform_admin());
grant select on provider_webhook_events to fido_app;
alter table subscriptions add column provider_event_at timestamptz;
