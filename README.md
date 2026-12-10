# Fido
AI-native legal practice management for small U.S. law firms. *Every matter has a next step.*

## Contents
- `docs/PRD.md`, `docs/BRD.md` product and business requirements
- `landing/` standalone landing page (open in a browser; no build) and its illustrations. Role configurator and carousel are browser-local sample data; the access form is intentionally not connected.
- `db/migrations/` PostgreSQL schema: tenant isolation and the restricted-matter wall enforced by RLS (role `fido_app`)
- `fixtures/workspaces.ts` seeded workspaces: two fictional firms, ten personas, nine matters across the lifecycle
- `src/` TypeScript server (no build step; Node 22 runs `.ts` directly)
  - `db/` pg + embedded PGlite behind one interface; every app transaction runs as `fido_app`
  - `storage/` private document storage, AES-256-GCM, bound to tenant + path
  - `domain/policy.ts` roles, workspaces, reviewer eligibility (independence by person ID)
  - `workspaces/read.ts` read models: four answers per matter, blockers, role dashboards, search, downloads
  - `auth/` demo sign-in (labeled; refused in production), signed sessions re-checked per request
  - `http/` server-rendered workspaces
- `app/app.css` workspace styles
- `tests/` acceptance tests (node:test; landing uses Playwright)

## Run
```
npm install
npm start             # http://localhost:3000 — landing at /, workspaces at /app
npm test              # all acceptance tests on embedded PostgreSQL (landing: `npx playwright install chromium` once)
npm run typecheck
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
Build order: 1 landing ✅ · 2 seeded workspaces ✅ (read-only) · 3 vertical slice · 4 agent queue + invalidation · 5 gap table.

**Verified by tests:** RLS tenant isolation on every tenant table, restricted-matter wall, grant revocation, membership deactivation, finance billing-only access, reviewer independence by person ID, candidate-deadline display, encrypted storage, session tampering/expiry, landing nav/carousel/keyboard. Workspace and HTTP suites pass on PGlite and on PostgreSQL 16.

**Simulated or not built:** all data is synthetic; payments, signing and trust snapshots are mock-mode fixtures and never count as confirmation; agent proposals are seeded, not generated; demo sign-in stands in for a live identity provider and staff MFA; decisions (approve, verify, route, close) arrive in step 3. Nothing here is a live provider, production AI, or verified legal workflow.
