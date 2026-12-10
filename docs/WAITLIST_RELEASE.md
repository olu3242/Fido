# Waitlist release package (B17)

**Status: engineering-ready. Not certified for public launch.** A public launch needs every item in the "Blocked" list resolved by its owner, then an independent check against this list.

## Ready (implemented and tested on synthetic data)

| Capability | Evidence |
|---|---|
| Public landing page: original logo, brand tokens, inclusive photography labelled illustrative, screenshot carousel, cascading features, reduced-motion support | `tests/landing.test.mjs` (browser): nav, carousel, keyboard, overflow, images, links, claims |
| Persistent registration, validation, enumeration-safe answers | `tests/identity.test.ts` |
| Email verification: hashed, single-use, expiring tokens | `tests/identity.test.ts` |
| Consent records (contact and marketing) with a privacy version; opt-out | `tests/identity.test.ts` |
| Rate limits, honeypot, form timing, dedup including `+tags` | `tests/identity.test.ts` |
| Retention purge, including demo notes and migration profiles | `tests/identity.test.ts`, `tests/waitlist_ops.test.ts` |
| Lead qualification. Explainable score with reasons; **advisory only**, never changes status. | `tests/waitlist_ops.test.ts` |
| Demo scheduling: qualified leads, one open slot, rescheduling, outcomes, mock email that warns against sending client information | `tests/waitlist_ops.test.ts` |
| Migration interest: categorical estimates only, no free text, no client data; trust history flagged as report-only | `tests/waitlist_ops.test.ts` |
| Pilot invitation → staging firm → owner onboarding with MFA (GOLDEN-01) | `tests/identity.test.ts` |
| Conversion analytics: stage reach from append-only history, demo attendance | `tests/waitlist_ops.test.ts` |
| Platform-only access. Firm owners and RLS see nothing; CSRF on every form. | `tests/identity.test.ts`, `tests/security.test.ts` |
| Downloadable visual archive kept internal. Masters and archive are never served. | `tests/ops_readiness.test.ts`, `npm run build:landing` |

## Blocked (owner decisions; engineering will not invent these)

| Item | Owner | What is needed |
|---|---|---|
| Privacy policy | Legal | Published policy text and version. The form currently shows "not yet published", and consent records carry `draft-2026-12-10 (not yet published)`. |
| Contact details, terms | Company | Legal entity name, address and contact channel. The footer says "not yet published". |
| Photo rights | Product owner | Commercial usage rights for the six supplied photographs (`assets/fido/LICENSES.md`: **Unverified**), and the six briefed photographs that have not been supplied. |
| Live email | Product owner + DNS | Resend account, verified sending domain, `FIDO_LIVE_PROVIDERS=resend` (`docs/PROVIDERS.md`). Until then email is simulated, and no lead receives anything. |
| Demo calendar | Product owner | Times are entered by hand in UTC. No calendar or booking integration has been selected. |
| Hosting | Product owner | Approved staging deploy (`docs/RUNBOOK.md`). |

## Launch checklist (after the blockers clear)
1. Replace the privacy and contact placeholders, and bump `PRIVACY_VERSION` in `src/platform/waitlist.ts`.
2. Record photo licences in `assets/fido/LICENSES.md`, or replace the photos.
3. Turn on live email. Send a verification to an internal address and confirm delivery.
4. Run `npm test`, `npm run test:pg` and `node scripts/load.ts` against staging.
5. Independent review of this list, then publish.
