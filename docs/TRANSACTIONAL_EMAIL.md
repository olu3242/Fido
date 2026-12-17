# Transactional email and public confirmations

Implementation record: 2026-12-17, `feat/branded-email-redirects`, based on `25c2c8a2166b1dc64a109f48c9752baebf948129`. Final commit, full-suite/CI results and any authorized hosted observations belong in [RELEASE_CERTIFICATION.md](RELEASE_CERTIFICATION.md). This document specifies the implemented contracts; it does not authorize external delivery or establish SOC 2 operating effectiveness.

## Current operating decision

The user explicitly selected **mock email only**, with the customer public origin/domain, sender and reply-to left unset. No domain purchase, DNS change, verified sender, Resend activation or external email is part of this release. These are external configuration and approval dependencies, not unfinished template implementation.

Without an approved public origin, a mock message remains a clearly labeled review fixture: its Fido wordmark and message text render, while the remote logo and customer action links are omitted or shown as unavailable. An arbitrary request Host, private Vercel preview or internal URL is never substituted. Controlled local or reserved `.example`/`.test`/`.invalid` origins are permitted only for synthetic mock tests. Screenshot fixtures use `https://origin.test`; no such fixture is a proposed customer domain.

The existing provider interface remains authoritative. `emailProvider()` defaults to `mock`; its simulated inbox is `mock_provider_state`. Resend is the existing live adapter, not an additional email system. Its gated configuration and injected local transport tests do not mean that Resend sent a message or that a recipient received one.

## Source contracts

| File | Responsibility |
|---|---|
| `src/platform/email_templates.ts` | Pure HTML/plain-text renderers, hidden preheaders, canonical branding, escaping and scoped-link validation |
| `src/platform/email_config.ts` | Trusted customer/admin origins, optional legal/contact details and approved sender validation |
| `src/platform/email.ts` | Existing delivery ledger, mock provider, immutable encrypted retry payload and privileged bounded retry API |
| `src/providers/adapters.ts` | Existing Resend adapter; optional HTML and reply-to, stable idempotency key, configuration fingerprint and acceptance receipt |
| `src/platform/waitlist.ts` | Existing lead, verification, consent, review notification and proposed-time integration |
| `src/http/views_public_confirmation.ts` | Shared standalone branded thank-you, verification, error, expired/reused and opt-out document shell |
| `src/http/views_demo.ts`, `src/http/server.ts` | Existing demo form, clean Post/Redirect/Get destination and public token-confirmation routes |
| `db/migrations/033_email_retry.sql` | Additional columns/index on `platform_messages` and cleanup of encrypted retry material through the existing purge path |

`RenderedEmail` is `{ subject, text, html, preheader }`. Every renderer returns both formats and a subject; it does not send mail, mint a token, qualify a lead or create a calendar event. `EmailBrand` accepts optional `publicOrigin`, `adminOrigin`, `privacyUrl`, `legalUrl`, `contactEmail` and `replyTo`, plus required `simulated`. Optional legal/contact values appear only when configured and validated.

The existing `Message` still requires `kind`, `to`, `subject`, `text` and `idempotencyKey`. Optional `html`, `preheader`, `replyTo` and `leadId` extend that contract. Existing text-only staff/client messages remain valid. Mock records preserve the rendered formats, optional reply-to and `simulated: true`. Resend receives `text`, optional `html` and optional `reply_to`; the preheader is already embedded in HTML rather than sent as an invented provider field.

## Templates A–E

| Brief | Export / input | Subject | Integrated behavior and limit |
|---|---|---|---|
| A. Demo verification | `demoVerificationEmail(brand, { name?, verifyUrl?, unsubscribeUrl? })` | `Confirm your Fido demo request` | Existing demo registration/resend path. Received-request explanation, secure verification action, 24-hour/single-use guidance, staff review, no meeting scheduled and unexpected-request instructions |
| B. Staff review | `demoReviewEmail(brand, { contactName, contactEmail, firmSize, persona, bottleneck, status, reviewUrl?, nextAction? })` | `New Fido demo request — review required` | Optional configured review recipient. Uses the original persisted lead fields; protected Platform Admin link and next action. Email failure does not remove the durable review queue |
| C. Proposed time | `proposedDemoEmail(brand, { startsAt, timeZone, durationMin, channel, coordinationDetails? })` | `Proposed time for your Fido demonstration` | Existing authorized staff time-proposal path. Date, time, IANA timezone, duration and coordination information; explicitly **No calendar booking is confirmed** |
| D. Confirmed example | `confirmedDemoEmail(brand, { event })` | `Your Fido demonstration appointment` | **Mock preview renderer only.** The event shape includes `verified`, `status`, provider/source/event identifiers, verification time, appointment fields and optional joining/rescheduling details. Caller-supplied flags are not independent evidence; every non-simulated invocation is refused. No live confirmation delivery or certified calendar adapter is implemented |
| E. Early access | `earlyAccessVerificationEmail(brand, { name?, verifyUrl?, unsubscribeUrl? })` | `Confirm your Fido early-access request` | Existing early-access verification/resend and opt-out behavior. Consent, token expiry and single-use behavior remain in the existing lead infrastructure |

`startsAt` must parse as a date, `timeZone` must be a valid IANA timezone and `durationMin` is an integer from 15 through 120. No hand-entered time, successful redirect, simulated event, renderer flag or email receipt establishes an actual appointment.

Customer verification links must use the configured public origin and exactly `/early-access/verify?token=…`; opt-out uses `/early-access/unsubscribe?token=…`. Each accepts exactly one URL-safe token parameter and no fragment. Staff links must use the configured admin origin and `/app/platform/waitlist/<uuid>` without query or fragment. Schemes, credentials, controls, backslashes, cross-origin destinations and unexpected parameters are rejected. Live customer origins cannot be private previews, loopback, IP addresses or reserved synthetic hosts.

### Synthetic exports

`tests/email_templates.test.ts` writes these five fixture stems under `dist/email-template-fixtures/`:

- `demo-verification`
- `internal-review`
- `proposed-time`
- `confirmed-example`
- `early-access`

Each stem has `.html`, `.txt` and `.json` files; JSON contains only the fixture subject/preheader. They use synthetic contacts and nonproduction tokens. The confirmed example is conspicuously simulated. No provider inbox, user account, credential, session, MFA secret or real verification token belongs in these artifacts.

## Brand and rendering

The source of identity remains [BRAND.md](BRAND.md), `CLAUDE.md` and the landing tokens. Both `landing/assets/fido-mark.png` and `assets/fido/brand/fido-mark.png` retain SHA-256:

`94d0eadff4a7d86961b7fbb136aa7f2c826a1f9c7f46ceffd20f1d81ee91e45e`

Emails reference the unchanged 30px PNG at `<trusted public origin>/assets/fido-mark.png`; no recreated SVG, letter or emoji replaces it. The Inter 600 Fido wordmark is real text and remains readable when remote images are blocked. Missing-origin mock fixtures keep that text rather than inventing an image host. Customer images never use a private Preview URL.

Layouts use a 600px maximum-width presentation table, inline CSS, white content surfaces, Paper `#F8F6F1`, Navy `#13233F`, Indigo `#3447AA`, Amber `#E9AD49`, Muted `#4A5670` and Border `#D9D5C8`. Email fonts are Inter/Arial/Helvetica/sans-serif and DM Serif Text/Georgia/Times New Roman/serif, with no external font download dependency. The Amber primary CTA has Navy text. The standalone web pages retain the existing web fonts, 3px Amber keyboard focus and reduced-motion behavior. Persona accents and original assets remain unchanged.

## Public request and token flow

The protected mock preview can use the already configured Admin origin for sign-in when its
own demo/identity providers are disabled. Only a GET sign-in path and allowlisted persona
preference are handed off; credential POSTs and arbitrary redirect parameters are never
forwarded. This preserves the existing authenticated review application without activating
an additional live service in the public email preview.

1. `GET /request-demo` presents the existing four-persona/16-stage preview and consented form.
2. A valid same-origin `POST /request-demo` uses the existing validation, normalization, abuse limits, deduplication and durable lead/review path.
3. Accepted, duplicate and suspicious/form-token-suppressed submissions receive **303** to `/request-demo/thank-you`. The URL contains no email, lead identifier or registration status. Honeypot/token suppression creates no apparent eligibility disclosure.
4. `GET`/`HEAD /request-demo/thank-you` renders a generic **200** standalone page with the original clickable header/footer mark and wordmark, Check your email, 24-hour verification guidance, team review, no meeting booked and Return to Fido. Direct visits prove no registration, delivery or booking. Refresh is a GET and cannot resubmit the lead.
5. Verification/opt-out GETs display a branded confirmation form. Only the corresponding same-origin POST changes the state, so a link scanner's GET does not verify an address or withdraw consent.
6. Successful verification, expired/invalid/reused verification, withdrawal and invalid opt-out share the same shell. Invalid/expired/reused verification returns a generic **400** and a path to request another link. No raw query, identity or status is echoed as visible page copy.

Invalid form fields return **400** with escaped safe values and focusable errors. IP throttling returns **429** with the request form; per-email suppression keeps its generic public response. Foreign origins remain rejected. Token hashing, secure generation, 24-hour expiry, single use, resend supersession, consent withdrawal, retention and audit continue through existing SQL/service controls. Contact consent is separate from marketing opt-in.

Public confirmation views do not change the global referrer policy. The earlier managed-signup correction remains intact: signup/retry forms preserve same-origin submission; identity callbacks retain their separate no-referrer response behavior.

Every verification resend now retains its own hashed opt-out token with the existing three-year
expiry. Older opt-out links stay valid. A lead-row lock prevents token creation after withdrawal
or purge; this also preserves an opt-out route if a concurrent request supersedes the first
verification email before it is sent.

## Delivery, idempotency and recovery

`deliver(db, message, provider?)` validates the message and creates at most one existing `platform_messages` row for its idempotency key. The original rendered message is encrypted using the existing secret-sealing helper with key-specific associated data. A duplicate call cannot replace its recipient or body. The initial send enters the same lease/retry path as later owner retries.

`retryFailed(db, idempotencyKey, provider?)` is a privileged service API, not a public HTTP endpoint or automatic retry scheduler. Its atomic claim requires an unsent row, encrypted payload, matching provider mode and identity, no active lease, fewer than **four total leased attempts** and age under **23 hours**. Each claim lasts **five minutes**. Low-level provider transport retries retain the same provider idempotency key; the ledger count describes leased send attempts, not a promise about HTTP request count or recipient delivery.

The Resend provider identity is a hash over its API base, sender, reply-to, API credential, approved public origin and verified-domain configuration. Changing the provider configuration prevents an old message from being silently replayed through a different destination/identity. Raw credentials are not recorded in the fingerprint. A successful live adapter response must include a bounded provider message ID; a missing receipt is treated as uncertain failure. Ledger `sent` means provider acceptance or mock-inbox recording, not confirmed inbox delivery. Success clears the encrypted payload and retains the receipt/metadata. Failure retains only a bounded error classification, never a raw provider diagnostic that might echo message content, tokens or keys.

Before replaying lead-linked mail, the service rechecks the original lead's contact consent, nonpurged/eligible state and current configured staff-review recipient. Verification retries also require the original token to remain unused, unexpired and current: used or superseded tokens are not replayed. Proposed-time retries require the original future proposal, its current scheduled state and a still-active scheduling Platform Admin; rescheduled/cancelled proposals or revoked staff authority cannot revive stale mail. This is a pretransport recheck, not certification of external provider deletion or a provider-side consent transaction.

The mock inbox insert additionally locks the current lead row and checks the active delivery ledger before recording body content. A send paused before concurrent withdrawal/purge cannot recreate a redacted simulated message. Completion must still own the lease and retain an eligible payload/recipient to report `sent`; losing that eligibility returns failure. A deterministic workflow regression covers this retention/send race. These local safeguards do not claim equivalent deletion or locking inside an external vendor.

Expired/ineligible retries produce no transport call. Exhausted attempts, successful delivery, permission-related suppression and the existing purge path remove encrypted retry material as applicable. Migration 033 extends the existing retention function to clear retry payload/leases for purged or nonconsenting leads and old retry rows. Existing audit/delivery metadata remains. Vendor-held copies, approved retention periods and long-term evidence custody remain separate operational requirements.

### Owner retry command

An authorized operator may retry an existing message through `node scripts/retry_email.ts --key <existing-idempotency-key>`. Configure the existing persistent database with `DATABASE_URL` or `FIDO_PGLITE_DIR` first and retain the original encryption/provider configuration. The command opens that database without migrations, does not create an email or new key, does not change provider mode and calls only `retryFailed`. It emits `{ outcome, mode, simulated }`, with no body, recipient, token, credential or payload; a failed outcome exits nonzero. A `duplicate` outcome means no eligible claim was made and must not be treated as delivered mail. This cycle authorizes mock execution only; the command is not permission to activate live delivery.

## Configuration boundary

| Variable | Implemented meaning / present decision |
|---|---|
| `FIDO_EMAIL_MODE` | `mock` is the default and current authorized mode |
| `FIDO_DEMO_REVIEW_EMAIL` | Optional authorized internal notification recipient; absence leaves the durable Platform Admin queue available without inventing an address |
| `FIDO_EMAIL_PUBLIC_ORIGIN` | Approved customer HTTPS origin for logo, verification/opt-out and customer footer links; intentionally unset |
| `FIDO_EMAIL_ADMIN_ORIGIN` | Optional trusted internal review origin; otherwise the configured application origin or controlled mock fixture origin |
| `FIDO_PUBLIC_URL` | Existing application routing/admin origin; not a substitute for an approved customer email origin |
| `FIDO_EMAIL_FROM` | Approved sender configuration; intentionally unset |
| `FIDO_EMAIL_VERIFIED_DOMAIN` | Explicit live sender-domain record, required to match the sender address domain; no domain verification is inferred or performed |
| `FIDO_EMAIL_REPLY_TO` | Optional single validated reply-to/contact address; intentionally unset |
| `FIDO_EMAIL_PRIVACY_URL`, `FIDO_EMAIL_LEGAL_URL` | Optional approved paths on the configured customer public origin; unpublished policies are not fabricated |
| `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRETS` | Existing provider credential/webhook contracts; no credential is embedded in this document or templates |
| `FIDO_LIVE_PROVIDERS` | Existing explicit provider approval gate; this cycle does not add a live approval |

Live delivery remains conditional on separately authorized provider activation, valid credentials, verified domain ownership, approved sender/public origin and applicable privacy/vendor approvals. Supplying a string that resembles a domain or setting a renderer's flag does not verify ownership. No production legal, financial, payment, trust or calendar operation is enabled here. `FIDO_E_RELEASE_GATE` remains unchanged.

## Executed evidence and limits

Focused local execution at this implementation checkpoint passed **9/9 template tests** and **13/13 browser tests**: `email_visual.test.mjs` four plus `request_demo.test.mjs` nine. The visual run covers customer verification/staff notification at 390/1360px, 390px remote-image blocking, thank-you layouts, unchanged mark hashes, CTA text contrast, keyboard/home anchors, reduced motion, CSP, escaping and generic query handling. The real demo-form run proves the 303/clean URL, GET-refresh safety and deduplication while retaining all 16 stages.

`tests/email_delivery.test.ts` and `tests/email_workflow.test.ts` cover provider/configuration, durable review, failures, leases, bounded immutable retries, consent/token/proposal freshness and retention. Their final executed counts, PostgreSQL/full-suite outcomes, CI source provenance and deployment observations are recorded in the release record rather than inferred here.

Visual evidence is in `dist/email-brand/`: `email-{verification,review}-{390,1360}.png`, `email-{verification,review}-images-blocked-390.png`, `thank-you-{390,1360}.png` and layout/fallback/brand-integrity JSON. The existing CI conversion-browser artifact additionally retains those PNG/JSON files and `dist/email-template-fixtures/*` for 30 days. These are synthetic short-term engineering artifacts, not approved long-term custody or an observation period. No actual external delivery, real calendar booking, hosted authenticated customer journey, independent assurance or SOC 2 attestation is claimed.
