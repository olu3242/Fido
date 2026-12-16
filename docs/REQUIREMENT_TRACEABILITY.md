# Requirement traceability

Current B11–B12 baseline is draft PR #23 `47a69f45575a09eed4a82a59e4da0d3a28469570`; the conversion extension adds migration 031 without adding tables or replacing the seven-role authorization model. PR #20–#23 are preserved unmerged inputs. Final test counts, delivered source and deployment evidence are in `RELEASE_CERTIFICATION.md`. Counts in dated batch rows below describe their original executions, not the latest suite size.

**Status:**
- **verified:** an executed test proves it.
- **partial:** some criteria are tested.
- **missing:** nothing is built.

Tests: `WS` = `tests/workspaces.test.ts`, `HT` = `tests/http.test.ts`, `TR` = `tests/trust.test.ts`, `LP` = `tests/landing.test.mjs`, `ID` = `tests/identity.test.ts`, `WF` = `tests/workflow.test.ts`, `MG` = `tests/migrate*.test.ts`, `OP` = `tests/ops.test.ts`, `BI` = `tests/billing.test.ts`, `PO` = `tests/portal.test.ts`, `PV` = `tests/portal_v2.test.ts`, `PW` = `tests/portal_wiring.test.ts`, `PD` = `tests/portal_demo.test.ts`, `AG` = `tests/agents.test.ts`, `CM` = `tests/commercial.test.ts`, `RD` = `tests/ops_readiness.test.ts`, `AX` = `tests/app_a11y.test.ts`, `E2E` = `tests/e2e.test.ts`.`MG` = `tests/migrate.test.ts`.

| Req | Acceptance (PRD §5) | Code | Tests | Status |
|---|---|---|---|---|
| R01–R04 | Two firms stay separate across search, downloads, jobs, exports | RLS, separate request login, sessions/TOTP/OIDC, exports, worker scope | WS, HT, ID, CM, AG, BY; `tasks_overview` and `agent_certification` | verified on synthetic local/CI paths; hosted IdP/MFA and privileged access review blocked |
| R05–R09 | Replay creates one inquiry; added party blocks engagement | `workflow/commands.ts` | WF GOLDEN-02, added party; E2E | verified |
| R10–R14 | Old envelope cannot clear opening | approvals by revision; opening command | WS PRD §7; WF GOLDEN-03/09 | verified (mock signing) |
| R15–R17, R40 | Unverified date stays candidate | `deadlines`, verification command | WS; WF; OP deadline flow | verified |
| R18–R20 | Two-client isolation; revoked grant denies | `009_portal.sql`, `024_portal_trust.sql`, `027_portal_v2.sql`, `src/portal` | PO GOLDEN-11, PV (5) | verified |
| R22–R24, R41 | Payment matched to account, amount, currency, invoice | `008_billing.sql`, `src/billing` | BI GOLDEN-10/12, webhook safety; E2E | verified (mock provider) |
| R25–R26 | Operating and trust balances never mixed | Trust ledger/snapshots, statement/feed imports, independent authority controls | TR, `trust_statements`, `trust_feeds`, `trust_cutover_e2e` | verified on synthetic files/funds; live bank export/provider and legal/accounting certification blocked |
| R31–R39 | Dry-run import reconciles counts | `src/migrate` | MG (10) | verified (universal CSV); Clio blocked |
| R48 | Candidate cites page; inaccessible source yields nothing | agent proposals | AG deadline agent, restricted | verified |
| R49 | Approve rev 1, replace evidence, old approval rejected, rev 2 approved, one effect | approvals by revision | WS; WF; TR; AG | verified |
| R50 | Unauthorized user cannot see or act | review queue | AG HTTP queue; HT | verified |
| R51 | Duplicate or timeout causes no duplicate effect; firm pause | outbox worker, leases | AG GOLDEN-13, pause; TR | verified |
| R52 | Intake→closure with approved synthetic provider evidence | all | E2E (both engines) | verified (mock providers) |
| R53 | Unauthorized external effect blocks release | release gate | AG registry gate, forbidden kinds | verified (mock model) |

### Post-V0.1 additions

| Req | Acceptance | Code | Tests | Status |
|---|---|---|---|---|
| TO-01 | Task overview visible only to owner, manager and lawyer | `src/workspaces/tasks.ts`, `src/http/routes.ts` | `tests/tasks_overview.test.ts` role tests | verified in PGlite/PostgreSQL 16 |
| TO-02 | Restricted matters hidden and counted; other firms never shown | RLS session in `taskOverview`, fixed scope queries | `tests/tasks_overview.test.ts` | verified in PGlite/PostgreSQL 16 |
| TO-03 | Due buckets, unassigned work, rolling 7-day completed KPI, 14-day completion chart and 30-day on-time rate are date-correct | `src/workspaces/tasks.ts`, `src/http/views_tasks.ts` | `tests/tasks_overview.test.ts` | verified in PGlite/PostgreSQL 16 |
| TO-04 | Table filters validate against closed sets and do not alter KPI scope | `src/workspaces/tasks.ts` | `tests/tasks_overview.test.ts` | verified in PGlite/PostgreSQL 16 |
| TO-05 | Desktop/phone layout and keyboard navigation remain usable | `src/http/views_tasks.ts`, `app/app.css` | `tests/tasks_overview.test.ts` | verified in Playwright |
| SOC2-01..10 | Draft controls, evidence and remediation are documented with external blockers | `docs/SOC2_*`, integrated in PR #23; initial draft in PR #21 | `docs` checks and register review | partial; no attestation |

| BR | Metric | Evidence | Status |
|---|---|---|---|
| BR1 | No matter without owner and next action | WS "BR1…" | verified (seed) |
| BR2 | Block approvals on stale evidence | WS PRD §7; TR stale hash | verified (state + trust) |
| BR3 | Faster reviewer source lookup | — | missing (needs a pilot measurement) |
| BR4 | One flat-fee engagement end to end | BI flat-fee versions; E2E hourly | verified (synthetic) |
| BR5 | AI assistive, firm-controlled; pause works | AG pause, revocation, proposals only | verified (mock model) |
| BR6 | Cross-firm and restricted leakage = 0 | WS, HT, TR confidentiality | verified (synthetic) |

## CLAUDE.md required tests
| Test | Status |
|---|---|
| Owner/manager/lawyer handoffs | verified (WF GOLDEN-02, E2E) |
| Role-combination independence | verified (WS) |
| Restricted matter | verified (WS, HT, TR) |
| Cross-firm | verified (WS, HT, TR) |
| Grant revocation | verified (WS, HT) |
| Evidence-revision invalidation | verified as state (WS); trust hash (TR) |
| Candidate deadline | verified (WS) |
| Duplicate request = one matter | verified (WF, E2E) |
| Idempotent jobs | verified (TR, AG GOLDEN-13, BI GOLDEN-10) |
| Stale action after revocation | verified (HT sessions; TR approver revoked) |
| Simulated payment verification | verified (BI, E2E; mock never "verified") |
| Closeout blockers | verified (WF GOLDEN-15, BI disputes, E2E) |
| Responsive nav, carousel, keyboard | verified (LP; AX app + portal) |

## Directive requirements (G, WL, MIG)

G01–G40 and GOLDEN-01–15 statuses are in GAP_REGISTER.md with their tests.

| Req | Code | Tests | Status |
|---|---|---|---|
| WL: persistent waitlist, validation, generic answers, hashed single-use expiring tokens, consent records, opt-out, retention purge, rate limits, bot checks | `003_identity_access.sql`, `src/platform/waitlist.ts`, landing `#pilot` form | ID waitlist tests 1–4, LP test 12 | verified (mock email) |
| WL: platform pipeline, notes, transitions, pilot invitation → onboarding → activated | `src/platform/waitlist.ts`, `views_admin.ts` | ID GOLDEN-01, platform RLS | verified |
| WL: live marketing email | — | — | blocked: no email provider or consent flow for marketing; disabled |
| MIG: staging as untrusted data, profiles (universal, Clio assumed) | `src/migrate/csv.ts`, `profiles.ts` | MG parsing, access | verified; Clio columns unverified |
| MIG: dry run without mutation; error report | `src/migrate/service.ts` | MG flow, validation | verified |
| MIG: owner approval of the exact plan; re-check at import | `006_migration.sql` guard, service | MG validation (stale, tamper, self-approval) | verified |
| MIG: idempotent import by source ID; reconciliation; cutover | service, `migration_links` | MG flow (re-run project creates nothing) | verified |
| MIG: rollback until cutover, refused after activity | `migration_rollback()` | MG rollback | verified |
| MIG: trust balances reported, never posted; authority unchanged | service | MG flow (no trust rows) | verified |
| MIG: other sources (MyCase, PracticePanther, Smokeball, Filevine, LEAP, CosmoLex, Rocket Matter, QuickBooks) | — | MG "Unsupported source" | blocked: export formats unverified; labeled planned |
| B02 lifecycle commands, CSRF, idempotency over HTTP | `src/workflow/commands.ts`, `src/http/routes.ts` | WF (14) | verified |
| B03 trust workspace, reopening, export | `005_trust_ops.sql`, `src/trust/ledger.ts`, `views_trust.ts` | TR 13–15, WF HTTP trust | verified (synthetic) |
| B04 matter operations | `007_matter_ops.sql`, `src/workflow` | OP (6) | verified (synthetic) |
| B05 portal | `009_portal.sql`, `src/portal` | PO (4), AX portal | verified (synthetic) |
| Portal v2 (shell, action centre, client files, read state, firm page) | `027_portal_v2.sql`, `src/portal`, `docs/PORTAL_DESIGN.md` | PV (5) | verified (synthetic) |
| Portal wired into Fido: team notifications, inbox, workspace cards and matter blocker, closeout, `client_waiting` escalation, compliance read, invoice email truth | `028_portal_wiring.sql`, `src/workspaces/read.ts`, `src/workflow/commands.ts`, `src/billing/billing.ts`, `src/agents/runtime.ts`, `docs/PORTAL_DESIGN.md` §7 | PW (5), PL | verified (synthetic) |
| Demo: open the portal as a client (sample firms only; refused in production, for non-demo sessions, off the wall, without an active grant) | `src/portal/portal.ts` `demoOpenAsClient`, `src/http/routes.ts`, `views_portal.ts` | PD (2) | verified (synthetic) |
| B06 billing/payments | `008_billing.sql`, `src/billing` | BI (8), E2E | verified (mock provider) |
| B07 agents | `010_agents.sql`, `src/agents` | AG (8) | verified (mock model) |
| B08 commercial | `011_commercial.sql`, `src/commercial` | CM (5) | verified (synthetic) |
| B09 migration ops | `012_migration_ops.sql`, `src/migrate/service.ts` | MG ops (4) | verified (universal CSV) |
| B10 operations | `013_ops.sql`, `src/ops/health.ts`, `scripts/` | RD (7), AX (4) | verified locally; hosting blocked |
| WL launch: registration, verification, dedup, rate limits, consent, opt-out, qualification, pilot invitation, conversion analytics | `src/platform/waitlist.ts` | ID waitlist (5), LP waitlist browser | verified (mock email); privacy policy and live email blocked |

## B11–B18 additions (2026-12-10)
Tests: `TP` = `templates.test.ts`, `GP` = `gaps.test.ts`, `PV` = `providers.test.ts`, `SC` = `security.test.ts`, `WO` = `waitlist_ops.test.ts`, `PL` = `pilot.test.ts`.

| Req | Code | Tests | Status |
|---|---|---|---|
| B11 G28 versioned workflow templates, admin UI | `014_workflow_templates.sql`, `src/workflow/templates.ts` | TP (7) | verified (synthetic) |
| B12 G04/G19/G20/G21/G26/G29/G39 | `015_gap_closure.sql`, `src/workflow/public_intake.ts`, `src/ops/{escalations,reports}.ts`, `routes_gaps.ts` | GP (7) | verified (synthetic) |
| B13 providers: signed webhooks with rotation/replay window, bounded retries + idempotency keys, reconcile uncertain creates, approval gate, health probes, Anthropic adapter | `016_providers.sql`, `src/providers/*`, `src/agents/anthropic.ts` | PV (8) | verified against stubbed HTTP; no live call made |
| B14 container, worker process, drain, readiness | `Dockerfile`, `src/worker.ts`, `src/main.ts` | local tests; mandatory Trivy/runtime/asset checks in CI | verified in local/CI scope; persistent hosted worker/cron blocked |
| B15 authorization crawl (10 personas), IDOR, CSRF sweep, hostile input, concurrent intake; load targets | `src/http/server.ts` | SC (5), `scripts/load.ts` | verified (synthetic); not an independent pentest |
| B17 WL: demo scheduling, migration interest (categorical only), explainable qualification, conversion analytics | `017_waitlist_ops.sql`, `src/platform/waitlist.ts` | WO (5) | verified (mock email); public release blocked (WAITLIST_RELEASE.md) |
| B18 pilot: inquiry → retention on a published workflow, all 13 agents on real events, crash recovery | `018_trust_acceptance.sql`, `019_portal_agent_read.sql` | PL (1), AG | verified (synthetic, mock providers) |

**Numbered definitions reconciled:** E01–E21 are in `ENGINE_REGISTER.md`, WL01–WL20 in `WAITLIST_REQUIREMENTS.md`, and MIG01–MIG25 in `MIGRATION_REQUIREMENTS.md`. Those registers identify implemented, partial and externally blocked acceptance; the former missing-definition note was stale. An implemented universal CSV flow does not establish Clio/API parity.

## V01–V09 additions (2026-12-10, Vercel)
| Requirement | Code | Tests / evidence | Status |
|---|---|---|---|
| Vercel function and static output | `src/vercel.ts`, `scripts/vercel_build.mjs`, `vercel.json` | `scripts/vercel_smoke.mjs`; Vercel build `dpl_3Xtj3mdpteLrPrFB5BPyiEieNTtu` | verified (build on Vercel) |
| No local files or long-running processes | `src/storage/blob.ts` (`pgEncryptedStore`), `src/agents/runtime.ts` (`drain`), 020 | SV `serverless` | verified (local + PG16) |
| Authenticated scheduled drain with leases and idempotency | `src/http/server.ts` `/cron/tick`, `src/ops/scheduler.ts` | SV authentication/drain tests; runtime-specific readiness tests | Verified locally; staging secret is configured. Native Preview Schedule activation, invocation and recurring-cadence evidence remain separate acceptance |
| Environment isolation | `src/ops/health.ts` `deploymentGuard` | SV guard test; hosted 503 | verified (hosted) |
| Concurrent migrations | `src/db/client.ts` `migrateNow` (advisory lock) | SV concurrent migrate | verified |
| Split app login role | `src/db/client.ts` `openPg(url, appUrl)` | BY-05 | verified (PG16) |
| DB/service bypass attempts | — | `bypass` 5 | verified |
| DocuSign JWT, trace context | `src/providers/adapters.ts`, `src/core/trace.ts` | `providers` | verified (mock transport) |
| CI scanning | `.github/workflows/ci.yml` | CI run 48673148937 @ 16c0932: all jobs green | verified |
| E01–E21, MIG01–25, WL01–20 definitions | — | ENGINE_REGISTER.md, MIGRATION_REQUIREMENTS.md, WAITLIST_REQUIREMENTS.md | written |

## B07–B10 consolidated acceptance (2026-12-16)

| Requirement | Implementation | Test / evidence | Completion register scope | SOC 2 | Blocker / proposed owner |
|---|---|---|---|---|---|
| SB-01 Preserve PR baseline and security gates | Integration branch from PR #22 `8541eff`; no cherry-picks/history rewrite; mandatory scans unchanged | Baseline CI runs `49904530355`, `49904515287`; final PR/CI in RELEASE_CERTIFICATION | All features | CC8 | Main branch protection/review policy; Engineering lead |
| SB-02 Preserve assets; complete native landing interactions | `landing/index.html`: six snap stages/substeps, seven roles, revision reapproval, 13-agent explorer, 220ms/reduced motion | `landing.test.mjs`, unchanged tracked asset hashes and local screenshots | Landing UX | CC2/C1/A1 | Hosted browser/real-device review; QA |
| SB-03 Eight persona success and denial | Server roles, RLS/walls, portal grants, counts-only platform access | `security`, `workspaces`, `identity`, `portal*`, `commercial`, `ops_readiness`; persona matrix in RELEASE_CERTIFICATION | Workspace/platform/portal rows | CC6/C1/PI1/P | Persistent hosted sessions; Platform/QA |
| SB-04 Task calculations and synchronization | Migration 030; task validation/next-action repair; visible completion metrics | `tasks_overview`: restricted rows, grants, invalid input, corrected retry, replay, finance and workspace synchronization | Task Overview | CC6/PI1 | Persistent hosted journey; QA |
| SB-05 Circular workflow and 13 agents | Existing published synthetic pilot plus hardened runtime | `pilot`, `e2e`, `agents`, `agent_certification`; per-agent matrix in RELEASE_CERTIFICATION | AI/lifecycle | CC6/CC7/PI1 | Generic informational source snapshots and live red team; AI governance |
| SB-06 Pause/revoke/restrict/lease/cost at execution | Current controls, locked publication, fenced finish, late usage and exact eval keys | Six new `agent_certification` tests on both engines | AI workforce | CC6/CC7/PI1 | Strict cost reservation/provider invoice reconciliation; AI governance/Finance |
| SB-07 Persistent staging and DR | Existing serverless/storage/backup/recovery paths; Windows build/smoke correction; separate PostgreSQL staging/restricted runtime role available | `serverless`, `ops_readiness`, `scripts/vercel_smoke.mjs`; Vercel metadata/HTTP evidence | Platform operations | A1/CC7 | Staging worker has no heartbeat; authenticated durability/cron/PITR/collector and measured recovery remain unverified; Operations |
| SB-08 Policies and source evidence | Canonical SOC2 control/policy/evidence/remediation drafts; `scripts/ci_evidence.mjs` | Docs validation, register review, 30-day source-provenance artifact linked to CI run | Documentation/operations | CC1–CC9/A1/PI1/C1/P1–P8 | Human approvals, operating period, assessor/CPA; Management/GRC |

## B11–B12 conversion and pilot-evidence continuation

| Requirement | Implementation | Executed local evidence | Residual / proposed owner |
|---|---|---|---|
| B11-01 Preserve original tour and brand | `landing/tour.html` preserves PR #23 page content; `/` exposes concise copy and direct conversion/tour routes; original 89 assets untouched | `landing` 18 browser checks; `public_conversion` six checks; local 390/768/1360 screenshots, zero overflow/broken images | Hosted browser/device review and rights/notices; Product/QA/Legal |
| B11-02 Four personas and four workflow stages | `views_demo.ts`, `request-demo.css/js`: Managing Partner→Owner, Associate→Lawyer, Paralegal→Paralegal, Finance & Admin→Finance; actual role-color tokens and synthetic screenshots | `request_demo` eight browser checks, keyboard/reduced motion/viewport/brand checks | Marketing personas do not confer application roles or permissions; hosted interaction acceptance; QA |
| B11-03 Validated, deduplicated lead submission | `/request-demo` same-origin/form-token/honeypot/rate limits; categorical validation, explicit privacy/contact consent; migration 031 advisory lock and bounded platform write function | `demo_leads` PGlite/PostgreSQL validation, duplicate/race, consent-withdrawal and request-limit paths | Live email and privacy/vendor approvals remain separate; Engineering/Privacy |
| B11-04 Qualification, event trail and notifications | Existing platform-only lead queue/detail, `waitlist_events`, `consent_events` and provider-backed `platform_messages`; staff advisory qualification and notification configuration | `demo_leads` role isolation, review notification and mock-provider outcomes; existing `waitlist_ops` qualification lifecycle | No public automatic qualification or calendar confirmation; no unobserved external-delivery claim; Operations |
| B11-05 Honest agent and availability disclosures | Sample Agent Activity · Demo; human approval labels; explicit pilot, synthetic-provider and unavailable legal destinations | `public_conversion`, `request_demo`, retained tour claim checks | Independent assurance, general availability and production remain gated; Product/Legal |
| B12-01 Eight-persona session/document replacement | Extended `serverless` PostgreSQL cold-start scenario retains six staff, client and platform sessions, encrypted documents and cron outcomes across instances; restricted denial, grant revocation and deactivation remain enforced | Focused local PostgreSQL scenario passed; exact-head CI in RELEASE_CERTIFICATION | Local HTTP/database evidence is not authenticated hosted acceptance; Platform/QA |
| B12-02 Recurrence, overlap, retry and recovery | Existing leases/idempotency and persisted worker outcomes; target-specific Preview schedule verification | Local/CI `serverless`, `agents`, `agent_certification`; actual platform execution/recurrence observations only in RELEASE_CERTIFICATION | Do not infer cadence from active configuration or a manual invocation; backup/PITR and RTO/RPO require approved infrastructure; Operations |
| B12-03 Production gates and SOC 2 controls | `FIDO_E_RELEASE_GATE`, RLS, evidence-bound human approvals and draft control registers retained | `vercel_startup`, `bypass`, `security`, `soc2_readiness`, plus new lead-access/consent checks | Human policy approval, operational observation and independent CPA examination; Management/GRC |

Percentages and before/after arithmetic are maintained only in `FEATURE_COMPLETION_REGISTER.md`. Synthetic tests do not certify a persistent hosted pilot, live providers or SOC 2 operating effectiveness.
