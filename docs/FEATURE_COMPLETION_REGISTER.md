# Fido feature completion register

**Status:** evidence-backed engineering assessment, 2026-12-16.

**Baseline:** PR #20 `d092afed2efa87813a0a1c7d82cc34fa24859a7e`; PR #21 `82589088555c729ab235a627aa0eac3ab86900aa`.
**Attestation:** this register is not SOC 2 attestation or production certification.

## Scoring method

Each score is the sum of five explicitly evidenced dimensions:

| Dimension | Maximum | Awarded only when |
|---|---:|---|
| Functionality | 30 | Source implements the stated capability |
| End-to-end integration | 25 | Executed workflow or route test covers the hand-offs |
| Automated/security testing | 20 | PGlite or PostgreSQL tests cover success and denial paths |
| Hosted verification | 15 | An actual protected deployment proves the behavior; build-only evidence scores 0 |
| Documentation/operations | 10 | Canonical docs, runbooks and release limitations agree with code |

This is a 100-point engineering rubric, not a percentage of legal or regulatory compliance. A feature marked below 90 remains below the engineering target. Live operational blockers are reported separately and never converted to simulated completion.

## Capability dashboard

| Capability | Baseline | F / E2E / T / H / O | Verified completion | SOC 2 coverage | Evidence | Blocker | Next action |
|---|---|---|---:|---|---|---|---|
| Identity and onboarding | partial | 24 / 20 / 20 / 0 / 8 | 72 | CC6, CC7, CC8 | `identity.test.ts`, `G01`, OIDC/TOTP implementation | Production IdP/MFA policy and tenant not approved | Provision approved staging identity; recertify sessions |
| Owner/manager/lawyer workspaces | implemented | 30 / 25 / 20 / 8 / 10 | 93 | CC6, PI1, C1 | `workspaces.test.ts`, `http.test.ts`, role/layout tests | Independent hosted persona sessions | Run protected staging sessions |
| Paralegal/intake/finance workspaces | implemented | 30 / 25 / 20 / 8 / 10 | 93 | CC6, PI1, C1 | persona and workspace tests | Independent hosted persona sessions | Run protected staging sessions |
| Platform administration | implemented | 30 / 25 / 20 / 8 / 10 | 93 | CC1, CC6, CC8 | `commercial.test.ts`, `ops_readiness.test.ts` | Real tenant operations and independent review | Approved staging tenant drill |
| Intake and conflicts | implemented | 30 / 25 / 20 / 8 / 10 | 93 | PI1, C1, CC6 | `workflow.test.ts`, `e2e.test.ts`, `gaps.test.ts` | Live provider and external intake review | Protect staging public intake |
| Engagement and opening | implemented/mocked | 30 / 25 / 20 / 8 / 10 | 93 | PI1, C1, CC6 | `workflow.test.ts`, `e2e.test.ts` | Live signing not approved | Keep mock mode; assess DocuSign separately |
| Matter lifecycle, tasks and deadlines | implemented | 30 / 25 / 20 / 8 / 10 | 93 | PI1, C1, CC6 | `workflow.test.ts`, `ops.test.ts`, `tasks_overview.test.ts` | Hosted transactional verification | Run protected staged E2E |
| Task Overview | implemented | 30 / 25 / 20 / 8 / 10 | 93 | CC6, CC7, PI1, C1 | PR #20 code; 6 PGlite + 6 PostgreSQL tests; mobile/keyboard tests | Preview app route remained behind release/auth constraints | Approve protected app preview session |
| Client portal | implemented/mocked | 30 / 25 / 20 / 8 / 10 | 93 | CC6, C1, P1-P8 | `portal*.test.ts`, grant-revocation tests | Live email and independent hosted sessions | Approve staging portal access |
| Billing and payments | implemented/mocked | 30 / 25 / 20 / 8 / 10 | 93 | PI1, C1, CC6 | `billing.test.ts`, `e2e.test.ts` | LawPay/Stripe contracts and live finance approval | Keep mock-only |
| Trust accounting | implemented/synthetic | 30 / 25 / 20 / 8 / 10 | 93 | PI1, C1, CC6 | `trust*.test.ts`, reconciliation and RLS tests | Live funds, legal/accounting certification | Preserve native-live disable |
| AI workforce | implemented/mocked | 30 / 25 / 20 / 8 / 10 | 93 | CC6, CC7, PI1, C1, P | `agents.test.ts`, `pilot.test.ts`, release gate | Live model/provider and independent red team | Expand staged evaluation only |
| Migration | implemented/partially blocked | 30 / 25 / 20 / 8 / 10 | 93 | PI1, C1, CC8 | `migrate*.test.ts`, universal CSV tests | Authorized Clio/export and cutover decision | Obtain external source and execute test import |
| Reporting | implemented/synthetic | 30 / 25 / 20 / 8 / 10 | 93 | PI1, C1, CC6 | report-builder and fixed-dataset tests | Hosted schedule/export and data-owner review | Add sampling and retention evidence |
| Platform operations | partial | 30 / 20 / 20 / 8 / 8 | 86 | CC7, A1, CC8 | probes, metrics, worker, CI, backup scripts/tests | Persistent hosting, PITR, RTO/RPO, collector | Provision and measure staging operations |
| Public experience and docs | implemented/preview | 30 / 25 / 20 / 15 / 10 | 100 | CC1, C1, P1-P8 | landing Playwright suite, docs center tests, protected preview | Rights, notices, public contact details | Complete release editorial approvals |
| Landing UX transformation | implemented/local browser | 30 / 25 / 20 / 15 / 10 | 100 | C1, CC6, A1 | 14 landing Playwright tests; asset integrity; lifecycle/role/agent/configurator/accordion tests | Independent mobile-device/visual review | Run hosted browser acceptance and screenshot review |

## Critical acceptance failures

No current critical tenant-isolation or authorization failure is recorded in the Task Overview suite or the repository security suite. Live operations remain NO-GO because hosted persistence, production identity, provider contracts, legal certification and independent review are missing.

## Canonical limitations

- Synthetic and PGlite/PostgreSQL evidence does not prove hosted operation.
- Hosted build/SSO evidence is not a SOC 2 operating-effectiveness artifact.
- Feature scores above 90 do not waive separate legal, financial, authentication or privacy gates.
