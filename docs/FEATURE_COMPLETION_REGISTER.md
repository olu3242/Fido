# Fido feature completion register

**Status:** B07–B10 evidence reconciliation, 2026-12-16. This is not SOC 2 attestation or production certification.
**Baseline:** PR #22 `8541eff6924855dcd5b24389fd93ee7c51751f5d`; PR #20 and PR #21 are preserved unmerged ancestors.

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
| Platform operations | 86 | 30 / 20 / 20 / 0 / 8 | 78 | CC7/A1/CC8 | `ops_readiness`, `serverless`, `bypass`, CI and backup scripts | Persistent staging/cron, collector, PITR/RTO/RPO; Operations |
| Public experience and docs | 100 | 30 / 25 / 20 / 5 / 10 | 90 | CC1/C1/P | `landing`, `docs_center`, protected HTTP checks | Hosted browser; photo rights/notices before public launch; Product/Legal |
| Landing UX transformation | 100 | 30 / 25 / 20 / 5 / 10 | 90 | C1/CC6/A1 | `landing.test.mjs`, unchanged asset hashes, six stages, seven roles, 13 agents | Hosted browser and real-device review; QA |

Names without extensions refer to files in `tests/`. Final executed counts, persona/agent matrices and CI/preview evidence are in `RELEASE_CERTIFICATION.md`; open acceptance remains in `GAP_REGISTER.md`. The scored scope excludes unapproved live providers. AI's three withheld functionality points cover generic source-state snapshots and strict provider spend reservation; current document/deadline proposals cite actual document revisions, while other summaries bind proposal payload/hash and rely on current-state effect checks.

## Critical acceptance and release limits

B07–B10 reproduced a restricted-task visibility defect and late agent publication after governance/lease changes. Fixes and regressions are recorded as S14 onward in `GAP_REGISTER.md`. Full verification must pass before engineering delivery. No composite score waives these gates.

Synthetic engineering is separate from a persistent protected pilot. Production identity, provider contracts, persistent hosting, photo rights, privacy approval, independent testing and legal/financial certification remain separate decisions. No score establishes SOC 2 operating effectiveness.
