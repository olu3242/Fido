# B36 · Owner Intelligence

## User journey
Open **Owner** in the firm workspace navigation. Select a practice, current matter stage and 30-, 90- or 365-day period. Select a stage or practice category in the respective chart to cross-filter the entire dashboard. Clear returns to the default filters.

Open **Customize dashboard** to preview an executive, operations, financial or governance preset. Enable/disable widgets, choose a supported chart or table, select half/full width, and move widgets up/down. Save stores one personal versioned layout for the active owner and firm, available from another signed-in device. The default is the executive layout; preview changes are not saved until submitted. Concurrent edits are rejected using a revision; reload before retrying. Required AI controls, missing-owner/next-action indicator and restricted-matter boundary remain outside the customizable grid.

## Data dictionary and scope

All analytics use the existing RLS session and explicitly require full matter visibility; the finance-only matter header does not expand legal analytics. Only the established firm-wide restricted record count is shown when both categorical filters are unfiltered, never hidden identities or category distribution. Counts are not legal advice or predictions.

| Widget | Definition |
| --- | --- |
| Performance / activity | Open matter snapshot; matter creation/open/close dates within UTC period, broken into six intervals. Uses current stage/practice cohorts, not historic transition events. |
| Pipeline / practice mix | Current open stages; workflow-bound practice key or legacy matter key. Unrecognized keys grouped as Other / legacy. |
| Task workload | Open tasks on visible open matters: overdue, 0–6 days, later or unscheduled, and completed tasks in period on filtered matters. |
| Financial | Non-void USD invoices with a recorded send timestamp in period; current outstanding after approved credits/verified or simulated payments and refunds, limited to sent/partially paid/disputed USD invoices; verified live net and simulated mock net separately by verification date. Not profit, bank reconciliation or trust balances. |
| Coverage | Visible open matters assigned to responsible lawyers; no inferred billable hours or utilization. |
| Governance | Proposed actions and agent proposals, superseded approvals in period, candidate deadlines. |
| Blockers / waiting | Visible open matter records and pending client portal items; detail links use existing permission-checked routes. |

Filtered CSV is aggregate-only, includes explicit UTC interval, filters, units and billing cents; no client/matter IDs, personal layout or restricted details. The existing report builder supports further authorized reporting.

## Persistence and safety
Migration 040 adds one composite-key preference row per member, RLS enabled and forced, current active owner role required, no delete or anonymous/API-role grant. A validated allowlist caps ten widgets; no executable expressions, arbitrary SQL, access overrides or financial data stored in preferences. Save and export emit audit events. CSRF and same-origin enforcement reuse the existing session controls. No third-party analytics dependency or Power BI embedding/license required.

## Release boundary
Local test certification does not authorize deployment. Publish only on the approved Fido feature branch; install migration 040 only in the verified synthetic Supabase staging database; deploy a protected Preview and verify. No main merge, production deploy, existing staging alias change, or real client-data migration.
