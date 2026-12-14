---
id: sop/user-onboarding-access
title: User onboarding and access
summary: Invite staff, grant and revoke roles, deactivate members and keep identity, membership and role separate.
owner: Firm owner
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: staff
roles: [owner, manager]
status: draft
order: 1
sources: [src/admin/firm.ts, src/http/views_admin.ts, src/auth/session.ts, docs/PRD.md]
related: [guides/owner, sop/incident-management]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Give each person exactly the access their work needs, and remove it promptly when it ends.

## Trigger
A new hire, a change of duties, leave cover or a departure.

## Prerequisites
- The person's work email. Production sign-in uses the firm's identity provider with staff MFA (not yet provisioned; see Go-live readiness).

## Steps
1. **Administration** → send an invitation to the person's email (mock email in this build).
2. The person accepts the one-time invitation and, with an identity provider, enrolls MFA.
3. Grant each role separately with **Grant** (Owner, Practice manager, Lawyer, Intake, Paralegal, Finance). Roles add workspaces; they do not assign matters.
4. Assign matters from the matter or by routing (see *Matter creation and assignment*).
5. On departure, **Deactivate** with a reason. Sessions end and the person drops out of every queue; history stays attributed to them.

## Authorization
Owners grant, revoke and deactivate. A person cannot deactivate themselves.

## Evidence
Membership, role grants and revocations are recorded with who and when; the audit history survives deactivation.

## Exceptions
- Restricted matters need a separate wall grant; a role never implies access.
- Demo personas exist only in sample firms and are refused in production.

## Escalation
Suspected account compromise: follow *Incident management* (deactivate, revoke portal grants, rotate the session secret if sessions are suspect).
