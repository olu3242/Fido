---
id: releases/pr-4
slug: pr-4
title: "PR #4: Schema: catalogue invariants, FK indexes, request-role least privilege"
summary: "- Migration 022 - Adds a covering index for each of the 201 foreign keys that had none, including firm_id, which every RLS predicate filters on. - Revokes fido_app rights on schema_migrations and worker_heartbeats, which only the owner connection uses. - Gives"
owner: Platform administrator (release manager)
version: pr-4 @ 6e210c3
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 25
date: 2026-12-10
merge: 6e210c37aef6736548f89f9dbbe1e18af76dee41
pr: #4
deploy: merged-to-main
decision: NO-GO
migrations: [022_fk_indexes.sql]
tests:
  - Verified: npm test 196 pass / 0 fail / 4 skipped (PGlite); test:pg 169/169 on PostgreSQL 16 as a CI-style non-superuser owner and 164/164 before this change as superuser; seeded 021 → 022 upgrade keeps row counts and passes verifyIntegrity.
  - `npm test` (PGlite): 196 pass, 0 fail, 4 skipped (the skipped tests need real PostgreSQL).
  - `npm run test:pg` on PostgreSQL 16 with a CI-style non-superuser owner: 169/169.
evidence:
  - https://github.com/olu3242/Fido/commit/6e210c37aef6736548f89f9dbbe1e18af76dee41
  - https://github.com/olu3242/Fido/pull/4
  - CI codeql: success
  - CI container: success
  - CI dependencies: success
  - CI secrets: success
  - CI test: success
sources: [git f704788..6e210c3]
revisions:
  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)
---
## Scope

4 areas changed: `db`, `docs`, `package.json`, `tests`.

## Changes

**Summary**
End-to-end architecture check of the schema after PR #3 merged, plus the fixes it found.

- **Migration 022**
  - Adds a covering index for each of the 201 foreign keys that had none, including `firm_id`, which every RLS predicate filters on.
  - Revokes `fido_app` rights on `schema_migrations` and `worker_heartbeats`, which only the owner connection uses.
  - Gives `trust_recon_matches` a primary key that is equivalent to its unique constraint.
- **`tests/schema_catalog.test.ts`** checks the live catalogue after all migrations:
  - every table is classified (tenant with RLS, or a declared global class);
  - the request role owns nothing and has no TRUNCATE/TRIGGER/REFERENCES;
  - every table has a primary key;
  - every foreign key has a covering index.
- **`tests/bypass.test.ts`** now looks up the schema owner instead of hard-coding `fido_owner`.
- **Docs:** `docs/DATA_ARCHITECTURE.md` maps the 126 tables to engines E01–E21 and describes the inquiry → close and agent flows. ADR-023 records the rules, and ENGINE_REGISTER links them.

**Verification**
- `npm test` (PGlite): 196 pass, 0 fail, 4 skipped (the skipped tests need real PostgreSQL).
- `npm run test:pg` on PostgreSQL 16 with a CI-style non-superuser owner: 169/169.
- Upgrade check: a seeded database at 021 → 022 keeps its row counts and `verifyIntegrity` passes.

**Deployment impact**
- Migration 022 runs on the next cold start under the existing advisory lock.
- Plain `CREATE INDEX` is used because no production data exists. Production stays refused by the release gate.
- No environment variable changes.

### Commits

- [`c79dc33`](https://github.com/olu3242/Fido/commit/c79dc33) Schema: catalogue invariants, foreign-key indexes, request-role least privilege

## Tests

As recorded in the commit messages or pull request (not re-run for this note):

- Verified: npm test 196 pass / 0 fail / 4 skipped (PGlite); test:pg 169/169 on PostgreSQL 16 as a CI-style non-superuser owner and 164/164 before this change as superuser; seeded 021 → 022 upgrade keeps row counts and passes verifyIntegrity.
- `npm test` (PGlite): 196 pass, 0 fail, 4 skipped (the skipped tests need real PostgreSQL).
- `npm run test:pg` on PostgreSQL 16 with a CI-style non-superuser owner: 169/169.

GitHub checks on the merge commit: codeql: success; container: success; dependencies: success; secrets: success; test: success.

## Deployment

No production deployment of this exact commit is recorded. The change is on `main` (it reached `main` with PR #3).

## Known limitations

- Providers run in **mock** mode; a mock result never counts as a confirmation.
- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).
- Live AI and client-funds movement stay disabled.

## Decision

**NO-GO** for production use. This note is a draft until a named reviewer approves it.
