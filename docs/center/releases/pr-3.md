---
id: releases/pr-3
slug: pr-3
title: "PR #3: env/ integration catalogue; main as production branch"
summary: "env/ integration catalogue; main as production branch"
owner: Platform administrator (release manager)
version: pr-3 @ f704788
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 24
date: 2026-12-10
merge: f704788269ee7bcf20b358e0f80d5652c91f95f1
pr: #3
deploy: merged-to-main
decision: NO-GO
migrations: []
tests:
  - Tests: AA contrast for every label on its tint, distinct accents, two-role persona shows both colours, workspace colour follows the route.
  - `tests/env_catalog.test.ts` (6 tests): the code reads nothing undeclared, nothing declared is stale, no secret-bearing variable has a value, the preview profile stays synthetic and mock, and the production profile satisfies preflight while the release gate still refuses.
  - Full suite: 191 pass, 0 fail, 4 skipped.
evidence:
  - https://github.com/olu3242/Fido/commit/f704788269ee7bcf20b358e0f80d5652c91f95f1
  - https://github.com/olu3242/Fido/pull/3
  - CI codeql: success
  - CI container: success
  - CI dependencies: success
  - CI secrets: success
  - CI test: success
sources: [git 9133550..f704788]
revisions:
  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)
---
## Scope

8 areas changed: `.env.example`, `.gitignore`, `README.md`, `app`, `docs`, `env`, `src/http`, `tests`.

## Changes

**Summary**
- New `env/` folder: every environment variable Fido reads, one template per integration (core, database, storage, security, OIDC, Resend, Stripe, payments, DocuSign, Anthropic, worker/cron, observability), plus local, preview and production profiles. Values are blank or safe defaults; real values live only in Vercel or a git-ignored `.env`.
- `tests/env_catalog.test.ts` (6 tests): the code reads nothing undeclared, nothing declared is stale, no secret-bearing variable has a value, the preview profile stays synthetic and mock, and the production profile satisfies preflight while the release gate still refuses.
- Root `.env.example` retired in favour of `env/`; `.gitignore` blocks real `*.env` files.
- Role colour key for firm workspaces: Owner amber, Practice manager indigo, Lawyer teal, Intake violet, Paralegal rose, Finance green, Platform admin slate. Applied to chips, sidebar links, a "Viewing as" ribbon and persona cards; colour follows the open workspace, not the person (`tests/role_colors.test.ts`, AA contrast checked).
- ADR-021 accepted: `main` is the production branch. The Vercel Git link and branch setting still need the dashboard.

**Verification**
- Full suite: 191 pass, 0 fail, 4 skipped.
- Production deployment built from `main` (`dpl_2gWeo5gpzdKfCBeNLe7Wp87VZyqW`): `/readyz` 503 `FIDO_E_RELEASE_GATE`, as intended. No approval flag set; all providers mock.

**Not done**
- The Vercel project is not Git-linked yet, so pushes do not auto-deploy.
- No staging database: previews use ephemeral PGlite.

### Commits

- [`82f1954`](https://github.com/olu3242/Fido/commit/82f1954) Workspaces: colour-key each firm role
- [`6ca2f98`](https://github.com/olu3242/Fido/commit/6ca2f98) env/: catalogue every integration variable; main is the production branch

## Tests

As recorded in the commit messages or pull request (not re-run for this note):

- Tests: AA contrast for every label on its tint, distinct accents, two-role persona shows both colours, workspace colour follows the route.
- `tests/env_catalog.test.ts` (6 tests): the code reads nothing undeclared, nothing declared is stale, no secret-bearing variable has a value, the preview profile stays synthetic and mock, and the production profile satisfies preflight while the release gate still refuses.
- Full suite: 191 pass, 0 fail, 4 skipped.

GitHub checks on the merge commit: codeql: success; container: success; dependencies: success; secrets: success; test: success.

## Deployment

No production deployment of this exact commit is recorded. The change is on `main` (it reached `main` with PR #3).

## Known limitations

- Providers run in **mock** mode; a mock result never counts as a confirmation.
- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).
- Live AI and client-funds movement stay disabled.

## Decision

**NO-GO** for production use. This note is a draft until a named reviewer approves it.
