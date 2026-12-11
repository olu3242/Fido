# Fido
AI-native legal practice management for small U.S. law firms. *Every matter has a next step.*

## Contents
- `docs/PRD.md`, `docs/BRD.md` product and business requirements; `docs/GAP_REGISTER.md`, `REQUIREMENT_TRACEABILITY.md`, `ARCHITECTURE_DECISIONS.md`, `IMPLEMENTATION_PLAN.md`, `RELEASE_CERTIFICATION.md`, `BRAND.md`
- `assets/fido/` visual asset library: `assets.json` (source of truth), masters, real demo screenshots, `manifest.json` (SHA-256, alt, provenance), `LICENSES.md`
- `landing/` standalone landing page (open in a browser; no build) and its illustrations. Role configurator and carousel are browser-local sample data. The early-access form posts to `/early-access` when served by the app (mock email only).
- `db/migrations/` PostgreSQL schema: tenant isolation and the restricted-matter wall enforced by RLS (role `fido_app`)
- `fixtures/workspaces.ts` seeded workspaces: two fictional firms, ten personas, nine matters across the lifecycle
- `src/` TypeScript server (no build step; Node 22 runs `.ts` directly)
  - `db/` pg + embedded PGlite behind one interface; every app transaction runs as `fido_app`
  - `storage/` private document storage, AES-256-GCM, bound to tenant + path
  - `domain/policy.ts` roles, workspaces, reviewer eligibility (independence by person ID)
  - `workspaces/read.ts` read models: four answers per matter, blockers, role dashboards, search, downloads
  - `auth/` server-side sessions, TOTP MFA, OIDC adapter + mock IdP (refused in production), demo sign-in (demo firms only)
  - `workflow/commands.ts` lifecycle commands: intake → conflicts → engagement → opening → close/reopen/retention
  - `admin/`, `platform/` firm onboarding and staff admin; early-access waitlist and platform pipeline
  - `migrate/` staged, approved, reversible imports with dedup, quarantine and incremental sync (universal CSV; Clio profile unverified)
  - `billing/` time, rates, versioned invoices, mock payment provider with signed webhooks, verification, refunds, disputes, payouts
  - `portal/` client portal: scoped grants, exact-revision sharing, messages, tasks, consent, signing, mock payment
  - `agents/` 13 agents (mock model), outbox worker with leases, review queue, evaluation release gate
  - `commercial/` plans, seats, entitlements, tenant lifecycle, firm export
  - `ops/health.ts` readiness, metrics, security events, production preflight, integrity verification
  - `http/` server-rendered workspaces
  - `providers/` live adapters (Resend, Stripe SaaS, DocuSign, Auth0 preset) behind `FIDO_LIVE_PROVIDERS`; signed webhooks, retries, probes (`docs/PROVIDERS.md`)
  - `worker.ts` separate agent/outbox worker process (container hosts and tests); on Vercel, `src/vercel.ts` with cron and after-write drains (ADR-020)
  - `trust/ledger.ts` native trust ledger service and workspace (synthetic funds only; see ADR-003, ADR-009)
- `app/app.css` workspace styles
- `tests/` acceptance tests (node:test; landing uses Playwright)

## Run
```
npm install
npm start             # http://localhost:3000 — landing at /, workspaces at /app
npm test              # all acceptance tests on embedded PostgreSQL (landing: `npx playwright install chromium` once)
npm run typecheck
npm run screenshots   # recapture demo screenshots into assets/fido/screens
npm run assets        # WebP variants, icons, manifest, internal archive (var/)
npm run build:landing # dist/landing with SHA256SUMS (internal assets refused)
npm run verify        # integrity check of DATABASE_URL (+ FIDO_STORAGE_DIR)
node src/worker.ts    # worker process (web runs migrations; set FIDO_WORKER=off on web when split)
node scripts/load.ts http://localhost:3000 25 45   # load test with pass/fail targets
```
Operations (probes, metrics, backup/restore, incident, deploy): `docs/RUNBOOK.md`.
Real PostgreSQL: set `DATABASE_URL` (see `env/integrations/database.env.example`; every variable is catalogued in `env/`). `FIDO_TEST_PG_ADMIN_URL=… npm run test:pg` runs the workspace and HTTP suites against fresh real databases.

## Seeded workspaces (synthetic)
Sign in at `/app/sign-in` as a persona. Juniper Row Law · Sample: Dana Whitfield (owner + lawyer), Priya Raman (practice manager), Marisol Ortega, Sam Okafor, Lee Tanaka (lawyers), Jordan Ellis (intake), Ava Brooks (paralegal), Rosa Delgado (finance). Cedar Point Legal · Sample exists for cross-firm isolation.

| Matter | Stage | Shows |
|---|---|---|
| M-1001 Alvarez | Inquiry | Unrouted intake; agent summary awaiting intake check |
| M-1002 Rivera | Conflict review | Possible match against a closed matter's adverse party |
| M-1003 Chen | Engagement | PRD §7: rev 1 approval superseded, opening blocked, independent reviewer for rev 2 |
| M-1004 Okoro | Active | Candidate deadline citing page and paragraph, unverified |
| M-1005 Patel | Active | Mock payment reported, awaiting finance verification |
| M-1006 Nguyen | Closing | Simulated payment, external trust balance, overdue task |
| M-1007 Whitaker | Active, restricted | Visible to assignees only; owner/manager see a count |
| M-1008 Brooks | Closed | History for conflict search |

## Status
B01–B18 are committed on synthetic data with mock providers (B16 Clio blocked on an authorized export). See `docs/GAP_REGISTER.md` (G01–G40: 29 verified, 10 partial of which 9 externally blocked, 0 missing, 1 out of scope), `docs/RELEASE_CERTIFICATION.md`, `docs/SECURITY_PERFORMANCE.md`, `docs/PROVIDERS.md`, `docs/WAITLIST_RELEASE.md`.

`npm test` (164 tests: 163 pass, 1 PG-only skip) on PGlite and Chromium; `npm run test:pg` (148 tests) on PostgreSQL 16, as of 2026-12-10. Nothing is deployed.

**Simulated or not built:**
- All data is synthetic. Payments, signing, email and the AI model run in mock mode and never count as confirmation; live adapters refuse to run.
- Provider adapters exist but no identity, email, signing, payment or AI provider is approved or credentialed; LawPay, calendar and accounting have no adapter. Vercel is the approved host (ADR-020). The only hosted build so far refuses to serve, because it targets production without approval. A protected synthetic preview waits on the `main` production-branch decision and a database (ADR-021).
- Migration sources other than the universal CSV template are not available until their export formats are verified (Clio profile uses assumed columns).
- The trust ledger cannot hold live funds (`funds_mode` constraint).
- Photographs are illustrative, presumed AI-generated, and their usage rights are unverified. 6 of 12 are not supplied.

Nothing here is a live provider, production AI, or verified legal workflow.
