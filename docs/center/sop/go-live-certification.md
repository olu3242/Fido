---
id: sop/go-live-certification
title: Go-live certification
summary: Clear every readiness blocker with evidence and obtain independent certification before production approval.
owner: Firm owner (approval) · Platform administrator (evidence)
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: platform
roles: []
status: draft
order: 15
sources: [docs/RELEASE_CERTIFICATION.md, src/ops/golive.ts, docs/GAP_REGISTER.md]
related: [sop/provider-integrations, sop/deployment-rollback]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Production serves only on evidence, never on a flag set to turn health green.

## Trigger
Every blocker in **Go-live readiness** is cleared.

## Prerequisites
- The 15 readiness items resolved: missing settings, provider decisions, legal reviews and certification.

## Steps
1. Platform administrator collects evidence per gate in `RELEASE_CERTIFICATION.md` (tests, hosted checks, restore drill, provider contract tests).
2. Independent legal, accounting, operational and provider certification.
3. The owner records the decision and only then sets `FIDO_PRODUCTION_APPROVED=yes` in production.
4. Re-check `/readyz` and the release gate.

## Authorization
Owner only, after certification.

## Evidence
The certification record and the readiness view.

## Exceptions
- Current decision: **NO-GO** for live legal operations, migration, payments and trust funds.

## Escalation
Any failing gate keeps production gated.
