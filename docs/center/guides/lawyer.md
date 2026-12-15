---
id: guides/lawyer
title: Responsible and reviewing lawyer guide
summary: Decide reviews on current evidence, confirm candidate deadlines against their source, and run matters to close.
owner: Product owner (named at approval)
version: main @ 44c6b28
last_reviewed: 2026-12-15
visibility: public
status: approved
approved_by: olu3242 (repository owner)
approved_on: 2026-12-15
audience: [lawyer]
order: 3
sources: [src/http/views.ts (lawyerView, matterView), src/domain/policy.ts (eligibleReviewers), src/workflow/commands.ts]
screenshots: [ws-lawyer, matter-workspace, engagement-review, conflict-review]
related: [sop/conflict-review, sop/engagement-approval, guides/paralegal]
revisions:
  - 2026-12-14 · r1 · First draft from the application code and design docs (not approved)
  - 2026-12-15 · r2 · Approved for public release by olu3242 (repository owner), reviewed revision main @ 44c6b28; screenshots stay restricted to signed-in staff
  - 2026-12-15 · r3 · Metadata only: Applies to set to the reviewed revision main @ 44c6b28; article text unchanged since review, approval unchanged
---
## Purpose
The lawyer workspace gathers reviews awaiting your decision, candidate deadlines to confirm, your matters and your tasks.

## Prerequisites
- A membership with the **Lawyer** role and an assignment on the matter (responsible, reviewing, assigned, backup or team). Demo: Lee Tanaka, Sam Okafor, Marisol Ortega.

## Navigation
Sidebar: **Lawyer workspace**, Matters, Notifications, Billing, Agents, Client portal, Documents, Reports, Clause library, Documentation.

## Steps
1. Open **Lawyer workspace**. The KPI row shows reviews, candidate deadlines, your matters, overdue tasks and clients waiting.
2. **Review queue:** open a request. Check the evidence revision it cites, then **Approve**, **Reject** or return it. If you submitted it, you are not an eligible reviewer; another eligible person must decide.
3. **Candidate deadlines to confirm:** open the matter's Deadlines. Compare the date with the cited page, choose **Verify against the source** and **Record**. Until then the deadline shows **Candidate · unverified**.
4. **Conflict review:** record the conflict decision. Adding a party later invalidates the clearance and needs a new decision.
5. **Engagement:** send the current revision for signature (mock in this build), then **Submit for independent review**. If the evidence changes, the earlier approval goes stale and opening stays blocked.
6. **Closing:** use **Move to closing**, clear every blocker listed (unpaid invoices, client portal items waiting, open tasks), then **Close matter**.

## Screenshots
![Lawyer workspace with review queue and candidate deadlines](shot:ws-lawyer)
![Matter workspace](shot:matter-workspace)
![Engagement review on a later evidence revision](shot:engagement-review)

## Expected result
Every decision is recorded in the matter timeline with the evidence revision it applied to; superseded decisions stay visible.

## Exceptions
- An approval of revision 1 cannot clear opening once revision 2 exists (version-bound approval, re-checked at effect time).
- Restricted matters need a wall grant even for lawyers.

## Troubleshooting
- **Approve button missing:** you are the submitter or lack a current reviewer assignment.
- **Close matter refused:** read the closeout blocker list; each names who can clear it.
