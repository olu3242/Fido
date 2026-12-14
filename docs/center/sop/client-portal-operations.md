---
id: sop/client-portal-operations
title: Client portal operations
summary: Grant, scope, answer and revoke client portal access; handle client files, messages and appointment requests.
owner: Responsible lawyer
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: staff
roles: [owner, manager, lawyer, paralegal]
status: draft
order: 6
sources: [docs/PORTAL_DESIGN.md, src/portal/portal.ts, db/migrations/028_portal_wiring.sql]
related: [guides/client-portal, sop/document-management]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Clients see what they need and nothing else, and nothing they send waits unanswered.

## Trigger
A client needs access; a client message, file or appointment request arrives; work ends.

## Prerequisites
- The client's email. The matter's client record.

## Steps
1. On the matter's **Client portal** panel, grant access with only the scopes needed and send the invitation (mock email).
2. Watch **Notifications** and the matter panel: unread client messages, files to review and appointment requests notify the matter team.
3. Accept or return client files; accepted files join the matter documents.
4. Answer messages and requests. Unanswered items escalate after the policy's hours and block closing.
5. Revoke access when it is no longer needed; it takes effect on the client's next request.
6. Owner only: disable an account to end all its sessions at once.

## Authorization
Lawyers, paralegals, managers and owners on the matter manage the portal; finance does not.

## Evidence
`portal.granted`, `portal.revoked`, `portal.signed_in` (also shown on the matter while the grant was active) and every staff action on the timeline.

## Exceptions
- **Open as client (demo)** is for sample firms only and is never available in production.
- Portal terms are a draft pending legal approval.

## Escalation
`client_waiting` escalation policies notify the team and then the configured escalation contacts.
