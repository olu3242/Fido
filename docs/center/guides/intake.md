---
id: guides/intake
title: Intake guide
summary: Record inquiries, check agent intake summaries and hand matters to routing without making legal decisions.
owner: Product owner (named at approval)
version: main @ 44c6b28
last_reviewed: 2026-12-15
visibility: public
status: approved
approved_by: olu3242 (repository owner)
approved_on: 2026-12-15
audience: [intake]
order: 4
sources: [src/http/views.ts (intakeView), src/workflow/commands.ts, src/workflow/public_intake.ts]
screenshots: [ws-intake]
related: [guides/manager, sop/matter-creation-assignment]
revisions:
  - 2026-12-14 · r1 · First draft from the application code and design docs (not approved)
  - 2026-12-15 · r2 · Approved for public release by olu3242 (repository owner), reviewed revision main @ 44c6b28; screenshots stay restricted to signed-in staff
  - 2026-12-15 · r3 · Metadata only: Applies to set to the reviewed revision main @ 44c6b28; article text unchanged since review, approval unchanged
---
## Purpose
The intake queue holds inquiries you own and agent summaries to check.

## Prerequisites
- A membership with the **Intake** role. Demo: Jordan Ellis.

## Navigation
Sidebar: **Intake queue**, Matters, Notifications, New inquiry, Public intake, Agents, Documents, Reports, Documentation.

## Steps
1. Use **New inquiry** to record a caller's details and parties, then **Record inquiry**. Sending the same request twice creates one inquiry (idempotent).
2. Open **Intake queue**. In **Agent proposals to check**, read the intake agent's routing summary and its cited evidence before accepting or rejecting it.
3. In **My inquiries**, confirm each inquiry has parties recorded; routing and the conflict search are done by a manager or owner.
4. **Public intake** shows the public form settings; the form is off by default.

## Screenshots
![Intake queue with agent proposals and inquiries](shot:ws-intake)

## Expected result
Each inquiry appears once, with its parties, ready for routing.

## Exceptions
- Intake does not make conflict, engagement or other legal decisions.

## Troubleshooting
- **Duplicate inquiry suspected:** a replayed submission with the same idempotency key returns the original inquiry.
