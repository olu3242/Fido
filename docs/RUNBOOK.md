# Fido operations runbook (B10)

Status: **development and controlled staging only.** No hosting target is approved; nothing here has run against production. Each procedure names the test that exercises it.

## Probes and monitoring
| Endpoint | Purpose | Notes |
|---|---|---|
| `GET /healthz` | Liveness | 200 while the process serves requests. |
| `GET /readyz` | Readiness | 503 when the database fails, a migration file is not applied, or (with `FIDO_WORKER_EXPECTED=1`) no worker heartbeat in 120 s. Dead-letter count is informational. |
| `GET /metrics` | Prometheus text | 404 unless `FIDO_METRICS_TOKEN` is set; then `Authorization: Bearer <token>`. Aggregate counts only: request classes, latency histogram, outbox, queued/dead jobs, security events, worker heartbeat age. |
| `/app/platform/ops` | Platform administrators | Readiness, integration modes, background work, security events (24 h). No tenant content. |

Alert on: `/readyz` 503 for 2 min; `fido_worker_heartbeat_age_seconds > 300`; `fido_jobs_dead` rising; `fido_security_events_last_hour` above baseline; 5xx rate. Tests: `tests/ops_readiness.test.ts`.

## Security events
Written by the server for 403, 429, rejected webhooks and 5xx. Stored: kind, status, method, path with record IDs masked, hashed client address. Never bodies, tokens, emails or matter content. Tenants cannot read the table (no grant); platform administrators see counts via `platform_ops_summary()`.

## Production preflight
`node src/main.ts` refuses to start with `FIDO_ENV=production` unless: `FIDO_SESSION_SECRET` (≥32 chars), `FIDO_STORAGE_KEY` and `FIDO_MFA_KEY` (32-byte base64), `FIDO_PAYMENT_WEBHOOK_SECRET`, `DATABASE_URL`, `FIDO_PUBLIC_URL` (https), `FIDO_SEED=off`, OIDC (`FIDO_OIDC_ISSUER`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_REDIRECT_URI`), `FIDO_STORAGE_DIR`. It prints names of problems, never values.

Secrets live in the host's secret manager, never in the repository or backups. Rotation: session secret rotation signs everyone out; storage and MFA keys need a re-encryption job (**not built**; see gap register).

## Backup
```bash
DATABASE_URL=… FIDO_STORAGE_DIR=… scripts/backup.sh /backups
```
Writes `db.dump` (pg_dump custom format), `storage.tgz` (encrypted document store), `SHA256SUMS`. The storage key is not in the backup. Schedule, retention and off-site copy depend on the hosting target (**not selected**).

## Restore and verify
```bash
DATABASE_URL=<empty database> FIDO_STORAGE_DIR=<empty dir> FIDO_STORAGE_KEY=… scripts/restore.sh /backups/fido-<stamp>
```
Checks the checksums first (a tampered backup is refused), restores, then runs `scripts/verify.ts`: balanced trust entries, no client ledger below zero, control = sum of client ledgers, no entry without lines, all migrations applied, every document revision present and matching its digest; prints row counts. Verified on PostgreSQL 16 in `tests/ops_readiness.test.ts` (row counts equal the source; RLS still isolates firms in the restored database).

## Disaster recovery (targets, not yet measured on real hosting)
Proposed RPO 24 h with nightly backups (lower with WAL archiving on managed PostgreSQL); proposed RTO 4 h. Order: provision database and storage → restore → `scripts/verify.ts` → start with `FIDO_WORKER=off` → check `/readyz` → enable the worker → confirm heartbeat. Payments: replay of provider webhooks is safe (inbox de-duplication, GOLDEN-10).

## Incident response
1. Contain: platform admin suspends the affected tenant (`/app/platform/tenants`, ends staff and portal sessions at once) or a firm owner pauses agents (`/app/agents`).
2. Revoke: deactivate members, revoke portal grants, rotate the session secret if sessions are suspect.
3. Investigate: `audit_events` (append-only), `security_events`, agent runs and tool calls.
4. Recover: reverse trust entries (never edit), roll back an un-cut-over migration, restore from backup into a new database and compare.
5. Notify per the firm's obligations and applicable rules (legal review needed; no notice templates exist).

## Deploy and rollback
Migrations are additive and forward-only; each runs in one transaction and is recorded in `schema_migrations`. Deploy: back up → apply migrations by starting the new build with `FIDO_WORKER=off` → `/readyz` → enable worker. Rollback: redeploy the previous build only if no new migration ran; otherwise restore the pre-deploy backup into a new database. No blue/green or hosting automation exists yet.

## Retention
Documents carry retention dates and legal holds (B04): purge is refused under hold or before the date. Waitlist leads anonymize after the retention window. Closed matters move to retention through closeout (GOLDEN-15).

## Landing release
`npm run build:landing` copies `landing/` to `dist/landing` with `SHA256SUMS` and refuses archives or master images. The visual archive (`var/`) and masters (`assets/fido/masters/`) are never served (tested).
