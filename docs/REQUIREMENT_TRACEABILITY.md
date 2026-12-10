# Requirement traceability

**Status:**
- **verified:** an executed test proves it.
- **partial:** some criteria are tested.
- **missing:** nothing is built.

Tests: `WS` = `tests/workspaces.test.ts`, `HT` = `tests/http.test.ts`, `TR` = `tests/trust.test.ts`, `LP` = `tests/landing.test.mjs`, `ID` = `tests/identity.test.ts`, `WF` = `tests/workflow.test.ts`, `MG` = `tests/migrate.test.ts`.

| Req | Acceptance (PRD §5) | Code | Tests | Status |
|---|---|---|---|---|
| R01–R04 | Two firms stay separate across search, downloads, jobs, exports | `001_core.sql` RLS, `src/db/client.ts`, `src/workspaces/read.ts` | WS cross-firm, non-member, deactivated; HT search, downloads; TR confidentiality | partial: search, downloads and tables verified. Jobs and exports not built. Staff invitation and MFA missing. |
| R05–R09 | Replay creates one inquiry; added party blocks engagement | schema `intake_requests`, `conflict_checks` | — | missing (W04) |
| R10–R14 | Old envelope cannot clear opening | `approvals` bound to revision; `read.ts` blockers | WS "PRD §7 state…" | partial: state verified. Signing and opening commands missing. |
| R15–R17, R40 | Unverified date stays candidate | `deadlines` | WS "candidate deadline…" | partial: display verified. Verification command missing. |
| R18–R20 | Two-client isolation; revoked grant denies | `matter_grants` | WS grant revocation (staff) | partial: portal missing |
| R22–R24, R41 | Payment matched to account, amount, currency, invoice | `invoices`, `payments` | WS "mock payments…", finance access | partial: matching and verification command missing |
| R25–R26 | Operating and trust balances never mixed | `trust_snapshots`, `002_trust.sql`, `src/trust/ledger.ts` | TR 1–12 | partial: native foundation verified on synthetic data. External import missing. |
| R31–R39 | Dry-run import reconciles counts | — | — | missing |
| R48 | Candidate cites page; inaccessible source yields nothing | seeded `actions` with sources | WS candidate deadline; HT wall | partial |
| R49 | Approve rev 1, replace evidence, old approval rejected, rev 2 approved, one effect | approvals by revision; trust `tx_hash` | WS PRD §7; TR approvals, revocation | partial: effect-time re-check verified for trust |
| R50 | Unauthorized user cannot see or act | review queue read model | HT owner cannot open others; TR non-staff | partial: acting missing |
| R51 | Duplicate or timeout causes no duplicate effect; firm pause | trust idempotency, row locks, pause | TR idempotency, concurrency, pause | partial: generic worker missing |
| R52 | Intake→closure with approved synthetic provider evidence | — | — | missing |
| R53 | Unauthorized external effect blocks release | — | — | missing |

| BR | Metric | Evidence | Status |
|---|---|---|---|
| BR1 | No matter without owner and next action | WS "BR1…" | verified (seed) |
| BR2 | Block approvals on stale evidence | WS PRD §7; TR stale hash | verified (state + trust) |
| BR3 | Faster reviewer source lookup | — | missing (needs a pilot measurement) |
| BR4 | One flat-fee engagement end to end | — | missing (W04–W07) |
| BR5 | AI assistive, firm-controlled; pause works | TR agent approval + pause | partial |
| BR6 | Cross-firm and restricted leakage = 0 | WS, HT, TR confidentiality | verified (synthetic) |

## CLAUDE.md required tests
| Test | Status |
|---|---|
| Owner/manager/lawyer handoffs | missing (needs W04 commands) |
| Role-combination independence | verified (WS) |
| Restricted matter | verified (WS, HT, TR) |
| Cross-firm | verified (WS, HT, TR) |
| Grant revocation | verified (WS, HT) |
| Evidence-revision invalidation | verified as state (WS); trust hash (TR) |
| Candidate deadline | verified (WS) |
| Duplicate request = one matter | missing |
| Idempotent jobs | trust only (TR) |
| Stale action after revocation | verified (HT sessions; TR approver revoked) |
| Simulated payment verification | display only (WS) |
| Closeout blockers | missing |
| Responsive nav, carousel, keyboard | verified (LP) |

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
| MIG: other sources (MyCase, PracticePanther, …) | — | MG "Unsupported source" | missing (labeled planned on the landing page) |
| B02 lifecycle commands, CSRF, idempotency over HTTP | `src/workflow/commands.ts`, `src/http/routes.ts` | WF (14) | verified |
| B03 trust workspace, reopening, export | `005_trust_ops.sql`, `src/trust/ledger.ts`, `views_trust.ts` | TR 13–15, WF HTTP trust | verified (synthetic) |
