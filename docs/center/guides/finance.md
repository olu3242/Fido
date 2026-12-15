---
id: guides/finance
title: Finance guide
summary: Verify payments against invoices, keep trust and operating money separate, and reconcile synthetic trust accounts.
owner: Product owner (named at approval)
version: main @ 44c6b28
last_reviewed: 2026-12-15
visibility: public
status: approved
approved_by: olu3242 (repository owner)
approved_on: 2026-12-15
audience: [finance]
order: 6
sources: [src/http/views.ts (financeView), src/http/views_billing.ts, src/http/views_trust.ts, src/billing/billing.ts]
screenshots: [ws-finance, billing, trust-workspace]
related: [sop/trust-accounting-controls, sop/billing-reconciliation]
revisions:
  - 2026-12-14 · r1 · First draft from the application code and design docs (not approved)
  - 2026-12-15 · r2 · Approved for public release by olu3242 (repository owner), reviewed revision main @ 44c6b28; screenshots stay restricted to signed-in staff
  - 2026-12-15 · r3 · Metadata only: Applies to set to the reviewed revision main @ 44c6b28; article text unchanged since review, approval unchanged
---
## Purpose
The finance queue is where reported payments become verified. A mock result or a provider redirect never counts as confirmation.

## Prerequisites
- A membership with the **Finance** role. Demo: Rosa Delgado.

## Navigation
Sidebar: **Finance queue**, Matters, Notifications, Billing, Agents, Trust accounting, Documents, Reports, Documentation.

## Steps
1. Open **Finance queue**. **Payments to verify** lists payments reported by the provider but not confirmed.
2. Open each one and use **Verify against invoice**: account, amount, currency and invoice must match.
3. In **Billing**, review invoices; refunds and credits are requested and then approved by an eligible person.
4. In **Trust accounting**, import a bank statement (CSV, OFX/QFX or BAI2), then **Reconcile**. Differences become exceptions you explain or record.
5. Close a period only on a balanced reconciliation (**Close on balanced reconciliation**).

## Screenshots
![Finance queue with payments to verify](shot:ws-finance)
![Billing](shot:billing)
![Trust accounting workspace on synthetic funds](shot:trust-workspace)

## Expected result
Verified payments mark invoices paid; trust ledgers reconcile with control equal to the sum of client ledgers.

## Exceptions
- Trust runs on **synthetic funds only**; live funds are disabled by a database constraint.
- Trust entries are never edited; mistakes are reversed with a reversal entry.

## Troubleshooting
- **Payment stays "Not verified":** the provider event has not been matched; replayed webhooks are de-duplicated.
