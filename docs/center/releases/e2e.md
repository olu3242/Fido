---
id: releases/e2e
slug: e2e
title: "E2E: inquiry → retention on one matter, both engines; duplicate payment events acknowledged"
summary: "- tests/e2e.test.ts: inquiry, duplicate submission, routing, conflict, engagement, mock signing, trust funding, independent opening, task and time, invoice approval of the exact version, trust earned-fee transfer + card payment verified by finance, retainer re"
owner: Platform administrator (release manager)
version: e2e @ 9a4dd31
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 13
date: 2026-12-10
merge: 9a4dd31a5a585ada3b15a0837ef0739168f19b14
pr: 
deploy: merged-to-main
decision: NO-GO
migrations: []
tests:
evidence:
  - https://github.com/olu3242/Fido/commit/9a4dd31a5a585ada3b15a0837ef0739168f19b14
sources: [git 7d9fadc..9a4dd31]
revisions:
  - 2026-12-14 · r1 · Drafted by scripts/docs_release_draft.ts from git history (not approved)
---
## Scope

3 areas changed: `package.json`, `src/billing`, `tests`.

## Changes

- tests/e2e.test.ts: inquiry, duplicate submission, routing, conflict, engagement,
  mock signing, trust funding, independent opening, task and time, invoice
  approval of the exact version, trust earned-fee transfer + card payment
  verified by finance, retainer refund, payout match, three-way trust
  reconciliation and period close, closeout, retention, integrity verification.
- Fix found by E2E: a provider re-sending the same payment under a new event id
  raised a unique-constraint 500 (money safe, but endless provider retries). It is
  now recognised as a duplicate, audited, and acknowledged with one effect.

## Tests

No test run is recorded for this change.


## Deployment

No production deployment of this exact commit is recorded. The change is on `main` (it reached `main` with PR #3).

## Known limitations

- Providers run in **mock** mode; a mock result never counts as a confirmation.
- Production stays behind the release gate; go-live items remain open (see the go-live readiness page).
- Live AI and client-funds movement stay disabled.

## Decision

**NO-GO** for production use. This note is a draft until a named reviewer approves it.
