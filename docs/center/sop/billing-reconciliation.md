---
id: sop/billing-reconciliation
title: Billing and payment reconciliation
summary: Record time, issue versioned invoices, verify payments and handle refunds and credits.
owner: Finance lead
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: staff
roles: [owner, finance, manager, lawyer]
status: draft
order: 8
sources: [src/billing/billing.ts, src/http/views_billing.ts, src/providers/webhooks.ts]
related: [sop/trust-accounting-controls, guides/finance]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Every payment is matched to the right invoice, and nothing is "paid" on a mock or redirect.

## Trigger
Time recorded, an invoice due, a payment reported, a refund or credit requested.

## Prerequisites
- Billing rates or a flat fee on the matter.

## Steps
1. **Record time** and **Add expense**; the billing agent may propose a draft invoice.
2. **Create draft**; a person other than the drafter approves it, then it is sent. Each change is a new invoice version.
3. When the provider reports a payment, finance uses **Verify against invoice**.
4. **Request refund** or **Request credit**; an eligible person approves.

## Authorization
Finance verifies payments. The person who drafted an invoice cannot approve it; refunds and credits are requested and then approved.

## Evidence
Invoice versions, signed webhook receipts (duplicates de-duplicated), verification and approval events.

## Exceptions
- Payments are mock only until the provider contract is verified (G13).

## Escalation
Disputes and mismatches go to the owner.
