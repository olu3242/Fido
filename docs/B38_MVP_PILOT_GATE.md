# B38 — MVP pilot release gate

## Scope and decision (2026-12-29)

NO-GO for external firms and real client matters. Controlled internal testing may continue with fictional synthetic data. Supabase is the authoritative database; keep production, main, existing aliases, credentials and real providers unchanged. This is an engineering readiness evaluation, not legal, SOC 2 or substantive counsel certification.

### Verified hosted baseline

Protected Vercel Preview B36 (feature/b32-eight-practice-workflow-templates) is READY. Exact immutable preview: https://fido-staging-2z6yawszv-eduradiusllc.vercel.app. The verified FIDO AI Supabase staging database has migrations 001–040, two synthetic firms, zero non-demo firms, nine fictional matters (none specialty-workflow-bound), eight draft specialty workflows (none published), zero clauses, proposals, worker runs and time entries, two invoices, and RLS enabled on every public application table. Readiness is not green: database, migration and request-role probes pass, but the worker lacks a completed successful run and schedule evidence. AI is off; email, payment, signing, bank-feed and other external providers are mock; document storage is encrypted PostgreSQL. This evidence is intentionally read-only, not a hosted lifecycle certification.

### Blocking gaps and closure evidence

| Priority | Gap | Required acceptance evidence |
|---|---|---|
| P0 | B37 clause and fee governance not hosted; 040 is behind the local candidate | Review and publish B37/B38 only together; verify explicitly approved additive 041–042 upgrades, exact feature commit, protected Preview, data preservation and migration replay. |
| P0 | Database function name-resolution hardening | Local synthetic authorization regression, explicit function inventory, preserved identities/bodies/grants, pinned paths in 042 and request transactions. Verify on isolated real PostgreSQL and inspect hosted catalog after approved migration; no live exploit test. |
| P0 | Worker continuity and readiness | Authenticated staging-only worker run, completed jobs, verified cadence over at least two expected invocations, safe retry/idempotency/no dead letters, recovery and green readiness; manual invocation alone is not a scheduling certificate. |
| P0 | Published practice configuration | Eight practice areas: independently review, publish and enable fictional versions; prove each intake selection binds an immutable version. Practice and jurisdiction picklists; do not conflate workflow review with legal approval. |
| P0 | Closed-loop matter lifecycle | On exact deployed build: intake, conflict/engagement approval, matter, versioned checklist, assignments, document/approved clause draft, client access, manual time/expenses, correct fee-model invoice, separate approval, simulated payment/reconciliation and closure evidence. Verify permitted transitions and send/payment blocks. |
| P0 | Role and tenant isolation | Authenticated role/persona journeys across two fictional firms, negative tests for cross-tenant and restricted matters, client sharing, MFA and revocation. Platform lab remains synthetic-only. Real firm identity/MFA requires a separate acceptance test. |
| P0 | Governed AI | AI off is safe but not equivalent to a working governed agent. Approve a synthetic-only mock mode before exercising proposal evidence, approval, stale state, rejection, handoff, recovery and audit. No live data or connector without separate authorization. |
| P0 | Resilience and controls | Isolated real PostgreSQL upgrade/recovery; encrypted document restore; observed RTO/RPO against agreed targets; confirm hosted backups, alert owners, incident runbook, rate limits, audit and permission boundaries. Review Auth password protection warning before real users. |
| P0 external | Firm counsel and privacy approval | Counsel approves actual workflows, jurisdiction/deadline rules, clauses and engagement/fee models. Firm agreements, privacy, retention, incident handling and support sign-off. No claim of SOC 2 certification. |
| P0 external | Provider and real money safety | Either explicitly exclude real signing, email, payment, trust and bank feed from scope or certify approved vendor integration and reconciliation separately. Mock receipts are not real settlement. |
| P1 | Connected productivity | Preserve matter context across workspace navigation; manual time entry is supported but timer convenience is not required for the narrow pilot; expand automated workflow/agent continuity, richer jurisdiction-aware fields, and owner analytics verification. Contingency billing is out of scope until configured and counsel-approved. |

### Recommended pilot scope (proposal, not approved scope)

1. Internal synthetic certification for all eight practices and all existing personas, desktop and mobile; verify denial paths in addition to happy paths. Do not repurpose fictional data as a real firm.
2. First external pilot only after all P0 gates appropriate to external scope pass: one consenting firm, initially Texas estate planning with attorney-approved templates and fee model; limit seats and matters with a named support owner. Other practices remain synthetic until firm counsel approves their actual workflows.
3. Freeze the exact build and schema, preserve auditable evidence, require explicit release authorization; no main merge or production deploy. Stop on tenant isolation, incorrect billing, data loss, unauthorized agent action, failed readiness, or missing counsel approval.
