# B48 — Account for tracked time within a fixed fee

## Why

A synthetic hosted lifecycle recorded counsel time on an estate-planning matter whose published workflow uses a fixed fee. The exact approved invoice excluded hourly line items, as designed. After the mock payment was verified, the time entry still blocked closeout. Creating a second charge would be incorrect; bypassing the closeout control would lose accountability.

## Workflow

1. Record work and its historical rate normally. Non-billable work remains visible and does not need fee inclusion.
2. Draft the invoice using the matter's bound published flat-fee definition.
3. Have the responsible lawyer independently approve the exact invoice version; send it through the configured delivery path.
4. On Billing, finance or an authorized owner reviews an eligible time entry, the specific invoice number and version, and records a reason using **Include in flat fee**.
5. The system links that entry to the existing reviewed invoice, records the reason, actor, timestamp, version and hash, and shows it under **Time included in flat fees**. Time, rate, historical tracked value, invoice lines, invoice totals, payments and balance are unchanged.
6. The normal matter closeout command still checks every other required task, deadline, unbilled expense, unresolved balance and applicable guard. Inclusion is not approval to close.

Inclusion is available only for unchanged billable unbilled entries on open configured flat-fee matters (active, closing or reopened) and on the same tenant/matter's exact approved sent, partially paid, paid or simulated-paid flat invoice. Counsel without finance/owner authority, unrelated firms, stale versions, unsent invoices, non-billable entries and hourly matters cannot use this transition. A same-input replay is idempotent. The request role cannot edit an included entry after the transition. The invoker database trigger audits that transition even if called directly under the request role; it does not broaden RLS, access, or privileges.

## Deployment boundary

Migration 045 is additive: it expands the time status constraint and introduces nullable inclusion metadata, a constraint, and an invoker-only guard. It does not backfill or reclassify existing time, invoices or payments. Apply only to the authorized staging database using the existing migration ledger and verify the pre-existing RLS and privilege boundaries. New application code is released after the migration is present. An earlier build can continue operating with the additive schema; do not remove the migration or erase recorded inclusion history as a rollback.

## Certification

The regression suite covers both configured fixed-fee practice areas, the six hourly practice paths, HTTP authorization, direct request-role SQL denial, exact invoice binding, preservation of invoice rows and line items, audit counts, idempotency and controlled closure/retention. The recovery snapshot includes time entries, invoices and invoice lines. A hosted synthetic rerun must additionally verify the original blocked matter, independent finance disposition, unchanged mock balance, required task completion, closing and retention, portal revocation and recovery evidence.

No real legal advice, filing, money movement, production release or real-client use is implied by this synthetic certificate.
