# Gap register

## B23–B24 practice configuration — 2026-12-19

The latest gap matrix, three-specialty lifecycle evidence, eight-persona permissions, migration/recovery boundaries and delivery gates are in [B23_B24_PRACTICE_E2E_ACCEPTANCE.md](B23_B24_PRACTICE_E2E_ACCEPTANCE.md). The implicit first-practice selection is replaced by explicit immutable configuration binding; secure typed extensions reuse the existing lifecycle, approval and job engines. Implementation `bb0a05e` and its merge ref pass complete 503/410/10 application/PostgreSQL/smoke checks and all five CI/security jobs, with zero source/merge CodeQL findings. Synthetic execution never substitutes for authenticated hosted acceptance. External P0/P1 exits remain tracked; protected pilot and production remain NO-GO. Earlier sections are historical checkpoints.

## B21–B22 implementation and hosted acceptance — 2026-12-19

The current consolidated matrix is [B21_B22_HOSTED_E2E_ACCEPTANCE.md](B21_B22_HOSTED_E2E_ACCEPTANCE.md). Reproduced MFA, document-publication, model-usage, deadline-completion/concurrency, restore-manifest and AI-off worker/evaluation gaps are corrected; shared-worker readiness states its database-wide scope. Exact implementation source/merge CI passes 470 application tests, 377 PostgreSQL tests and 10 smoke checks, zero failures/skips. Scores remain unchanged. The operator verified the B16 callback/template; the browser now reaches actual Fido sign-in, while authenticated hosted journeys await private operator execution. The B21 idle handler has two actual scheduled successes, plus a separately excluded manual sample; all-agent execution and hosted recovery remain open. Temporary cadence cleanup and source scopes are recorded in the report. Earlier sections are retained historical checkpoints.


## B16–B20 control closure — 2026-12-18

[B16_B20_ACCEPTANCE.md](B16_B20_ACCEPTANCE.md) records the current executed evidence and remaining owners. P1 implementation corrections cover independent signup cookies, bounded provider failures, explicit staging branch configuration, agent release/permission/source revalidation, daily-event overlap and isolated restore targets. Hosted authentication, all eight personas and the full hosted lifecycle remain BLOCKED by unavailable browser/admin capability and approved fixture execution. The operator agreed to sign in; no operator refusal is inferred. Resend stays mock-only; hosted recurring cadence/PITR/RTO/RPO, branch enforcement, policy/vendor/privacy approval and independent review remain open. Feature scores are unchanged under the canonical rubric.


As of 2026-12-10, branch `claude/optimistic-meitner-9s7eae`.

Updated 2026-12-16 for PR #20 Task Overview and PR #21 preliminary SOC 2 readiness. PR #20 and PR #21 remain separate drafts; neither merge nor production activation is implied.

**Status vocabulary**
- **verified:** an executed test proves it.
- **schema-only:** tables and RLS exist and tests cover access, but there is no workflow.
- **simulated:** a mock or fixture labeled as such.
- **partial:** some acceptance criteria are tested and others are missing.
- **missing:** nothing is built.
- **blocked:** needs an external decision or credential.
- **out of scope:** excluded by PRD §4 / BRD §5.

No row is "done" for production. Statuses below come from executed tests on synthetic data (PGlite and PostgreSQL 16). Release status: **NO-GO** (see RELEASE_CERTIFICATION.md).

| Gap | Capability | Status | Evidence (tests) / what is missing |
|---|---|---|---|
| C01 | Intake and scheduling | verified (synthetic) · calendar blocked | Staff inquiry, dedup, routing, intake agent, public intake link (`workflow`, `agents`, `gaps`, `pilot`). Live calendar sync blocked (no provider). |
| C02 | Conflict checks | verified (synthetic) | `workflow`. Missing: fuzzy/entity matching. |
| C03 | Engagement and e-signature | partial · blocked | Revisions, mock envelopes, portal signing of the exact revision (`workflow`, `portal`); DocuSign adapter with signed Connect webhooks and reconcile-by-ID (`providers`). Blocked: DocuSign account/JWT consent not provided; live signing not approved. |
| C04 | Matter management and calendars | verified (synthetic) | Stage guard, tasks with dependencies/recurrence, deadline verification, reminders, ICS (`workflow`, `ops`). |
| C05 | Documents, templates and legal work | verified (synthetic) | Upload, versions, encryption, search, holds, template merge (`ops`), versioned clause assembly with provenance (`gaps`). |
| C06 | Client portal and communications | verified (synthetic) | GOLDEN-11 (`portal`). Email delivery mock. |
| C07 | Billing and payments | verified (synthetic) · payments simulated | GOLDEN-10/12 (`billing`, `e2e`, `pilot`). Client payments: LawPay contract unverified, stays mock. SaaS billing: Stripe adapter sandbox-ready (`providers`), not approved. |
| C08 | Trust and accounting | verified (synthetic funds) | `trust`, `e2e`. Live funds disabled pending certification. |
| C09 | AI practice management | verified (mock model) | 13 agents, proposals only (`agents`); all 13 on one pilot matter's real events (`pilot`); Anthropic adapter with fallbacks and refusal handling (`providers`). Live model not approved. |
| C10 | Legal research | out of scope | PRD §4 |
| C11 | Agent governance and audit | verified | Review queue, invalidation, pause, revocation, release gate, append-only audit (`agents`, `workspaces`). |
| C12 | Migration, integrations, reporting, operations | partial · blocked | Migration ops, firm export, backup/restore, probes, a11y, report builder, alerts, container + worker (`migrate*`, `commercial`, `ops_readiness`, `app_a11y`, `gaps`). Blocked: Clio export, provider credentials, hosting approval. |

## R48–R53
| Req | Status | Note |
|---|---|---|
| R48 Evidence-linked proposals | verified | Agent proposals cite the exact source revision; inaccessible sources yield nothing (`agents`). |
| R49 Version-bound approval | verified | Engagement, opening, invoices, trust, migration plans, agent proposals re-checked at effect time. |
| R50 Reviewer queues | verified | Act on the queue through CSRF + idempotency; unauthorized users see nothing (`agents`). |
| R51 Controlled execution | verified | Outbox worker, leases, retries, dead letters, firm pause (`agents`). |
| R52 Migration and parity gates | partial · blocked | Universal CSV parity, quarantine, cutover gate verified; Clio parity blocked (no export). Intake→closure parity: `e2e`. |
| R53 Agent evaluation | verified (mock model) | 18 eval cases gate release; a failing agent is not dispatched (`agents`). |

## Asset gaps
| Item | Status | Detail |
|---|---|---|
| Photographs | blocked | 6 of 12 briefed photographs are not supplied (interior, courthouse, paralegal team, leadership, legal technology, document management). Prompts are in `assets/fido/assets.json`. |
| Usage rights | blocked | Not verified for the 6 supplied photographs. Required before public launch. |
| Master resolution | open | Masters are 1.1–1.7k px wide; the brief asks for ≥2400 px. |
| Vector logo | open | No vector master of the logo exists. |


## Directive gap register G01–G40

Status from executed tests only (PGlite + PostgreSQL 16, synthetic data, mock providers). "verified" never means production-ready. "blocked" names the decision it waits on.

| Gap | Capability | Status | Evidence / what is missing |
|---|---|---|---|
| G01 | Production authentication and MFA | partial · blocked | Sessions, TOTP MFA, recovery codes, OIDC adapter vs a local issuer (`identity`); Auth0 preset checked by preflight (`providers`). Blocked: Auth0 tenant and MFA policy not provided. |
| G02 | Firm onboarding and configuration | verified (staging) | GOLDEN-01 (`identity`). Production onboarding disabled in the database. |
| G03 | Staff invitations and roles | verified | `identity` invitations/deactivation; seat limits enforced in the database (`commercial`). |
| G04 | Client intake automation | verified (synthetic) | Staff inquiry + dedup (`workflow`), intake agent (`agents`), public intake: off by default, private link, generic answers, dedup, staff acceptance creates one inquiry (`gaps`); concurrent submissions dedup (`security`). |
| G05 | Conflict detection and clearance | verified (synthetic) | `workflow` conflict tests; conflict agent summarizes (`agents`). |
| G06 | Engagement and e-signature | partial · blocked | Revisions and mock envelopes; opening refuses mock evidence outside demo firms. DocuSign adapter with the JWT grant (RS256 assertion, token cache, consent_required handling, preflight), tested against a verified signature (`providers`). Blocked: DocuSign developer account, integration key, RSA key pair and user consent; not approved. |
| G07 | Matter lifecycle | verified (synthetic) | GOLDEN-02/03/09/15 (`workflow`), full lifecycle (`e2e`). |
| G08 | Documents and versioning | verified (synthetic) | Multipart upload, content-type check, encryption, versions, wall-aware search, holds (`ops`). |
| G09 | Deadlines and calendar | verified (ICS) · provider blocked | Source-linked candidate → lawyer verification → reminders once → ICS feed (`ops`). Live calendar sync not built (no provider). |
| G10 | Client portal and communication | verified (synthetic) | GOLDEN-11 (`portal`), a11y (`app_a11y`). Client trust statement under the explicit `trust` scope (migration 024, `portal_trust`): posted entries of that matter's native client ledger with running balance and funds still clearing; no proposals, staff names, other matters or firm totals; revocation immediate. Portal v2 (migration 027, `portal_v2`, design and mapping in `docs/PORTAL_DESIGN.md`): portal shell with firm name and navigation, cross-matter "needs your attention", progress stepper, client files held for team review (accept through the normal upload path or return with a reason), read state, appointment withdrawal, account page, firm-wide `/app/portal` with owner-only disable/re-enable that respects matter walls. Wiring into Fido (migration 028, `portal_wiring`, integration map in `docs/PORTAL_DESIGN.md` §7): client messages, files and appointment requests notify the matter team in-app (walls respected, no client content), surface as a matter blocker and in lawyer, paralegal, manager and owner workspaces, block closeout (also in the compliance agent's read), and can escalate through a `client_waiting` firm policy; staff inbox at `/app/notifications`; the invoice email points to the portal only when the client can see invoices there. Demo-only "Open as client" for sample firms (`portal_demo`; refused in production, outside demo sessions and off the matter wall; recorded per person). Email delivery is mock; staff notifications are in-app only. |
| G11 | Time and expense | verified (synthetic) | Rate history snapshot, team-only entry (`billing`). |
| G12 | Billing and invoicing | verified (synthetic) | GOLDEN-12, versioned approval, credits (`billing`, `e2e`). |
| G13 | Payments and refunds | simulated · blocked | Signed webhooks, finance verification, refunds, disputes, payouts in mock mode (`billing`, `e2e`, `pilot`). Blocked: LawPay contract unverified (no adapter written against guessed endpoints); mock is never "paid". |
| G14 | Native trust accounting | verified (synthetic funds) | `trust` incl. GOLDEN-05/06; live funds disabled by constraint. Opening balances for firms moving from another system (migration 025, `trust_opening`, `trust_cutover_e2e`): one per client ledger, cited source, always an independent approver, no agents, dated on or before the account's first activity and before any closed period; reconciliation treats them as already in the bank; migration prefills proposals only. |
| G15 | Three-way reconciliation | verified (synthetic) | `trust`, `trust_statements`, `trust_e2e`, `e2e`. Bank statements import as CSV (signed Amount or Debit/Credit, optional Reference and Balance; exact cents; whole file refused on any bad row; closing balance checked against the file; identical re-import = one statement). Reconciliation page, exception resolution and matter ledger with reversal run over HTTP. OFX/QFX bank statements (1.x SGML and 2.x XML, one account per file, ledger balance cross-checked, currency checked) import the same way. Collected-funds rule (migration 023): a deposit carries a clear date (policy hold 0–30 days, owner-set); outflows from uncleared funds are refused by the database; funds clear by date or when a reconciliation matches the deposit; a bounced deposit is reversed. BAI2 (multi-day prior-day files; lines dated by their group or value date; account, group and file control totals and record counts checked; closing ledger 015) imports the same way (`trust_statements`, `trust_cutover_e2e`). Bank feed (migration 026, `trust_feeds`): owner connects, approvers sync; pages applied all-or-nothing, bounded retries, one record per idempotency key, provider data validated; lines are evidence only (post nothing, never clear held funds, never replace a statement) with a "likely recorded" hint that keeps restricted matters closed. Tested on synthetic files only, not on a real bank's export. Blocked: live bank-feed provider not selected (mock mode only; `FIDO_BANK_FEED_MODE=live` refused by preflight). |
| G16 | Persistent agent runtime | verified (mock model) | 13 agents, leased jobs, GOLDEN-13 (`agents`); separate worker process with drain on SIGTERM (B14, PG16 two-process run); crash after persist recovered without duplicates (`pilot`). Live model not approved. |
| G17 | Workflow orchestration | verified | Outbox, leases, bounded retries, dead letters, requeue (`agents`). |
| G18 | Agent governance | verified | Version-bound review, invalidation, firm pause, revocation, 18-case release gate (`agents`). |
| G19 | Notifications and escalations | verified (synthetic) · live email blocked | In-app notifications, reminders (`ops`, `billing`), escalation policies that respect matter walls (`gaps`); Resend adapter (`providers`). Blocked: sending domain not provided. |
| G20 | Financial and operational reporting | verified (synthetic) | Trust report, aging, workload, usage (`trust`, `billing`, `commercial`); report builder with fixed datasets, RLS rows, formula-safe audited CSV (`gaps`). |
| G21 | Document templates and automation | verified (synthetic) | Template merge (`ops`); versioned clause assembly with conditions and provenance (`gaps`). |
| G22 | Accounting and calendar integrations | partial · blocked | ICS export only. Accounting/email/calendar/signing connectors blocked: providers and export formats unverified. |
| G23 | Migration and Clio importer | partial · blocked | Universal CSV: dry run, approval, dedup, quarantine, incremental sync, reversible updates (`migrate`, `migrate_ops`). Blocked: Clio and other source formats unverified; GOLDEN-14 needs an authorized export. |
| G24 | Legal research | out of scope | PRD §4 |
| G25 | Production resilience and certification | partial · blocked | Protected previews and mandatory CI baseline verified at PR #22 `8541eff`; B07–B10 adds Windows build/smoke corrections and source-provenance artifacts. Project `fido` lacks database/app-login/cron keys and uses ephemeral PGlite. Separate `fido-staging` has working PostgreSQL, restricted request role and 30 migrations at implementation `8c9f935`; readiness is 503 solely for no worker heartbeat. Hosted authenticated journeys, durability/restart/cron/monitoring/recovery remain unverified. Main is unprotected with no rulesets; owner must approve enforcement. NO-GO for production. |
| G26 | Multi-office | verified (synthetic) | Offices with one primary; opt-in office-scoped access that never widens the restricted wall (`gaps`). |
| G27 | Practice areas | verified | GOLDEN-01 gate |
| G28 | Custom matter workflow templates | verified (synthetic) | Versioned per-practice-area workflows: strict validation, separate publisher, immutable versions, stage application, billing/approval rules, permitted agents, admin UI (`templates`); pilot runs on a published workflow (`pilot`). |
| G29 | Firm approval policies | verified (synthetic) | Versioned policy editor, owner-only; workflow versions override (`gaps`); agent-proposal acceptor cannot approve the same trust transaction (`agents`, `pilot`, migration 018). |
| G30 | Subscriptions and entitlements | verified (synthetic) | Plans, seats, trials, entitlements gate portal/agents/migration (`commercial`). Prices unset; no SaaS payment provider. |
| G31 | Platform administration | verified | Tenant metadata only, lifecycle, ops page; no content access (`commercial`, `ops_readiness`). |
| G32 | Retention and legal holds | verified | Hold blocks purge; retention date enforced (`ops`); waitlist anonymization (`identity`). |
| G33 | Backup and disaster recovery | partial · blocked | Backup → restore → verify on PG16 with documents inside the database (`ops_readiness`, `serverless`). Blocked: provider PITR/off-site copy and hosted RTO/RPO need approved infrastructure. Baseline container runtime reports PostgreSQL 15 clients: PG16 backups require a compatible 16+ operations client or a separately reviewed image update; Linux CI host recovery tests do not certify the container's backup-client compatibility. Operations/Engineering own runner/client selection. |
| G34 | AI usage and cost | partial (mock pricing) | Per-run monthly budget checks and usage events (`agents`, `commercial`); `agent_certification` verifies usage is recorded even when the provider finishes after timeout. Strict per-call spend reservation, invoice reconciliation and live pricing accuracy are not established; AI governance/Finance own those acceptance items. |
| G35 | Integration health | partial · blocked | Provider modes on `/readyz`; live probes that report ok/failing without secrets; mock reported as not probed (`providers`). Blocked: no credentials to run a live probe. |
| G36 | Jurisdiction policies | partial · blocked | Policy keys; Texas rules need legal review. |
| G37 | Consent | verified | Waitlist consent events; portal consent and withdrawal (`portal`). |
| G38 | Data portability and offboarding | verified (synthetic) | Firm export with digests; offboarding requires export (`commercial`). |
| G39 | Observability | verified · collector blocked | Metrics shared in PostgreSQL, readiness, security events (`ops_readiness`, `serverless`); alerts (`gaps`). W3C trace context: incoming `traceparent` honoured, returned on responses, carried in error logs and `worker_runs`, and sent on every provider request (`providers` trace test). Blocked: no trace collector or exporter chosen (provider decision). |
| G40 | Public lead capture | verified (synthetic) · release blocked | Waitlist, verification, consent, dedup, rate limits (`identity`, `landing`); demo scheduling, migration interest, qualification, conversion (`waitlist_ops`). Blocked for public release: privacy policy, contact/terms, photo rights, sending domain (WAITLIST_RELEASE.md). |

**Requirement-level completion (G01–G40, excluding out-of-scope G24; 39 rows), recomputed 2026-12-10 after V01–V05:** verified 30 (77%), partial 9 (23%, all blocked on an external decision: G01, G06, G13, G22, G23, G25, G33, G35, G36), missing 0. G39 moved to verified (trace propagation); its collector is a provider decision. Verified means synthetic data and mock providers; it is not production readiness. Engine, migration and waitlist views: ENGINE_REGISTER.md, MIGRATION_REQUIREMENTS.md, WAITLIST_REQUIREMENTS.md, ACCEPTANCE_SCENARIOS.md.

## Security findings (B15/B18)
| ID | Severity | Finding | Status |
|---|---|---|---|
| S1 | High | Request with a destroyed socket threw in the finish handler and could crash the process | fixed, tested (`security`) |
| S2 | Medium | NUL bytes in URL/form/multipart reached PostgreSQL as a 500 | fixed: 400 (`security`) |
| S3 | Low | 413 left the socket open for the rest of the body | fixed: `connection: close` |
| S4 | Low | Sign-out accepted cross-origin POST | fixed: same-origin required |
| S5 | High | A person who accepted an agent's trust proposal could also approve it (one person, two keys) | fixed in code and DB trigger (migration 018; `agents`, `pilot`) |
| S6 | Medium | Agents could not read portal messages (RLS), so the communication agent silently did nothing | fixed: system read in policy, writes unchanged (migration 019) |
| S7 | High (needs SQL injection first) | On the owner login connection, `RESET ROLE` would escape `fido_app` | fixed: separate app login (DATABASE_APP_URL), required in production (`bypass`, PG) |
| S8 | Residual, accepted | Arbitrary SQL as `fido_app` could call `set_config` to switch tenant context | mitigated: parameterized queries only, enforced by a static interpolation allowlist (`bypass`). Follow-up: a signed or verified context design |
| S9 | High (image) | Trivy: fixed Debian CVEs and npm CLI dependencies (tar, cross-spawn, …) in the container image | fixed: `apt-get upgrade`, npm removed from the runtime image; Trivy green (CI 48673148937) |
| S10 | Low (CI) | gitleaks flagged a literal test secret | fixed: generated per run |
| S11 | High (availability; fails closed) | PostgreSQL 16 with a non-superuser CREATEROLE owner (the managed-database default): the owner got `fido_app` membership without SET, so every app transaction failed `SET ROLE` | fixed: migration 021 grants SET; reproduced and verified on a fresh non-superuser PG16 cluster (164/164, all files 180/180); found by CI |
| S12 | Medium (availability) | Two databases migrating on one fresh cluster raced on `create role fido_app` (duplicate key) | fixed: 001 tolerates a concurrent create; verified on a fresh scram-auth PG16 cluster, all files 180/180 concurrently |
| S13 | Medium (operability) | A refused Vercel start answered 503 on every route, `/healthz` included, with no code; init errors threw on every request | fixed: ADR-022 coded fail-closed startup; `/healthz` live with `ready:false`, `/readyz` and app routes 503 with codes; sanitized logs; tests `vercel_startup` 5/5 |

### B07–B10 findings (2026-12-16)

| ID | Priority / severity | Reproduced issue | Correction and evidence | Residual / owner |
|---|---|---|---|---|
| S14 | P1 / High confidentiality | Task assignee fallback exposed restricted task titles and allowed completion after matter access was absent/revoked | Migration `030_task_visibility.sql`, restricted assignee validation, visible-matter completion metrics; `tasks_overview` raw-row, command, grant/revoke/regrant and finance regressions | Hosted persona verification remains blocked; Engineering/QA |
| S15 | P1 / High governance | Model completion after revocation/restriction or lease replacement could publish a proposal and overwrite job cancellation/new attempt | Current controls checked at tool use/publication; locked publication and fenced finish; `agent_certification` revoke/restriction/stale-lease/pause tests | No independent live-model red team; AI governance |
| S16 | P1 / Medium integrity | Equal-count obsolete eval cases satisfied an agent's release gate | Require every exact declared case at the current agent version; `agent_certification` regression | Evaluation quality still requires human review; AI governance |
| S17 | P1 / Medium cost integrity | Provider usage arriving after timeout was omitted from run budget accounting | Persist late usage against the original run; stop later tool calls; `agent_certification` regression | Strict reservation/provider invoice reconciliation not implemented; AI governance/Finance |
| S18 | P1 / Medium workflow | Invalid dates/assignees caused task failures; finance completing a valid next action rolled back; hidden/future completions distorted totals | Pre-mutation validation, bounded next-action repair, visible-matter/date-window query and truthful rolling-seven-day label; `tasks_overview` retry/replay/workspace synchronization | Hosted transaction acceptance absent; Product/QA |
| S19 | P1 / Change control | GitHub reports main branch unprotected and no repository rulesets | Read-only snapshot recorded; CI/release gates retained and source-provenance artifact added | Open: owner approves and configures required review/check policy; Engineering lead |
| S20 | P1 / Operational readiness | Vercel Preview was checked as a resident worker with a 120-second heartbeat; the old Build Output `crons` configuration applies to production only | Fixed at `20d3123`; B12 adds two actual scheduled successes and stale-readiness recovery (EV-029), then restores normal daily configuration | Sustained daily operation, authenticated hosted workflows and broader recovery remain unverified; Platform/Operations |

No P0 code defect was reproduced by this internal cycle. S14–S18 require the delivered full regression/CI evidence in `RELEASE_CERTIFICATION.md`; S19 remains an open repository-control gap. This is not an independent penetration test.

### B11–B12 continuation

| ID | Priority / severity | Reproduced issue | Correction and evidence | Residual / owner |
|---|---|---|---|---|
| S21 | P1 / Workflow integrity | New demo and retained legacy waitlist forms could race on the same normalized address, producing a legacy unique-constraint failure | Migration 031 places both forms behind the same advisory lock before first lookup; deterministic PG tests force both launch orders and verify one lead/first-profile preservation | Hosted authenticated lead review remains unverified; Engineering/QA |
| S22 | P1 / Privacy retention | Lead purge removed primary contact records but retained lead email recipients and simulated message bodies/links | Migration 031 redacts only eligible lead-origin local notification records, preserves delivery metadata and unrelated firm/client mail; controlled PGlite/PG samples | Approved privacy/retention policy, provider-held copies, witnessed hosted DSR and failed-mail retry remain open; Privacy/Operations |
| S23 | P1 / Processing integrity | Push CI on `b37237f` exposed client portal HTML being sent before its read-mark transaction committed, so an immediate next request could still show seen messages as new | Fixed: prepare the original unread snapshot, commit the receipt, then send. Deterministic barrier/rollback regression fails on the old code and passes with the original overview test on both local engines (2/2 each) | Final exact-head CI and hosted persona acceptance remain required; Engineering/QA |

B12 closes the missing recurring-dispatch sample with two native `invokeSource: scheduled` successes, 15 minutes apart, zero recorded failures and readiness 503→200 recovery (EV-029). The short Preview cadence was disabled and normal daily configuration restored. Daily/multi-day operation, authenticated hosted business effects, alert delivery and hosted recovery remain unverified. Public demo UI scores 90; stateful lead conversion scores 85, with remaining acceptance recorded rather than replaced by these worker samples.

### Remaining B07–B10 acceptance

| Priority | Acceptance / blocker | Proposed owner | Exit evidence |
|---|---|---|---|
| P0 external | Production identity/MFA, live legal/financial approval, independent security review | IAM/Legal/Finance/Security | Genuine approved configuration/contracts and independent report; release gate stays closed |
| P1 external | Sustained daily cron operation, authenticated transaction durability, key custody, monitoring and PITR/off-site restore | Platform/Operations | Two bounded 15-minute scheduled deliveries and freshness recovery pass (EV-029); retain multi-day operation, authenticated journeys, restarts, restore and measured RTO/RPO |
| P1 external | Named SOC 2 owners, approved policies/retention/privacy/vendor terms and CPA scope | Management/GRC/Privacy/Legal | Human approval and operating-period artifacts, not draft text |
| P2 design | Generic versioned source-state snapshots for informational agent summaries; strict cost reservation | AI governance/Engineering | New acceptance design, race/budget tests and provider reconciliation |
| P2 external | Hosted browser/real-device accessibility acceptance, public photo rights/notices | QA/Product/Legal | Approved destination/session, device results, rights and editorial approvals |

The published 93/100 application feature scores were overstated by unsupported hosted credit. Corrected per-feature arithmetic and precise remaining acceptance are in `FEATURE_COMPLETION_REGISTER.md`; no hosted credit was substituted with local test success.

## Golden scenarios

| Scenario | Status | Test |
|---|---|---|
| GOLDEN-01 Firm registration, invitation, MFA, workspace entry | verified (mock IdP, staging) | `identity.test.ts` |
| GOLDEN-02 Inquiry → conflict → engagement → opening | verified | `workflow.test.ts`, `e2e.test.ts` |
| GOLDEN-03 Revision invalidates earlier approval (M-1003) | verified | `workflow.test.ts` (HTTP) |
| GOLDEN-04 Restricted matters stay closed to owners/managers/staff | verified | `workspaces.test.ts`, `identity.test.ts`, `portal.test.ts`, `commercial.test.ts` (export) |
| GOLDEN-05 $10,000 − 2,500 − 500 − 2,000 = $5,000 | verified (synthetic) | `trust.test.ts` |
| GOLDEN-06 Concurrent disbursements cannot overspend | verified (parallel transactions on PG16) | `trust.test.ts` |
| GOLDEN-07 Bank, control and client ledgers reconcile | verified (synthetic) | `trust.test.ts`, `e2e.test.ts` |
| GOLDEN-08 Unexplained differences block close | verified | `trust.test.ts` |
| GOLDEN-09 Revocation blocks pending execution | verified | `workflow.test.ts`, `trust.test.ts` |
| GOLDEN-10 Duplicate provider events → one effect | verified (mock provider) | `billing.test.ts` (same event, concurrent), `e2e.test.ts` (same payment, new event id) |
| GOLDEN-11 Portal isolation and grant revocation | verified | `portal.test.ts` |
| GOLDEN-12 Invoice, partial/final payment, refund | verified (mock provider) | `billing.test.ts` |
| GOLDEN-13 Agent timeout recovery without duplicates | verified (mock model) | `agents.test.ts` |
| GOLDEN-14 Clio import dry run reconciles counts and relationships | **blocked** | Needs an authorized Clio export to verify the format. Universal CSV path verified (`migrate*.test.ts`). |
| GOLDEN-15 Inquiry → closure → retention | verified | `workflow.test.ts`, `e2e.test.ts` |
