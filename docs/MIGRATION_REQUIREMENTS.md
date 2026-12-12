# Migration requirements MIG01–MIG25

As of 2026-12-10. Code lives in `src/migrate/{service,profiles,csv}.ts` and `src/http/views_migrate.ts`, plus the migration agent in `src/agents/registry.ts`. Migrations are 006 and 012. Tests are `tests/migrate.test.ts` (M) and `tests/migrate_ops.test.ts` (MO). Status comes from executed tests on synthetic files only. No real customer export has been processed.

Standing rules: imported content is untrusted data. Passwords, MFA secrets and session tokens are never migrated. No migration step or agent changes trust accounting authority. Unresolved rows are quarantined.

| ID | Requirement | Code | Tests | Status | Missing / next |
|---|---|---|---|---|---|
| MIG01 | Source registry | `PROFILES` in `profiles.ts` (`universal_csv` verified, `clio_csv` marked unverified) | M "access … Clio profile is labeled unverified" | partial · blocked | Only 2 profiles; Clio columns need a real export (GOLDEN-14) |
| MIG02 | Adapter contracts | `Profile` type, `mapHeaders` | M "stage → dry run …" | partial | File adapters only; no API adapter contract |
| MIG03 | Authorized connections | — | — | blocked | Needs a source vendor's API access and OAuth app approval |
| MIG04 | Secure uploads | `/app/migrate` multipart with CSRF, role check, size limit (`UPLOAD_MAX`) | M "HTTP: … CSRF on commands" | verified (synthetic) | — |
| MIG05 | Schema discovery | `mapHeaders` alias matching; missing columns refused | M "validation: missing columns refused" | partial | No inference for unknown layouts |
| MIG06 | Canonical mapping | `profiles.ts` → client, matter, trust_balance | M "stage → dry run …" | verified (universal CSV) | Clio mapping unverified |
| MIG07 | AI mapping | Migration agent flags error rows (`mapping_suggestion`) | agents (eval `migration/errors`) | partial | Agent flags errors only; it does not propose column mappings |
| MIG08 | Transformation | `csv.ts` (BOM, CRLF, quotes, control-character removal), normalization in `stage` | M "CSV parsing …" | verified | — |
| MIG09 | Deduplication | Email match links an existing client | MO "dedup …" | verified | No fuzzy name matching |
| MIG10 | Relationships | Matters resolve their client by source ID; orphans quarantined | M, MO "quarantine …" | verified | — |
| MIG11 | Document transfer | — | — | missing | Needs a source with document export and the storage choice (ADR-020) |
| MIG12 | Dry run | `dryRun` writes nothing live | M "stage → dry run (no live change) …" | verified | — |
| MIG13 | Validation and exceptions | Row errors block approval; quarantine list | M "validation …", MO "quarantine …" | verified | — |
| MIG14 | Approval | `approve` binds to the plan hash; a different owner must approve; stale plans are void | M, MO "stale plans …" | verified | — |
| MIG15 | Durable jobs | Import runs in one transaction | M | partial | Import is synchronous; large files need chunked jobs on the PG queue |
| MIG16 | Idempotency | `migration_links` keyed by source and ID; a re-import creates nothing new | M "… idempotent import …" | verified | — |
| MIG17 | Incremental sync | Changed source fields update unchanged records; Fido-side edits become conflicts | MO "incremental sync …" | verified | — |
| MIG18 | Financial reconciliation | `reconcile` reports trust balance totals | M | partial | No invoice/AR history import or ledger-level parity |
| MIG19 | Trust reconciliation | Source trust balances are reported by the migration, which never posts. A firm owner or manager who is a trust approver prefills one `opening_balance` proposal per source balance (`proposeOpeningsFromMigration`, migration 025); a different trust approver approves each, then it posts | M, trust, trust_opening | verified (synthetic) | Negative or zero source balances and rows whose matter was not imported are listed and skipped; real source exports untested |
| MIG20 | Rollback and recovery | `migration_rollback()` removes exactly what was created and reverts updates; refused after activity | M "rollback …", MO | verified | — |
| MIG21 | Cutover | Owner-only; needs clean reconciliation and empty quarantine; trust authority unchanged | M, MO | verified | — |
| MIG22 | Audit | `migration_runs` per stage, dry run, approve, import, reconcile, rollback, cutover | M | verified | — |
| MIG23 | Staff onboarding | Staff invitations (`identity`), not migration-specific | identity | partial | No staff import from a source system |
| MIG24 | Progress dashboard | `overview` + `/app/migrate` | M "HTTP: /app/migrate …" | verified (synthetic) | — |
| MIG25 | Reports and exports | Run results viewable; firm export (`commercial`) | M, commercial | partial | No downloadable migration report |

Summary: 14 verified, 9 partial, 1 blocked (MIG03), 1 missing (MIG11). GOLDEN-14 (Clio parity) stays blocked until a real Clio export is available.
