# B39-A — Clause-library ownership and recovery boundary

B38's PostgreSQL 16 CI exposed a release-blocking regression (13 failures): migration
041 forced row-level security even for the non-superuser schema owner. Its clause
rows became invisible to authorized owner verification, and pg_dump refused to
back up the table. The embedded engine alone did not reveal the owner-specific issue.

Migration 043 is additive; 041 and 042 are unchanged. It restores the standard
PostgreSQL schema-owner exemption for this table, consistent with the existing
owner/migration and request connection model. RLS remains enabled, with all three
clause policies, column grants, ownership, and the immutable review/publication
trigger unchanged. A migration preflight rejects an unexpected table or request-role
boundary. No new grants, roles, credentials or policy exceptions are introduced.

The restricted application role must remain neither the owner nor a member of the
owner, and must lack superuser, BYPASSRLS and CREATEROLE. Application requests continue
to use the separate runtime login and transaction-local tenant/person scope. An
owner connection is not an application-request fallback.

Regression evidence:
- Upgrade from 041 to 042 to 043; preserve function identities and definitions,
  table ownership, ACL, all clause policies and trigger definitions; only FORCE changes.
- Prove request RLS is active and unscoped requests see no clause rows; request DDL
  cannot disable RLS.
- Prove authorized schema-owner read, legal-staff visibility, independent review,
  version immutability, cross-tenant, finance and system denials.
- Require the existing real-PostgreSQL lifecycle, recovery and backup/restore tests
  to pass, including a non-superuser migration owner.

Release gate: no pilot certification or migration 043 on synthetic Supabase until
the exact feature-branch real-PostgreSQL CI passes and the staging-only change is
approved. Existing production, main, provider settings and credentials are out of
scope. The hosted worker proof and eight-practice Persona Lab certification remain
separate release gates.

## Follow-up: full schema recovery inventory

B39-A's exact published source passed 575 of 578 PostgreSQL 16 tests, including
all eight practice lifecycles, the clause governance checks and the upgrade.
The three remaining failures came from the next forced-RLS table,
`owner_dashboard_preferences` (migration 040), during pg_dump. Migration 044
restores that table's schema-owner exemption only. Its personal-owner policy,
request-role rights, layout data and cross-tenant isolation stay unchanged.

The full public-table catalog is now tested for owner recovery compatibility;
the only forced-RLS tables in the deployed 42-migration catalog were clauses
and preferences. The encrypted-PostgreSQL recovery drill also persists a real
synthetic personalized layout and checks its exact revision, legal owner
access and denied cross-tenant/non-owner access after restore.

Both additive migrations must pass the full real-PG release workflow before
either is installed in the synthetic Supabase staging project. No new access
grants or changes to the shipped backup/restore commands are introduced.
