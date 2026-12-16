# Data architecture: tables, engines and the end-to-end flow

Current integration baseline: PR #23 `46101147fc978f83d3842c78b67b5b41d2128e35`, after migration 030, 2026-12-16. A fresh synthetic catalogue contains 130 tables: 105 tenant and 25 global. `tests/schema_catalog.test.ts` enforces the catalogue rules on PGlite and PostgreSQL 16. Engine IDs follow `ENGINE_REGISTER.md`; final deployment evidence is in `RELEASE_CERTIFICATION.md`.

## 1. Database shape

| Fact | Value | Enforced by |
|---|---|---|
| Tables | 130 (105 tenant, 25 global) after migration 030; historical migration-022 inventory was 126 | Fresh catalogue read; `schema_catalog` classifies every table |
| Tenant tables | `firm_id` and RLS on; a policy decides rows or the request role has no rights. `auth_sessions`, `document_blobs` and `provider_events` remain owner/security-definer paths with no direct request-role rights | `schema_catalog`, `bypass`, `workspaces` |
| Global tables | Declared class `none` / `read` / `platform` (§3) | `schema_catalog` |
| Roles | Owner (migrations, worker, readiness) and `fido_app` (every request transaction, `set local role`). `fido_app` owns nothing and has no TRUNCATE/TRIGGER/REFERENCES | `schema_catalog`, `bypass` (attacker SQL, RESET ROLE, SET ROLE owner) |
| Keys | Every table has a primary key. Every foreign key has a covering index (022 added 201) | `schema_catalog` |
| Append-only | `audit_events` (trigger), posted trust entries and lines, approved invoice versions, published workflow versions, agent proposals after decision | `workspaces`, `trust`, `billing`, `templates`, `agents` |
| Money | Integer cents. Journals balance in the database. Client ledgers never go below zero. Operating and trust are separate tables and authorities | `trust`, `billing`, `verifyIntegrity` |
| Migrations | Numbered, additive (ADR-004), each in one transaction under an advisory lock, recorded in `schema_migrations` (owner-only since 022) | `serverless` (concurrent cold starts), `ops_readiness` |

## 2. Tables by engine

| Engine | Tables (migration) |
|---|---|
| E01 Identity | `persons`, `identities`, `mfa_factors`, `mfa_recovery_codes`, `auth_sessions` (003), `profiles` (001) |
| E02 Firm administration | `firms`, `memberships`, `role_grants`, `practice_groups`, `practice_group_members` (001); `offices`, `firm_practice_areas`, `firm_policies`, `invitations` (003) |
| E03 Intake | `intake_requests` (001); `firm_counters` (004); `public_intake_submissions` (015) |
| E04 Conflicts | `conflict_checks` (001); `party_aliases` (004) |
| E05 Engagement | `consultations`, `signing_envelopes` (004) |
| E06 Matter lifecycle | `clients`, `matters`, `matter_assignments`, `matter_grants`, `actions`, `approvals` (001); `matter_notes` (007); `workflow_templates`, `workflow_stage_runs`, `workflow_exceptions` (014) |
| E07 Documents | `documents`, `document_revisions` (001); `document_templates`, `legal_holds`, `retention_purges` (007); `document_clauses` (015); `document_blobs` (020) |
| E08 Tasks and deadlines | `tasks`, `deadlines` (001); `task_dependencies`, `deadline_reminders` (007); restricted-task RLS corrected by 030 |
| E09 Client portal | `portal_accounts`, `portal_tokens`, `portal_sessions`, `portal_grants`, `portal_document_shares`, `portal_messages`, `portal_client_tasks`, `portal_appointments`, `portal_consents`, `portal_signatures` (009); `portal_uploads` and read-state changes (027), wiring (028), sign-in index (029) |
| E10–E12 Time, billing, payments | `invoices`, `payments` (001); `billing_rates`, `time_entries`, `expenses`, `invoice_lines`, `credit_notes`, `payment_intents`, `refund_requests`, `disputes`, `settlements`, `provider_events` (008) |
| E13–E14 Trust and reconciliation | `trust_snapshots` (001); `trust_policies`, `trust_bank_accounts`, `trust_ledger_accounts`, `trust_periods`, `trust_transactions`, `trust_approvals`, `trust_journal_entries`, `trust_journal_lines`, `trust_bank_statements`, `trust_statement_lines`, `trust_reconciliations`, `trust_recon_matches`, `trust_recon_exceptions` (002); `trust_period_reopenings` (005); `trust_bank_feeds`, `trust_feed_lines`, `trust_feed_syncs` (026) |
| E15–E17 AI runtime, orchestration, governance | `jobs`, `command_log` (001); `agents`, `firm_agents`, `agent_evals`, `outbox`, `agent_runs`, `agent_tool_calls`, `agent_proposals`, `worker_heartbeats` (010); `worker_runs` (020) |
| E18 Communications | `notifications` (001); `platform_messages` (003); `escalation_policies`, `escalations` (015) |
| E19 Analytics and commercial | `plans`, `subscriptions`, `subscription_events`, `usage_events`, `firm_exports`, `tenant_status_events` (011); `saved_reports` (015) |
| E20 Integrations and migration | `provider_calls`, `mock_provider_state` (001); `migration_projects`, `migration_rows`, `migration_links`, `migration_runs` (006); `migration_quarantine`, `migration_changes` (012); `provider_webhook_events` (016) |
| E21 Audit and operations | `audit_events` (001); `security_events` (013); `ops_alerts` (015); `http_metrics` (020); `schema_migrations` |
| Waitlist (platform) | `waitlist_registrations`, `waitlist_tokens`, `waitlist_events`, `waitlist_notes`, `consent_events`, `rate_limits` (003); `waitlist_demos`, `waitlist_migration_interest` (017) |

## 3. Global table classes

| Class | Meaning | Tables |
|---|---|---|
| `none` | The request role has no rights; only the owner connection uses it | `identities`, `mfa_factors`, `mfa_recovery_codes`, `mock_provider_state`, `http_metrics`, `security_events`, `rate_limits`, `waitlist_tokens`, `worker_runs`, `worker_heartbeats`, `schema_migrations` |
| `read` | Select-only reference data | `agents`, `agent_evals`, `plans` |
| `platform` | RLS policies decide (platform staff, the waitlist flow, or the person themself) | `firms`, `persons`, `consent_events`, `ops_alerts`, `platform_messages`, `platform_staff`, `provider_webhook_events`, `waitlist_demos`, `waitlist_events`, `waitlist_migration_interest`, `waitlist_notes` |

## 4. End-to-end flow (inquiry → close)

Every arrow is a command in one request transaction as `fido_app`, with RLS on, an idempotency key in `command_log`, and an `audit_events` row.

1. **Intake (E03).** A staff inquiry or an accepted `public_intake_submissions` row creates `clients`, `matters` (stage `inquiry`), `intake_requests` and the first `tasks`. A duplicate request with the same key lands on the same matter.
2. **Conflicts (E04).** `conflict_checks` is bound to a hash of the parties. Changing the parties invalidates the decision, and the matter returns to review.
3. **Engagement (E05, E07).** `document_revisions` holds the letter. `signing_envelopes` is mock, and mock evidence never counts outside demo firms.
4. **Opening (E06, E17).** `actions` binds to the exact evidence revision. `approvals` must come from an independent person, checked by person ID. Execution re-checks the roles and evidence at effect time, and a superseded approval stays in audit.
5. **Work (E07, E08, E09).** Workflow-version stages create `tasks` with dependencies, candidate `deadlines` that stay candidate until a lawyer verifies them, and portal shares of an exact revision.
6. **Money (E10–E14).** `time_entries` and `expenses` become an approved `invoices` version. A `payments` row counts only once a signed `provider_events` row verifies it. Trust moves through `trust_transactions`, an independent `trust_approvals` row, and balanced `trust_journal_entries`/`lines`, then three-way reconciliation.
7. **Close (E06, E07).** Closeout blockers check unverified payments, unpaid invoices, trust balances and open disputes. Then come retention and `legal_holds`.

**Agent path, in parallel (E15–E17).** An `audit_events` insert fires a trigger that writes an `outbox` row. `dispatch` checks the release gate, `firm_agents`, the workflow version's permitted agents and the firm pause, then creates `jobs` (leased, bounded attempts, then dead-letter). `agent_runs` and `agent_tool_calls` hold scoped, logged reads. The output is `agent_proposals`, hash-bound, and a person decides. Accepting runs the same deterministic command a person would, so agents only propose.

**Execution host.** A resident worker (`src/worker.ts`) or authenticated Vercel `fido-worker` Schedule targeting `GET /cron/tick`, plus a post-write drain, calls `tickOnce`/`drain`. Node checks the resident heartbeat; Vercel checks durable cron invocation history against the bounded cadence contract. `worker_heartbeats` and `worker_runs` stay separate signals; a manual invocation does not prove recurring cadence. See ADR-024 and `RUNBOOK.md`.

## 5. Open items after migration 030

- **Index builds:** 022 uses plain `CREATE INDEX`, which is safe because no production data exists. After go-live, a new index on a large table should be built `CONCURRENTLY` outside the migration transaction.
- **Performance:** query plans are not yet profiled at realistic volume; synthetic data is too small to rank indexes.
- **Partitioning:** none. `audit_events`, `http_metrics` and `outbox` are the first candidates by growth.
- **Hosted operation:** `fido-staging` already has PostgreSQL, encrypted database storage, a separate runtime login and 30 applied migrations. Existing pooling/capacity, key custody, authenticated transaction/restart behavior, scheduler operation and restore/PITR still need acceptance evidence. Separate `fido` Preview is ephemeral PGlite. A future production database and release remain separately gated.
