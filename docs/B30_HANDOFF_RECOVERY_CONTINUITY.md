# B30 — Governed agent handoffs, safe recovery and operational continuity

**Classification:** engineering policy and testable primitives. This does not enable agent-to-agent tool execution or automatic human approval. Real dispatch integration and hosted failover remain NO-GO until separate tests and approvals.

## Current implementation assessed
Fido already uses a transactional audit outbox, leased jobs, per-agent tools, release evaluations, per-firm pause/revoke and budget controls, proposal idempotency, exact human-approved proposal hashes, stale-evidence refusals, capped job retries and dead-letter queues. The worker records heartbeats. Do not replace these safeguards with an unbounded autonomous loop.

## Agent handoff contract
1. Source proposes an immutable `handoff_id` with source and target **registered** agent IDs and versions, correlation/run IDs, tenant and matter, trigger, evidence and policy versions, and bounded hop count (maximum eight).
2. Validate the target is enabled, an explicit allowed successor with declared tools, and has current scope for that firm/matter. Refuse cross-tenant, restricted-matter, stale evidence, revoked identities, cycles or max-hop violations.
3. For review/execution, hold until an independently authorized human decides the exact proposal. A handoff is *not* an approval, delegated privilege or account impersonation. For execution, re-check the actual signed-in human's live role and exact approved hash in the transaction.
4. Persist a transactional `handoff_requested` outbox event and provenance edge only after governance validation; consumer claims under a lease and idempotency key, then writes acknowledgement. Use allowlisted target keys, version pinning and strong dedupe; never trust arbitrary model-created tool names.
5. If the target is unavailable, stop or route only to a previously approved equivalent within the same permission boundary. Otherwise queue human escalation and display a blocked status.

## Self-healing limits
- Automatically retry only independently classified transient/timeouts with idempotent steps after lease, tenant, approval, practice, evidence and policy revalidation.
- Bounded backoff and maximum attempts; dead-letter on exhaustion, alert an owner/manager for investigation. No retry for permission, policy, evidence drift, budget, model-governance refusal, revoked scope or unknown failure.
- No automatic editing of permissions, MFA, contracts, conflict decisions, billing/trust transfers, client access, retention policy or evidence.
- Never replay a completed consequential step; dedupe by transactionally enforced operation key and exact proposal hash. Human approval cannot be transferred across materially changed proposals.
- Expose a human-controllable pause, resume, reassign, cancel and incident escalation with audit records; restart must not silently convert a failed workflow into a success.

## Continuity / resilience
- Snapshot checkpoints at safe workflow boundaries: `run_id`, monotonic sequence, completed-step identifier, source evidence and policy versions, approved hash, status. Persist under tenant/RLS, with no sensitive document body.
- On worker restart, a new worker can claim only expired leases, verify checkpoint lineage and scope, re-open source revisions and approvals, then resume at the next **unexecuted** idempotent step.
- Backup/restore tests must prove outbox/jobs/proposals/audit chain integrity and reconcile provider operations without double-charge or duplicate delivery.
- Operator dashboard: worker health, stuck leases, dead letters, per-agent error/retry rates, human approval backlog and workflow recovery time. Alert on broken handoff acknowledgement and SLA violations.
- Drill at least: worker crash during model call; crash after proposal persistence; duplicated event; target unavailable; policy changed; revoked identity; cross-tenant attempts; expired approval; restricted matter; external service outage; backup restore. Record observed RTO/RPO and fail closed if objectives are not met.

## B30 phased delivery
**Phase A in this PR:** type-safe pure validation for handoff, bounded recovery decision and checkpoint lineage, plus explicit adversarial tests. No database migrations, auto-dispatch or new privileges.
**Phase B (not yet implemented):** additive persisted registry identifiers, handoff ledger and checkpoint schema with RLS and integrity constraints; transactional outbox integration; browser/operator dashboard and alert hooks.
**Phase C:** isolated PG16 and authenticated protected-staging chaos tests with synthetic identities, failure injection and evidence export. Restore/recovery drill and provider reconciliation; independent launch review.

**Release rule:** no canonical staging alias change, production deployment, real client data or automatic consequential action from Phase A alone.
