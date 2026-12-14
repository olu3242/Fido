---
id: releases/pr-7
slug: pr-7
title: "PR #7: Client portal: same display system as the firm pages"
summary: "- Home (/portal): header with 'Client portal' and email-notice pills; matters as cards showing number, title, a stage pill (only when the firm shared *progress*, mapped through CLIENT_STAGE) and the shared scopes; an email notices card with an On/Off pill. - M"
owner: Platform administrator (release manager)
version: pr-7 @ b70e2c5
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 28
date: 2026-12-11
merge: b70e2c50394e689c6eaaf4b7df6197793620cc8a
pr: #7
deploy: merged-to-main
decision: NO-GO
migrations: []
tests:
  - `npm test`: 206 tests, 202 pass, 0 fail, 4 skipped
  - `npm run test:pg` on PostgreSQL 16: 169 of 169 pass
evidence:
  - https://github.com/olu3242/Fido/commit/b70e2c50394e689c6eaaf4b7df6197793620cc8a
  - https://github.com/olu3242/Fido/pull/7
  - CI codeql: success
  - CI container: success
  - CI dependencies: success
  - CI secrets: success
  - CI test: success
sources: [git 11844e6..b70e2c5]
revisions:
  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)
---
## Scope

5 areas changed: `app`, `docs`, `src/http`, `src/portal`, `tests`.

## Changes

**Summary**
Applies the platform/role display system to the client portal.

- **Home (`/portal`):** header with "Client portal" and email-notice pills; matters as cards showing number, title, a stage pill (only when the firm shared *progress*, mapped through `CLIENT_STAGE`) and the shared scopes; an email notices card with an On/Off pill.
- **Matter (`/portal/matters/:id`):** crumb, title, number and stage pill; a KPI row built **only from granted scopes**; two-column cards for to-dos, signing, invoices (phone-card table with a pay form), messages (firm/you bubbles with times), appointments and shared documents.
- Form actions, field names, empty states and every "(simulated)" label are unchanged. The invoices card says payments use a mock provider and need firm confirmation.

**Files**
- `src/http/views_client.ts` (new): portal views
- `src/http/portal_routes.ts`: routes render through the new views
- `src/portal/portal.ts`: `CLIENT_STAGE` exported
- `app/app.css`: `.cl-*` portal styles using brand variables
- `tests/portal_ui.test.ts` (new): layout audit at 1360 and 390 px
- `docs/BRAND.md`: the data display note now covers the portal

No schema, API, env or authorization changes.

**Verification**
- `npx tsc -p .`: clean
- `npm test`: 206 tests, 202 pass, 0 fail, 4 skipped
- `npm run test:pg` on PostgreSQL 16: 169 of 169 pass
- Portal layout audit, home and matter at desktop and phone: no overlaps, slivers or overflow. Screenshots checked by eye.

### Commits

- [`d456e1f`](https://github.com/olu3242/Fido/commit/d456e1f) Client portal: same display system as the firm and platform pages

## Tests

As recorded in the commit messages or pull request (not re-run for this note):

- `npm test`: 206 tests, 202 pass, 0 fail, 4 skipped
- `npm run test:pg` on PostgreSQL 16: 169 of 169 pass

GitHub checks on the merge commit: codeql: success; container: success; dependencies: success; secrets: success; test: success.

## Deployment

No production deployment of this exact commit is recorded. The change is on `main`.

## Known limitations

- Providers run in **mock** mode; a mock result never counts as a confirmation.
- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).
- Live AI and client-funds movement stay disabled.

## Decision

**NO-GO** for production use. This note is a draft until a named reviewer approves it.
