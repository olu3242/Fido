---
id: sop/trust-accounting-controls
title: Trust accounting controls
summary: Keep client trust funds separate, reconcile three ways, and never edit a posted entry.
owner: Finance lead
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: staff
roles: [owner, finance]
status: draft
order: 7
sources: [src/trust/ledger.ts, src/trust/statements.ts, src/http/views_trust.ts, docs/RELEASE_CERTIFICATION.md]
related: [sop/billing-reconciliation, guides/finance]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Operating and trust balances never mix, and every client ledger stays at or above zero.

## Trigger
A deposit, a disbursement, an earned-fee transfer, a bank statement, or period end.

## Prerequisites
- A trust bank account configured as a native synthetic account (live funds are disabled).

## Steps
1. **Propose a transaction**. Where firm policy or the transaction kind requires it (some kinds always do), a person other than the proposer approves before it is posted (**Post**).
2. Deposits carry a collected-funds hold until cleared (**Deposit hold**).
3. Import the bank statement (CSV, OFX/QFX or BAI2) and **Reconcile**: bank, book and the sum of client ledgers.
4. Explain each exception (**Explain as bank error**, **Record an exception**) or correct by **Propose reversal**.
5. **Close on balanced reconciliation**. Reopening a closed period needs **Request reopening** and a separate approval.

## Authorization
Owners and finance. The proposer cannot approve their own transaction where independence is required; the requester of a period reopening cannot decide it.

## Evidence
Journal entries with lines, reconciliations, exceptions, period closes and reopenings; trust pages say *synthetic funds only*.

## Exceptions
- Live client funds need independent legal, accounting, operational and provider certification and jurisdiction review (G14, G36).

## Escalation
An unexplained difference blocks the period close; escalate to the owner.
