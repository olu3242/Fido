---
id: releases/pr-9
slug: pr-9
title: "PR #9: Trust accounting end to end: CSV statements, reconciliation, matter ledger, reversals"
summary: "Trust accounting end to end: CSV statements, reconciliation, matter ledger, reversals"
owner: Platform administrator (release manager)
version: pr-9 @ 48dee05
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 29
date: 2026-12-12
merge: 48dee0513e701c9f5d66359a727db9a53d7d0025
pr: #9
deploy: production-deployed-gated
decision: NO-GO
migrations: []
tests:
  - tests/trust_statements.test.ts (parser), tests/trust_e2e.test.ts (HTTP cycle with distinct people, authorization, cross-firm, CSRF, idempotency, layout at 1360/390 px); added to test:pg.
  - `npm test` (embedded PGlite): 217 tests, 213 pass, 0 fail, 4 skipped.
  - The 4 skipped need real PostgreSQL.
  - `npm run test:pg` (real PostgreSQL): 169 of 169 pass.
  - This ran before the new end-to-end file joined `test:pg`; that file together with `tests/trust.test.ts` was then run on real PostgreSQL: 18 of 18 pass.
evidence:
  - https://github.com/olu3242/Fido/commit/48dee0513e701c9f5d66359a727db9a53d7d0025
  - https://github.com/olu3242/Fido/pull/9
  - CI codeql: success
  - CI container: success
  - CI dependencies: success
  - CI secrets: success
  - CI test: success
  - CI Vercel Preview Comments: success
  - Vercel production deployment dpl_Cq8MLatX3TMvoyB66KJu4XfHyfS8 (READY; release gate closed)
sources: [git b70e2c5..48dee05]
revisions:
  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)
---
## Scope

7 areas changed: `app`, `docs`, `package.json`, `src/http`, `src/trust`, `src/workspaces`, `tests`.

## Changes

**Summary**
Trust accounting now runs end to end on **synthetic funds only**: bank statement CSV import → three-way reconciliation with exceptions → period close → per-matter trust ledger → reversals, all over HTTP with distinct people at each step.

**Changes**
- **Statement import** (`src/trust/statements.ts`, `src/trust/ledger.ts`):
  - CSV with a signed Amount column or Debit/Credit columns, plus optional Reference and Balance columns.
  - Amounts must be exact to the cent and dates must exist on the calendar.
  - One bad row refuses the whole file, and every problem is listed with its row number.
  - The file's ending balance must match the closing balance entered.
  - Importing identical content again returns the same statement; different content for the same period is refused.
- **Engine:**
  - Reconciliation detail.
  - Matter ledger with a running balance.
  - Reversal proposals that take amount, matter and account from the entry itself.
  - Opening a period refuses overlaps.
  - A second live reversal of the same entry is now refused at proposal. The database already refused a second reversing entry.
- **UI and routes** (`src/http/views_trust.ts`, `src/http/routes.ts`):
  - The approval queue spans the full width.
  - New Statements and Periods cards; a statement imports by upload or by paste.
  - New reconciliation page and matter ledger page.
  - Every trust page states "synthetic funds only".
- **Matter page:** shows the native trust balance with a link to the matter ledger, and a non-zero balance appears as a closing blocker.
- **Docs:** GAP_REGISTER G15, ENGINE_REGISTER E13/E14, BRAND money display.

**Verification (run in the session)**
- `npx tsc -p .`: clean.
- `npm test` (embedded PGlite): 217 tests, 213 pass, 0 fail, 4 skipped. The 4 skipped need real PostgreSQL.
- `npm run test:pg` (real PostgreSQL): 169 of 169 pass. This ran before the new end-to-end file joined `test:pg`; that file together with `tests/trust.test.ts` was then run on real PostgreSQL: 18 of 18 pass.
- New tests:
  - `tests/trust_statements.test.ts`: the parser.
  - `tests/trust_e2e.test.ts`: the full HTTP cycle; authorization (non-staff, a lawyer not on the matter, another firm); CSRF; idempotency; a Chromium layout audit at 1360 and 390 px.

**Not covered**
- Synthetic funds only; live funds stay disabled by a database constraint.
- CSV only. OFX/QFX and BAI2 are not supported, and no real bank's export has been tested.
- Not built yet: holds on uncleared deposits, client trust statements in the portal, opening balances during migration.

### Commits

- [`a933797`](https://github.com/olu3242/Fido/commit/a933797) Trust accounting end to end: CSV statements, reconciliation page, matter ledger, reversals

## Tests

As recorded in the commit messages or pull request (not re-run for this note):

- tests/trust_statements.test.ts (parser), tests/trust_e2e.test.ts (HTTP cycle with distinct people, authorization, cross-firm, CSRF, idempotency, layout at 1360/390 px); added to test:pg.
- `npm test` (embedded PGlite): 217 tests, 213 pass, 0 fail, 4 skipped.
- The 4 skipped need real PostgreSQL.
- `npm run test:pg` (real PostgreSQL): 169 of 169 pass.
- This ran before the new end-to-end file joined `test:pg`; that file together with `tests/trust.test.ts` was then run on real PostgreSQL: 18 of 18 pass.

GitHub checks on the merge commit: codeql: success; container: success; dependencies: success; secrets: success; test: success; Vercel Preview Comments: success.

## Deployment

Deployed to Vercel production as `dpl_Cq8MLatX3TMvoyB66KJu4XfHyfS8`. Production refuses to serve until approved (`/readyz` returns 503 `FIDO_E_RELEASE_GATE`), so this is not a go-live.

## Known limitations

- Providers run in **mock** mode; a mock result never counts as a confirmation.
- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).
- Live AI and client-funds movement stay disabled.

## Decision

**NO-GO** for production use. This note is a draft until a named reviewer approves it.
