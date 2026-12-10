# Gap register

As of 2026-12-10, branch `claude/optimistic-meitner-9s7eae`.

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
| C01 | Intake and scheduling | partial | Staff inquiry, dedup, routing, intake agent (`workflow`, `agents`). Missing: public intake form, live calendar. |
| C02 | Conflict checks | verified (synthetic) | `workflow`. Missing: fuzzy/entity matching. |
| C03 | Engagement and e-signature | partial · blocked | Revisions, mock envelopes, portal signing of the exact revision (`workflow`, `portal`). Live signing provider not approved. |
| C04 | Matter management and calendars | verified (synthetic) | Stage guard, tasks with dependencies/recurrence, deadline verification, reminders, ICS (`workflow`, `ops`). |
| C05 | Documents, templates and legal work | partial | Upload, versions, encryption, search, holds, template merge (`ops`). Missing: clause assembly. |
| C06 | Client portal and communications | verified (synthetic) | GOLDEN-11 (`portal`). Email delivery mock. |
| C07 | Billing and payments | verified (synthetic) · payments simulated | GOLDEN-10/12 (`billing`, `e2e`). Payment provider not approved. |
| C08 | Trust and accounting | verified (synthetic funds) | `trust`, `e2e`. Live funds disabled pending certification. |
| C09 | AI practice management | verified (mock model) | 13 agents, proposals only (`agents`). Live model not approved. |
| C10 | Legal research | out of scope | PRD §4 |
| C11 | Agent governance and audit | verified | Review queue, invalidation, pause, revocation, release gate, append-only audit (`agents`, `workspaces`). |
| C12 | Migration, integrations, reporting, operations | partial · blocked | Migration ops, firm export, backup/restore, probes, a11y (`migrate*`, `commercial`, `ops_readiness`, `app_a11y`). Blocked: source formats, providers, hosting. |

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
| G01 | Production authentication and MFA | partial · blocked | Sessions, TOTP MFA, recovery codes, OIDC adapter vs a local issuer (`identity`). Blocked: no production IdP selected. |
| G02 | Firm onboarding and configuration | verified (staging) | GOLDEN-01 (`identity`). Production onboarding disabled in the database. |
| G03 | Staff invitations and roles | verified | `identity` invitations/deactivation; seat limits enforced in the database (`commercial`). |
| G04 | Client intake automation | partial | Staff inquiry + dedup (`workflow`), intake agent proposal (`agents`). Missing: public client intake form. |
| G05 | Conflict detection and clearance | verified (synthetic) | `workflow` conflict tests; conflict agent summarizes (`agents`). |
| G06 | Engagement and e-signature | partial · blocked | Revisions + mock envelopes; opening refuses mock evidence outside demo firms. Blocked: signing provider not approved. |
| G07 | Matter lifecycle | verified (synthetic) | GOLDEN-02/03/09/15 (`workflow`), full lifecycle (`e2e`). |
| G08 | Documents and versioning | verified (synthetic) | Multipart upload, content-type check, encryption, versions, wall-aware search, holds (`ops`). |
| G09 | Deadlines and calendar | verified (ICS) · provider blocked | Source-linked candidate → lawyer verification → reminders once → ICS feed (`ops`). Live calendar sync not built (no provider). |
| G10 | Client portal and communication | verified (synthetic) | GOLDEN-11 (`portal`), a11y (`app_a11y`). Email delivery is mock. |
| G11 | Time and expense | verified (synthetic) | Rate history snapshot, team-only entry (`billing`). |
| G12 | Billing and invoicing | verified (synthetic) | GOLDEN-12, versioned approval, credits (`billing`, `e2e`). |
| G13 | Payments and refunds | simulated · blocked | Signed webhooks, finance verification, refunds, disputes, payouts in mock mode (`billing`, `e2e`). Blocked: payment provider not approved; mock is never "paid". |
| G14 | Native trust accounting | verified (synthetic funds) | `trust` incl. GOLDEN-05/06; live funds disabled by constraint. |
| G15 | Three-way reconciliation | verified (synthetic) | `trust`, `e2e`. Missing: real bank statement formats. |
| G16 | Persistent agent runtime | verified (mock model) | 13 agents, leased jobs, GOLDEN-13 (`agents`). Live model refuses to run (not approved). |
| G17 | Workflow orchestration | verified | Outbox, leases, bounded retries, dead letters, requeue (`agents`). |
| G18 | Agent governance | verified | Version-bound review, invalidation, firm pause, revocation, 18-case release gate (`agents`). |
| G19 | Notifications and escalations | partial | In-app notifications, urgent alerts, deadline reminders (`ops`, `billing`). Missing: live delivery, escalation policies. |
| G20 | Financial and operational reporting | partial | Trust report + CSV, receivables aging, workload, tenant usage (`trust`, `billing`, `commercial`). Missing: report builder. |
| G21 | Document templates and automation | partial | Template merge of known fields only (`ops`). Missing: clause assembly. |
| G22 | Accounting and calendar integrations | partial · blocked | ICS export only. Accounting/email/calendar/signing connectors blocked: providers and export formats unverified. |
| G23 | Migration and Clio importer | partial · blocked | Universal CSV: dry run, approval, dedup, quarantine, incremental sync, reversible updates (`migrate`, `migrate_ops`). Blocked: Clio and other source formats unverified; GOLDEN-14 needs an authorized export. |
| G24 | Legal research | out of scope | PRD §4 |
| G25 | Production resilience and certification | partial · blocked | Preflight, probes, backup/restore drill (`ops_readiness`). Blocked: no hosting target. NO-GO. |
| G26 | Multi-office | partial | Offices with one primary. Missing: office-scoped access. |
| G27 | Practice areas | verified | GOLDEN-01 gate |
| G28 | Custom matter workflow templates | missing | Fixed pilot templates only. |
| G29 | Firm approval policies | partial | Versioned approvals policy; independence enforced. Missing: policy editor. |
| G30 | Subscriptions and entitlements | verified (synthetic) | Plans, seats, trials, entitlements gate portal/agents/migration (`commercial`). Prices unset; no SaaS payment provider. |
| G31 | Platform administration | verified | Tenant metadata only, lifecycle, ops page; no content access (`commercial`, `ops_readiness`). |
| G32 | Retention and legal holds | verified | Hold blocks purge; retention date enforced (`ops`); waitlist anonymization (`identity`). |
| G33 | Backup and disaster recovery | partial | Backup → restore → verify on PG16 with shipped scripts (`ops_readiness`). Missing: scheduled off-site backups, measured RTO/RPO on real hosting. |
| G34 | AI usage and cost | verified (mock pricing) | Per-run cost, budgets stop spending (`agents`); usage events (`commercial`). |
| G35 | Integration health | partial | Provider modes on `/readyz` and ops page; webhook rejections recorded. Missing: live provider probes. |
| G36 | Jurisdiction policies | partial · blocked | Policy keys; Texas rules need legal review. |
| G37 | Consent | verified | Waitlist consent events; portal consent and withdrawal (`portal`). |
| G38 | Data portability and offboarding | verified (synthetic) | Firm export with digests; offboarding requires export (`commercial`). |
| G39 | Observability | partial | Metrics, readiness, security events (`ops_readiness`). Missing: tracing, alert routing. |
| G40 | Public lead capture | verified | Waitlist (`identity`, `landing`). |

**Requirement-level completion (G01–G40, excluding out-of-scope G24; 39 rows):** verified 22 (56%), partial/simulated 16 (41%, of which 9 blocked on an external decision), missing 1 (3%). Verified means synthetic data and mock providers; production readiness is 0% until the certification gates pass.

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
