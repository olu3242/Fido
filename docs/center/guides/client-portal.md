---
id: guides/client-portal
title: Client portal guide
summary: How clients sign in with one-time links, see what their firm shared, send files and messages, and how staff run the portal.
owner: Product owner (named at approval)
version: main @ 44c6b28
last_reviewed: 2026-12-15
visibility: staff
status: approved
approved_by: olu3242 (repository owner)
approved_on: 2026-12-15
audience: [lawyer, paralegal, owner, manager, client]
order: 8
sources: [docs/PORTAL_DESIGN.md, src/portal/portal.ts, src/http/portal_routes.ts, src/http/views_client.ts, src/http/views_portal.ts]
screenshots: [client-home, client-matter, staff-portal, notifications]
related: [sop/client-portal-operations, guides/paralegal]
revisions:
  - 2026-12-14 · r1 · First draft from the application code and design docs (not approved)
  - 2026-12-15 · r2 · Approved for public release by olu3242 (repository owner), reviewed revision main @ 44c6b28; screenshots stay restricted to signed-in staff
  - 2026-12-15 · r3 · Metadata only: Applies to set to the reviewed revision main @ 44c6b28; article text unchanged since review, approval unchanged
  - 2026-12-15 · r4 · Visibility changed from public to staff (internal documentation) at the direction of olu3242 (repository owner); article text and approval unchanged
---
## Purpose
The client portal shows a client only what their firm granted on each matter: progress, messages, shared document revisions, to-dos, invoices, signatures and appointments.

## Prerequisites
- Staff: Lawyer, paralegal, manager or owner on the matter.
- Client: an invitation email (mock in this build) with a one-time link.

## Navigation
- Staff: the matter's **Client portal** panel, and **Client portal** in the sidebar for every visible matter.
- Client: `/portal` (Overview, each matter, Account).

## Steps
1. **Grant access (staff):** on the matter, open **Grant access or change what is shared**, enter the client email, tick what to share and choose **Grant access and invite (mock email)**.
2. **Accept (client):** open the link, tick the agreement (draft terms pending approval) and continue. Links work once; invitations last longer than sign-in links.
3. **Sign in later (client):** enter the email at `/portal` to receive a new one-time sign-in link. Passwords are not used.
4. **Needs your attention (client):** the home page lists to-dos, unread messages and requests from the firm.
5. **Send a file (client):** the file waits for the team; it joins the matter only when staff accept it.
6. **Answer (staff):** unread client messages, received files and appointment requests appear in **Notifications** and in the matter's portal panel until handled.
7. **Revoke (staff):** **Revoke** takes effect on the client's next request.

## Screenshots
![Client portal home with matters and items needing attention](shot:client-home)
![A matter in the client portal](shot:client-matter)
![Staff view of the client portal across matters](shot:staff-portal)
![Staff notifications inbox](shot:notifications)

## Expected result
Clients see only granted scopes and exact shared revisions; notes, internal tasks, deadlines and team details never appear.

## Exceptions
- **Open as client (demo)** appears only on sample firms for demo persona sessions and never in production.
- A matter cannot close while client items are waiting.

## Troubleshooting
- **"Link not valid":** the link was used, expired or is wrong; request a new sign-in link.
- **Client cannot see a matter:** the grant was revoked or never covered that matter.
