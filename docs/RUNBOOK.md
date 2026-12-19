# Fido operations runbook (B10)

Status: **development and controlled staging only.** Vercel is the approved deployment platform; production legal/financial operation remains NO-GO. Current integration baseline is PR #23 `46101147fc978f83d3842c78b67b5b41d2128e35`, 2026-12-16. Separate projects `fido` and `fido-staging` must not be conflated. Procedures are instructions, not claims that hosted executions occurred; exact results are in `RELEASE_CERTIFICATION.md`.

## Probes and monitoring

### Branded transactional email and mock redirects

The owner-approved state is **mock only**. Leave public origin, sender and reply-to unset;
do not use a private preview as a customer link or activate Resend. The protected preview
supports the form, 303 thank-you and authorization boundaries; token/link journeys use
controlled local/test origins until an approved public origin exists.

Use the existing platform review queue even when the optional reviewer email is unset or
transport fails. Inspect delivery metadata without copying message bodies or tokens into logs.
A failed first payload is encrypted; owner replay uses its original key/body/configuration,
at most four attempts total within 23 hours. Run against the intended existing database:

```powershell
node --env-file=.env scripts/retry_email.ts --key <existing-idempotency-key>
```

This does not create a message, activate a provider, or bypass current consent, token validity,
proposal validity, provider-configuration identity or retention. `sent` with mode `mock` is
simulated acceptance, and a live provider receipt is acceptance rather than inbox delivery.
See [transactional email contracts](TRANSACTIONAL_EMAIL.md), EV-033 and the release report.

### Demo request review and bounded certification

`/` is the concise public entry, `/tour` preserves the full interactive product tour, and `/request-demo` collects minimal contact/context with required purpose-specific consent. Public forms share same-origin, signed/timed-token, honeypot, IP/address limits and normalized-email deduplication controls. Synthetic-only protected Preview operation does not approve public collection under an unpublished privacy policy.

Platform administrators review requests at `/app/platform/waitlist`; first verify the email, then explicitly qualify or decline. The selected marketing perspective grants no application role. `FIDO_DEMO_REVIEW_EMAIL` is an optional authorized staff recipient; blank leaves review in the durable queue. Delivery follows `FIDO_EMAIL_MODE` and existing provider approvals. Inspect `platform_messages` outcomes rather than claiming receipt; failed delivery is recorded but automatic retry is not implemented. No meeting is booked by the request form.

Existing lead-retention eligibility applies to local lead-origin verification/demo/staff-review notification recipients and simulated bodies/links as well as the registration. Delivery IDs, status, mode, timestamps and idempotency keys remain; unrelated firm/client mail stays intact. This does not erase provider-held copies or approve retention/DSR policy. Retain a witnessed synthetic redaction sample and human-approved external-process evidence separately.

For a bounded scheduler certification, select the exact staging project and Preview branch, record the current cadence/window, set a compatible branch-only test cadence, deploy its matching baked contract and inspect the native static schedule. Enable with an expiry, do not manually invoke it, then retain execution history with `invokeSource`, `executionId`, `firedAt`, status and metrics. Observe at least two actual nonmanual deliveries and compare application readiness before/after. Restore the prior cadence/window and redeploy before delivery; disable the temporary branch schedule and confirm the existing normal daily worker remains active. Configuration, manual invocation, scheduled delivery and long-term operating effectiveness are different claims.

Use normal authenticated Vercel APIs, not browser credential extraction. An example read-only history path is `/v1/schedules/fido-worker/executions` with explicit `teamId`, `projectId`, `branch`, `namespace=default` and bounded `limit`; the same selectors are required on inspect/enable/disable calls. [Schedule management](https://vercel.com/docs/schedules/manage) and [CLI execution history](https://vercel.com/docs/cli/schedules) describe the evidence fields and activation windows. Hobby permits a 15-minute minimum interval with up to 15 minutes of jitter ([limits](https://vercel.com/docs/schedules/limits)); do not report a missing scheduled run while its jitter window remains open.

| Endpoint | Purpose | Notes |
|---|---|---|
| `GET /healthz` | Liveness | 200 while the process is alive. On Vercel, a refused or failed start still answers 200 with `ready:false` and error codes (ADR-022). |
| `GET /readyz` | Readiness | Startup refusals carry codes. Database/migration/request-role failures or failed expected-worker checks return 503. Node expects a resident heartbeat within 120 s; Vercel expects a recent successful durable authenticated cron invocation under the cadence contract. Latest failure, missing/stale history, invalid contract or a hung invocation fail closed. Dead letters remain informational. |
| `GET /metrics` | Prometheus text | 404 unless `FIDO_METRICS_TOKEN` is set; then `Authorization: Bearer <token>`. Aggregate counts only: request classes, latency histogram, outbox, queued/dead jobs, security events, worker heartbeat age. |
| `/app/platform/ops` | Platform administrators | Readiness, integration modes, background work, security events (24 h). No tenant content. |
| `/app/platform/readiness` | Platform administrators | Go-live readiness: every item blocked on a credential, provider choice, legal review or certification, what it needs, and which settings are set (names only, never values). Changes nothing. |
| `/app/notifications` | Every staff member | Their own in-app notifications: client portal activity on their matters, reminders, escalations. Restricted matters they can no longer see drop out. Mark one or all read. |
| `/app/portal` | Lawyers, paralegals, managers, owners | Client portal across visible matters: unread client messages, files waiting for review, appointment requests, access by matter with last sign-in, accounts. Owner only: disable (ends sessions at once) and re-enable. Sample demo firms only: "Open as client (demo)" opens the portal as that client in a new tab with a one-time link; never available in production. |

Investigate `/readyz` failures, rising dead letters/security events and 5xx rates through an approved monitoring route. Vercel readiness reports `evidence_scope=shared_database` and `schedule_state=not_checked`; a fresh shared queue invocation can keep a Preview ready while its own native schedule is inactive. Native branch/deployment scheduling requires separate execution-history evidence. The resident-worker heartbeat metric is not a serverless cadence SLO: on Vercel inspect durable cron invocation freshness and latest result instead. An authenticated manual Schedule invocation may provide an invocation record; it does not prove recurring scheduling or delivery history. Alert routing/thresholds and operational samples still need acceptance. Tests: `tests/ops_readiness.test.ts`, `tests/serverless.test.ts`.

`FIDO_AI_MODE=off` holds agent generation in that process: pending outbox events and queued jobs remain unclaimed, and the worker records an idle heartbeat. Cron invocations, daily event/usage maintenance and non-agent sweeps may still write. An already-held valid lease is requeued with generation fencing; late provider usage is retained before publication is refused. Deterministic fixture evaluations use an explicit mock independently of execution mode and never activate a provider. Existing human reviews retain their current evidence, role and release checks.

## Security events
Written by the server for 403, 429, rejected webhooks and 5xx. Stored: kind, status, method, path with record IDs masked, hashed client address. Never bodies, tokens, emails or matter content. Tenants cannot read the table (no grant); platform administrators see counts via `platform_ops_summary()`.

## Production preflight
Production preflight requires strong session/webhook secrets, 32-byte storage/MFA keys, `DATABASE_URL` and separate `DATABASE_APP_URL`, HTTPS public URL, `FIDO_SEED=off` and approved OIDC configuration. Local document storage additionally requires `FIDO_STORAGE_DIR`; Vercel requires `FIDO_STORAGE=pg` and `CRON_SECRET`. Every live adapter also needs explicit allowlist approval and its credentials. The deployment guard separately preserves `FIDO_E_RELEASE_GATE`. Failures name problems, never secret values; see `src/ops/health.ts` and the `env/` catalogue.

Secrets live in the host's secret manager, never in the repository or backups. Rotation: session secret rotation signs everyone out; storage and MFA keys need a re-encryption job (**not built**; see gap register).

## Backup
```bash
DATABASE_URL=… FIDO_STORAGE_DIR=… scripts/backup.sh /backups
```
Writes `db.dump` (pg_dump custom format), optional `storage.tgz` for local encrypted document storage, and `SHA256SUMS`. With `FIDO_STORAGE=pg`, encrypted documents are in `document_blobs` inside the dump and there is no storage archive. The storage key is never in the backup. Each invocation uses a private, unique directory so concurrent backups cannot replace an earlier recovery point. Quiesce local document writes/deletions while dumping and archiving a local store; a PostgreSQL-only backup includes encrypted documents in the database snapshot. Vercel is selected, but approved backup retention, off-site copy and hosted PITR/restoration are not evidenced.

Run the shell scripts from a trusted operations runner with GNU Bash, GNU tar, sha256sum, and the PostgreSQL 16 toolchain used by the repository drill; validate tool/server compatibility before a hosted backup. Provide credentials through that runner's approved secret mechanism, not command text or logs. Vercel functions do not contain `bash`, `pg_dump` or `pg_restore`; changing the Dockerfile does not add them to Vercel. G33 remains a hosted operations-runner/restore acceptance item. Windows test runs may use Git for Windows Bash with compatible PostgreSQL tools on PATH; shell files retain LF endings through `.gitattributes`. Windows skips of Bash drills are not passing restore evidence.

## Restore and verify
```bash
DATABASE_URL=<empty database> FIDO_STORAGE_DIR=<empty dir> FIDO_STORAGE_KEY=… scripts/restore.sh /backups/fido-<stamp>
```
Requires the checksum manifest to name every restored artifact exactly once, then checks all checksums (a tampered or incomplete backup is refused), rejects a storage-mode mismatch, a nonempty/symlink local storage target or an occupied recovery database before mutation, restores the database in one transaction, then runs `scripts/verify.ts`: balanced trust entries, no client ledger below zero, control = sum of client ledgers, no entry without lines, all migrations applied, every document revision present and matching its digest; prints row counts. Use an isolated recovery database with no application or worker connected during the drill; the preflight does not lock out other connections. Verification or archive extraction failure leaves the isolated recovery target unsuitable for use; discard it and retry with a new empty target after correcting the cause. Verified on PostgreSQL 16 in `tests/ops_readiness.test.ts` (row counts equal the source; RLS still isolates firms in the restored database).

## Disaster recovery (targets, not yet measured on real hosting)
Proposed RPO 24 h and RTO 4 h are unapproved planning targets, not achieved hosting results. Restore into an explicitly authorized empty recovery database, verify checksums and `scripts/verify.ts`, then validate the isolated application's roles, documents and queue state. For a resident host, start the worker and verify its heartbeat. For Vercel, use the correct recovery Preview's authenticated Schedule and validate durable invocation, retries and recurring cadence without bypassing failed readiness. Record actual recovery time and data-loss window before accepting targets. Synthetic webhook replay tests establish inbox de-duplication only, not live provider recovery.

## Incident response
1. Contain: platform admin suspends the affected tenant (`/app/platform/tenants`, ends staff and portal sessions at once) or a firm owner pauses agents (`/app/agents`).
2. Revoke: deactivate members, revoke portal grants, rotate the session secret if sessions are suspect.
3. Investigate: `audit_events` (append-only), `security_events`, agent runs and tool calls.
4. Recover: reverse trust entries (never edit), roll back an un-cut-over migration, restore from backup into a new database and compare.
5. Notify per the firm's obligations and applicable rules (legal review needed; no notice templates exist).

## Deploy and rollback on Vercel (ADR-020)
Projects `fido` and `fido-staging` belong to team Eduradius LLC and use protected deployment URLs. Current build: `npm ci`, then `node scripts/vercel_build.mjs` (Build Output API), one dynamic `src/vercel.ts` function and static CDN assets. The Vercel path does not use the Dockerfile.

| Existing Preview project | Observed baseline | Remaining acceptance |
|---|---|---|
| `fido` | Ephemeral PGlite; database/app-role/cron key names absent in its inspected Preview settings | Public HTTP/asset verification does not imply persistent application operation |
| `fido-staging` | PostgreSQL, restricted `fido_staging_runtime` request login, encrypted database storage and 30 migrations; AI off and other providers mock | Prior head readiness 503 solely for no worker heartbeat. Updated scheduler/readiness, authorized transactions, sessions/documents across restart, key custody, recurring cadence and recovery require evidence |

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

**Checks after deploy** (use supported connected Vercel protected-HTTP access; do not extract secrets or weaken protection):
- `GET /healthz` → 200.
- `GET /readyz`: retain the actual status/checks. PostgreSQL staging should report `db: pg` at health, `storage: postgres-encrypted`, `runtime: vercel-preview`, all applied migrations and the restricted app login. A worker failure remains a failure until authenticated execution satisfies the correct runtime contract.
- Verify the exact deployment's source commit, project, Preview target and migration count against the delivered head. A READY platform build is not application-readiness or authenticated E2E proof.
- `node scripts/vercel_smoke.mjs` runs the same checks against a local build.

`GET /cron/tick` **executes queued synthetic work**; it is not a dry run or a harmless health probe. Do not substitute an ordinary protected-URL fetch or a fabricated heartbeat for an authenticated Schedule invocation. Browser destination approval was previously declined; no browser authentication or persona-flow attempt is implied by this runbook.

### Native Preview Schedule verification

The shared contract declares `fido-worker`, path `/cron/tick`, `requestMethod: GET`, default daily `17 7 * * *` UTC in build-output `schedules`. Path schedules preserve the `CRON_SECRET` bearer check; the method is explicit because native path schedules otherwise default to POST. See [configuration](https://vercel.com/docs/schedules/configuration) and [migration](https://vercel.com/docs/schedules/migrate-from-cron-jobs).

When `FIDO_WORKER_EXPECTED=1`, Vercel requires durable successful `cron` history. `FIDO_CRON_MAX_AGE_S=90000` is the default allowance only for the default daily expression, whose explicit allowance cannot be shorter than 86400 seconds. Custom expressions require an explicit 60–2764800 second bound. Runtime schedule/window settings must match nonsecret baked `worker-schedule.json`; rebuild on a change. A current unfinished invocation is tolerated only with a fresh prior success and within function duration plus 60 seconds. An invalid/mismatched contract, absent success, latest failure, stale success or hung run remains unready. Trigger records `after_write` and `manual` do not satisfy this contract.

The existing normal shared worker uses Preview branch `integration/b07-b10-readiness`. Select that branch explicitly when inspecting or managing that worker; acceptance on another Preview must select its own exact branch. Unscoped Schedules commands target production. New static Preview schedules are inactive. The sequence is: inspect the exact deployed definition → invoke once → inspect the execution outcome and readiness → enable only the intended Preview schedule → retain actual recurring execution history. A manual invocation proves route execution, not active cadence. [Vercel's management guide](https://vercel.com/docs/schedules/manage) documents branch selection and these distinct actions.

At this reconciliation, CLI 69.4's first-class Schedules path needed login, while the existing CLI 54 generic API client authenticated a read of `fido-staging`'s explicit Preview branch and returned an empty default namespace. Connected MCP deployment tools have no dedicated Schedules management method. An authenticated API management path is available for inspection; deployment, activation, invocation and outcomes must still be verified using the supported target-specific contract. No secret extraction or additional infrastructure provisioning is required merely to inspect that context. Record actual actions/results in `RELEASE_CERTIFICATION.md`.

**Migrations:** applied on the first cold start under an advisory lock. Alternatively set `FIDO_MIGRATE_ON_BUILD=1` with `DATABASE_URL` to apply them during the build, and `FIDO_MIGRATE=build` so functions only verify.

**Backups:** verify and approve provider PITR/backup policy, then run `scripts/backup.sh` from the trusted operations runner described above. Documents are inside the dump when `FIDO_STORAGE=pg`. No hosted backup/restore or measured RTO/RPO is certified by this instruction.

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

**Hosted evidence boundary:** a PostgreSQL Preview already exists and passes database/role/migration probes. That does not prove a current-head worker invocation, enabled recurring schedule, authenticated session/document durability, cold-start recovery, hosted load, rollback, PITR or restoration. See `RELEASE_CERTIFICATION.md` and ACCEPTANCE_SCENARIOS.md for observed results and remaining acceptance.

**Container path (local and CI only):** `Dockerfile` runs web (`src/main.ts`) and worker (`src/worker.ts`) against PostgreSQL 16 with SIGTERM drain. This was verified in B14; Trivy and the internal-asset checks run in CI.

## Retention
Documents carry retention dates and legal holds (B04): purge is refused under hold or before the date. Waitlist leads anonymize after the retention window. Closed matters move to retention through closeout (GOLDEN-15).

## Landing release
`npm run build:landing` copies `landing/` to `dist/landing` with `SHA256SUMS` and refuses archives or master images. The visual archive (`var/`) and masters (`assets/fido/masters/`) are never served (tested).

## B21–B22 scheduler evidence and operator handoff

The 2026-12-19 UTC observations and bounded B21 test are recorded in [sanitized operational evidence](evidence/b21-b22/operations.json). The initial phase was read-only. A later B21-only idle-handler check used one separately labelled manual invocation, then two automatic deliveries under a temporary 15-minute cadence/expiring activation. B21 was disabled, its two owned cadence entries removed, and the tested source restored to daily/inactive. The normal shared worker was never changed.

| Scope | Observed result | Meaning |
|---|---|---|
| Normal shared worker, `integration/b07-b10-readiness` | `sch_01MA0FA50X9F3BEWZM6J7NB0AW` active; scheduled successes on 2026-12-17/18/19 at 07:25:40 UTC; latest branch deployment `47a69f4` | Actual three-day recurring sample for that older worker code; its manual invocation is excluded |
| Requested B16 acceptance branch, `feat/b16-b20-certification-closure` / `0031ca8` | `sch_01MA5PN50G1SHQS4V2JRK4XFD4` inactive; zero executions in the inspected 24-hour window | Current acceptance-branch scheduling remains BLOCKED despite shared-database readiness |
| B21 `39b7d5d` idle handler | Two scheduled/succeeded deliveries at 07:59:29.143Z and 08:14:29.403Z, time-correlated durable rows 8/9 each ok/ticks1/ran0; restored Preview `dpl_5RUnF9DP311kETq3Xjtqi3Y6RFuD` daily/inactive at 08:17:38Z | PASS bounded handler recurrence only. AI stayed off, normal worker stayed active, no job/13-agent/queue-emptiness claim |
| Historical B12 test, `feat/b11-b12-conversion-pilot` | Two successful scheduled deliveries in [the 2026-12-16 record](evidence/b12-scheduled-executions-2026-12-16.json); temporary schedule subsequently disabled | Historical branch-specific proof, not current source acceptance |

For an approved operator run, first freeze the selected Preview at the tested commit and verify its immutable deployment and baked schedule. The normal active worker is older code, so reconcile the canonical consumer before certifying current agent fixes: either use an approved isolated staging database or approve a controlled handoff from the old shared worker to the tested code. Do not infer current-code agent-job execution/consumption while an older consumer can drain the same queue. Record both schedule states and any in-flight runs before a handoff; disabling a schedule does not establish that previously dispatched work has finished.

The following is a separate **future daily-cadence handoff procedure**, using the existing authenticated CLI/API and fixed staging project/team. That handoff and 72-hour observation were not executed; the completed B21 idle-only 15-minute test is documented in the [verification/cleanup record](evidence/b21-b22/worker-verification-plan.md). For another approved branch, replace only the exact encoded branch after verifying its deployment.

```powershell
$workerSelector = 'teamId=team_zNHlJbJHa4YZFwN4p9lcHzEH&projectId=prj_XS4jNpIEFEVS5OwAR7MB23onAyxi&branch=feat%2Fb21-b22-certification&namespace=default'
vercel api "/v1/schedules/fido-worker?$workerSelector" --method GET --scope eduradiusllc --raw
vercel api "/v1/schedules/fido-worker/executions?$workerSelector&limit=20" --method GET --scope eduradiusllc --raw
# Only during the approved handoff/window, after reconciling the older consumer:
$enableBody = Join-Path $env:TEMP 'fido-worker-bounded-enable.json'
@{ until = [DateTimeOffset]::UtcNow.AddHours(72).ToUnixTimeMilliseconds() } | ConvertTo-Json | Set-Content -LiteralPath $enableBody -Encoding utf8
vercel api "/v1/schedules/fido-worker/enable?$workerSelector" --method POST --input $enableBody --scope eduradiusllc --raw
# Observe actual deliveries; do not use manual invoke for recurring evidence.
vercel api "/v1/schedules/fido-worker/executions?$workerSelector&limit=20" --method GET --scope eduradiusllc --raw
# At the approved end, disable the temporary acceptance schedule:
vercel api "/v1/schedules/fido-worker/disable?$workerSelector" --method POST --scope eduradiusllc --raw
```

Retain at least two `invokeSource=scheduled` successful executions, IDs, fired times, outcomes and deployment/source mapping, plus application queue/error results. Daily `17 7 * * *` requires two daily opportunities; allow the Hobby 15-minute jitter window before assessing a missing delivery. A faster approved rehearsal must change only the selected Preview's cadence/freshness contract, deploy it, and restore/redeploy those exact values afterward. Confirm the approved canonical worker at the intended source is active after the exercise; do not silently reactivate an older consumer with superseded controls. These steps follow [schedule environment/activation semantics](https://vercel.com/docs/schedules/manage), [bounded API activation](https://vercel.com/docs/schedules/http-api) and [plan limits](https://vercel.com/docs/schedules/limits).

The [worker verification/cleanup record](evidence/b21-b22/worker-verification-plan.md) documents the completed branch-only 15-minute/2700-second idle-handler test, two-hour fallback expiry, two actual automatic deliveries and exact restoration. It separately retains an optional unexecuted future consumer-handoff procedure. The idle test kept AI off and the normal worker active; it did not certify agent-job execution.
