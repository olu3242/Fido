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

No row is "done". The pilot has no transactional workflows yet; build step 3 adds the first.

| Gap | Capability | Status | What exists | What is missing | Evidence |
|---|---|---|---|---|---|
| C01 | Intake and scheduling | schema-only, simulated | `intake_requests`, seeded inquiries, intake queue view, seeded agent summary | Intake form, dedup on replay (one inquiry), routing command, scheduling provider (mock/live) | `tests/workspaces.test.ts` (visibility); none for replay |
| C02 | Conflict checks | schema-only, simulated | `conflict_checks`, seeded possible match, conflict review screen | Search command, lawyer decision, recheck on added party | screenshot `screen-conflict-review` |
| C03 | Engagement and e-signature | partial | Revisioned documents, approvals bound to revision; stale approval blocks opening; independent reviewer by person ID | Signing provider adapter, envelope evidence, atomic matter-opening command | `workspaces.test.ts` "PRD §7 state…", "independence is by person ID…" |
| C04 | Matter management and calendars | partial | Matters, assignments, tasks, four answers, candidate deadlines with source; BR1 check | Task/deadline commands, lawyer verification, timezone handling, calendar provider | `workspaces.test.ts` "candidate deadline…", "BR1…" |
| C05 | Documents, templates and legal work | partial | Encrypted tenant-bound storage, authorized and audited downloads, versioned practice templates (schema) | Upload, template instantiation, document assembly | `workspaces.test.ts` "documents are encrypted…", `http.test.ts` "downloads…" |
| C06 | Client portal and communications | schema-only | `matter_grants`, revocation verified at the staff layer, `notifications` table | Portal UI, client identity, messages, file sharing, notification delivery | `workspaces.test.ts` "explicit grant…" |
| C07 | Billing and payments | simulated | Invoices, mock payments that are never shown as confirmation, finance billing-only access | Invoice commands, hosted payment adapter (live), verification command, refund/dispute, time/expenses | `workspaces.test.ts` "mock payments…", "finance gets billing access only…" |
| C08 | Trust and accounting | partial | **External authority:** snapshot display. **Native (synthetic only):** double-entry ledger, client subledgers, approvals, idempotency, reversals, periods, three-way reconciliation (DB-enforced invariants) | Trust workspace UI, statement import from a real format, jurisdiction rules, certification, live funds (disabled by constraint) | `tests/trust.test.ts` (12) on PGlite and PostgreSQL 16 |
| C09 | AI practice management | simulated | Seeded agent proposals with sources and status; firm pause blocks agent trust proposals | Agent runtime, model calls, proposal generation, evaluation | `trust.test.ts` "approvals…" (pause) |
| C10 | Legal research | out of scope | — | Requires licensed sources and an approved scope decision | PRD §4 |
| C11 | Agent governance and audit | partial | Append-only `audit_events`; superseded decisions kept; agent proposals need human approval (trust) | Reviewer queue actions, invalidation pipeline, `command_log` executor, release gate on evaluation | `workspaces.test.ts` "audit history is append-only…" |
| C12 | Migration, mobile, integrations and reporting | partial | Responsive landing and workspaces; owner dashboard read model | Import/export, dry-run reconciliation, backups/restore, integrations, reports | `landing.test.mjs` (overflow at 5 widths) |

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
