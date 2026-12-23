# Fido launch-readiness assessment — privacy and public terms

**Date:** 2026-12-23  
**Branch:** `feat/launch-privacy-legal-readiness` (stacked on integrated B27 + Ask Fido staging)  
**Decision:** **Engineering draft-review GO. General launch, paid pilot and production NO-GO pending independent acceptance.**  
**Scope:** Public legal review drafts, consent clarity, public route/access tests, and a truthful launch gate. No migrations, environment/secret changes, production release, or firm-data processing expansion.

## Implemented in this branch

- `/privacy` and `/terms` serve accessible, explicitly **draft / not effective / noindex,nofollow** documents. They are not substituted for counsel-approved policies.
- Home and tour footers link to these accurately labeled review drafts.
- The public demo form describes contact-only purpose, marketing separation and forbidden confidential information, and links both drafts.
- GET/HEAD access works while POST to legal routes is refused (405).
- Tests verify links, route availability, unapproved status, privacy copy and noindex. Preserve Fido branding and current Ask Fido / B27 work.

## Existing features and remaining verification

| Capability | Current evidence | Launch gate |
| --- | --- | --- |
| B27 Command Center and Tasks | Synthetic app and PostgreSQL CI; protected Preview | Approved synthetic hosted sign-in, MFA, 8 persona isolation, three practices and durable role-based actions |
| Public tour and demo qualification | Existing automated tests, simulated provider notices | Validate human follow-up, deliverability, consent versioning and real inbox queue in intended environment |
| Ask Fido | Rule-based browser-local product guide | Product copy and content safety audit; live AI **not** claimed or enabled |
| Privacy notice | Draft aligned with inspected demo/request schema | Operator and privacy contact, lawful disclosures, data processing vendor list, jurisdictional rights, retention verification, counsel approval |
| Terms of Service | Staging review draft | Contracting identity, warranties/liability, governing law, subscription/pilot terms, owner/counsel signature, effective date |
| Security and operations | Role/RLS, audits, encrypted storage, CI and runtime gates exist | Independent privacy/security assurance, hosted MFA/recovery/backup evidence, provider approvals, production GO decision |
| Product photos and claims | Illustrative/sample labels are visible | Verify rights and license provenance for every image; no false third-party certifications |

## P0 legal/privacy sign-offs

1. **Operator record:** owner supplies verified legal name, service mailing address, monitored privacy and security request contacts.
2. **Data inventory:** verify actual database, email, host, analytics, AI and payment/subprocessor configuration, cross-border transfers, vendor terms and retention/deletion periods from the configured target.
3. **Law:** qualified counsel reviews applicable state/federal privacy, marketing, accessibility, consumer and attorney-client obligations. Distinguish public marketing inquiries from confidential customer/firm matter data.
4. **Notice and consent:** replace `PRIVACY_VERSION='draft-2026-12-10 (not yet published)'` only after approval of matching effective legal copy; persist that exact approved version in form submission records, verify opt-out and historical audit. No silent retroactive re-consent.
5. **Customer agreements:** finalize product subscription/pilot contract, terms for law firms, data processing agreement, retention, security obligations, incident response, AI tool boundaries, and subprocessor disclosure. Public marketing terms alone are insufficient for live legal workloads.
6. **Safety:** confirm demo form and Ask Fido reject/avoid client or matter specifics; ensure logs/support and error messages do not disclose confidential content.
7. **Deployment:** do not assign this branch to canonical alias until green CI and approval; do not unprotect staging, enable live providers, weaken `FIDO_E_RELEASE_GATE` or promote production.

## Hosted acceptance evidence needed

- Controlled authenticated browser matrix for owner, manager, lawyer, intake, paralegal, finance, client and platform admin (approved synthetic identities and MFA).
- Three practice flows: Estate Planning/Probate, Immigration, Civil Litigation, including independent reviewer and portal-grant revocation.
- Public web checks `/`, `/tour`, `/request-demo`, `/privacy`, `/terms`, `/assets/legal-review.css`; explicit 405 on legal POST; focus/320px/200% zoom.
- Verify `/readyz`, DB migration parity, worker invocation freshness and no real customer data in synthetic staging.
- CI app, PostgreSQL, browser, dependency, secret, CodeQL and container; save results and screenshots with precise commit and Vercel deployment ID.

## Release decision

**Public draft evaluation only.** To move to launch GO, collect the approvals and environment-specific evidence above. Do not call draft legal pages “published privacy policy” or represent Fido as generally available.
