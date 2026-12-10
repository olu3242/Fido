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
| W03B | Production identity: OIDC provider (mock/live), staff MFA, invitations, session store, authorization certification matrix | W02 | next | Demo sign-in stays dev-only. MFA is required for staff. The permission matrix has a test per role × action. |
| W04 | Transactional intake → conflicts → engagement → signing evidence → atomic opening (build step 3) | W03B | not started | Replay creates one inquiry. An added party blocks engagement. An old envelope cannot clear opening. |
| W05 | Tasks, deadline verification, document upload, lifecycle close/reopen | W04 | not started | Candidate stays candidate until a lawyer verifies it. Closeout blockers. |
| W06 | Client portal, messaging, file sharing, notifications | W05 | not started | Two-client isolation. A revoked grant denies access. |
| W07 | Flat fee, hosted payment (mock/live), finance verification, refunds | W05 | not started | Payment is matched on account, amount, currency and invoice. Mock is never confirmation. |
| W08 (UI) | Trust workspace, statement import, period close UI, trust agent proposals | W07 | not started | Staff-only. The wall holds. No live funds. |
| W09 | Bank reconciliation imports (real statement formats) | W08 | not started | Exceptions are explained before period close. |
| W10 | Agent runtime: outbox worker, proposals, invalidation, evaluation (build step 4) | W04 | not started | Duplicate or timeout causes no duplicate effect. Firm pause works. Unauthorized effects block release. |
| W11 | Integrations, import/export, reporting, backups/restore | W07 | not started | A dry-run import reconciles counts. |
| W12 | Release certification, gap table (build step 5) | all | not started | RELEASE_CERTIFICATION.md all GO |

## Next batch: W03B
1. Migration `003_identity.sql` (additive):
   - `identities` (provider, subject)
   - `mfa_factors`
   - `invitations` (token hash, expiry, single use)
   - `sessions` (server-side, revocable)
2. `src/auth/provider.ts` with `mock` and `live` OIDC modes. The mock is labeled and refused in production, as the demo sign-in already is.
3. A TOTP factor for staff, with recovery codes stored hashed.
4. A permission matrix test covering every role × action × scope.
