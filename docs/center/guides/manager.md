---
id: guides/manager
title: Practice manager guide
summary: Route new inquiries, cover overdue next actions, balance lawyer workload and answer clients waiting on the firm.
owner: Product owner (named at approval)
version: main @ 44c6b28
last_reviewed: 2026-12-15
visibility: public
status: approved
approved_by: olu3242 (repository owner)
approved_on: 2026-12-15
audience: [manager]
order: 2
sources: [src/http/views.ts (managerView), src/http/server.ts (navigation), src/workspaces/read.ts]
screenshots: [ws-manager]
related: [guides/owner, guides/lawyer, sop/matter-creation-assignment]
revisions:
  - 2026-12-14 · r1 · First draft from the application code and design docs (not approved)
  - 2026-12-15 · r2 · Approved for public release by olu3242 (repository owner), reviewed revision main @ 44c6b28; screenshots stay restricted to signed-in staff
  - 2026-12-15 · r3 · Metadata only: Applies to set to the reviewed revision main @ 44c6b28; article text unchanged since review, approval unchanged
---
## Purpose
The practice manager dashboard is for staffing, routing, coverage and escalation across the matters you can see.

## Prerequisites
- A membership with the **Practice manager** role. Demo: Priya Raman.

## Navigation
Sidebar: **Practice manager dashboard**, Matters, Notifications, New inquiry, Public intake, Billing, Agents, Plan and data, Workflow templates, Policies, Client portal, Documents, Reports, Clause library, Workload, Migration, Administration, Documentation.

## Steps
1. Open **Practice manager dashboard** and read the KPI row: inquiries awaiting routing, overdue next actions, matters missing an owner or next action, restricted matters (counted, not shown), clients waiting.
2. In **Route intake**, open each inquiry without a responsible lawyer and use **Route and run conflict search** to assign it.
3. In **Overdue next actions**, open the matter and agree the next step with the responsible lawyer.
4. In **Clients waiting**, open matters where a client message, file or appointment request has no answer yet.
5. In **Lawyer coverage**, compare responsible, reviewing and assigned counts per lawyer before routing more work; **Workload** shows the same by person.

## Screenshots
![Practice manager dashboard with routing, overdue actions and lawyer coverage](shot:ws-manager)

## Expected result
Every inquiry has a responsible lawyer ("Every inquiry has a responsible lawyer."), and the overdue list is empty or owned.

## Exceptions
- Counts cover only matters you can see; restricted matters are excluded.
- Routing changes assignments; it does not grant legal decision authority.

## Troubleshooting
- **Clients waiting keeps rising:** escalation policies of type `client_waiting` notify the matter team after the configured hours; check **Policies**.
