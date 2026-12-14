---
id: sop/deployment-rollback
title: Deployment and rollback
summary: Deploy protected previews, keep production gated, and roll back safely.
owner: Platform administrator
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: platform
roles: []
status: draft
order: 12
sources: [docs/RUNBOOK.md, scripts/vercel_build.mjs, docs/ARCHITECTURE_DECISIONS.md]
related: [sop/database-migration, sop/go-live-certification]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Ship through protected previews; production serves only after certification.

## Trigger
A merged pull request.

## Prerequisites
- Green CI on the commit.

## Steps
1. Pushing a `claude/*` branch builds a protected preview; merging to `main` builds production.
2. Check the preview: `/healthz` 200, `/readyz` 200 with storage, runtime and app role, sign-in and key pages.
3. Production must answer `503 FIDO_E_RELEASE_GATE` until `FIDO_PRODUCTION_APPROVED=yes` is set by the owner after certification.
4. Roll back without a migration: Instant Rollback to the previous deployment. With a migration: restore the pre-deploy backup into a new database, point the variables at it, roll back and verify.

## Authorization
Platform administrator deploys; only the owner sets the production approval.

## Evidence
Deployment IDs, readiness output, CI run.

## Exceptions
- Never set the production flag to make health green.

## Escalation
Startup codes (`FIDO_E_CONFIG`, `FIDO_E_DB`, `FIDO_E_STORAGE`, `FIDO_E_INIT`) name the problem in the log without values.
