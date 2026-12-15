---
id: guides/platform
title: Platform administrator guide
summary: Operate tenants, watch operations and go-live readiness, and manage the early-access pipeline without reading tenant matter content.
owner: Product owner (named at approval)
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: platform
status: draft
audience: [platform]
order: 7
sources: [src/http/server.ts (platform routes), src/http/views_commercial.ts, src/http/views_ops.ts, src/ops/golive.ts]
screenshots: [platform-tenants, platform-ops, golive-readiness]
related: [sop/incident-management, sop/go-live-certification, sop/deployment-rollback]
revisions:
  - 2026-12-14 · r1 · First draft from the application code and design docs (not approved)
  - 2026-12-15 · r2 · Restricted to platform administrators by olu3242 (repository owner); operational details stay internal (not approved)
---
## Purpose
Platform administrators operate Fido itself: tenants, operations, readiness and the early-access pipeline. They have no firm workspace and no access to matter content.

## Prerequisites
- A platform administrator person. Demo: Morgan Ellery (Fido platform · Sample).

## Navigation
Sidebar: Early-access pipeline, Tenants, Operations, Go-live readiness, Documentation.

## Steps
1. **Tenants:** change a firm's status or plan. Suspending a tenant ends its staff and portal sessions at once.
2. **Operations:** readiness checks, integration modes, background work and security events for the last 24 hours (counts only).
3. **Go-live readiness:** every blocked item, what it needs and which settings are set (names only, never values). The same view, grouped, is in [Go-live readiness](/docs/readiness).
4. **Early-access pipeline:** move leads through statuses, schedule demos and record outcomes.

## Screenshots
![Tenants](shot:platform-tenants)
![Operations](shot:platform-ops)
![Go-live readiness](shot:golive-readiness)

## Expected result
Tenant changes take effect on the next request and are recorded.

## Exceptions
- Platform administrators never set `FIDO_PRODUCTION_APPROVED` to make health green; production stays gated until certification.

## Troubleshooting
- **`/readyz` answers 503 `FIDO_E_RELEASE_GATE`:** intended on an unapproved production target.
