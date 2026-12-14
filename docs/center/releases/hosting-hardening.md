---
id: releases/hosting-hardening
slug: hosting-hardening
title: "Hosting hardening: CI fixes, liveness and readiness, unready start"
summary: "CI made green on PostgreSQL 16, liveness separated from readiness with coded fail-closed states, and an unready start that keeps the static landing up while refusing writes."
owner: Platform administrator (release manager)
version: hosting-hardening @ 9133550
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 23
date: 2026-12-11
merge: 91335509552d800bd8ad938496082094bd41f324
pr: 
deploy: production-deployed-gated
decision: NO-GO
migrations: [001_core.sql, 021_app_role_set.sql]
tests:
  - Landing tests 12/12; no horizontal overflow at 1440/390.
  - bypass test: the per-run login role gets a per-run random password, so the split-role test works with password auth (CI, managed PostgreSQL) as well as trust.
  - Verified on a fresh PG16 cluster with scram auth and a non-superuser owner: all files 180/180 (4 concurrent), test:pg 164/164; embedded 176 pass / 4 skipped.
  - Reproduced on a fresh PG16 cluster with a non-superuser owner; with 021: test:pg 164/164, all files with PG paths 180/180.
evidence:
  - https://github.com/olu3242/Fido/commit/91335509552d800bd8ad938496082094bd41f324
  - CI codeql: success
  - CI container: success
  - CI dependencies: success
  - CI secrets: success
  - CI test: success
  - Vercel production deployment dpl_2gWeo5gpzdKfCBeNLe7Wp87VZyqW (READY; release gate closed)
sources: [git 8296875..9133550]
revisions:
  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)
---
## Scope

10 areas changed: `.gitleaksignore`, `db`, `docs`, `landing`, `scripts`, `src/http`, `src/ops`, `src/vercel.ts`, `tests`, `vercel.json`.

## Changes

### Commits

- [`9133550`](https://github.com/olu3242/Fido/commit/9133550) Docs: hosted evidence for ca28891 preview and production
- [`ca28891`](https://github.com/olu3242/Fido/commit/ca28891) Unready start: keep the static landing up, refuse writes with an honest page
- [`d9d5a23`](https://github.com/olu3242/Fido/commit/d9d5a23) Vercel startup: separate liveness from readiness, coded fail-closed states
- [`7997803`](https://github.com/olu3242/Fido/commit/7997803) Landing: template-style full-bleed hero, badge row, wave, intake-to-resolution journey cards
- [`cb10661`](https://github.com/olu3242/Fido/commit/cb10661) Docs: CI green on 16c0932 (run 48673148937)
- [`16c0932`](https://github.com/olu3242/Fido/commit/16c0932) Fix CI-only failures: concurrent fido_app creation; password for the test login role
- [`9e1cbed`](https://github.com/olu3242/Fido/commit/9e1cbed) CI: ignore one historical gitleaks finding (synthetic test value, removed in 8296875)
- [`f64a763`](https://github.com/olu3242/Fido/commit/f64a763) Migration 021: grant SET on fido_app for non-superuser owners (PostgreSQL 16)

## Tests

As recorded in the commit messages or pull request (not re-run for this note):

- Landing tests 12/12; no horizontal overflow at 1440/390.
- bypass test: the per-run login role gets a per-run random password, so the split-role test works with password auth (CI, managed PostgreSQL) as well as trust.
- Verified on a fresh PG16 cluster with scram auth and a non-superuser owner: all files 180/180 (4 concurrent), test:pg 164/164; embedded 176 pass / 4 skipped.
- Reproduced on a fresh PG16 cluster with a non-superuser owner; with 021: test:pg 164/164, all files with PG paths 180/180.

GitHub checks on the merge commit: codeql: success; container: success; dependencies: success; secrets: success; test: success.

## Deployment

Deployed to Vercel production as `dpl_2gWeo5gpzdKfCBeNLe7Wp87VZyqW`. Production refuses to serve until approved (`/readyz` returns 503 `FIDO_E_RELEASE_GATE`), so this is not a go-live.

## Known limitations

- Providers run in **mock** mode; a mock result never counts as a confirmation.
- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).
- Live AI and client-funds movement stay disabled.

## Decision

**NO-GO** for production use. This note is a draft until a named reviewer approves it.
