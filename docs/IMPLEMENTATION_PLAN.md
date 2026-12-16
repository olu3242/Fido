# Implementation plan

**Current integration:** PR #23 at `46101147fc978f83d3842c78b67b5b41d2128e35`, 2026-12-16. PR #20–#22 and the original wave commits below are preserved history. Dated wave test counts are original evidence; `RELEASE_CERTIFICATION.md` records the current delivered head, CI, deployments and limitations.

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
| W09 | Bank statement formats | W08 | CSV, OFX/QFX and BAI2 implemented and tested synthetically; real bank exports remain unverified | `trust_statements`, `trust_feeds`; E14/G15 |
| W10 (B07) | Agent runtime, outbox worker, evaluation gate | W04 | done (verified, mock model) | 76210c6 · `agents.test.ts` 8/8 |
| B08 | Plans, seats, entitlements, tenant lifecycle, firm export | W03B | done (verified, synthetic) | e4fbb80 · `commercial.test.ts` 5/5 |
| W11 (B09 / MIG) | Migration ops; integrations | W07 | migration ops done; other sources and connectors blocked | 729ee19, 8b3567e · `migrate*.test.ts` 10/10 |
| B10 | Probes, metrics, security events, preflight, backup/restore, a11y | all | done locally; existing PostgreSQL staging available, hosted scheduler/recovery acceptance incomplete | Historical `7d9fadc`; current `ops_readiness`, `serverless`, `app_a11y` |
| E2E | Inquiry → retention, both engines | all | done | 9a4dd31 · `e2e.test.ts` |
| B11 | Versioned workflow templates (G28) | W05 | done (verified, synthetic) | ee5983d · `templates.test.ts` 7/7 |
| B12 | Public intake, escalations, report builder, clauses, office scope, policy editor, alerts | B11 | done (verified, synthetic) | 8af2f58 · `gaps.test.ts` 7/7 |
| B13 | Provider adapters behind approval gates | B12 | sandbox-ready; credentials blocked | bda8dda · `providers.test.ts` 8/8 |
| B14 | Container, worker, drain, rollback (Railway configs removed in V01) | B13 | verified locally; container kept for CI | d1be869 |
| B15 | Security sweeps, load test | all | done (S1–S4 fixed) | c18d779 · `security.test.ts` 5/5 |
| B16 | Clio migration | W11 | **blocked**: no authorized export | — |
| B17 | Waitlist operations | W03B | done (verified, mock email); release blocked | d9b9bcc · `waitlist_ops.test.ts` 5/5 |
| B18 | Pilot inquiry → retention, 13 agents | all | done (synthetic; S5–S6 fixed) | 3eb4d69 · `pilot.test.ts` |
| V01–V05 | Vercel architecture, PostgreSQL storage/queue/metrics, cron + after-write drains, env isolation, CI scanning, DocuSign JWT, trace context, bypass tests | B18 | done (verified locally + PG16) | df03010 · `serverless` 8, `bypass` 5 |
| V06 | Protected Vercel preview | V05 | Git-linked `fido` and `fido-staging` Preview deployments exist; original production-branch setup blocker is historical | Current exact-head evidence in RELEASE_CERTIFICATION.md; historical guard `dpl_3Xtj3mdpteLrPrFB5BPyiEieNTtu` |
| V07 | Hosted certification | V06 | PostgreSQL/restricted login/30 migrations available on `fido-staging`; scheduler activation/invocation, authenticated durability and recovery remain unverified | ACCEPTANCE_SCENARIOS.md, RUNBOOK.md; native Schedules/readiness changes need final CI/deployment evidence |
| V08 | Independent waitlist launch | V07 | blocked: privacy/terms/contact (draft written), photo rights, Resend | WAITLIST_REQUIREMENTS.md |
| V09 | Controlled pilot | V08 | NO-GO | — |
| W12 | Release certification | all | NO-GO for live; see RELEASE_CERTIFICATION.md | — |

## Remaining work, in dependency order
1. Preserve the existing `main`/Preview separation and use PR #23 for integration; `main` and Git-linked Preview deployments already exist. Confirm the exact target project and branch, current CI and protection before deployment. Do not recreate the historical setup or merge/promote production.
2. Validate existing `fido-staging` PostgreSQL, restricted login and encrypted storage. Deploy the runtime-specific worker readiness and native `fido-worker` Schedule; obtain authenticated CLI/Schedules access, explicitly target the Preview branch, verify invocation and separately record enabled recurring cadence. Existing staging secrets are configured; do not treat the separate `fido` project's missing keys as global infrastructure absence. Then execute authorized hosted acceptance (ACCEPTANCE_SCENARIOS.md), including key custody, restart and restore evidence. Browser destination approval remains declined.
3. Credentials per provider (Auth0, Resend domain, DocuSign JWT, Stripe, Anthropic). Run the live probes and certify one provider at a time.
4. LawPay contract documentation and sandbox, then the adapter.
5. An authorized Clio export → GOLDEN-14 (B16).
6. Owner approval of privacy, terms and contact (draft in `docs/legal/`) and of photo rights → waitlist release.
7. Remaining items:
   - real bank statement/export samples beyond the implemented synthetic CSV/OFX/QFX/BAI2 parsers;
   - a trace collector;
   - an independent penetration test;
   - Texas legal and accounting review;
   - document transfer (MIG11) and chunked import jobs (MIG15).

The checked first-class CLI 69.4 Schedules commands require a valid login. The existing CLI 54 generic API client did authenticate a read against `fido-staging`'s explicit Preview branch and found an empty default schedule namespace; therefore CLI access is not universally blocked. Existing MCP deployment tools lack dedicated Schedules management. Deploy the reviewed definition, inspect the exact branch, then use a supported authenticated management path for authorized activation/invocation. Native Preview schedules begin inactive; manual invocation proves route execution only. A commercial pilot, changed cadence, provider spending and production resources still require the applicable owner/plan approvals.
