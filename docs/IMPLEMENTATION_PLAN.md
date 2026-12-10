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
| W05 (B02) | Tasks, deadline verification, close/reopen/retention; document upload | W04 | partial: lifecycle verified; upload UI missing | 983afb1 |
| W06 | Client portal, messaging, file sharing, notifications | W05 | not started | Two-client isolation. A revoked grant denies access. |
| W07 | Flat fee, hosted payment (mock/live), finance verification, refunds | W05 | not started | Payment is matched on account, amount, currency and invoice. Mock is never confirmation. |
| W08 UI (B03) | Trust workspace, period close/reopen, export | W08 | done (verified, synthetic); trust agent proposals not built | 16b26f1 · `trust.test.ts` 15/15 |
| W09 | Bank reconciliation imports (real statement formats) | W08 | not started | Exceptions are explained before period close. |
| W10 | Agent runtime: outbox worker, proposals, invalidation, evaluation (build step 4) | W04 | not started | Duplicate or timeout causes no duplicate effect. Firm pause works. Unauthorized effects block release. |
| W11 (B09 / MIG) | Migration foundation; integrations, reporting, backups/restore | W07 | partial: migration foundation verified; rest not started | 729ee19 · `migrate.test.ts` 6/6 |
| W12 | Release certification, gap table (build step 5) | all | not started | RELEASE_CERTIFICATION.md all GO |

## Next batches (directive B04–B10), in dependency order
1. **B06/W07 billing:** invoice commands, time/expense, payment adapter contract (mock/live), finance verification, refunds → GOLDEN-12, GOLDEN-10 (provider event dedup).
2. **B05/W06 portal:** client identity, grants, messages, file sharing → GOLDEN-11.
3. **B07/W10 agent runtime:** outbox worker, timeouts and reconciliation of uncertain results, pause → GOLDEN-13.
4. **B04 matter ops:** document upload, deadline creation, templates, notifications delivery.
5. **B08 platform:** subscriptions/entitlements, tenant admin console.
6. **B09:** verify Clio export columns against a real export (needs a sample export from the owner), integrations, reports.
7. **B10 resilience:** backups/restore drill, observability, retention/legal holds, certification.
