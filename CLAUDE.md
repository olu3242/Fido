# CLAUDE.md — Fido
Read `docs/PRD.md` and `docs/BRD.md` first. Inspect the repo before choosing or changing the stack; default is TypeScript + PostgreSQL + private storage + durable worker.

## Rules
- Synthetic data only. Never invent feature claims; label demos and mocks.
- Authorization is server-side: tenant, role, resource, matter, on requests, jobs, search, downloads, notifications, reports, exports.
- Identity, membership, role, assignment, profile are separate. Independence is checked by person ID.
- Approvals bind to exact action + evidence revision; re-check at effect time. Keep superseded decisions in audit.
- Agents propose; commands execute. Idempotency keys, bounded retries, reconcile uncertain results. Firm pause works.
- Providers have `mock` and `live` modes; mock or redirect never counts as confirmation.
- Candidate deadlines stay candidate until a lawyer verifies. Operating and trust balances stay separate.
## Brand
Navy #13233F, Indigo #3447AA, Amber #E9AD49, Paper #F8F6F1. Inter + DM Serif Text. Symbol: open indigo loop with amber waypoint.
## Build order
1 landing + role config; 2 seeded workspaces; 3 vertical slice (intake→close); 4 agent queue + invalidation; 5 gap table. Report what was verified vs simulated.
## Required tests
Owner/manager/lawyer handoffs; role-combination independence; restricted matter, cross-firm, grant revocation; evidence-revision invalidation; candidate deadline; duplicate request = one matter; idempotent jobs; stale action after revocation; simulated payment verification; closeout blockers; responsive nav, carousel, keyboard.
