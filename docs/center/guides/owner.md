---
id: guides/owner
title: Firm owner guide
summary: Set firm policy, control AI agents, watch blocked matters and administer members without opening restricted matters.
owner: Product owner (named at approval)
version: main @ 44c6b28
last_reviewed: 2026-12-15
visibility: public
status: approved
approved_by: olu3242 (repository owner)
approved_on: 2026-12-15
audience: [owner]
order: 1
sources: [src/http/views.ts (ownerView), src/http/server.ts (navigation), src/http/views_admin.ts, src/portal/portal.ts]
screenshots: [ws-owner, agents-queue]
related: [sop/user-onboarding-access, sop/ai-agent-approvals, guides/manager]
revisions:
  - 2026-12-14 · r1 · First draft from the application code and design docs (not approved)
  - 2026-12-15 · r2 · Approved for public release by olu3242 (repository owner), reviewed revision main @ 44c6b28; screenshots stay restricted to signed-in staff
  - 2026-12-15 · r3 · Metadata only: Applies to set to the reviewed revision main @ 44c6b28; article text unchanged since review, approval unchanged
---
## Purpose
The owner dashboard shows the firm's matters by stage, blocked matters, stale approvals caught after evidence changed, agent proposals awaiting review and clients waiting on the firm. Owners set policy; they do not get automatic access to restricted matters.

## Prerequisites
- A firm membership with the **Owner** role. Demo: sign in as Dana Whitfield (Juniper Row Law · Sample).
- Identity-provider sign-ins complete staff MFA first. Demo personas skip MFA and are refused in production.

## Navigation
Sidebar: **Owner dashboard**, Matters, Notifications, New inquiry, Public intake, Billing, Agents, Plan and data, Workflow templates, Policies, Trust accounting, Client portal, Documents, Reports, Clause library, Workload, Migration, Administration, Documentation.

## Steps
1. Open **Owner dashboard**. Read the KPI row: open matters, restricted matters (counted, not shown), stale approvals, agent proposals, matters missing an owner or next action, clients waiting.
2. In **By stage**, check where open matters sit; in **Blocked matters**, open any matter to see what blocks it and who can clear it.
3. In **AI controls**, open the agent queue. Use **Pause all agents** to stop new proposals for the whole firm; the manual workflow stays available.
4. In **Administration**, invite members, grant or revoke roles (one role per action) and deactivate members with a reason.
5. In **Policies** and **Workflow templates**, save a new policy or template version; earlier versions stay in history.
6. In **Client portal**, review access by matter. Only the owner can disable a portal account (ends its sessions at once) or re-enable it.

## Screenshots
![Owner dashboard with KPI row, stages, AI controls and blocked matters](shot:ws-owner)
![Agent queue with proposals awaiting review](shot:agents-queue)

## Expected result
Policy changes are versioned and recorded in the audit history. Pausing agents shows **Agents paused by owner** in every member's sidebar.

## Exceptions
- Restricted matters stay hidden until someone on the matter's wall grants access; the owner role alone is not enough.
- An owner who is also a lawyer cannot approve their own submission when policy requires an independent reviewer.

## Troubleshooting
- **A matter is missing from the dashboard:** it may be restricted, closed or in retention; the restricted count tells you how many are hidden.
- **Cannot open Trust accounting:** only owners and finance see it.
