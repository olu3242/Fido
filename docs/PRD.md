# Fido PRD v0.1

**Promise:** Know what's next on every matter. **Landing headline:** Every matter has a next step.
**Inputs:** Fido End to End Product Blueprint v2.0, Fido vs Clio Gap and Build Plan (benchmark reviewed 2026-11-30), configuration preview. Where older material differs, the multi-lawyer model here wins.

## 1. Problem
Small U.S. firms lose track of who owns a matter, what happens next, what blocks it, and what evidence supports a decision. Approvals go stale when a signed document, signer or term changes and nobody notices.

## 2. Users and roles
Identity, firm membership, practice group, role, matter assignment and profile are separate records. One person may hold several roles; independence is enforced by person identity.
| Role | Can | Cannot |
|---|---|---|
| Firm owner | Set policy (access, approvals, AI, escalation); view authorized firm reports | Open a restricted matter without explicit grant; give legal approval without eligible lawyer assignment |
| Practice manager | Staff and assign matters, set review/backup coverage, route and escalate | See confidential detail without access |
| Responsible lawyer | Own the matter, confirm critical deadlines, decide within delegated authority, close | Be independent reviewer of own submission when policy requires another person |
| Reviewing lawyer | Approve, return, reject assigned requests against current evidence | Act outside assigned scope |
| Assigned lawyer | Prepare work, organize evidence, submit for review | Self-approve |
| Intake / paralegal / finance | Own distinct queues, narrow permissions; finance verifies payment | Make legal decisions |
| Client (portal) | See own requests, messages, invoices, shared files by explicit, revocable grant | Anything not granted |
Profile preferences (language, timezone, routine notifications) never change permissions, approval authority or mandatory urgent alerts. A permissions matrix (action × resource scope) must cover invitation, reassignment, leave coverage, deactivation, revocation and restricted matters, showing who changes each policy and who approves the change. Audit history survives assignment or membership changes.

## 3. Lifecycle and state machine
Inquiry → Triage → Conflict review → Consultation and engagement → Matter opening → Active → Billing and payment → Closing → Closed ⇄ Reopened → Retention.
Gates: conflict decision (lawyer); engagement authorization (lawyer, signed current revision); opening (one atomic transaction); critical deadline confirmation (lawyer); payment verification (finance); closure (responsible lawyer). A new party invalidates conflict clearance; changed scope, terms, signers or key documents invalidate the related approval. Workflow stage stays separate from billing state, holds and provider incidents.

## 4. Scope
**Pilot:** one firm, one office, one practice workflow, one flat-fee engagement; fictional estate-planning demo; immigration and civil litigation shown as illustrative only. Practice area and jurisdiction confirmed with the pilot firm.
**Separate release gates:** court-rule calculation, e-filing, hourly/contingency billing, native trust accounting, legal research.
**Roadmap map** (by practice area, matter type, jurisdiction): family, immigration, criminal defense, litigation/employment, personal injury, estate/probate, corporate, real estate. Each gets its own stages, evidence, templates, roles, gates, integrations, exception paths and E2E tests.

## 5. Requirements
| ID | Requirement | Acceptance |
|---|---|---|
| R01–R04 | Firm setup, staff invitation + MFA, tenant/matter scope on every path, versioned practice templates | Two firms stay separate across search, downloads, jobs, exports |
| R05–R09 | Intake, triage, conflict search, decisions, recheck | Replay creates one inquiry; added party blocks engagement until new decision |
| R10–R14 | Engagement versions, signing evidence, atomic matter opening | Old envelope cannot clear opening |
| R15–R17, R40 | Tasks; candidate vs verified deadlines with source and timezone | Unverified date stays candidate |
| R18–R20 | Portal, files, messages, grants, revocation | Two-client isolation; revoked grant denies |
| R22–R24, R41 | Flat-fee billing, hosted payment verification, refund/dispute | Payment matched to account, amount, currency, invoice |
| R25–R26 | Trust via external authority for pilot; native trust is a later gate | Operating and trust balances never mixed |
| R31–R39 | Integrations, imports, exports, logs, backups, restore | Dry-run import reconciles counts |
| R48 | Evidence-linked proposals (event, sources + versions, action, reviewer, rule version) | Candidate deadline cites page; inaccessible source yields nothing |
| R49 | Version-bound approval, re-checked at effect time | Approve rev 1, replace evidence, old approval rejected, rev 2 approved, one effect |
| R50 | Reviewer queue: due date, source, decisions, escalation | Unauthorized user cannot see or act |
| R51 | Suggestions separate from durable commands; idempotency, bounded retry, reconcile; firm pause | Duplicate delivery/timeout creates no duplicate effect |
| R52 | Migration and parity gates | Pilot journey intake→closure with approved synthetic provider evidence |
| R53 | Agent evaluation on synthetic fixtures | Any unauthorized external effect blocks release |

## 6. AI and agents
Intake summary and party extraction; deadline candidate with source location; client follow-up draft; closeout assembly. Each proposal records trigger, firm/matter, permitted sources + versions, action, rule version, reviewer, decision, observed result. Missing or contradictory evidence routes to a person. Conflict decisions, engagement, critical deadlines, client-facing sends, financial approvals and closure stay with eligible people. Owners can pause agents; manual workflow always remains.

## 7. Key demo: engagement review
Lawyer A approves revision 1 of a signed agreement → evidence replaced → opening blocked → eligible Lawyer B (a different person when independence is required) reviews revision 2 → history shows both decisions and the revision each applied to.

## 8. Architecture
TypeScript, PostgreSQL, private encrypted document storage, durable worker (outbox, idempotency keys, bounded retries). Provider adapters (identity, email, signing, calendar, payments, accounting export) each have explicit `mock` and `live` modes; a mock result, redirect or UI state is never provider confirmation. Server-side tenant/role/resource/matter checks on requests, jobs, search, downloads, notifications, reports, exports. Staff MFA, scoped portal invites, audit logging with data minimization. Synthetic data only.

## 9. Screens
Owner dashboard; practice manager dashboard; lawyer workspace; matter workspace (owner, stage, next action, blockers, timeline, tasks, documents, communications, billing, audit); intake/conflicts; engagement; billing; closeout/reopen; client portal; administration. States: empty, denied, stale, pending, failure, recovery.

## 10. Release gates and metrics
Designed → Implemented → Staging verified → Firm accepted. Metrics: reviewer time to find source; stale-approval catch rate (100%); unauthorized effects (0); source-reference accuracy; reviewer correction rate; blocked actions. Compare with Clio only in an authorized trial on the same synthetic matter.

## 11. Open decisions
Pilot practice area and jurisdiction; fee and funding path; trust authority; signing, payment, email, identity providers; model vendor; migration source.
