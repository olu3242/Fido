# B29 Fido agent naming, registration and audit identity contract

**Status:** proposed standard in isolated preview branch; this is not evidence of live agent registration or hosted acceptance. Scope: all AI, deterministic workflow, governance, and demo agents as they are onboarded. B28 demo capabilities are illustrative only.

## Required identifiers

| Field | Example | Constraint |
| --- | --- | --- |
| display_name | Fido Intake Agent | Human label; changes allowed |
| agent_id | FIDO-AGT-INT-001 | Immutable globally unique catalog identifier; never recycled |
| agent_key | fido.intake.qualification | Unique lowercase dotted namespace; immutable once published |
| version | 1.0.0 | Immutable semantic version of executable policy/tool behavior |
| instance_id | agt_550e8400-e29b-41d4-a716-446655440000 | Unique deployment/runtime principal instance; UUIDv4 or UUIDv7 |
| run_id | run_01J... | Unique per attempt; ULID or equivalently sortable unique ID |
| correlation_id | corr_01J... | Trace chain across agent/human/provider events |

**Identity levels:** Capability ID identifies *what*; version identifies *which definition*; instance ID identifies *which deployed principal*; run ID identifies *which execution*. A user or tenant identity is separate and never inferred from the catalog ID.

### Prefix policy

- All platform capability IDs: `FIDO-AGT-<DOMAIN>-<NNN>`, with uppercase 3-letter domain and zero-padded 3-digit permanent number.
- Reserved domain examples: `INT` intake; `CFL` conflicts; `ENG` engagement; `MAT` matters; `DOC` documents; `DDL` deadlines; `BIL` billing/trust; `PRT` portal; `CMD` command center; `GOV` governed workforce; `MIG` migrations; `AUD` audit/security.
- Unique registry key pattern: `fido.<domain>.<capability>`. Demo-only keys end in `.demo`; they are *not* permission to invoke production runtimes.
- Reserve and assign new IDs under a serialized registry transaction with a UNIQUE constraint on `agent_id` and `agent_key`. Retired IDs remain tombstoned forever. Never derive an ID from a display name.

## Mandatory registry and audit envelope

Each authorized runtime registration must contain immutable IDs, version, owner, tenant scope (if any), classification, lifecycle `draft|approved|active|suspended|retired`, allowed triggers, least-privilege tools/scopes, human approvals, policy version/hash, and signed deployment provenance. Human approval must authorize the exact proposed action; registry lookup alone grants no authority.

For every attempted execution emit structured metadata: `event_id, timestamp_utc, agent_id, agent_key, agent_version, instance_id, run_id, correlation_id, tenant_id, actor_principal_id, approval_id (nullable), trigger, operation, decision, policy_version, outcome, evidence_hash`. Never log confidential case narratives, secret material, authentication tokens, or unrestricted PII. Store append-only under enforced tenant separation and documented retention policy. Enforce identity/registration checks server-side prior to any tool call and re-check scope on each consequential action.

## Migration and rollout gates

1. Inventory real agents, existing service principals, scheduled workers and UI-only demonstrations; reconcile duplicates without renaming production identities blindly.
2. Register actual agents behind a backward-compatible mapping table, with unique constraints and an atomic sequence allocator. Require owner review for ID assignment.
3. Update runtime dispatcher and audit envelope to use registry IDs/version/instance/run IDs; reject unknown, retired, unsigned or out-of-scope identities.
4. Backfill legacy evidence as attributed-legacy with traceable source and provenance; **never fabricate past instance IDs**.
5. Run collision, version drift, revocation, cross-tenant, replay and approval-boundary tests. Review PII retention, security threat model and incident response.
6. Allow preview-only deployment once CI green; protected hosted MFA and eight-persona browser proofs remain required. Production stays NO-GO until separately approved.

## B28 demo integration

The browser-local Internal Demo Agent displays twelve fixed *illustrative capability IDs*, keys and demo versions. These identifiers must not be mistaken for registrations in the production runtime. Demonstration actions remain deterministic, browser-local and synthetic-only; no event dispatch, network calls or approval is created.
