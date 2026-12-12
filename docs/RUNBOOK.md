# Fido operations runbook (B10)

Status: **development and controlled staging only.** No hosting target is approved; nothing here has run against production. Each procedure names the test that exercises it.

## Probes and monitoring
| Endpoint | Purpose | Notes |
|---|---|---|
| `GET /healthz` | Liveness | 200 while the process is alive. On Vercel, a refused or failed start still answers 200 with `ready:false` and error codes (ADR-022). |
| `GET /readyz` | Readiness | 503 with a code while startup is refused or failed (Vercel); otherwise 503 when the database fails, a migration file is not applied, or (with `FIDO_WORKER_EXPECTED=1`) no worker heartbeat in 120 s. Dead-letter count is informational. |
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

## Deploy and rollback on Vercel (ADR-020)
Project `fido` (team Eduradius LLC). Vercel Authentication protects every deployment URL except custom domains. Build: `npm ci` then `node scripts/vercel_build.mjs` (Build Output API). There is one function, `src/vercel.ts`, plus static assets on the CDN.

**Environments.** Set every variable per environment in the dashboard; never commit one. The full catalogue, one file per integration plus local, preview and production profiles, is in `env/` (`env/README.md`); `tests/env_catalog.test.ts` keeps it in step with the code.

| Variable | Preview (synthetic staging) | Production (after certification only) |
|---|---|---|
| `FIDO_DATA_CLASS` | `synthetic` (set) | owner decision |
| `FIDO_ENV` | `staging` (set) | `production` |
| `DATABASE_URL` / `DATABASE_APP_URL` | staging database, pooled (transaction mode); owner login and app login | production database, a different host |
| `FIDO_PRODUCTION_DB_HOST` | production database host (blocks previews from reaching it) | — |
| `FIDO_STORAGE_KEY` | 32-byte base64, preview-only | different key |
| `CRON_SECRET` | random, ≥ 32 characters | different value |
| `FIDO_PRODUCTION_APPROVED` | never set | `yes` only by the owner after certification |

**Deploy a preview:** with `main` as the production branch (ADR-021), push the work branch and create a deployment for it, or run `vercel deploy` without `--prod`. Previews never run on the production database: the guard checks the host.

**Checks after deploy** (an authorized session or a protection bypass token is required):
- `GET /healthz` → 200.
- `GET /readyz` → 200, with `storage: postgres-encrypted`, `runtime: vercel` and `app_role` ok.
- Cron dry run: `curl -H "Authorization: Bearer $CRON_SECRET" $URL/cron/tick` → `{ok:true}`, and a row in `worker_runs`.
- `node scripts/vercel_smoke.mjs` runs the same checks against a local build.

**Migrations:** applied on the first cold start under an advisory lock. Alternatively set `FIDO_MIGRATE_ON_BUILD=1` with `DATABASE_URL` to apply them during the build, and `FIDO_MIGRATE=build` so functions only verify.

**Backups:** use the provider's PITR/daily backup, plus `scripts/backup.sh` from a trusted machine or CI (documents are inside the database dump when `FIDO_STORAGE=pg`). Verify with `node scripts/verify.ts`.

**Rollback:**
1. No migration in the release: use "Instant Rollback" to the previous production deployment, or promote an earlier deployment.
2. Migration ran: migrations are additive, but older code against a newer schema is **not tested**. Restore the pre-deploy backup into a new database, point the variables at it, roll back, then run `scripts/verify.ts`.
3. Never edit `schema_migrations` by hand, and never reverse a trust entry outside the app.

**Verified on Vercel (2026-12-10):**
- Deployment `dpl_3Xtj3mdpteLrPrFB5BPyiEieNTtu` (commit df03010) built in 6 s: 74 static files, 23 production dependencies, 51 MB function.
- Static assets returned 200 with security headers.
- The function refused to serve (503, logged `deployment guard failed`), because Vercel targeted production: the branch is the repo's default.

### Startup error codes (Vercel)
| Code | Meaning | Operator action |
|---|---|---|
| `FIDO_E_RELEASE_GATE` | Production target without `FIDO_PRODUCTION_APPROVED=yes` | Intended. Deploy as a preview, or promote only after certification. Never set the flag to make health green. |
| `FIDO_E_CONFIG` | Guard or preflight refused (data class, storage, secrets, OIDC) | Read the `problems` list in the fatal log line; it names variables, never values. |
| `FIDO_E_DB` | Database unreachable or authentication refused | Check `DATABASE_URL` / `DATABASE_APP_URL`, TLS and network; SQLSTATE is in the log. Retried every 30 s. |
| `FIDO_E_MIGRATION` | Migration failed, or schema behind with `FIDO_MIGRATE=build` | Run `scripts/migrate.ts` with the owner URL; check the logged migration names. |
| `FIDO_E_STORAGE` | Private storage could not open (for example a malformed `FIDO_STORAGE_KEY`) | Fix the key (32 bytes, base64). |
| `FIDO_E_INIT` | Seed or agent evaluation failed | Read the sanitized error in the log. |

**Not yet verified hosted:** a preview with a database, the cron run, persistence across cold starts, load, and rollback. See ACCEPTANCE_SCENARIOS.md.

**Container path (local and CI only):** `Dockerfile` runs web (`src/main.ts`) and worker (`src/worker.ts`) against PostgreSQL 16 with SIGTERM drain. This was verified in B14; Trivy and the internal-asset checks run in CI.

## Retention
Documents carry retention dates and legal holds (B04): purge is refused under hold or before the date. Waitlist leads anonymize after the retention window. Closed matters move to retention through closeout (GOLDEN-15).

## Landing release
`npm run build:landing` copies `landing/` to `dist/landing` with `SHA256SUMS` and refuses archives or master images. The visual archive (`var/`) and masters (`assets/fido/masters/`) are never served (tested).

### Protected staging automation certification

Use persistent PostgreSQL with a separate request login, encrypted database document storage, and synthetic data. Keep `FIDO_AI_MODE=off` so the scheduler runs its operational checks and records heartbeats without dispatching agent proposals or executing existing agent approvals. Pending events and jobs are preserved for review before any later activation. Keep all live provider modes disabled.

Vercel Cron runs against production deployments. For a protected Preview, use an approved scheduler that can authenticate to both Vercel Deployment Protection and `/cron/tick`. Use a cadence comfortably inside the 120-second heartbeat threshold when `FIDO_WORKER_EXPECTED=1`. A manual authenticated tick proves the endpoint, not recurring delivery. Set `FIDO_KICK=off` during the scheduler test so a write-triggered worker cannot satisfy the check.

1. Verify the deployment SHA, Preview protection, `/healthz`, and the readiness checks for PostgreSQL, migrations, and the separate app role.
2. Observe at least two distinct scheduled, successful `worker_runs` rows and a fresh heartbeat without application traffic. Check an incorrect scheduler token is refused.
3. Exercise expired-lease recovery in an isolated synthetic database, with mock fixtures only. Across a database restart and overlapping scheduler requests, confirm one recovered success and one effect per idempotency key. Run the focused restart regression in `tests/serverless.test.ts`.
4. Run the synthetic intake → routing → conflict clearance → current signing evidence → independent approval → opening workflow in the hosted UI with agents off. Verify stale evidence, unauthorized review, duplicate submissions and execution, and the resulting audit trail.
5. Record verified internal opening separately from an official external matter reference. This release does not include a staff-verified external reference handoff. Preserve signing evidence as simulated during this rehearsal.
