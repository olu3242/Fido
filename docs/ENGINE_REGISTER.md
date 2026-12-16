# Engine register E01–E21

As of 2026-12-10. Status comes only from executed tests on synthetic data, run on PGlite and PostgreSQL 16 with mock providers. Status words are the same as in GAP_REGISTER.md. "verified" never means production-ready. The test column names files in `tests/`.

| ID | Engine | Code | Migrations | Tests | Status | Gap rows | Open item |
|---|---|---|---|---|---|---|---|
| E01 | Identity and authentication | `src/auth/*`, `src/http/server.ts` (sessions, CSRF) | 003 | identity, security, http, bypass | partial · blocked | G01 | Auth0 tenant and MFA policy not provisioned; OIDC verified only against a local issuer |
| E02 | Firm administration | `src/admin/firm.ts`, `src/commercial/commercial.ts` | 003, 011 | identity, commercial, gaps | verified (synthetic) | G02, G03, G26, G27, G30, G31 | Plan prices unset |
| E03 | Intake | `src/workflow/commands.ts`, `src/workflow/public_intake.ts` | 004, 015 | workflow, gaps, agents, pilot | verified (synthetic) | G04 | Public intake is off by default |
| E04 | Conflicts | `src/workflow/commands.ts` | 004 | workflow, agents | verified (synthetic) | G05 | No fuzzy or entity matching |
| E05 | Engagement | `src/workflow/commands.ts`, `src/providers/adapters.ts` (DocuSign JWT) | 004, 016 | workflow, portal, providers | partial · blocked | G06 | DocuSign account, integration key and consent |
| E06 | Matter lifecycle | `src/workflow/*`, `src/domain/policy.ts` | 001, 004, 007, 014 | workflow, templates, e2e, pilot | verified (synthetic) | G07, G28 | — |
| E07 | Documents and evidence | `src/storage/blob.ts`, `src/http/multipart.ts`, `src/workflow/ops.ts` | 007, 013, 020 | ops, serverless, bypass | verified (synthetic) | G08, G21 | Production key management (KMS) not chosen |
| E08 | Tasks, deadlines, calendar | `src/workflow/ops.ts`, `src/workflow/commands.ts`, `src/workspaces/tasks.ts` | 007, 013, 030 | ops, tasks_overview, workflow | verified (synthetic/ICS) · provider blocked | G09 | Task-wall, completion/retry and locking regressions in B07–B10; no live calendar provider or hosted journey |
| E09 | Client portal | `src/portal/portal.ts`, `src/http/portal_routes.ts` | 009, 019 | portal, app_a11y | verified (synthetic) | G10, G37 | — |
| E10 | Time and expenses | `src/billing/billing.ts` | 008 | billing | verified (synthetic) | G11 | — |
| E11 | Billing | `src/billing/billing.ts` | 008 | billing (incl. mutation hardening), e2e | verified (synthetic) | G12 | — |
| E12 | Payments and refunds | `src/billing/billing.ts`, `src/billing/provider.ts`, `src/providers/webhooks.ts` | 008, 016 | billing, pilot, providers | simulated · blocked | G13 | LawPay API contract unverified; Stripe SaaS sandbox keys |
| E13 | Trust accounting | `src/trust/ledger.ts`, `src/http/views_trust.ts`, `src/portal/portal.ts` (client statement) | 002, 005, 018, 023, 024, 025 | trust, trust_e2e, trust_opening, trust_cutover_e2e, portal_trust, pilot, bypass, agents | verified (synthetic funds) | G14 | Live funds disabled by constraint; Texas review |
| E14 | Reconciliation and bank feeds | `src/trust/ledger.ts`, `src/trust/statements.ts`, `src/trust/feeds.ts` | 005, 023, 025, 026 | trust, trust_statements, trust_feeds, trust_e2e, trust_cutover_e2e, e2e | verified (synthetic) | G15 | CSV, OFX/QFX and BAI2; real bank exports untested; bank feed mock only (no provider selected) |
| E15 | AI runtime | `src/agents/*` | 010, 019 | agents, agent_certification, pilot, providers, serverless | verified (mock model), residual design gaps | G16, G34 | Generic informational source snapshots and strict spend reservation not built; live-model approval and independent review absent |
| E16 | Workflow orchestration | `src/agents/runtime.ts` (`tickOnce`, `drain`), `src/http/server.ts` (`/cron/tick`) | 010, 020 | agents, serverless | verified | G17 | Hosted cron run waits on CRON_SECRET (V07) |
| E17 | Governance and approvals | `src/agents/runtime.ts`, `src/workflow/templates.ts`, `src/domain/policy.ts` | 010, 015, 018 | agents, gaps, pilot, trust | verified | G18, G29 | — |
| E18 | Communications | `src/platform/email.ts`, `src/ops/escalations.ts`, `src/providers/adapters.ts` (Resend) | 009, 013, 015, 016 | portal, ops, gaps, providers | verified (synthetic) · live email blocked | G19 | Resend domain and key |
| E19 | Analytics | `src/ops/reports.ts`, `src/commercial/commercial.ts`, `src/platform/waitlist.ts` (`analytics`) | 011, 015, 017 | gaps, commercial, waitlist_ops | verified (synthetic) | G20 | — |
| E20 | Integrations and migration | `src/migrate/*`, `src/providers/*` | 006, 012, 016 | migrate, migrate_ops, providers | partial · blocked | G22, G23, G35 | Clio export; provider credentials (see MIGRATION_REQUIREMENTS.md) |
| E21 | Audit and compliance | `src/core/*`, `src/ops/health.ts` (security events, metrics) | 001, 013, 020 | workspaces, agents, security, bypass, ops_readiness | verified | G21, G32, G38, G39 | No SOC 2 or ISO claim; penetration test not done |

Platform layer (supports every engine): `src/vercel.ts`, `scripts/vercel_build.mjs`, `src/db/client.ts`, migration 020, tests `serverless` and `bypass`. See ADR-020.

Schema layer (every engine): 126 tables mapped to engines in `DATA_ARCHITECTURE.md`; catalogue invariants (classification, RLS, request-role rights, primary keys, foreign-key indexes) enforced by `schema_catalog` after migration 022. See ADR-023.
