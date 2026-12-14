---
id: releases/pr-6
slug: pr-6
title: "PR #6: Onboarding activation and role dashboard layout"
summary: "- Lead page, platform admin. A *Simulated email* card appears in mock email mode outside production. It shows only mail the platform sent about that lead: the verification email, the demo email, and the pilot owner invitation it issued. It never includes mail "
owner: Platform administrator (release manager)
version: pr-6 @ 11844e6
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 27
date: 2026-12-11
merge: 11844e61a6c6752e638f908f81243a3e371f37b2
pr: #6
deploy: merged-to-main
decision: NO-GO
migrations: []
tests:
  - tests/layout.ts holds the browser layout audit (per line box, skipping closed <details>), now used by platform_ui and the new roles_ui test: every page in each persona's navigation plus a matter workspace, at 1360 and 390 px.
  - GOLDEN-01 now reads the invitation link from the lead page, checks the 0/4 → 4/4 checklist, the landing redirect before and after activation, and that a staff invitation sent by the firm never appears on the platform lead page.
  - `npm test`: 198 pass, 0 fail, 4 skipped.
  - `npm run test:pg` on local PostgreSQL 16: 169 of 169 pass.
  - checks the checklist moves from 0/4 to 4/4;
  - Verification for both commits: `npm test` 200 pass, 0 fail, 4 skipped;
  - `npm run test:pg` 169/169.
evidence:
  - https://github.com/olu3242/Fido/commit/11844e61a6c6752e638f908f81243a3e371f37b2
  - https://github.com/olu3242/Fido/pull/6
  - CI codeql: success
  - CI container: success
  - CI dependencies: success
  - CI secrets: success
  - CI test: success
sources: [git 1fbf9c1..11844e6]
revisions:
  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)
---
## Scope

6 areas changed: `app`, `docs`, `src/admin`, `src/http`, `src/platform`, `tests`.

## Changes

**Summary**
Activates the pilot onboarding path on protected previews. Before this, the owner invitation landed only in the mock email store, so the flow stopped at "Invited".

- **Lead page, platform admin.** A *Simulated email* card appears in mock email mode outside production. It shows only mail the platform sent about that lead: the verification email, the demo email, and the pilot owner invitation it issued. It never includes mail a firm sent (staff, client or portal), and it is empty in live mode.
- **Firm setup checklist.** `onboardingSteps()` is now the single rule shared by the UI and `completeOnboarding`. The four required steps are jurisdiction, an office, a practice area and an approval policy; inviting the team is optional. The checklist shows progress and links each step to its section.
- **Landing.** An owner or manager of a firm still in onboarding is sent to `/app/admin` until the firm is active.

No schema change and no new environment variables. Providers stay in mock mode.

**Verification**
- `npx tsc -p .`: passes.
- `npm test`: 198 pass, 0 fail, 4 skipped.
- `npm run test:pg` on local PostgreSQL 16: 169 of 169 pass.
- GOLDEN-01 now:
  - takes the invitation link from the lead page;
  - checks the checklist moves from 0/4 to 4/4;
  - checks the landing redirect before and after activation;
  - checks that a staff invitation sent by the firm is not visible to the platform admin.
- Screenshots of the checklist and the simulated-email card at desktop (1360) and phone (390) widths: no page overflow.

**Role dashboards: same layout as platform admin**
The owner, practice manager, lawyer, intake, paralegal and finance dashboards now use the platform admin components in `src/http/ui.ts`.

- **Figures row.** Every dashboard opens with a row of key-figure tiles. The lawyer, intake, paralegal and finance dashboards had none before.
- **Owner.** "By stage" is now a set of bars.
- **Manager.** "Lawyer coverage" is now one bar per lawyer; the old table was cut off on phones.
- **Pills.** Blocker, invoice, payment and deadline states show as pills with a symbol and text. A simulated payment shows amber, never green.
- **Tables.** Invoice and trust tables become labelled cards on phones.
- **Checkboxes.** In the client-portal share list and the billing type choice, each checkbox or radio now sits on the same line as its label.
- **AI controls.** The owner card now describes the real pause behaviour, replacing outdated text.
- **Tests.** The new `tests/roles_ui.test.ts` checks every page in each role's navigation, plus a matter page, at 1360 and 390 px wide. The same check passed on the old pages too, because their faults were clipping and misalignment, which it doesn't measure. It guards against regressions; screenshots confirm the fixes.

Verification for both commits: `npm test` 200 pass, 0 fail, 4 skipped; `npm run test:pg` 169/169.

### Commits

- [`9d602f4`](https://github.com/olu3242/Fido/commit/9d602f4) Role dashboards: the platform admin display system for every firm role
- [`7f69f02`](https://github.com/olu3242/Fido/commit/7f69f02) Onboarding: setup checklist and simulated owner invitation on previews

## Tests

As recorded in the commit messages or pull request (not re-run for this note):

- tests/layout.ts holds the browser layout audit (per line box, skipping closed <details>), now used by platform_ui and the new roles_ui test: every page in each persona's navigation plus a matter workspace, at 1360 and 390 px.
- GOLDEN-01 now reads the invitation link from the lead page, checks the 0/4 → 4/4 checklist, the landing redirect before and after activation, and that a staff invitation sent by the firm never appears on the platform lead page.
- `npm test`: 198 pass, 0 fail, 4 skipped.
- `npm run test:pg` on local PostgreSQL 16: 169 of 169 pass.
- checks the checklist moves from 0/4 to 4/4;
- Verification for both commits: `npm test` 200 pass, 0 fail, 4 skipped;
- `npm run test:pg` 169/169.

GitHub checks on the merge commit: codeql: success; container: success; dependencies: success; secrets: success; test: success.

## Deployment

No production deployment of this exact commit is recorded. The change is on `main`.

## Known limitations

- Providers run in **mock** mode; a mock result never counts as a confirmation.
- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).
- Live AI and client-funds movement stay disabled.

## Decision

**NO-GO** for production use. This note is a draft until a named reviewer approves it.
