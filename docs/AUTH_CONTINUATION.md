# Sign-in continuation and session recovery

B14 implementation record, 2026-12-17. The verified starting commit is `268f06fa3b3a5e93d4c40859eb56e4e0c27a66ae`, ahead of the brief's PR #25 baseline `25c2c8a`. Existing authentication, persona, branding and mock-email changes are retained. Exact final commit, CI counts, preview URLs and hosted observations belong in the release acceptance report and draft PR; this contract does not certify a live identity-provider or production journey.

A user who opens an allowed protected path can finish account verification and MFA, then return to that path. Fido checks current authorization at the destination. Navigation state cannot grant access, restore a revoked role or select a tenant or synthetic persona implicitly. With no valid continuation, the existing `/app` resolver chooses the account's authorized default.

## Audit and resulting behavior

| Original gap | Implemented behavior |
|---|---|
| Protected routing redirected to sign-in or MFA without the requested path | Capture a reviewed GET destination before the authentication gate; carry an opaque `continue` ID |
| Password, signup, MFA and firm selection defaulted to `/app` | Preserve validated continuation through forms, PKCE callback, MFA, recovery-code page and firm selection |
| MFA elevated the original bearer session | Atomically revoke the pending session and issue a new ID and secret after successful MFA |
| One encrypted signup cookie could overwrite another tab | Continuation-bound signup uses a separate encrypted cookie for each PKCE state |
| PKCE cookie path prevented cancellation/logout discovery; callback could clear the wrong cookie name | New cookies use `/app`; callback clears its selected cookie, with legacy path cleanup; cancellation clears only the selected flow |
| Cancelling one tab could revoke a different tab's unfinished session | Revoke the pending session only when it matches that flow's recorded initial session |
| A firm chooser or application-host handoff could drop the target | Preserve the opaque ID through firm selection; hand off only a validated path to the configured host, where new browser-bound state is created |
| Revoked access could repeatedly restart authentication | Show denial or the existing authorized chooser/default rather than reviving permissions |

The official Fido logo and wordmark, Navy/Indigo/Amber/Paper palette and existing application shell remain. Forms keep visible labels, autocomplete, keyboard access and generic authentication errors. Retry alerts receive focus; a pending flow explains that Fido will check access to the requested page after verification.

## State and authentication contract

1. `safeDestination()` in [`src/auth/continuation.ts`](../src/auth/continuation.ts) accepts only enumerated application GET routes and reviewed query parameters. Protected GET/HEAD navigation or an explicit validated sign-in `next` creates state. Mutation bodies are never captured or replayed.
2. Migration [`034_auth_continuations.sql`](../db/migrations/034_auth_continuations.sql) creates an owner-only, RLS-enabled table. It stores a random 24-character ID, destination, browser-proof hash, timestamps, bound person and initial session ID. The request role has no table access. Foreign keys and expiry are indexed.
3. Each flow gets `fido_continue_<id>` with an independent random proof: `Path=/app; HttpOnly; SameSite=Lax; Max-Age=3600`, plus `Secure` on HTTPS. IDs alone are insufficient. Duplicate named cookies fail validation. There are at most eight outstanding continuation cookie names per browser request; minting is rate-limited per client. Expired and consumed rows are removed opportunistically on later initiation.
4. Forms and internal authentication URLs carry only the opaque `continue` ID. Supabase passwords and access/refresh tokens remain in server request memory. Fido verifies the provider bearer with the exact project's user endpoint, then applies the existing owner-approved identity binding; provider metadata and persona preferences grant no role.
5. After authoritative identity verification, state binds to the new Fido session's person. It cannot be rebound to another person. Recording the first session supports scoped cancellation; a fresh valid session for the same person may finish after MFA rotation or another tab's sign-in.
6. MFA enrollment, challenge and single-use recovery codes use the existing factors and replay protection. Successful MFA rotates the session atomically, retains its expiry, and rechecks session, active factor and applicable membership/platform approval. The previous cookie remains revoked. Session parsing rejects extra components and malformed, expired or revoked cookies.
7. `/app/continue` requires an authenticated session and the matching browser proof/person. Atomic consumption succeeds once and requires current session validity and completed MFA, except the existing explicitly permitted nonproduction demo-session method. It clears the proof cookie and returns HTTP 303 to the stored safe destination.
8. The canonical destination GET runs the existing session, approved identity, MFA, tenant membership, role and resource/RLS checks. There is no second copied permission implementation for redirects. Revocation can therefore produce an access-denied response, restricted data view, 404 or an authorized fallback; a successful navigation redirect never certifies permission to see its content.

`/app` remains the default only when no valid target is available. Existing platform accounts resolve to platform administration. Supabase platform approval does not confer firm membership: an intended staff path does not silently open a fictional persona or a real tenant.

## URL, PKCE and recovery boundaries

Allowed paths are relative application paths. Absolute URLs, protocol-relative URLs, backslashes, controls, fragments, encoded path segments, dot segments, repeated slashes, authentication/MFA/logout loops and command endpoints fail closed. The general query keys are `q`, `account` and `status`. Reviewed `persona` values apply only on `/app/platform/personas`. Duplicate or unknown keys, including `next`, `code`, `token`, `access_token`, `password`, role claims and nested `continue` in a destination, are rejected. The initial sign-in replaces a validated `next` with opaque state.

Task Overview also accepts `scope=mine`, a current due-date `bucket` and an `assignee` UUID or the empty Everyone option. The practice configuration screen at `/app/admin/practices` accepts only a `template` UUID and an optional `compare` UUID. Export and workflow commands stay outside continuation. After sign-in, the destination still checks the user's current firm, roles and permitted records.

Signup encrypts its verifier, state, expected email, provider, callback origin, expiry, preference and opaque ID in a per-state HttpOnly cookie on `/app`. Callback validation checks the state/code cardinality, provider/origin, expiry, browser cookie and still-valid continuation before completing sign-in. It clears that flow without clearing another tab's callback cookie. B16 issues per-state cookies for default signup as well, so account-setup tabs without a protected destination also stay independent. Legacy shared cookies remain readable and are cleared at both old and current paths. Confirmation in a foreign browser is rejected; the user can confirm their email and start a fresh password sign-in. This follows Supabase's [PKCE flow](https://supabase.com/docs/guides/auth/sessions/pkce-flow) requirement for the original verifier. No access/refresh token or Fido session secret is copied into a URL.

`POST /app/auth/cancel` requires same-origin submission, an unexpired signed form token and the browser's valid continuation proof. It retires that state and its PKCE cookie, clears its proof cookie, and revokes its matching unfinished session. Other flows retain their own state. Logout retires browser-proven continuations, callback material, the active session and any persona controller/children through the existing sign-out paths. Cancellation, logout and expiry never convert old state into a fresh grant; a later sign-in needs a new valid session and current access.

Firm selection rechecks active membership and tenant status, refuses foreign-origin or stale/nonmember choices, rotates the selected session and preserves the continuation. Explicit platform-admin persona switches still require the existing authorized controller, MFA, CSRF check and deliberate POST. Returning from the fictional client portal restores only the current authorized platform controller; portal access does not become staff access.

For configured `FIDO_APP_ORIGIN` GET/HEAD handoffs, Fido forwards only a canonical allowed destination and permitted query. Sign-in handoff and the configured mock Admin fallback may derive a safe `next` from browser-proven local state. They never forward its proof, opaque continuation ID, provider state/code, credentials or tokens. The receiving application creates its own state. Cross-host credential POSTs remain refused. A destination running older code cannot provide B14 continuation certification merely because the handoff succeeded.

## Certification matrix

The tests use fictional accounts, isolated Fido databases and controlled local provider responses. “Browser” means real local Chromium against the Fido HTTP server; it does not mean a live Supabase account or mailbox was exercised. HTTP/database cases also run in the PostgreSQL suite where listed by `test:pg`.

| Requested path | Expected result | Automated evidence |
|---|---|---|
| 1. Landing-page sign-in | Complete MFA and reach the authorized default without a target | Browser desktop; canonical brand, form labels, keyboard focus and default routing |
| 2. Request a Demo sign-in | Same authorized default and accessible account form | Browser phone; layout/overflow and complete sign-in/MFA |
| 3. Protected deep link | Return to the exact reviewed destination and allowed query after authentication | Browser platform deep links; HTTP Task Overview and matter paths; helper target validation |
| 4. First signup and email confirmation | Browser/provider-bound PKCE callback retains target through enrollment | Browser callback, foreign-browser rejection, callback replay and two independent signup tabs |
| 5. Wrong-password retry | Generic error, no authenticated session, target retained for safe retry | Browser error/focus/form-state assertions; provider HTTP error cases |
| 6. MFA enrollment and challenge | Save recovery codes when appropriate; rotate bearer; continue once | Browser enrollment/challenge and HTTP rotation/stale-cookie assertions |
| 7. Recovery-code sign-in | Accept an unused recovery code once and continue to its target | Browser session recovery; HTTP single-use recovery and predecessor-session denial |
| 8. Expired session | Capture newly requested destination; reauthenticate with fresh session and current access | Browser expiry/recovery; HTTP expired/revoked/stale-cookie tests |
| 9. Logout then sign-in | Old state cannot resume; fresh sign-in uses its new target or default | Browser logout/default; HTTP saved-proof replay after logout and scoped cancellation |
| 10. Explicit platform-admin persona switch | Deliberate authorized POST reaches only the fixed permitted synthetic workspace | Existing Admin HTTP/persona lab suites; controller, MFA, target grant and isolation checks |
| 11. Client portal return | Restore the verified platform controller, subject to current authorization | Existing Admin HTTP/persona lab suites; portal/controller revocation and sign-out |
| 12. Membership or role revoked mid-flow | No restored role/tenant/resource permission; deny or use an authorized fallback | Browser platform-approval revocation; HTTP membership/role revocation, stale chooser, restricted and cross-tenant resources |

Additional helper/security coverage includes one-hour expiry, one-time and concurrent consumption, independent first-tab proof cookies, person substitution, copied IDs without proof, oversized/duplicate cookies, unsafe destinations, request-role denial, cancellation/retry and correct redirect/cookie behavior. Two tabs may finish for the same person after shared session rotation without overwriting each other's destination. Tests preserve the intended restricted-matter visibility boundary; a restricted view is not full matter-content permission.

| Source | Scope |
|---|---|
| [`tests/continuation.test.ts`](../tests/continuation.test.ts) | Destination parser, state/proof lifetime, binding, atomic consumption, independent tabs and owner-only table |
| [`tests/session_continuation_security.test.ts`](../tests/session_continuation_security.test.ts) | Real Fido HTTP/database session rotation, authorization revocation, tenant/resource walls, chooser, cancellation and logout |
| [`tests/auth_continuation_browser.test.mjs`](../tests/auth_continuation_browser.test.mjs) | Desktop/phone Chromium, controlled Supabase fixture, full forms/MFA/callbacks, retry focus, actual cookie paths and multiple tabs |
| [`tests/supabase_auth.test.ts`](../tests/supabase_auth.test.ts) | Provider verification, PKCE, errors, callback validation and secret-handling contract |
| [`tests/admin_access_http.test.ts`](../tests/admin_access_http.test.ts), [`tests/persona_lab.test.ts`](../tests/persona_lab.test.ts), [`tests/identity.test.ts`](../tests/identity.test.ts) | Existing approval, MFA, invitation, persona and portal regressions; safe application-host handoffs |

Local screenshots and sanitized browser observations are written under `dist/session-continuation/`. Exact pass/fail/skip counts and CI provenance must be reported against the final committed source, separately from earlier focused runs. PostgreSQL evidence is distinct from the embedded database; hosted HTTP observations are distinct from browser identity-provider certification.

## Hosted and production limits

Protected hosted GET checks can establish deployment health, sign-in rendering, HTTP redirect boundaries and unavailable/restricted route behavior. They do not certify password submission, email delivery/confirmation, authenticated cookies, MFA or a complete hosted return to the intended resource.

B15 rechecked the existing Supabase Auth project `liuysrdrxiksfgneprhs`: the connected **RelayGrid** account can now see **FIDO AI**, status **ACTIVE_HEALTHY**. Public-key-only `scripts/configure_supabase.ps1 -CheckOnly -UseSavedKey` confirms reachable Auth, enabled email sign-in, required email confirmation and enabled account setup. This script does not read or change redirect configuration; its optional Vercel upload now requires an explicit published `-PreviewBranch` instead of targeting the older Admin branch. Project visibility does not establish Auth URL configuration access.

The deployed B14 callback shape is `https://fido-staging-git-feat-b14-signin-continuation-eduradiusllc.vercel.app/app/auth/supabase/callback?state=<43-character-random-value>`. A B15 probe used a fixed invalid token and nonsecret synthetic state, with redirects disabled. The B14 callback, older Admin callback and reserved foreign-origin control each received HTTP 303 to `http://localhost:3000/`; neither Fido callback retained its path or state. This establishes rejection on the tested error-redirect path, not successful account confirmation. The probe sent no email, created no user and changed no settings. Sanitized evidence is `dist/b15-hosted-auth/callback-effective-allowlist.json`.

The actual allowlist entries, Site URL configuration and confirmation email template have not been read. Current MCP project tools do not expose Auth URL configuration. The narrow staging entry to verify or add through authorized project administration is `https://fido-staging-git-feat-b14-signin-continuation-eduradiusllc.vercel.app/app/auth/supabase/callback?state=*`: fixed HTTPS origin and exact callback path, with a query wildcard only for the generated state. No wildcard across Vercel hosts or paths, Site URL change or production redirect is needed. [Supabase redirect documentation](https://supabase.com/docs/guides/auth/redirect-urls) explains URL matching and query handling; a real confirmation must also prove the configured email template preserves the callback and state.

Hosted authenticated E2E remains **blocked** until the callback configuration works on the target deployment and an approved test identity and authenticated browser session are available. The prior Admin callback being reported as saved is not evidence that either callback works now. Independent implementation and configuration checks can finish without inventing hosted authentication evidence; no synthetic identity may be activated in production to obtain it.

The existing Supabase authentication project and its public URL/publishable configuration remain separate from Fido transactional email. `FIDO_EMAIL_MODE=mock`, unset customer public origin/sender/reply-to, disabled live Resend delivery and all prior email-domain restrictions remain. No real confirmation email or inbox delivery is claimed by fixture callbacks. `FIDO_E_RELEASE_GATE`, production restrictions, deployment protection and the prohibition on merging remain unchanged.
