---
id: sop/database-migration
title: Database migration
summary: Apply additive, numbered migrations under an advisory lock and verify before serving.
owner: Platform administrator
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: platform
roles: []
status: draft
order: 11
sources: [docs/RUNBOOK.md, scripts/migrate.ts, src/db/client.ts]
related: [sop/deployment-rollback, sop/backup-recovery]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Schema changes are additive, applied once and verified.

## Trigger
A release that adds a file under `db/migrations/`.

## Prerequisites
- A fresh backup (see *Backup and recovery*).

## Steps
1. Migrations apply on the first cold start under an advisory lock, or during the build with `FIDO_MIGRATE_ON_BUILD=1` and `FIDO_MIGRATE=build`.
2. Check `/readyz` reports every migration applied.
3. Run `scripts/verify.ts` after any restore.

## Authorization
Platform administrator, with the owner login (never the request role).

## Evidence
`schema_migrations`, readiness output.

## Exceptions
- Never edit `schema_migrations` by hand. Older code against a newer schema is not tested.

## Escalation
`FIDO_E_MIGRATION`: run `scripts/migrate.ts` with the owner URL and read the logged migration names.
