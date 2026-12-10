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
  - `migrate/` staged, approved, reversible imports (universal CSV; Clio profile unverified)
  - `http/` server-rendered workspaces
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
```
Real PostgreSQL: set `DATABASE_URL` (see `.env.example`). `FIDO_TEST_PG_ADMIN_URL=… npm run test:pg` runs the workspace and HTTP suites against fresh real databases.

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
Build order: 1 landing ✅ · 2 seeded workspaces ✅ · 3 vertical slice ✅ (synthetic; live providers blocked) · 4 agent queue + invalidation (invalidation ✅, agent runtime not built) · 5 gap table ✅ (`docs/GAP_REGISTER.md`, G01–G40). Wave plan and gaps: `docs/IMPLEMENTATION_PLAN.md`, `docs/GAP_REGISTER.md`. Release decision: **NO-GO** (`docs/RELEASE_CERTIFICATION.md`).

**Verified by tests:**
- RLS tenant isolation on every tenant table, the restricted-matter wall, grant revocation and membership deactivation.
- Finance billing-only access and reviewer independence by person ID.
- Candidate-deadline display, encrypted storage, and session tampering and expiry.
- The landing page: nav, carousel, keyboard, reduced motion, responsive widths, images, links and banned claims.
- The native trust ledger on synthetic funds: double entry, no negative client balance, concurrency, idempotency, approvals re-checked at posting, immutability and reversals, authority exclusivity, three-way reconciliation, period close, two-person reopening, audited export, GOLDEN-05.
- Identity: sessions, MFA, invitations, onboarding (GOLDEN-01), staff admin, waitlist with consent and opt-out.
- Matter lifecycle (GOLDEN-02, -03, -09, -15): duplicate request = one matter, conflicts on the exact party list, evidence-revision invalidation, effect-time re-checks, closeout blockers.
- Migration foundation: dry run without mutation, owner approval of the exact plan, idempotent import, rollback, cutover.

`npm test` (83 tests) passes on PGlite; `npm run test:pg` (71 tests) passes on PostgreSQL 16.

**Simulated or not built:**
- All data is synthetic.
- Payments, signing and trust snapshots are mock-mode fixtures and never count as confirmation.
- Agent proposals are seeded, not generated.
- No production identity, email, signing, payment or calendar provider is selected; mock modes are labeled and refused where they would count as confirmation.
- Not built: client portal, billing commands, time/expense, agent runtime, subscriptions, integrations, backups/restore, observability.
- The trust ledger cannot hold live funds (`funds_mode` constraint).
- Photographs are illustrative, presumed AI-generated, and their usage rights are unverified. 6 of 12 are not supplied.

Nothing here is a live provider, production AI, or verified legal workflow.
