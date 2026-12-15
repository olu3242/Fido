---
id: product/limitations
title: Limitations and open decisions
summary: What is simulated, blocked or not built in the current build, and the decisions reserved for the owner.
owner: Product owner (named at approval)
version: main @ 44c6b28
last_reviewed: 2026-12-15
visibility: public
status: approved
approved_by: olu3242 (repository owner)
approved_on: 2026-12-15
audience: [all]
order: 2
sources: [docs/RELEASE_CERTIFICATION.md, docs/GAP_REGISTER.md, docs/PORTAL_DESIGN.md, src/ops/golive.ts]
related: [product/overview, sop/go-live-certification]
revisions:
  - 2026-12-14 · r1 · First draft from the release certification and gap register (not approved)
  - 2026-12-15 · r2 · Approved for public release by olu3242 (repository owner), reviewed revision main @ 44c6b28; screenshots stay restricted to signed-in staff
  - 2026-12-15 · r3 · Metadata only: Applies to set to the reviewed revision main @ 44c6b28; article text unchanged since review, approval unchanged
---
## Production status
**NO-GO for production.** Live legal operations, client migration, production payments and native trust funds are all NO-GO in the release certification. Production deployments answer `503 FIDO_E_RELEASE_GATE` until the owner approves certification.

## Simulated in this build
- Every provider runs in **mock** mode: identity, email, e-signature, payments, AI model and bank feeds. Mock results are labelled and never count as confirmation.
- All firms, people, matters, documents and funds are **synthetic**.
- Trust accounting runs on synthetic funds only; live funds are disabled by a database constraint.

## Blocked on outside inputs
- Production sign-in (Auth0 tenant and MFA policy), production database and secrets.
- Transactional email (Resend domain), e-signature (DocuSign integration and consent), Anthropic model key and evaluation approval, Stripe for Fido subscriptions.
- Client payments provider (LawPay proposed), trust bank-feed provider, accounting and calendar connectors, a real Clio export.
- Backups with point-in-time recovery and a measured restore drill on the chosen database.
- Legal review of jurisdiction trust rules (Texas first), public waitlist pages, the client portal terms (`draft-2026-12`).
- Independent legal, accounting, operational and provider certification.

## Not built
- Malware scanning of client files (accepting a client file is a human step; file types are checked by content).
- Re-encryption job for storage and MFA key rotation.
- Multi-language portal text; email or push delivery of staff notifications (in-app inbox only).
- Court-rule deadline calculation, e-filing, hourly and contingency billing workflows beyond the pilot, legal research.

## Claims Fido does not make
No SOC 2, ISO or other compliance certification; no independent penetration test; no measured RTO or RPO on hosting; no full WCAG audit.
