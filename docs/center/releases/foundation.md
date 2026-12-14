---
id: releases/foundation
slug: foundation
title: "Foundation: scaffold, PRD and BRD, landing, seeded workspaces, trust ledger, phase zero"
summary: "From the first commit to phase zero: product and business requirements, the landing page, seeded workspaces under row-level security, the native trust ledger foundation and the NO-GO certification baseline."
owner: Platform administrator (release manager)
version: foundation @ d90597f
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 1
date: 2026-12-10
merge: d90597f828407582ce528fa6a000eb26da152140
pr: 
deploy: merged-to-main
decision: NO-GO
migrations: [001_core.sql, 002_trust.sql]
tests:
  - Additive migration 002: one authority per bank account, funds_mode pinned to synthetic, double-entry with deferred DB invariants, client subledgers with row locks, hash-bound approvals re-checked at posting, immutable entries and reversals, periods, three-way reconciliation, RLS wall. 12 tests pass on PGlite and PostgreSQL 16.
  - Landing: photo hero, cascading capability cards with status, alternating features, lifecycle, AI workforce statuses, trust (in development), screenshot carousel, security without certification claims, FAQ. 11 browser tests.
  - Tests: 16 workspace + 9 HTTP acceptance tests (pass on PGlite and on PostgreSQL 16 via FIDO_TEST_PG_ADMIN_URL); mutation check confirms RLS regressions fail them.
  - Total suite 30/30; tsc clean.
  - tests/landing.test.mjs: responsive nav, carousel, keyboard, reduced motion (5 passing)
evidence:
  - https://github.com/olu3242/Fido/commit/d90597f828407582ce528fa6a000eb26da152140
sources: [git d90597f]
revisions:
  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)
---
## Scope

25 areas changed: `.env.example`, `.gitignore`, `CLAUDE.md`, `README.md`, `app`, `assets`, `db`, `docs`, `fixtures`, `landing`, `package-lock.json`, `package.json`, `scripts`, `src/auth`, `src/core`, `src/db`, `src/domain`, `src/http`, `src/main.ts`, `src/seed`, `src/storage`, `src/trust`, `src/workspaces`, `tests`, `tsconfig.json`.

## Changes

### Commits

- [`d90597f`](https://github.com/olu3242/Fido/commit/d90597f) Phase zero: gap register, traceability, ADRs, plan, NO-GO certification
- [`324dc37`](https://github.com/olu3242/Fido/commit/324dc37) W08 foundation: native trust ledger on synthetic funds
- [`4be33de`](https://github.com/olu3242/Fido/commit/4be33de) W03A: asset library, real demo screenshots, landing enhancement
- [`9341523`](https://github.com/olu3242/Fido/commit/9341523) Step 2: seeded workspaces with RLS-enforced visibility
- [`35b6749`](https://github.com/olu3242/Fido/commit/35b6749) Landing: illustrated hero, cascading reveals, illustrated walkthrough carousel
- [`4ea9c6e`](https://github.com/olu3242/Fido/commit/4ea9c6e) Add PRD v0.1, BRD v0.1 and original landing page
- [`4c3c814`](https://github.com/olu3242/Fido/commit/4c3c814) Scaffold Fido: instructions, package manifest, core schema draft

## Tests

As recorded in the commit messages or pull request (not re-run for this note):

- Additive migration 002: one authority per bank account, funds_mode pinned to synthetic, double-entry with deferred DB invariants, client subledgers with row locks, hash-bound approvals re-checked at posting, immutable entries and reversals, periods, three-way reconciliation, RLS wall. 12 tests pass on PGlite and PostgreSQL 16.
- Landing: photo hero, cascading capability cards with status, alternating features, lifecycle, AI workforce statuses, trust (in development), screenshot carousel, security without certification claims, FAQ. 11 browser tests.
- Tests: 16 workspace + 9 HTTP acceptance tests (pass on PGlite and on PostgreSQL 16 via FIDO_TEST_PG_ADMIN_URL); mutation check confirms RLS regressions fail them.
- Total suite 30/30; tsc clean.
- tests/landing.test.mjs: responsive nav, carousel, keyboard, reduced motion (5 passing)

## Deployment

No production deployment of this exact commit is recorded. The change is on `main` (it reached `main` with PR #3).

## Known limitations

- Providers run in **mock** mode; a mock result never counts as a confirmation.
- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).
- Live AI and client-funds movement stay disabled.

## Decision

**NO-GO** for production use. This note is a draft until a named reviewer approves it.
