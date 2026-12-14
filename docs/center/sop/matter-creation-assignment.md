---
id: sop/matter-creation-assignment
title: Matter creation and assignment
summary: From inquiry to an opened matter with a responsible lawyer, optional reviewing lawyer and team.
owner: Practice manager
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: staff
roles: [owner, manager, intake, lawyer]
status: draft
order: 2
sources: [src/workflow/commands.ts (routeInquiry, openMatter), src/workflow/templates.ts, docs/PRD.md]
related: [guides/manager, guides/intake, sop/conflict-review]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Every matter has an owner and a next step from the moment it exists.

## Trigger
A new inquiry (staff entry or the public form, which is off by default).

## Prerequisites
- An inquiry with its parties recorded. A published workflow template for the practice area.

## Steps
1. Intake records the inquiry (**Record inquiry**); duplicates with the same key return the original.
2. A manager or owner opens the inquiry and uses **Route and run conflict search**, naming the responsible lawyer and, where policy requires, a different reviewing lawyer.
3. The responsible lawyer completes conflict review and engagement (see those SOPs).
4. Opening runs as one atomic transaction from the published template: tasks and stages are created together or not at all.
5. Add team, backup and assigned people on the matter as the work needs.

## Authorization
Only a practice manager or owner routes inquiries. The responsible and reviewing lawyers must be different active lawyers.

## Evidence
Routing, assignment and opening events on the matter timeline, with the template version used.

## Exceptions
- Opening is refused while the conflict clearance or engagement approval is stale.

## Escalation
Inquiries waiting for routing appear on the manager dashboard; overdue next actions escalate per firm policy.
