# Fido feature completion register

## B23–B24 practice configuration — 2026-12-19

The latest implementation and acceptance matrix is [B23_B24_PRACTICE_E2E_ACCEPTANCE.md](B23_B24_PRACTICE_E2E_ACCEPTANCE.md), delivered in draft PR #32. One tenant-scoped metadata engine extends existing immutable workflow versions with three specialty starters, explicit intake/import selection, typed role-filtered fields and related records, configurable layouts, independent publication, practice-aware search/reports/export and narrower agent policy. Exact implementation source `bb0a05e` and its PR merge pass 503 application tests, 410 PostgreSQL tests and 10 smoke checks, zero failures/skips; all five CI/security jobs and source/merge CodeQL findings checks pass. Three complete specialty lifecycles and desktop/phone submissions are synthetic evidence. Hosted credit remains zero; protected pilot and production remain NO-GO. Earlier sections are historical checkpoints.

## B21–B22 implementation and hosted acceptance — 2026-12-19

The current consolidated matrix is [B21_B22_HOSTED_E2E_ACCEPTANCE.md](B21_B22_HOSTED_E2E_ACCEPTANCE.md). Reproduced MFA, document-publication, model-usage, deadline-completion/concurrency, restore-manifest and AI-off worker/evaluation gaps are corrected; shared-worker readiness states its database-wide scope. Exact implementation source/merge CI passes 470 application tests, 377 PostgreSQL tests and 10 smoke checks, zero failures/skips. Scores remain unchanged. The operator verified the B16 callback/template; the browser now reaches actual Fido sign-in, while authenticated hosted journeys await private operator execution. The B21 idle handler has two actual scheduled successes, plus a separately excluded manual sample; all-agent execution and hosted recovery remain open. Temporary cadence cleanup and source scopes are recorded in the report. Earlier sections are retained historical checkpoints.


## B16–B20 verified continuation — 2026-12-18

The current consolidated acceptance matrix, twelve-path authentication report, eight personas, full lifecycle, thirteen-agent coverage, recovery evidence, delivery provenance and release decisions are in [B16_B20_ACCEPTANCE.md](B16_B20_ACCEPTANCE.md). Earlier sections below are retained historical checkpoints. Current work fixes parallel signup PKCE isolation, bounded provider errors, effect-time agent governance, overlapping daily events and fail-closed recovery. Hosted authenticated paths remain 0/12; protected pilot and production remain NO-GO.


**B14 sign-in continuation (2026-12-17):** browser-bound single-use destinations now survive password/sign-up confirmation, MFA enrollment/challenge/recovery and firm selection. MFA rotates the complete session cookie, and destinations retain canonical tenant/role/resource authorization. [AUTH_CONTINUATION.md](AUTH_CONTINUATION.md) records the audit, twelve-path matrix and hosted-authentication blockers. Final test/CI/source evidence is reported separately; mock-only email and production restrictions remain.

**Status:** B11–B12 conversion and pilot-evidence continuation, 2026-12-16. This is not SOC 2 attestation or production certification.
**Current baseline:** draft PR #23 `47a69f45575a09eed4a82a59e4da0d3a28469570`; PR #20–#23 remain preserved and unmerged. PR #22 `8541eff6924855dcd5b24389fd93ee7c51751f5d` is the earlier B07–B10 integration baseline.

**Harmonized deployment baseline:** PR #23 `46101147fc978f83d3842c78b67b5b41d2128e35` contains the integrated feature/control work and green mandatory CI (289 application tests and 232 PostgreSQL-list tests). The later consolidated mandate's PR #20/#21 references identify inputs, not a request to rebuild or merge them. The current cycle reconciles operational behavior and deploys protected Vercel previews; it does not authorize production or unsupported score increases.

## Transactional email and redirect continuation — 2026-12-17

The `feat/branded-email-redirects` cycle extends the existing email/lead system from `25c2c8a`, with HTML/plain-text/preheader templates A–E, the original PNG/brand, 303 demo Post/Redirect/Get, a standalone generic thank-you and consistent token/error/opt-out pages. Migration 033 extends `platform_messages` for encrypted immutable retry payload, leases, provider identity/receipt and bounded privileged recovery; it does not add a competing queue. Used/superseded verification tokens, cancelled proposals, revoked contact permission and changed review destinations cannot authorize replay. Details and limits are in [TRANSACTIONAL_EMAIL.md](TRANSACTIONAL_EMAIL.md).

Focused local evidence is **9/9 template and 13/13 browser checks**; final delivery/workflow/full-suite/CI counts belong in `RELEASE_CERTIFICATION.md`. Existing scores are unchanged. The confirmed-appointment renderer remains a **mock preview only**, with all non-simulated use refused pending independent calendar evidence. The user explicitly retains mock email with customer origin/domain, sender and reply-to unset. Verified domain/sender, privacy/vendor approvals and any future live activation are external requirements; no actual mail, domain purchase, DNS change or production operation is authorized by this implementation.

## B11–B12 conversion and pilot acceptance

The conversion cycle extends the existing public experience rather than repeating its deeper interactions. `/` now explains the value proposition and links to `/request-demo` and `/tour`. The original page's six-stage lifecycle, seven-role showcase, thirteen-agent explorer, revision simulation, configurator and waitlist remain in `landing/tour.html` with their existing browser coverage.

| Capability | Baseline at PR #23 | Current implementation / executed evidence | Remaining acceptance / proposed owner |
|---|---|---|---|
| Concise public conversion | Long page combined positioning, features and demonstrations | Exact requested hero, three outcomes, security/FAQ, real or explicitly unavailable footer destinations; `public_conversion` six tests and preserved-tour `landing` eighteen tests pass locally | Exact-head protected HTTP/CI in RELEASE_CERTIFICATION; hosted browser and real-device review; QA/Product |
| Role-based demo | Seven-role permission showcase only | Four marketing personas map to Owner/Lawyer/Paralegal/Finance with four progressive steps each; canonical role colors, synthetic previews and Sample Agent Activity disclosures; `request_demo` eight browser checks pass locally | Hosted interaction/session acceptance and approved notice; QA/Privacy |
| Lead conversion / qualification | Existing platform waitlist, verification, consent and staff qualification | `/request-demo` validates categorical fields and consent, normalizes/deduplicates email, preserves optional name, limits requests, records events and reuses the platform-only queue; migration 031 extends existing tables, not tenant permissions; `demo_leads` passes on PGlite and local PostgreSQL | Configured email mode is disclosed; no calendar booking or delivered external email is inferred. Privacy/vendor approval and monitoring remain external; Product/Privacy/Operations |
| Session/document persistence and revocation | Cron-result persistence and local cold-start tests | Extended `serverless` PostgreSQL cold-start test exercises six staff roles, client and platform sessions, encrypted documents, restricted denials, grant revocation and deactivation across replacement instances; focused local PostgreSQL execution passed | This is local database/HTTP evidence, not authenticated hosted certification. Protected-browser restrictions remain in force; Platform/QA |
| Recurring scheduling and recovery | Active daily Preview Schedule and one manual execution | Cadence/overlap/retry outcomes and any temporary Preview verification configuration belong to the current release record | An active schedule or manual execution does not establish recurring cadence, backup/PITR or measured RTO/RPO; Operations |

Original public/landing scores remain **90** and existing stateful scores remain unchanged under the rubric below. The new Request a Demo public experience earns **90**; its stateful lead conversion/qualification path earns **85** because authenticated hosted submission/verification/review is unverified. Local additions and scheduled worker samples do not substitute for authenticated hosted-journey or recovery credit. Exact commits, full-suite counts, screenshots and deployment observations are maintained in `RELEASE_CERTIFICATION.md`; the historical assessment below remains available for comparison.

## Current architecture, target acceptance and remaining delta

This table is the canonical architecture/capability inventory alongside the scored feature rows below. Engine-level code/schema mappings remain in `ENGINE_REGISTER.md`; this does not create a competing register.

| Layer / capabilities | Current state | Target acceptance | Outstanding delta | Proposed owner |
|---|---|---|---|---|
| Public experience and staff HTTP workspaces | TypeScript/Node 22 server-rendered routes; concise home, four-persona demo request and preserved `/tour`; shared lead pipeline, approved docs and eight persona surfaces | Protected Preview serving the exact reviewed commit, correct roles/CSRF and responsive behavior | Authenticated hosted persona journeys and independent accessibility/device review | Product/QA |
| Identity and onboarding | Server sessions, invitations, TOTP/OIDC contracts, deactivation and role/matter checks | Approved hosted staff IdP/MFA and joiner/mover/leaver evidence | Production identity policy, named owners and hosted recertification | IAM/Management |
| Data, matters, tasks, billing and portal | 31 PostgreSQL migrations/RLS; 130 tables (105 tenant/25 global); `fido-staging` has restricted request login; separate `fido` remains ephemeral | Successful and denied tenant-scoped transactions, encrypted documents, sessions and current approvals survive instance replacement | Authorized hosted write/read-back, restart/recovery, key custody and independent review | Engineering/Platform |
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
| Public experience and docs | 100 | 30 / 25 / 20 / 5 / 10 | 90 | CC1/C1/P | `public_conversion`, `request_demo`, `demo_leads`, `docs_center`, protected HTTP checks | Hosted browser; photo rights/notices before public launch; Product/Legal |
| Request a Demo persona experience | New in B11 | 30 / 25 / 20 / 5 / 10 | 90 | CC2/CC6/C1/P | Four perspectives/16 stages, eight browser checks, protected GET/render/route evidence | Hosted interaction/device review and approved public notice; QA/Privacy |
| Demo lead conversion and qualification | New in B11 | 30 / 25 / 20 / 0 / 10 | 85 | CC6/PI1/C1/P | `demo_leads`: consent, mixed-form dedup, configured notifications, redaction and platform-only review; local browser/PG integration | Authenticated hosted submission/verification/qualification and external delivery/retention; Product/Privacy/Operations |
| Landing UX transformation and preserved tour | 100 | 30 / 25 / 20 / 5 / 10 | 90 | C1/CC6/A1 | `landing.test.mjs` on `/tour`, unchanged original asset hashes, six stages, seven roles, 13 agents | Hosted browser and real-device review; QA |

Names without extensions refer to files in `tests/`. Final executed counts, persona/agent matrices and CI/preview evidence are in `RELEASE_CERTIFICATION.md`; open acceptance remains in `GAP_REGISTER.md`. The scored scope excludes unapproved live providers. AI's three withheld functionality points cover generic source-state snapshots and strict provider spend reservation; current document/deadline proposals cite actual document revisions, while other summaries bind proposal payload/hash and rely on current-state effect checks.

## Critical acceptance and release limits

B07–B10 reproduced a restricted-task visibility defect and late agent publication after governance/lease changes. Fixes and regressions are recorded as S14 onward in `GAP_REGISTER.md`. Full verification must pass before engineering delivery. No composite score waives these gates.

Synthetic engineering is separate from a persistent protected pilot. Production identity, provider contracts, persistent hosting, photo rights, privacy approval, independent testing and legal/financial certification remain separate decisions. No score establishes SOC 2 operating effectiveness.
