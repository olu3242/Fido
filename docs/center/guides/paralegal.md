---
id: guides/paralegal
title: Paralegal guide
summary: Work your tasks across matters, prepare documents for review and help answer clients waiting on your matters.
owner: Product owner (named at approval)
version: main @ 44c6b28
last_reviewed: 2026-12-15
visibility: public
status: approved
approved_by: olu3242 (repository owner)
approved_on: 2026-12-15
audience: [paralegal]
order: 5
sources: [src/http/views.ts (paralegalView), src/workflow/ops.ts, src/portal/portal.ts]
screenshots: [ws-paralegal, staff-portal]
related: [guides/lawyer, sop/document-management, sop/client-portal-operations]
revisions:
  - 2026-12-14 · r1 · First draft from the application code and design docs (not approved)
  - 2026-12-15 · r2 · Approved for public release by olu3242 (repository owner), reviewed revision main @ 44c6b28; screenshots stay restricted to signed-in staff
  - 2026-12-15 · r3 · Metadata only: Applies to set to the reviewed revision main @ 44c6b28; article text unchanged since review, approval unchanged
---
## Purpose
Paralegal tasks lists work assigned to you, with due dates and clients waiting on your matters.

## Prerequisites
- A membership with the **Paralegal** role and a team assignment on the matter. Demo: Ava Brooks.

## Navigation
Sidebar: **Paralegal tasks**, Matters, Notifications, Billing, Agents, Client portal, Documents, Reports, Clause library, Documentation.

## Steps
1. Open **Paralegal tasks**: open tasks, overdue and those with a due date.
2. Open a task's matter. Use **Upload a document or a new version**; every revision is stored encrypted with its digest.
3. Use **Record a candidate deadline from a document** when a date appears in a document; a lawyer must confirm it.
4. In the matter's **Client portal** panel, share a document revision, message the client or add a client to-do; files a client sends stay out of the matter until someone on the team accepts them.

## Screenshots
![Paralegal tasks](shot:ws-paralegal)
![Client portal across visible matters](shot:staff-portal)

## Expected result
Tasks move to done; uploads appear in the matter's Documents with a new revision number.

## Exceptions
- Paralegals do not confirm deadlines or approve engagement.

## Troubleshooting
- **Upload refused:** the file type is checked by content, not by extension.
