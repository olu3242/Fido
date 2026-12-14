---
id: sop/engagement-approval
title: Engagement and approval
summary: Create the engagement agreement, collect the signature on the current revision, and obtain independent review bound to that revision.
owner: Responsible lawyer
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: staff
roles: [lawyer, owner, manager]
status: draft
order: 4
sources: [src/workflow/commands.ts, src/domain/policy.ts, src/providers/adapters.ts, docs/PRD.md]
related: [sop/conflict-review, guides/lawyer]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Open matters only on a signed agreement whose exact revision an eligible, independent lawyer approved.

## Trigger
Conflict cleared.

## Prerequisites
- A current conflict clearance. An engagement template.

## Steps
1. **Create agreement** from the template; edit as needed (each change is a new revision).
2. **Send current revision for signature (mock)**. In this build signing is simulated (**Simulate signing (mock)**); a mock signature never counts as provider confirmation outside sample firms.
3. **Submit for independent review**. An eligible lawyer other than the submitter approves the request bound to that revision.
4. If the agreement, signer or terms change, the approval goes stale; review the new revision.
5. Opening re-checks the approval at the moment of effect.

## Authorization
Eligible reviewers are current lawyers on the matter who are not the submitter (checked by person ID).

## Evidence
Each decision with the revision it applied to; the signing envelope; the opening event.

## Exceptions
- Live DocuSign is blocked until the integration and consent exist (G06).

## Escalation
No eligible reviewer available: the practice manager assigns a reviewing lawyer.
