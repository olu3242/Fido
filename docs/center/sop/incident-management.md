---
id: sop/incident-management
title: Incident management
summary: Contain, revoke, investigate, recover and notify.
owner: Platform administrator
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: platform
roles: []
status: draft
order: 14
sources: [docs/RUNBOOK.md, src/ops/health.ts, src/commercial/commercial.ts]
related: [sop/backup-recovery, sop/user-onboarding-access]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Limit harm quickly and keep a complete record.

## Trigger
A security event spike, a suspected compromise, an unexpected live effect or data integrity alarm.

## Prerequisites
- Access to **Tenants**, **Operations** and the logs.

## Steps
1. **Contain:** suspend the affected tenant (ends staff and portal sessions at once) or ask the firm owner to pause agents.
2. **Revoke:** deactivate members, revoke portal grants, rotate the session secret if sessions are suspect.
3. **Investigate:** `audit_events` (append-only), `security_events`, agent runs and tool calls.
4. **Recover:** reverse trust entries (never edit), roll back an un-cut-over migration, restore into a new database and compare.
5. **Notify** per the firm's obligations (legal review needed; no notice templates exist).

## Authorization
Platform administrator for tenant actions; firm owner for firm actions.

## Evidence
Audit and security events, timelines, restore verification.

## Exceptions
- Security events never store bodies, tokens, emails or matter content.

## Escalation
Owner and counsel for notification decisions.
