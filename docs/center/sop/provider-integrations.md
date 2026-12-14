---
id: sop/provider-integrations
title: Provider integrations
summary: Move a provider from mock to live only with credentials, recorded approval, contract tests and preflight.
owner: Platform administrator
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: platform
roles: []
status: draft
order: 10
sources: [docs/PROVIDERS.md, src/providers/adapters.ts, src/ops/golive.ts, env/README.md]
related: [sop/go-live-certification]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
No live provider call happens without explicit approval and proof that the adapter matches the provider's contract.

## Trigger
A provider decision and credentials become available.

## Prerequisites
- The provider account and its sandbox documentation.

## Steps
1. Set the provider's settings in the host's secret manager (never the repository).
2. Record approval in `FIDO_LIVE_PROVIDERS` and set the provider's mode variable.
3. Run the adapter's contract tests against the sandbox.
4. Confirm **Go-live readiness** shows the item as ready to probe, then probe.

## Authorization
Owner decision; platform administrator applies settings.

## Evidence
Contract-test output and the readiness view.

## Exceptions
- Payments and bank feeds are locked to mock until a provider is chosen and its contract verified.

## Escalation
Any unexpected live effect: return the mode to mock and follow *Incident management*.
