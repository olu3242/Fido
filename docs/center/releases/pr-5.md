---
id: releases/pr-5
slug: pr-5
title: "PR #5: Platform admin: structured display without overlap"
summary: "- Shared components in src/http/ui.ts: - KPI tiles; - aligned meter lists (one indigo hue, figure beside every bar); - state pills that always pair a symbol with a word; - key/value facts; - card headers whose right-hand side wraps instead of colliding. - Earl"
owner: Platform administrator (release manager)
version: pr-5 @ 1fbf9c1
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 26
date: 2026-12-11
merge: 1fbf9c14dd025b1aac49efe0ed0fb815a36695f8
pr: #5
deploy: merged-to-main
decision: NO-GO
migrations: []
tests:
  - tests/platform_ui.test.ts checks every platform page in Chromium at 1360 and 390 px for overlapping text boxes, squeezed text, unlabeled state pills and page overflow; it fails on the previous code (tenants, phone) and passes now. npm test: 198 pass, 0 fail, 4 skipped.
  - `npm test`: 198 pass, 0 fail, 4 skipped (those 4 need real PostgreSQL).
evidence:
  - https://github.com/olu3242/Fido/commit/1fbf9c14dd025b1aac49efe0ed0fb815a36695f8
  - https://github.com/olu3242/Fido/pull/5
  - CI codeql: success
  - CI container: success
  - CI dependencies: success
  - CI secrets: success
  - CI test: success
sources: [git 6e210c3..1fbf9c1]
revisions:
  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)
---
## Scope

4 areas changed: `app`, `docs`, `src/http`, `tests`.

## Changes

**Summary**
Reorganizes the four platform admin pages so text is structured and never overlaps.

- **Shared components** in `src/http/ui.ts`:
  - KPI tiles;
  - aligned meter lists (one indigo hue, figure beside every bar);
  - state pills that always pair a symbol with a word;
  - key/value facts;
  - card headers whose right-hand side wraps instead of colliding.
- **Early-access pipeline:** KPI row; conversion as a meter list; source software, firm size and interests as bars; the leads table becomes labelled cards on phones.
- **Lead:** separate cards for qualification, pilot fit (score bar with itemized points), next step, demonstration, migration interest, notes, history and consent. The "Data to migrate" checkboxes now line up with their labels.
- **Tenants:** one card per tenant (status and environment pills, seat meter, facts), with the lifecycle and plan forms in their own panels. This replaces the cramped table.
- **Operations:**
  - readiness checks with human labels; request-role separation shows "OK here" in amber when it passes only because this isn't production;
  - integration modes as pills;
  - job counts instead of raw JSON;
  - security events as bars;
  - alerts and providers use pills and responsive tables.
- **Root cause of the phone wrapping:** below 640px, `.main` set `overflow-wrap:anywhere`, which lets a table cell shrink to one character wide. It now uses `break-word`.

**Verification**
- `tests/platform_ui.test.ts` (new): in Chromium at 1360px and 390px, every platform page has no overlapping text, no squeezed text, no unlabelled state pills and no page overflow. It **fails on the previous code** (tenants page on a phone) and passes now.
- `npm test`: 198 pass, 0 fail, 4 skipped (those 4 need real PostgreSQL).
- Before and after screenshots were inspected at desktop and phone widths.

**Deployment impact**
Views and CSS only. No schema, environment variable or API changes, and form field names and routes are unchanged.

### Commits

- [`6afeb87`](https://github.com/olu3242/Fido/commit/6afeb87) Platform admin: structured display without overlap

## Tests

As recorded in the commit messages or pull request (not re-run for this note):

- tests/platform_ui.test.ts checks every platform page in Chromium at 1360 and 390 px for overlapping text boxes, squeezed text, unlabeled state pills and page overflow; it fails on the previous code (tenants, phone) and passes now. npm test: 198 pass, 0 fail, 4 skipped.
- `npm test`: 198 pass, 0 fail, 4 skipped (those 4 need real PostgreSQL).

GitHub checks on the merge commit: codeql: success; container: success; dependencies: success; secrets: success; test: success.

## Deployment

No production deployment of this exact commit is recorded. The change is on `main`.

## Known limitations

- Providers run in **mock** mode; a mock result never counts as a confirmation.
- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).
- Live AI and client-funds movement stay disabled.

## Decision

**NO-GO** for production use. This note is a draft until a named reviewer approves it.
