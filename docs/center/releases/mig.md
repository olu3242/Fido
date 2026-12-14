---
id: releases/mig
slug: mig
title: "MIG: migration foundation (universal CSV + Clio CSV profile), staged, dry-run, approved, reversible"
summary: "- 006_migration.sql (additive): migration_projects/rows/links/runs with owner+manager RLS; approval guard (a firm owner other than the creator, in their own name); migration_rollback() removes only what an import created and refuses once imported records have "
owner: Platform administrator (release manager)
version: mig @ 729ee19
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 5
date: 2026-12-10
merge: 729ee190158d0254575ca8f700d7eb88651c2f21
pr: 
deploy: merged-to-main
decision: NO-GO
migrations: [006_migration.sql]
tests:
  - tests/migrate.test.ts: 6 tests incl. no-mutation dry run, cross-project idempotency, tamper after approval, rollback limits, RLS, CSRF. 4 mutations caught. 83/83 npm test (PGlite), 71/71 test:pg on PostgreSQL 16.
evidence:
  - https://github.com/olu3242/Fido/commit/729ee190158d0254575ca8f700d7eb88651c2f21
sources: [git 16b26f1..729ee19]
revisions:
  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)
---
## Scope

6 areas changed: `app`, `db`, `package.json`, `src/http`, `src/migrate`, `tests`.

## Changes

- 006_migration.sql (additive): migration_projects/rows/links/runs with owner+manager
  RLS; approval guard (a firm owner other than the creator, in their own name);
  migration_rollback() removes only what an import created and refuses once imported
  records have activity; matters/clients carry imported_by_project and source_ref.
- src/migrate: RFC 4180 CSV parser treating content as data (control and bidi
  characters stripped, capped); universal_csv profile and a clio_csv profile with
  ASSUMED column names labeled "pending format verification"; service for stage,
  dry run (reads only), approve exact plan hash, idempotent import by source ID,
  reconciliation, rollback, cutover. Source trust balances are reported only:
  never posted, authority unchanged.
- /app/migrate workspace for owners and managers; nav link.
- tests/migrate.test.ts: 6 tests incl. no-mutation dry run, cross-project
  idempotency, tamper after approval, rollback limits, RLS, CSRF. 4 mutations caught.
  83/83 npm test (PGlite), 71/71 test:pg on PostgreSQL 16.

## Tests

As recorded in the commit messages or pull request (not re-run for this note):

- tests/migrate.test.ts: 6 tests incl. no-mutation dry run, cross-project idempotency, tamper after approval, rollback limits, RLS, CSRF. 4 mutations caught. 83/83 npm test (PGlite), 71/71 test:pg on PostgreSQL 16.

## Deployment

No production deployment of this exact commit is recorded. The change is on `main` (it reached `main` with PR #3).

## Known limitations

- Providers run in **mock** mode; a mock result never counts as a confirmation.
- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).
- Live AI and client-funds movement stay disabled.

## Decision

**NO-GO** for production use. This note is a draft until a named reviewer approves it.
