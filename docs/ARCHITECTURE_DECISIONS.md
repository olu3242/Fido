# Architecture decisions

Current integration baseline: PR #23 `46101147fc978f83d3842c78b67b5b41d2128e35`, 2026-12-16. Dated context below is historical where explicitly marked; current source, verification and deployment results are in `RELEASE_CERTIFICATION.md`. Approved public Documentation Center articles are unchanged.

## ADR-001 Stack stays TypeScript + PostgreSQL, server-rendered, no build step (accepted)
- **Context:** The repository already runs on Node 22 native TypeScript with `pg`/PGlite behind one `Db` interface, and serves HTML from the server through a tagged template. The master prompt forbids silently switching to Next.js or Supabase. The user's default stack names Next.js + Supabase.
- **Decision:** Keep the existing stack.
- **Rationale:** RLS, security-definer functions and migrations are plain PostgreSQL, so they port to Supabase unchanged if that is ever chosen.
- **Consequence:** UI work stays server-rendered with progressive JS. A framework migration would be a material change that needs explicit approval.

## ADR-002 Authorization in the database (accepted)
- **Mechanism:** Every app transaction runs `SET LOCAL ROLE fido_app` with `app.firm_id`/`app.person_id`.
- **RLS:** RLS policies enforce tenant scope and the restricted-matter wall (`can_see_matter`, `can_bill_matter`, `trust_staff`).
- **App layer:** The app adds role checks but never widens what RLS allows.
- **Owner role:** Owner-role functions are `security definer` and reveal only aggregates or counts.

## ADR-003 Native trust accounting is in scope, synthetic-only (accepted; scope change)
- **Context:** PRD §4 and BRD §5 excluded native trust from the pilot (external authority only). The master prompt (2026-12-10) makes native trust a mandatory development capability.
- **Decision:**
  - Each trust bank account declares one `authority`: `external` or `native`.
    - Postings are refused on external accounts.
    - Snapshots are refused on native accounts.
    - Authority cannot change once entries or snapshots exist. This makes "two authoritative ledgers for the same funds" impossible per account.
  - Every account carries `funds_mode`, which a check constraint pins to `'synthetic'`.
- **Live funds** require all of the following:
  - A new additive migration that lifts the constraint.
  - Independent financial certification.
  - Jurisdiction rules.
  - Owner sign-off.
  These are recorded in RELEASE_CERTIFICATION.md.
- **Invariants live in PostgreSQL:**
  - Deferred constraint triggers, which the service sets IMMEDIATE.
  - Row locks per client ledger.
  - Immutable journal entries; corrections are reversal entries only.
- **Approvals** bind to a canonical SHA-256 of the exact transaction and are re-checked at posting (status, hash, independence, current role).
- **Agents** may only propose. A paused firm blocks agent proposals.
- **Out of scope:** Operating balances and trust balances share no table.

## ADR-004 Additive migrations only (accepted)
- `001_core.sql` is treated as applied.
- All changes from now on are new numbered files (`002_trust.sql` …). No applied migration is edited.

## ADR-005 Visual assets: provenance first (accepted)
- `assets/fido/assets.json` is the hand-edited source of truth.
- `scripts/build_assets.py` derives:
  - WebP variants
  - the SVG icon set
  - `manifest.json` with SHA-256, alt text, provenance and usage rights
  - the internal archive
- **Labeling:** Photos are labeled illustrative. Their rights are marked UNVERIFIED until confirmed.
- **Screenshots:** Product screenshots are real captures of the demo build (synthetic data) taken by `scripts/screenshots.ts`, never mockups.
- **Archive:** The archive is written to the gitignored `var/` and is never served from the landing page.

## ADR-006 Providers have mock and live modes (accepted, from CLAUDE.md)
- A mock or redirect result is never confirmation.
- Only verified live evidence or a finance-verified record changes state.
- No live provider is configured.

## ADR-007 Server-side sessions, MFA and an identity-provider contract (accepted)
- Sessions are server-side rows; the cookie holds an id and a token whose hash is stored. Revocation and membership deactivation end sessions at once.
- Non-demo sessions require TOTP MFA (replay-protected) or a single-use recovery code.
- Identity comes through a provider contract: an OIDC adapter (PKCE, nonce, verified email) and a mock IdP for tests, refused in production. No production IdP is selected (owner decision).
- Platform administrators are a separate table with no firm membership and no matter access.

## ADR-008 Matter stages change only through commands (accepted)
- A database trigger enforces allowed transitions; opening and closing need their command context. Commands re-check approvals, evidence revisions, approver eligibility, conflict party list and signature at effect time.
- A refusal that invalidates stale work commits the invalidation, then reports the refusal (`inCommand`).
- Mock signing evidence counts only in demo firms.

## ADR-009 Trust period reopening is a two-person, database-enforced exception (accepted)
- A trust approver requests with a reason; a different person holding the owner role approves; `trust_apply_reopening()` is the only exit from "closed" and re-checks the owner role. The original close is kept on the reopening row.

## ADR-010 Migration is staged, approved and reversible; it never touches trust authority (accepted)
- Source files are untrusted data: parsed, cleaned, never followed. Dry runs read only. A firm owner other than the creator approves the exact plan hash; import re-checks it and links each source record once.
- Rollback removes only what the import created and only while nothing has happened on it; cutover ends rollback.
- Source trust balances are reported, never posted. The Clio profile uses assumed column names until verified against a real export; no affiliation is implied.

## ADR-011 SaaS billing is separate from client funds (accepted, B08)
- Plans, subscriptions, usage and exports reference only `firms`/`plans`; a test asserts no foreign key reaches invoices, payments or trust.
- Entitlements are checked in the database (`firm_entitled`) and in services; seats are enforced by a trigger on invitations. Prices are unset (draft plans) until approved.
- Suspension revokes staff and portal sessions; offboarding requires a completed export (or an explicit "no export:" reason); offboarded firms are not reactivated in-app.

## ADR-012 Incremental migration never overwrites Fido-side edits (accepted, B09)
- Links remember the source data last imported. A changed source field updates the Fido record only if it still holds the last imported value; otherwise the row is an error or quarantined.
- The plan hash covers the Fido values an update would replace; field changes are recorded and reversed on rollback only if unchanged since. Later imports must roll back first.
- Dedup links a client by a unique email match; ambiguous matches are never guessed. Quarantined rows block cutover until resolved or discarded with a reason.

## ADR-013 Operational signals carry no tenant content (accepted, B10)
- Metrics are aggregate and off unless a scrape token is set; security events store status, masked path and a hashed client address only; tenants cannot read them.
- Production preflight refuses to start without required controls and never prints values.

## ADR-014 Backups are verified by invariants, not by row counts alone (accepted, B10)
- Restore checks checksums first, then `verify.ts`: balanced trust entries, no negative client ledger, control = clients, migrations applied, every document digest. Storage keys are never in backups.

## ADR-015 Hosting must run a persistent worker and persistent encrypted storage (superseded by ADR-020, 2026-12-10)
- The agent worker is a long-running process with heartbeats; documents live in an encrypted local store. Serverless-only platforms (for example Vercel functions) do not fit without a queue-triggered worker and an object-storage adapter. A container host with volumes (for example Railway) fits as built. No host is selected; no deploy was made.
- Superseded: the owner approved Vercel. Railway configs were removed; the container image stays for local and CI use only.

## ADR-016 The worker is a separate process; the web service is the only migrator (accepted for resident/container execution, B14)
- `src/worker.ts` runs the outbox/agent loop; it waits for every migration file to be applied (`FIDO_WORKER_SCHEMA_WAIT_MS`) and never migrates. Both processes drain on SIGTERM; the worker awaits its in-flight tick. Rollback is image rollback; migrations are additive so the previous image runs on the newer schema.
- Vercel uses bounded scheduled/after-write drains instead of this resident process (ADR-020/ADR-024). The Dockerfile remains a local/CI path and is not used by Vercel deployment.

## ADR-017 Live providers need an explicit approval list (accepted, B13)
- A live adapter refuses to construct unless its name is in `FIDO_LIVE_PROVIDERS` and its credentials are present; preflight names what is missing. Mock and redirects never count as confirmation. LawPay has no adapter until its contract is verified.

## ADR-018 Accepting an agent's trust proposal counts as a key (accepted, B18)
- `trust_transactions.accepted_by` records who turned an agent proposal into a transaction; a DB trigger refuses approval by `proposed_by` or `accepted_by`. Independence remains by person ID.

## ADR-019 System-context reads are explicit in RLS (accepted, B18)
- Agents run as `app_system()`. Policies that agents must read (portal messages) add a system read clause; write checks are unchanged. Each such widening is listed in a migration and covered by a test.

## ADR-020 Vercel functions with PostgreSQL as queue, storage and shared state (accepted, 2026-12-10)
- **Platform:** Vercel is the approved host. One Node 22 function (`src/vercel.ts`) serves every dynamic route; landing and app static files come from the CDN (Build Output API v3, `scripts/vercel_build.mjs`). The build fails if internal assets, tests or secret-shaped files are present.
- **No local state:**
  - Documents are encrypted (AES-256-GCM, firm/key AAD) and stored in PostgreSQL `document_blobs`, which the app role cannot read.
  - Rate limits, sessions, metrics (`http_metrics`), worker runs and audit live in PostgreSQL.
  - The in-process state that remains is caches only: the pool, metric deltas flushed at most every 5 s, and the DocuSign token.
- **Durable work without a long-running process:**
  - Jobs stay in the PostgreSQL outbox with leases, bounded retries, dead letters and idempotency keys.
  - They are drained by (a) native Vercel Schedule `fido-worker` targeting `GET /cron/tick` with `Authorization: Bearer $CRON_SECRET`, time-budgeted and recorded in `worker_runs`, and (b) a single-flight after-write drain kept alive with `waitUntil`. The original legacy `crons` declaration is replaced by `schedules` (ADR-024).
  - Leases make concurrent drains safe (SV-03).
- **Migrations:** each file runs in its own transaction under `pg_advisory_xact_lock`. Concurrent cold starts apply each file once. `FIDO_MIGRATE=build` makes the function only check for missing migrations.
- **Connections:** pool max 3 per instance on Vercel; a pooled (transaction-mode) connection string is required. A separate login role (DATABASE_APP_URL) means `RESET ROLE` cannot escalate (S7).
- **Environment isolation (`deploymentGuard`):**
  - A production target refuses to serve unless FIDO_PRODUCTION_APPROVED=yes.
  - Non-production targets require FIDO_DATA_CLASS=synthetic, must not set FIDO_ENV=production, and must not point at FIDO_PRODUCTION_DB_HOST.
  - Verified on Vercel: an unapproved production build answered 503.
- **Limits checked against Vercel:**
  - Request body is 4.5 MB, so uploads are capped at 4 MB.
  - Function duration is set by FIDO_MAX_DURATION_S (default 60 s).
  - The original platform review selected daily 07:17 UTC. That cadence remains unchanged; current Schedules limits, commercial-plan eligibility and any cadence change need review before a pilot commitment.
- **Database and storage provider:** Supabase was evaluated:
  - It offers PostgreSQL 15+ with RLS, a transaction-mode pooler (Supavisor), private Storage buckets, point-in-time recovery on paid plans, and branches for isolated staging.
  - Fido uses standard PostgreSQL and, as of B33, the owner-selected Supabase provider for the primary database and Auth. Fido does not expose application data via PostgREST or Supabase Storage; documents stay in PostgreSQL behind RLS and app-layer encryption. Legacy Neon staging is not the B33 target.
  - This was a historical vendor evaluation, not a statement that all staging infrastructure is absent. Separate `fido-staging` now has PostgreSQL, a restricted request login and encrypted database storage; `fido` Preview remains ephemeral PGlite. Hosted transaction/recovery and production-provider approval remain separate acceptance.
- **Consequences:**
  - Document size is limited by the request body and database size. Large-file object storage needs a separate decision.
  - The default cadence is daily plus after-write; interactive latency for queued work comes from the after-write drain. Neither mechanism by itself establishes a hosted recurring-operation or recovery result.
  - The persistent worker (`src/worker.ts`) remains for container hosts and tests.

## ADR-021 Git deployments and the production branch (accepted 2026-12-11; historical setup completed)
- **Historical context:** the repository initially had only the default branch `claude/optimistic-meitner-9s7eae`, so its Git builds targeted production and were refused by the release gate. That historical absence of a protected Preview no longer describes the current integration.
- **Original setup sequence (retained as history):**
  1. Create `main` from the certified commit and set it as the project's production branch.
  2. `git.deploymentEnabled` is `main: true, "claude/*": true, "*": false`: the implementation branch builds once the project is Git-linked. Until `main` is the production branch, those builds target production and fail closed (`FIDO_E_RELEASE_GATE`); after it, they are protected previews.
  3. Do not change the GitHub default branch or merge without owner approval.
- **Historical proof:** `main` was created at `9133550` with owner approval; production deployment `dpl_2gWeo5gpzdKfCBeNLe7Wp87VZyqW` failed closed at the release gate.
- **Current status:** the projects are Git-linked and have protected Preview deployments; `main` is the production branch, while PR #23's integration branch is deployed as Preview. Repository branch deployment rules still govern automatic builds; use the supported explicit Preview path when needed. Preserve separate `fido`/`fido-staging` configurations, current CI/review gates and `FIDO_E_RELEASE_GATE`. No merge, production promotion or default-branch change is implied.

## ADR-022 Liveness, readiness and fail-closed startup (accepted)
- A function instance that cannot serve safely stays alive and is never ready. `/healthz` returns 200 `{alive:true, ready:false, codes}`; `/readyz` returns 503 `{ready:false, codes}`; every other function route returns 503 with the code (JSON, or a short HTML page for browsers that says nothing was submitted). The marketing page `/` is static and still renders, without a form token, so the waitlist cannot be submitted; its POST returns 503. Landing assets are served by the CDN.
- Codes: `FIDO_E_RELEASE_GATE` (production without `FIDO_PRODUCTION_APPROVED`), `FIDO_E_CONFIG` (guard or preflight), `FIDO_E_DB`, `FIDO_E_MIGRATION` (failed, or schema behind with `FIDO_MIGRATE=build`), `FIDO_E_STORAGE`, `FIDO_E_INIT` (seed or agent evaluation).
- Configuration refusals are static for a deployment and are not retried. Database, migration, storage and init failures are retried at most every 30 s per instance (`retry-after: 30`), and the pool is closed after a failure.
- Bodies carry codes only. Logs carry codes, variable names and a sanitized error (SQLSTATE kept; URLs, credentials and hosts stripped). The release gate is never bypassed to make health green.
- Code: `src/ops/startup.ts`, `src/vercel.ts`. Tests: `tests/vercel_startup.test.ts`.


## ADR-023 Schema catalogue invariants are tested, not assumed (accepted 2026-12-11)
- After every migration, `tests/schema_catalog.test.ts` reads the live catalogue (PGlite and PostgreSQL 16) and requires:
  - every table is either a tenant table (`firm_id`, RLS on, and a policy or no request-role rights) or a declared global class (`none` / `read` / `platform`);
  - `fido_app` owns nothing and has no TRUNCATE, TRIGGER or REFERENCES;
  - every table has a primary key;
  - every foreign key has a covering index.
- Migration 022:
  - adds the 201 missing foreign-key indexes;
  - revokes the request role's rights on `schema_migrations` and `worker_heartbeats`, which only the owner connection uses;
  - replaces `trust_recon_matches`'s unique constraint with an equivalent primary key.
- The map and the end-to-end flow are in `DATA_ARCHITECTURE.md`.

## ADR-024 Scheduled invocation health differs from resident worker heartbeat (implementation contract, 2026-12-16)

- **Problem:** the previous PostgreSQL Preview was operationally unready solely for no heartbeat. A resident worker's 120-second freshness rule cannot describe an idle daily serverless schedule. Staging already has `CRON_SECRET`; removing checks or changing provider/release gates is not a correction.
- **Schedule:** shared `src/ops/scheduler.ts` defines native `fido-worker`, `GET /cron/tick`, default `17 7 * * *` in UTC. Build Output API `schedules` replaces the legacy `crons` list; the existing authenticated bounded drain remains. See [configuration](https://vercel.com/docs/schedules/configuration) and [migration guidance](https://vercel.com/docs/schedules/migrate-from-cron-jobs), checked 2026-12-16.
- **Node:** `FIDO_WORKER_EXPECTED=1` retains the resident heartbeat requirement of 120 seconds.
- **Vercel:** expected work requires a recent successful durable `worker_runs` record with trigger `cron`. Missing, latest failed or stale runs fail readiness. After-write/manual trigger records cannot supply scheduler freshness. A current in-flight invocation may use a still-fresh prior success only within function duration plus 60 seconds; a hung invocation fails closed.
- **Evidence scope:** Vercel worker readiness is `evidence_scope=shared_database` / `schedule_state=not_checked`. ADR-020 shares the database queue across instances; `worker_runs` has no branch, deployment or source identity. A successful invocation from the normal worker may keep another Preview ready even when that Preview’s native schedule is inactive. The caller’s cadence contract sets an age limit on shared evidence; it does not certify that caller’s cadence, deployment or code. Read the explicitly selected native Schedule and its execution history for that acceptance.
- **Cadence contract:** `FIDO_CRON_MAX_AGE_S` defaults to 90000 (25 hours) for the unchanged daily expression only; an explicit default-daily allowance cannot be below 86400. Custom numeric five-field expressions require an explicit bound of 60–2764800 seconds. Build output includes nonsecret `worker-schedule.json`; runtime schedule/window overrides must match that baked metadata, otherwise checks fail closed until rebuilt. The allowance must match the approved operational cadence.
- **Evidence boundary:** Preview schedules need explicit activation. A successful manually invoked Schedule can prove authenticated route execution and invocation freshness, but not enabled recurring cadence. The [management procedure](https://vercel.com/docs/schedules/manage) distinguishes these actions. An existing authenticated API context can inspect the target branch; activation/execution still need actual verification. No new hosted pass is asserted here.
- **Verification:** runtime-specific readiness, latest-failure/stale/hung invocation and invalid-contract regressions, plus build/smoke checks. Exact final results and deployment evidence belong in `RELEASE_CERTIFICATION.md`; authenticated hosted persona/restart/backup acceptance remains separate.

## ADR-025 Conversion is progressive disclosure over the existing application (accepted, B11–B12)

- Keep the concise public home, synthetic role-based `/request-demo` and preserved `/tour` separate routes in the existing server-rendered application. Reuse approved assets, native controls, fonts and canonical role colors; the four marketing perspectives never change the seven application role accents or server authorization.
- Demo requests reuse platform-owned waitlist tables and verified qualification transitions. Collect only email, categorical size/bottleneck/perspective, optional contact name and purpose-specific contact consent. Unknown software and missing names remain unknown rather than being invented; do not collect client/matter narratives or infer marketing consent.
- Both public forms serialize their normalized email before lookup/insert. Immutable request/consent events remain in the existing platform lifecycle; firm roles cannot read the queue. Existing consent withdrawal remains authoritative, and a demo request never books a calendar meeting.
- Optional staff notifications use the configured email adapter and recipient, with the durable review queue available independently. Mock/failed delivery is not external confirmation or automatic retry. Existing purge eligibility also redacts lead-origin local notification contact data, retaining delivery metadata and unrelated firm/client mail; external provider copies and approved retention/privacy policy remain separate acceptance.
- Preserve the release gate for `/request-demo` writes and `/tour` while unready. Approved public docs and the read-only public homepage retain their existing startup behavior. CI stores source provenance and synthetic browser captures separately with 30-day retention; no secrets or authentication state are archived.
