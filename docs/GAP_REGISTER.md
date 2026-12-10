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

| Gap | Capability | Status | What exists | What is missing | Evidence |
|---|---|---|---|---|---|
| C01 | Intake and scheduling | partial | Staff inquiry form and command, duplicate request = one matter, routing by manager, next action to the responsible lawyer; consultation command (mock calendar) | Public client intake form, live calendar provider, scheduling UI | `tests/workflow.test.ts` GOLDEN-02, HTTP inquiry |
| C02 | Conflict checks | verified (synthetic) | `conflict_search()` with nickname canon and firm aliases; restricted hits withheld and the responsible lawyer notified; decision bound to the party-list hash; added party invalidates the decision | Fuzzy matching beyond nicknames; entity (company) matching | `workflow.test.ts` conflict tests |
| C03 | Engagement and e-signature | partial | Agreement revisions; mock envelopes per revision; new revision voids envelopes and supersedes approvals; atomic opening re-checks approval, evidence, approver role, conflict, signature | Live signing provider (blocked: not selected); mock signatures refused outside demo firms | `workflow.test.ts` GOLDEN-02/03/09, staging gate |
| C04 | Matter management and calendars | partial | Stage guard in DB, tasks with BR1 next action, deadline confirmation against the source revision, closeout blockers, close/reopen/retention | Deadline creation UI, calendar provider, timezone rules | `workflow.test.ts` GOLDEN-15, deadline test |
| C05 | Documents, templates and legal work | partial | Encrypted tenant-bound storage, authorized and audited downloads, versioned practice templates (schema) | Upload, template instantiation, document assembly | `workspaces.test.ts` "documents are encrypted…", `http.test.ts` "downloads…" |
| C06 | Client portal and communications | schema-only | `matter_grants`, revocation verified at the staff layer, `notifications` table | Portal UI, client identity, messages, file sharing, notification delivery | `workspaces.test.ts` "explicit grant…" |
| C07 | Billing and payments | simulated | Invoices, mock payments that are never shown as confirmation, finance billing-only access | Invoice commands, hosted payment adapter (live), verification command, refund/dispute, time/expenses | `workspaces.test.ts` "mock payments…", "finance gets billing access only…" |
| C08 | Trust and accounting | partial (synthetic verified) | Native ledger (DB-enforced invariants), trust workspace UI, approvals, posting, reconciliation, period close, two-person controlled reopening, audited CSV export; external authority snapshots | Real statement formats, jurisdiction rules, certification; live funds disabled by constraint | `tests/trust.test.ts` (15) incl. GOLDEN-05; `workflow.test.ts` HTTP trust |
| C09 | AI practice management | simulated | Seeded agent proposals with sources and status; firm pause blocks agent trust proposals | Agent runtime, model calls, proposal generation, evaluation | `trust.test.ts` "approvals…" (pause) |
| C10 | Legal research | out of scope | — | Requires licensed sources and an approved scope decision | PRD §4 |
| C11 | Agent governance and audit | partial | Append-only `audit_events`; superseded decisions kept; agent proposals need human approval (trust) | Reviewer queue actions, invalidation pipeline, `command_log` executor, release gate on evaluation | `workspaces.test.ts` "audit history is append-only…" |
| C12 | Migration, mobile, integrations and reporting | partial | Migration foundation: staging, dry run, approval, idempotent import, reconciliation, rollback, cutover (universal CSV; Clio profile unverified); responsive UI | Verified Clio format, other sources, integrations, operational reports, backups/restore | `tests/migrate.test.ts` (6), `landing.test.mjs` |

## R48–R53
| Req | Status | Note |
|---|---|---|
| R48 Evidence-linked proposals | partial | Seeded proposals cite source and revision. No generator yet. |
| R49 Version-bound approval | partial | Verified for engagement state and trust `tx_hash`. Effect-time re-check is verified for trust only. |
| R50 Reviewer queues | partial | Read-only queue. Unauthorized-user visibility is verified; acting on the queue is missing. |
| R51 Controlled execution | partial | Idempotency, concurrency and firm pause are verified for trust. The generic outbox worker is missing. |
| R52 Migration and parity gates | missing | |
| R53 Agent evaluation | missing | |

## Asset gaps
| Item | Status | Detail |
|---|---|---|
| Photographs | blocked | 6 of 12 briefed photographs are not supplied (interior, courthouse, paralegal team, leadership, legal technology, document management). Prompts are in `assets/fido/assets.json`. |
| Usage rights | blocked | Not verified for the 6 supplied photographs. Required before public launch. |
| Master resolution | open | Masters are 1.1–1.7k px wide; the brief asks for ≥2400 px. |
| Vector logo | open | No vector master of the logo exists. |


## Directive gap register G01–G40

Status from executed tests only. "blocked" names the decision it waits on.

| Gap | Capability | Status | Evidence / what is missing |
|---|---|---|---|
| G01 | Production authentication and MFA | partial · blocked | Server-side sessions, TOTP MFA with replay protection, recovery codes, OIDC adapter tested against a local issuer (`identity.test.ts`). Blocked: no production identity provider selected. Mock IdP is refused in production. |
| G02 | Law firm onboarding and configuration | verified (staging) | GOLDEN-01 in `identity.test.ts`. Production onboarding disabled until certification (DB guard). |
| G03 | Staff invitations and role management | verified | `identity.test.ts` staff invitations, deactivation, last-owner protection |
| G04 | Client intake automation | partial | Staff inquiry command + dedup (`workflow.test.ts`). Missing: public client intake, intake agent. |
| G05 | Conflict detection and clearance | verified (synthetic) | `workflow.test.ts` conflict tests |
| G06 | Engagement agreements and e-signature | partial · blocked | Revisions + mock envelopes. Blocked: live signing provider not selected. |
| G07 | Transactional matter lifecycle | verified (synthetic) | GOLDEN-02, -03, -09, -15 in `workflow.test.ts` |
| G08 | Document versioning and management | partial | Revisioned, encrypted, audited documents. Missing: general upload UI, retention per document. |
| G09 | Deadline and calendar management | partial | Lawyer confirmation against source revision. Missing: creation UI, calendar provider. |
| G10 | Client portal and communication | missing | Grants exist at the staff layer only |
| G11 | Time and expense tracking | missing | — |
| G12 | Billing and invoicing | missing | Invoices are seeded only; closeout counts unpaid invoices |
| G13 | Payment processing and refunds | simulated | Mock payments never count as confirmation. Blocked: payment provider not selected. |
| G14 | Native trust accounting | verified (synthetic funds) | `trust.test.ts` incl. GOLDEN-05/06. Live funds disabled pending certification. |
| G15 | Three-way bank reconciliation | verified (synthetic) | `trust.test.ts` reconciliation; real bank formats missing |
| G16 | Persistent AI agent runtime | missing | Seeded proposals only |
| G17 | Workflow orchestration | partial | Command layer with idempotency keys and DB stage guard. Missing: durable workflow worker. |
| G18 | Agent governance and approvals | partial | Evidence-bound approvals, invalidation, firm pause for agent trust proposals. Missing: runtime-side enforcement. |
| G19 | Notifications and escalations | partial | Urgent notification on restricted conflict hit. Missing: delivery, escalation rules. |
| G20 | Financial and operational reporting | partial | Trust ledger report + audited CSV export. Missing: operational reports. |
| G21 | Document templates and automation | schema-only | `practice_templates` pilot row |
| G22 | Accounting and calendar integrations | missing | — |
| G23 | Data migration and Clio importer | partial | `migrate.test.ts`. Clio profile uses assumed columns, pending verification against a real export. |
| G24 | Legal research and citation verification | out of scope | PRD §4 |
| G25 | Production resilience and certification | missing | NO-GO |
| G26 | Multi-office and branch management | partial | Offices with one primary. Missing: office-scoped access. |
| G27 | Configurable practice areas | verified | Onboarding gate in GOLDEN-01 |
| G28 | Custom matter workflow templates | missing | — |
| G29 | Firm-specific approval policies | partial | Versioned approvals policy; conflict-clearance independence enforced |
| G30 | Subscription and entitlement management | missing | — |
| G31 | Platform administration | partial | Waitlist pipeline; platform staff get no matter access (`identity.test.ts`) |
| G32 | Data retention and legal holds | partial | Retention stage; waitlist purge. Missing: legal holds. |
| G33 | Backup and disaster recovery | missing | — |
| G34 | AI usage and cost monitoring | missing | — |
| G35 | Integration health monitoring | missing | — |
| G36 | Configurable jurisdiction policies | partial | Jurisdiction fields and policy keys; no rules engine. Jurisdiction-specific rules need legal review. |
| G37 | Client consent management | partial | Waitlist consent events (append-only). Missing: client consent. |
| G38 | Data portability and firm offboarding | partial | Trust CSV export. Missing: firm export and offboarding. |
| G39 | Operational observability | partial | Append-only audit. Missing: metrics, tracing, alerting. |
| G40 | Public website lead capture | verified | Waitlist tests in `identity.test.ts`, browser test in `landing.test.mjs` |

## Golden scenarios

| Scenario | Status | Test |
|---|---|---|
| GOLDEN-01 Firm registration, invitation, MFA, workspace entry | verified (mock IdP, staging) | `identity.test.ts` |
| GOLDEN-02 Inquiry → conflict → engagement → opening | verified | `workflow.test.ts` |
| GOLDEN-03 Revision invalidates earlier approval (M-1003) | verified | `workflow.test.ts` (HTTP) |
| GOLDEN-04 Restricted matters stay closed to owners/managers/staff | verified | `workspaces.test.ts`, `identity.test.ts` |
| GOLDEN-05 $10,000 − 2,500 − 500 − 2,000 = $5,000 | verified (synthetic) | `trust.test.ts` |
| GOLDEN-06 Concurrent disbursements cannot overspend | verified (real parallel transactions on PG16) | `trust.test.ts` |
| GOLDEN-07 Bank, control and client ledgers reconcile | verified (synthetic) | `trust.test.ts` |
| GOLDEN-08 Unexplained differences block close | verified (period close refused) | `trust.test.ts` |
| GOLDEN-09 Revocation blocks pending execution | verified (workflow and trust) | `workflow.test.ts`, `trust.test.ts` |
| GOLDEN-10 Duplicate provider events → one effect | partial | Command idempotency verified; no provider webhook ingestion yet |
| GOLDEN-11 Portal isolation and grant revocation | missing | No portal |
| GOLDEN-12 Invoice, partial/final payment, refund | missing | No billing commands |
| GOLDEN-13 Agent timeout recovery without duplicates | missing | No agent runtime |
| GOLDEN-14 Clio import dry run reconciles counts and relationships | partial | Universal CSV verified; Clio columns unverified |
| GOLDEN-15 Inquiry → closure → retention | verified | `workflow.test.ts` |
