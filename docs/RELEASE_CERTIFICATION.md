# Release certification

**Decision: NO-GO** for any production, live-client or live-funds release. This holds as of 2026-12-10. The demo build can be shown with synthetic data, labeled.

| Gate | Status | Reason |
|---|---|---|
| Authorization (tenant, wall, grants) | pass (synthetic) | Workspace and HTTP suites pass on PGlite and PostgreSQL 16 |
| Production identity + staff MFA | **fail** | Not built (W03B). Demo sign-in is refused in production. |
| Transactional workflows (intake→close) | **fail** | Not built (W04–W05) |
| Providers live mode | **fail** | No live provider is configured; all providers are mock |
| Payments | **fail** | Mock only. Production payments must not be activated. |
| Trust: external authority | **fail** | Snapshot display only, with no verified import |
| Trust: native authority | **fail** | Ledger invariants are verified on synthetic data. `funds_mode='synthetic'` is enforced by constraint. These are still needed: independent financial certification, jurisdiction rules review (pilot firm), UI, and an operational runbook. |
| Agent evaluation (R53) | **fail** | Not built |
| Backups/restore, observability | **fail** | Not built |
| Visual assets | **fail for public launch** | Usage rights for the photographs are unverified; 6 of 12 photographs are missing |
| Compliance claims | n/a | No certification is claimed anywhere; `landing.test.mjs` bans such claims |

**Decisions reserved for the owner (not made by engineering):**
- Pilot jurisdiction.
- Trust authority per account.
- Live-funds enablement.
- Payment provider.
- Identity provider.
- Photograph licensing.
- Public contact details and policies.
