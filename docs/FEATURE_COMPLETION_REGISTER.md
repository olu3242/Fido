# Fido feature completion register

**Status:** B07–B10 and Preview deployment harmonization, 2026-12-16. This is not SOC 2 attestation or production certification.
**Baseline:** PR #22 `8541eff6924855dcd5b24389fd93ee7c51751f5d`; PR #20 and PR #21 are preserved unmerged ancestors.

**Harmonized deployment baseline:** PR #23 `46101147fc978f83d3842c78b67b5b41d2128e35` contains the integrated feature/control work and green mandatory CI (289 application tests and 232 PostgreSQL-list tests). The later consolidated mandate's PR #20/#21 references identify inputs, not a request to rebuild or merge them. The current cycle reconciles operational behavior and deploys protected Vercel previews; it does not authorize production or unsupported score increases.

## Current architecture, target acceptance and remaining delta

This table is the canonical architecture/capability inventory alongside the scored feature rows below. Engine-level code/schema mappings remain in `ENGINE_REGISTER.md`; this does not create a competing register.

| Layer / capabilities | Current state | Target acceptance | Outstanding delta | Proposed owner |
|---|---|---|---|---|
| Public experience and staff HTTP workspaces | TypeScript/Node 22 server-rendered routes; native landing, waitlist and approved docs; eight persona surfaces | Protected Preview serving the exact reviewed commit, correct roles/CSRF and responsive behavior | Authenticated hosted persona journeys and independent accessibility/device review | Product/QA |
| Identity and onboarding | Server sessions, invitations, TOTP/OIDC contracts, deactivation and role/matter checks | Approved hosted staff IdP/MFA and joiner/mover/leaver evidence | Production identity policy, named owners and hosted recertification | IAM/Management |
| Data, matters, tasks, billing and portal | PostgreSQL migrations/RLS; 130 tables (105 tenant/25 global); `fido-staging` has restricted request login; separate `fido` remains ephemeral | Successful and denied tenant-scoped transactions, encrypted documents, sessions and current approvals survive instance replacement | Authorized write/read-back, restart/recovery, key custody and independent review | Engineering/Platform |
| Intake to retention, reporting and migration | Synthetic circular workflow; version-bound approvals; scoped reports, universal CSV rollback/quarantine; native trust uses synthetic funds | Genuine workflow acceptance with source/actor/audit/idempotency evidence | Hosted transactions; authorized Clio exports; live providers/legal/financial approval remain separate | Product/Legal/Finance |
| AI workforce | Thirteen implemented mock-model agents; declared tools, human approval, lease fencing and usage accounting | Current controls hold at publication/execution; source and cost exceptions explicit | Generic informational source snapshots, strict spend reservation and independent live-model red team | AI governance |
| Background execution | Bounded PostgreSQL queue drains; Node heartbeat and Vercel durable cron freshness; native staging Preview Schedule active and one successful invocation verified (EV-025) | Runtime-appropriate readiness, explicit cadence contract and recurring execution evidence | Recurring cadence, alert routing and recovery acceptance; no fabricated heartbeat | Platform/Operations |
| Resilience and observability | Shared metrics, audit/security events, trace context and local/CI recovery | Approved alerts, off-site/PITR recovery, compatible operations clients and measured hosted RTO/RPO | Hosted drills and operating history; the Vercel deployment does not use the Docker image's PG15 client | Operations/Security |
| Change management and SOC 2 | Draft PRs, five mandatory CI jobs, source-hash artifact; 14 policy drafts/25 control mappings | Named approval, enforced independent review, genuine operating evidence and agreed CPA scope | Main branch protection, policy/vendor/privacy approvals, external assessments and observation period | Engineering lead/GRC |

Deployment/readiness results are recorded in `RELEASE_CERTIFICATION.md`. A native schedule declaration, an active flag or a manually invoked cron route alone does not establish recurring scheduling or a persistent pilot.

## Scoring method

| Dimension | Maximum | Evidence required |
|---|---:|---|
| Functionality (F) | 30 | Implemented acceptance within the stated synthetic scope |
| End-to-end integration (E) | 25 | Executed workflows prove the handoffs |
| Automated/security testing (T) | 20 | Success, denial and relevant failure/recovery tests on both engines |
| Hosted verification (H) | 15 | Observed behavior on an approved protected deployment |
| Documentation/operations (O) | 10 | Canonical implementation, runbooks, owners and limitations agree |

This is a 100-point engineering rubric, not a percentage of legal or regulatory compliance. Scores sum the five dimensions. A critical control failure overrides the total.

Hosted credit is explicit: 5 points for the public surface's protected HTTP delivery, headers, assets and routing; another 5 for hosted browser interaction/viewport acceptance (or an authenticated persistent application journey); the final 5 for remaining applicable hosted acceptance, including restart/recovery for stateful features. Build status alone earns zero. A signed-out redirect earns no authenticated application credit. Current application rows earn H=0; public surfaces earn H=5. Ephemeral preview PGlite and local PostgreSQL never establish persistent hosted E2E.

The baseline awarded H=8 to application features without hosted persona evidence and H=15 to the landing without hosted browser acceptance. Those unsupported points are withdrawn. Lower totals reflect corrected evidence, not removed functionality. The 90-point stateful-feature target is externally blocked: even full local implementation/testing/documentation totals only 85.

## Before/after capability dashboard

| Capability and scored scope | Published baseline | F / E / T / H / O | Reconciled score | SOC 2 family | Evidence | Unmet acceptance / proposed owner |
|---|---:|---|---:|---|---|---|
| Identity and onboarding (local OIDC/TOTP) | 72 | 24 / 20 / 20 / 0 / 8 | 72 | CC6/CC7/CC8 | `identity`, `providers`, G01 | Approved hosted IdP/MFA/JML; IAM/Management |
| Owner/manager/lawyer workspaces | 93 | 30 / 25 / 20 / 0 / 10 | 85 | CC6/PI1/C1 | `workspaces`, `security`, `roles_ui`, `tasks_overview` | Persistent hosted persona journeys; QA/Platform |
| Paralegal/intake/finance workspaces | 93 | 30 / 25 / 20 / 0 / 10 | 85 | CC6/PI1/C1 | `security`, `workflow`, `ops`, `billing` | Persistent hosted persona journeys; QA/Platform |
| Platform administration (metadata only) | 93 | 30 / 25 / 20 / 0 / 10 | 85 | CC1/CC6/CC8 | `commercial`, `ops_readiness`, `platform_ui` | Hosted tenant/incident drill; Platform |
| Intake and conflicts | 93 | 30 / 25 / 20 / 0 / 10 | 85 | PI1/C1/CC6 | `workflow`, `gaps`, `security`, `pilot` | Hosted routing/replay; live calendar and fuzzy matching excluded; Product |
| Engagement and opening (mock signing) | 93 | 30 / 25 / 20 / 0 / 10 | 85 | PI1/C1/CC6 | `workflow`, `portal`, `pilot`, `providers` | Hosted journey; DocuSign consent/contract for live use; Legal/Platform |
| Matter lifecycle, tasks and deadlines | 93 | 30 / 25 / 20 / 0 / 10 | 85 | PI1/C1/CC6 | `workflow`, `ops`, `e2e`, `tasks_overview`; migration 030 | Hosted transaction journey; QA/Platform |
| Task Overview | 93 | 30 / 25 / 20 / 0 / 10 | 85 | CC6/CC7/PI1/C1 | `tasks_overview`: metrics, commands, replay, wall changes and workspace synchronization | Hosted owner/manager/lawyer sessions; QA/Platform |
| Client portal (mock email) | 93 | 30 / 25 / 20 / 0 / 10 | 85 | CC6/C1/P1–P8 | `portal*`, `app_a11y`; consent/revocation | Persistent client journey and approved notices; Privacy/Platform |
| Billing and payments (mock provider) | 93 | 30 / 25 / 20 / 0 / 10 | 85 | PI1/C1/CC6 | `billing`, `e2e`, `providers`, `pilot` | Hosted verification; live LawPay/Stripe not certified; Finance/Legal |
| Trust accounting (synthetic funds) | 93 | 30 / 25 / 20 / 0 / 10 | 85 | PI1/C1/CC6 | `trust*`, `portal_trust`; independent approval/reconciliation | Hosted drill and live-funds legal/accounting certification; Finance/Legal |
| AI workforce (13 mock-model agents) | 93 | 27 / 25 / 20 / 0 / 10 | 82 | CC6/CC7/PI1/C1/P | `agents`, `agent_certification`, `pilot`, `providers` | Generic source snapshots, strict spend reservation, hosted queues, independent red team; AI governance |
| Migration (universal CSV) | 93 | 30 / 25 / 20 / 0 / 10 | 85 | PI1/C1/CC8 | `migrate`, `migrate_ops`; rollback/quarantine/replay | Hosted cutover; authorized Clio export separately blocked; Product |
| Reporting (fixed scoped datasets) | 93 | 30 / 25 / 20 / 0 / 10 | 85 | PI1/C1/CC6 | `gaps`, `commercial`; formula-safe export | Hosted export/schedule sampling; Product/Platform |
| Platform operations | 86 | 30 / 20 / 20 / 0 / 8 | 78 | CC7/A1/CC8 | `ops_readiness`, `serverless`, `bypass`, CI, EV-025 invocation/activation and backup scripts | Recurring staging cron, authenticated hosted durability, collector, PITR/RTO/RPO; Operations |
| Public experience and docs | 100 | 30 / 25 / 20 / 5 / 10 | 90 | CC1/C1/P | `landing`, `docs_center`, protected HTTP checks | Hosted browser; photo rights/notices before public launch; Product/Legal |
| Landing UX transformation | 100 | 30 / 25 / 20 / 5 / 10 | 90 | C1/CC6/A1 | `landing.test.mjs`, unchanged asset hashes, six stages, seven roles, 13 agents | Hosted browser and real-device review; QA |

Names without extensions refer to files in `tests/`. Final executed counts, persona/agent matrices and CI/preview evidence are in `RELEASE_CERTIFICATION.md`; open acceptance remains in `GAP_REGISTER.md`. The scored scope excludes unapproved live providers. AI's three withheld functionality points cover generic source-state snapshots and strict provider spend reservation; current document/deadline proposals cite actual document revisions, while other summaries bind proposal payload/hash and rely on current-state effect checks.

## Critical acceptance and release limits

B07–B10 reproduced a restricted-task visibility defect and late agent publication after governance/lease changes. Fixes and regressions are recorded as S14 onward in `GAP_REGISTER.md`. Full verification must pass before engineering delivery. No composite score waives these gates.

Synthetic engineering is separate from a persistent protected pilot. Production identity, provider contracts, persistent hosting, photo rights, privacy approval, independent testing and legal/financial certification remain separate decisions. No score establishes SOC 2 operating effectiveness.
