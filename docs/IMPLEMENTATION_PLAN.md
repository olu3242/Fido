# Implementation plan

**Ordering:** Waves follow dependency order. Each wave is independently testable and committed on its own.

**Status values:**
- **done (verified):** its tests were executed and passed.
- **foundation:** service and schema exist, but the UI or workflow is pending.

| Wave | Scope | Depends on | Status | Exit criteria |
|---|---|---|---|---|
| W00 | Discovery, baseline, gap register, ADRs | — | done | Baseline 30/30 tests and tsc green before changes |
| W01–W02 | Landing v1, seeded workspaces with RLS | — | done (verified) | Commits 35b6749, 9341523 |
| W03A | Brand preservation, asset library, landing enhancement | W01 | done (verified); 6 photos blocked | `tests/landing.test.mjs` 11/11 |
| W08 (foundation) | Native trust schema, invariants, ledger service, reconciliation | W02 | foundation (verified on synthetic data) | `tests/trust.test.ts` 12/12 on PGlite and PostgreSQL 16 |
| W03B (B01) | Identity: sessions, MFA, OIDC contract, invitations, onboarding, staff admin, waitlist | W02 | done (verified); production IdP blocked | b97c9fd · `identity.test.ts` 10/10 |
| W04 (B02) | Intake → conflicts → engagement → signing evidence → atomic opening | W03B | done (verified, synthetic); live signing blocked | 983afb1 · `workflow.test.ts` |
| W05 (B02, B04) | Tasks, deadlines, documents, templates, notes, holds | W04 | done (verified, synthetic) | 9a95de7 · `ops.test.ts` 6/6 |
| W06 (B05) | Client portal | W05 | done (verified, synthetic); email mock | 1c00a66 · `portal.test.ts` 4/4 |
| W07 (B06) | Time, rates, invoices, payments (mock), verification, refunds, disputes, payouts | W05 | done (verified, mock provider); live provider blocked | fde3da0 · `billing.test.ts` 8/8 |
| W08 UI (B03) | Trust workspace, period close/reopen, export | W08 | done (verified, synthetic) | 16b26f1 · `trust.test.ts` 15/15 |
| W09 | Bank statement formats | W08 | not started (needs real formats) | — |
| W10 (B07) | Agent runtime, outbox worker, evaluation gate | W04 | done (verified, mock model) | 76210c6 · `agents.test.ts` 8/8 |
| B08 | Plans, seats, entitlements, tenant lifecycle, firm export | W03B | done (verified, synthetic) | e4fbb80 · `commercial.test.ts` 5/5 |
| W11 (B09 / MIG) | Migration ops; integrations | W07 | migration ops done; other sources and connectors blocked | 729ee19, 8b3567e · `migrate*.test.ts` 10/10 |
| B10 | Probes, metrics, security events, preflight, backup/restore, a11y | all | done (verified locally); hosting blocked | 7d9fadc · `ops_readiness` 7, `app_a11y` 4 |
| E2E | Inquiry → retention, both engines | all | done | 9a4dd31 · `e2e.test.ts` |
| B11 | Versioned workflow templates (G28) | W05 | done (verified, synthetic) | ee5983d · `templates.test.ts` 7/7 |
| B12 | Public intake, escalations, report builder, clauses, office scope, policy editor, alerts | B11 | done (verified, synthetic) | 8af2f58 · `gaps.test.ts` 7/7 |
| B13 | Provider adapters behind approval gates | B12 | sandbox-ready; credentials blocked | bda8dda · `providers.test.ts` 8/8 |
| B14 | Container, worker, drain, Railway configs, rollback | B13 | verified locally; deploy awaits approval | d1be869 |
| B15 | Security sweeps, load test | all | done (S1–S4 fixed) | c18d779 · `security.test.ts` 5/5 |
| B16 | Clio migration | W11 | **blocked**: no authorized export | — |
| B17 | Waitlist operations | W03B | done (verified, mock email); release blocked | d9b9bcc · `waitlist_ops.test.ts` 5/5 |
| B18 | Pilot inquiry → retention, 13 agents | all | done (synthetic; S5–S6 fixed) | 3eb4d69 · `pilot.test.ts` |
| W12 | Release certification | all | NO-GO for live; see RELEASE_CERTIFICATION.md | — |

## Remaining work, in dependency order
1. Owner approvals: staging deploy on Railway; `main` from `4c3c814` and a draft PR.
2. Credentials per provider (Auth0, Resend domain, DocuSign JWT, Stripe, Anthropic); run live probes; certify one provider at a time.
3. LawPay contract documentation and sandbox; then the adapter.
4. Authorized Clio export → GOLDEN-14 (B16).
5. Privacy policy, contact/terms, photo rights → waitlist release.
6. Definitions for E01–E21, WL01–20, MIG01–25 to map traceability.
7. Bank statement formats; distributed tracing; independent pentest; CI scanning; Texas legal/accounting review.
