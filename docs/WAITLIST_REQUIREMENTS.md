# Waitlist requirements WL01–WL20

As of 2026-12-10. Code: `landing/index.html`, `src/platform/waitlist.ts`, `src/platform/email.ts`, and the waitlist routes in `src/http/routes.ts`. Migrations: 003, 017. Tests: `tests/identity.test.ts` (I), `tests/waitlist_ops.test.ts` (W), `tests/landing.test.mjs` (L, real browser). Data is synthetic and email is in mock mode. Release conditions are in WAITLIST_RELEASE.md.

| ID | Requirement | Evidence | Status | Missing / next |
|---|---|---|---|---|
| WL01 | Responsive registration | L "waitlist form registers through a real browser, keyboard-reachable, on a phone", "no horizontal overflow …" | verified | — |
| WL02 | Name, email, firm | `parse()` field rules; I "validated registration" | verified | — |
| WL03 | Firm size and role | `SIZES`, `ROLES` enumerations | verified | — |
| WL04 | Current platform | `PLATFORMS` enumeration | verified | — |
| WL05 | Product and migration interests | `INTERESTS` (at most 6); W "migration interest …" | verified | — |
| WL06 | Jurisdiction and practice area | `US-XX` format, `AREAS` | verified | — |
| WL07 | Consent and privacy | Consent required; `consent_events` with privacy version; marketing consent separate | partial | Privacy policy is a DRAFT for owner approval (`docs/legal/DRAFT_PRIVACY_TERMS_CONTACT.md`), not published |
| WL08 | Validation | Field-level errors, server-side | verified | — |
| WL09 | Deduplication | Normalized email (+tags), generic answer; I "duplicates, +tags …" | verified | — |
| WL10 | Rate limits and bot protection | Per-client limit (shared in PostgreSQL), honeypot and timing check; I "per-client rate limit", "bots …" | verified | No CAPTCHA provider (not required yet) |
| WL11 | Email verification | Single-use, expiring token (I); delivery in mock mode | verified (mock delivery) · live blocked | Resend domain and key |
| WL12 | Confirmation | Generic confirmation page; confirmation email in mock mode | verified (mock delivery) · live blocked | Resend domain and key |
| WL13 | Admin queue | Platform admins only; firm owners and RLS see nothing (I) | verified | — |
| WL14 | Qualification | Explainable, advisory (W "qualification …") | verified | — |
| WL15 | Demo scheduling | Qualified leads, one open slot (W "demo scheduling …") | verified (mock email) | No calendar provider |
| WL16 | Migration assessment | Categorical estimates only (W "migration interest …") | verified | — |
| WL17 | Pilot invitations | GOLDEN-01 (I); in mock email mode (non-production only) the lead page shows the simulated owner invitation, scoped to platform-originated mail, so a protected preview can continue the flow | verified (synthetic) | — |
| WL18 | Onboarding conversion | GOLDEN-01: lead → invitation → owner MFA → setup checklist (4 required steps, shared with the server gate) → firm active; conversion counted (W) | verified (synthetic) | — |
| WL19 | Opt-out and retention | Opt-out withdraws consent; stale leads anonymized; purge removes demos and migration profiles (I, W) | verified | Retention period needs owner confirmation in the privacy policy |
| WL20 | Analytics | `analytics()` funnel by status, platform, size; conversion counts (W) | verified (synthetic) | No third-party analytics (none is planned before privacy approval) |

Summary: 17 verified, 1 partial (WL07), 2 verified with live delivery blocked (WL11, WL12).

Public release gate (conditional GO): privacy policy, terms and contact details approved by the owner; photo rights recorded; Resend domain verified; a production database chosen and provisioned; FIDO_PRODUCTION_APPROVED set by the owner after certification. Until then the waitlist runs only on synthetic staging.
