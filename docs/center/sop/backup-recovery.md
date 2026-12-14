---
id: sop/backup-recovery
title: Backup and recovery
summary: Back up the database and encrypted documents, restore into an empty database and verify integrity.
owner: Platform administrator
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: platform
roles: []
status: draft
order: 13
sources: [docs/RUNBOOK.md, scripts/backup.sh, scripts/restore.sh, scripts/verify.ts]
related: [sop/database-migration, sop/incident-management]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Recover data with integrity proven, not assumed.

## Trigger
Nightly schedule (once hosting is chosen), before a migration, or after an incident.

## Prerequisites
- The storage key held separately from backups.

## Steps
1. `scripts/backup.sh /backups` writes `db.dump`, `storage.tgz` and `SHA256SUMS`.
2. `scripts/restore.sh` checks the checksums (a tampered backup is refused), restores into an empty database and runs `scripts/verify.ts`.
3. Verify: balanced trust entries, no client ledger below zero, control equals the sum of client ledgers, all migrations applied, every document revision matches its digest.

## Authorization
Platform administrator.

## Evidence
Verification output and row counts.

## Exceptions
- Proposed RPO 24 h and RTO 4 h are targets, not measured on hosting (G33).

## Escalation
A failed verification stops the restore; do not serve from that database.
