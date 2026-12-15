---
id: product/overview
title: What Fido is and how it works
summary: Fido is legal practice management for small U.S. law firms that keeps an owner, a next step, blockers and evidence on every matter, with AI agents that propose and people who decide.
owner: Product owner (named at approval)
version: main @ 44c6b28
last_reviewed: 2026-12-15
visibility: public
status: approved
approved_by: olu3242 (repository owner)
approved_on: 2026-12-15
audience: [all]
order: 1
sources: [docs/PRD.md, docs/BRD.md, docs/ENGINE_REGISTER.md, docs/RELEASE_CERTIFICATION.md, docs/GAP_REGISTER.md, src/domain/policy.ts]
requirements: [R01–R53]
related: [product/limitations, agents/workforce, guides/owner]
screenshots: [ws-owner, matter-workspace]
revisions:
  - 2026-12-14 · r1 · First draft from the PRD, engine register and release certification (not approved)
  - 2026-12-15 · r2 · Approved for public release by olu3242 (repository owner), reviewed revision main @ 44c6b28; screenshots stay restricted to signed-in staff
  - 2026-12-15 · r3 · Metadata: Applies to set to reviewed revision main @ 44c6b28. The two link lines replacing restricted-page links with plain text are expressly approved by olu3242 (repository owner) on 2026-12-15 against PR #19 head 855b8c4 (approval recorded in PR #19 discussion); no other content authorized for change
---
## What is Fido?
Fido is AI-native legal practice management for small U.S. law firms. Its promise is **know what's next on every matter**: every matter shows who owns it, what happens next, what blocks it and what evidence supports it.

![Matter workspace showing owner, next step, blocker and evidence cards](shot:matter-workspace)

Everything you can see in this build runs on **synthetic data with mock providers**. Nothing here is production-certified.

## Problems Fido addresses
- Firms lose track of who owns a matter, what happens next and what blocks it.
- Approvals go stale when a signed document, signer or term changes and nobody notices.
- Deadlines read from documents are trusted before a lawyer has checked them.
- Client communication is scattered across email and phone.

## Product architecture
- **Application:** TypeScript on Node.js, one server that serves the staff app, the client portal and these pages.
- **Database:** PostgreSQL with row-level security; every request, job, search, download, notification, report and export is checked for tenant, role, resource and matter on the server.
- **Documents:** private encrypted storage. Every revision keeps a SHA-256 digest.
- **Durable work:** an outbox, leased jobs, idempotency keys, bounded retries and reconciliation of uncertain results.
- **Providers:** identity, email, signing, payments, AI model and bank feeds each have explicit `mock` and `live` modes. A mock result, redirect or UI state never counts as provider confirmation.
- **Hosting:** a protected Vercel preview runs today; production is gated (platform administrators track the remaining items on the go-live readiness page).

## Engines E01–E21
Status words come from executed tests on synthetic data. "Verified" never means production-ready.

| ID | Engine | Status |
|---|---|---|
| E01 | Identity and authentication | partial · blocked (Auth0 tenant and MFA policy) |
| E02 | Firm administration | verified (synthetic) |
| E03 | Intake | verified (synthetic) |
| E04 | Conflicts | verified (synthetic); no fuzzy or entity matching |
| E05 | Engagement | partial · blocked (DocuSign account and consent) |
| E06 | Matter lifecycle | verified (synthetic) |
| E07 | Documents and evidence | verified (synthetic); production key management not chosen |
| E08 | Tasks, deadlines, calendar | verified (ICS export) · live calendar blocked |
| E09 | Client portal | verified (synthetic) |
| E10 | Time and expenses | verified (synthetic) |
| E11 | Billing | verified (synthetic) |
| E12 | Payments and refunds | simulated · blocked (provider contract) |
| E13 | Trust accounting | verified (synthetic funds); live funds disabled by constraint |
| E14 | Reconciliation and bank feeds | verified (synthetic); feeds mock only |
| E15 | AI runtime | verified (mock model) |
| E16 | Workflow orchestration | verified |
| E17 | Governance and approvals | verified |
| E18 | Communications | verified (synthetic) · live email blocked |
| E19 | Analytics | verified (synthetic) |
| E20 | Integrations and migration | partial · blocked (Clio export, credentials) |
| E21 | Audit and compliance | verified; no SOC 2 or ISO claim, no penetration test |

## Core features
- **Role workspaces** for owners, practice managers, lawyers, intake, paralegals and finance, each in its own accent colour.
- **Matter workspace** with owner, next step, blockers, evidence, tasks, deadlines, documents, billing, client portal and a timeline of every recorded action.
- **Intake to close**: inquiry, triage, conflict review, engagement, atomic matter opening, active work, billing, closing, closed, reopened and retention.
- **Candidate deadlines** that stay unverified until a lawyer confirms them against the cited page.
- **Billing**: time, rates, versioned invoices, signed payment webhooks and refunds; finance verifies every payment.
- **Trust accounting** on synthetic funds: separate client ledgers, reconciliation with CSV, OFX/QFX and BAI2 statements, collected-funds holds.
- **Client portal**: scoped, revocable access per matter; exact shared document revisions; messages, files, to-dos, invoices and appointments.
- **Thirteen AI agents** that only propose; see AI agents and governance in the documentation for signed-in staff.

## Roles and permissions
Identity, firm membership, role, matter assignment and profile are separate records. One person may hold several roles; independence is checked by person ID, so nobody reviews their own submission.

| Role | Can | Cannot |
|---|---|---|
| Firm owner | Set policy (access, approvals, AI, escalation); view authorized firm reports | Open a restricted matter without an explicit grant |
| Practice manager | Staff and assign matters, set review and backup coverage, route and escalate | See confidential detail without access |
| Responsible lawyer | Own the matter, confirm critical deadlines, decide within delegated authority, close | Review their own submission when another person is required |
| Reviewing lawyer | Approve, return or reject assigned requests against current evidence | Act outside the assigned scope |
| Assigned lawyer | Prepare work, organize evidence, submit for review | Approve their own work |
| Intake, paralegal, finance | Own their queues; finance verifies payments | Make legal decisions |
| Client (portal) | See their own matters, messages, invoices and shared files by explicit grant | Anything not granted |
| Platform administrator | Operate tenants, readiness and the early-access pipeline | Read tenant matter content |

## Matter lifecycle
Inquiry → Triage → Conflict review → Consultation and engagement → Matter opening → Active → Billing and payment → Closing → Closed ⇄ Reopened → Retention.

Gates belong to people: the conflict decision and engagement authorization (lawyer, on the signed current revision), critical deadline confirmation (lawyer), payment verification (finance) and closure (responsible lawyer). A new party invalidates conflict clearance; a changed scope, term, signer or key document invalidates the related approval.

## AI-native functionality and human approvals
Agents read only the sources they are allowed to, cite the exact evidence revision, and write **proposals**. A proposal becomes an effect only when an eligible person approves that exact proposal and evidence revision; the approval is re-checked at the moment of effect. A firm owner can pause every agent at once and the manual workflow always remains.

## Security and governance
- Server-side authorization on every path, enforced again by PostgreSQL row-level security.
- Staff multi-factor authentication for identity-provider sign-in; demo personas are refused in production.
- Append-only audit history; superseded decisions stay visible.
- Security events recorded for refused, throttled and failed requests without bodies, tokens or matter content.
- Restricted matters are counted, not shown, even to owners and platform administrators without a grant.

## Product limitations
Fido is not production-ready. See [Limitations and open decisions](/docs/product/limitations) for what is simulated, blocked or not built.
