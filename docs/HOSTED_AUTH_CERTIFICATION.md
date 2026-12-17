# B15 hosted authentication certification

Date: 2026-12-17. Baseline: draft PR #27 at `07ba2dbd5c70e497a7ab6c3e17ba98e4664bf8d4`. Necessary security corrections are isolated on `feat/b15-hosted-auth`; PR #27 and existing history are preserved. This record does not certify hosted authentication or production.

## Baseline CodeQL correction

Push CI #150 and PR CI #151 each passed five workflow jobs, 436 application tests, 347 PostgreSQL tests and 10 smoke checks. However, the separate [Advanced Security check](https://github.com/olu3242/Fido/runs/154539585164) failed on two new High B14 findings (#10/#11). Successful analysis/upload does not mean that all checks or findings are green. This audit corrects the prior delivery's incomplete claim.

Full B14 branch analysis contains nine open findings: two Critical, six High and one Medium; seven predate B14. Final B15 verification must inspect the entire branch analysis at the exact commit, not only its PR delta. Action-runtime and CodeQL Action deprecation notices are informational and separate.

Readable rulesets/effective-rule responses were empty; classic branch-protection lookups returned 404. No enforced required-check configuration was observed. No repository protection or scanner configuration is relaxed.

| Alert | Baseline finding/context | Minimal B15 correction |
|---|---|---|
| #1 High | Security fixture double-decodes entities | Single-pass attribute decoder and nested-entity regression |
| #2 High | Fixed report SQL replaces only the first marker | Replace all markers; user inputs remain bound SQL parameters |
| #5 Medium | File/config-derived worker diagnostics flow to webhook | Keep diagnostics internal; external counters/readiness boolean only; configured HTTPS, no credentials/fragments/literal IP/local names, 1 KiB body, no redirects, sanitized failure |
| #6/#7 Critical | Tests fetch a returned callback URL | Fixed loopback transport, fixture port and callback path; origin/path/query rejection regression |
| #8 High | Case-sensitive adversarial script assertion | Case-insensitive script-tag boundary assertion |
| #9 High | High-entropy provider credential fingerprint classified as password hashing | Credential-keyed HMAC of approved configuration; key/config changes still suppress replay |
| #10 High | Continuation fixture double-decodes entities | Single-pass decoder and nested-entity regression |
| #11 High | Random session lookup bearer classified as sensitive application data | Cookie formatter rejects passwords, provider JWTs/claims and malformed/header-injected values; rotation follows existing opaque `id.tok` issuance convention |

For #11, session metadata, identity and MFA remain server-side; the database stores a token hash. The cookie holds a random lookup bearer, consistent with [CodeQL's lookup-key recommendation](https://codeql.github.com/codeql-query-help/javascript/js-clear-text-storage-of-sensitive-data/). The runtime guard makes the permitted contract explicit. No CodeQL alert dismissal, query exclusion, broad sanitizer or CodeQL suppression is used. Final scanning must establish closure.

Full-history Gitleaks identified one newly introduced, nonusable static JWT-shaped negative fixture at commit `04ae3d6`. The fixture is now generated at runtime. `.gitleaksignore` records only that exact historical commit/path/rule/line fingerprint, with its rationale; no path/rule/secret-pattern exclusion is added and full history remains scanned. This preserves pushed history while documenting the synthetic false positive. Final secret-scanning results must verify the exception's scope.

Provider identity v2 intentionally differs from v1. Older failed live-v1 messages cannot silently replay after this change; they require explicit reconciliation. Customer delivery remains mock. Webhook URL validation applies to operator configuration and is not a claim of DNS-pinned arbitrary-URL SSRF protection.

## Callback and account facts

The correct project is `liuysrdrxiksfgneprhs`, **FIDO AI**, **ACTIVE_HEALTHY**, now accessible through **RelayGrid**. Public-key-only Auth validation passed: email sign-in/signup enabled and confirmation required. The old blanket project-access blocker is stale.

Fido generates `/app/auth/supabase/callback?state=<43-character-random-value>` on the initiating HTTPS origin. Cookies retain Path=/app, HttpOnly, SameSite=Lax, one-hour expiry and Secure on HTTPS. Encrypted PKCE state binds browser, provider, origin and continuation; the cookie cannot transfer between preview hosts.

Three fixed-invalid-token GET probes, with redirects disabled, tested B14, older Admin and reserved foreign-origin redirects. All returned **303 to http://localhost:3000/**; neither Fido path/state survived. This demonstrates rejection on the tested error path, not a successful confirmation. No email, user, login credential or settings change resulted.

Actual allowlist entries, Site URL and confirmation template remain unread. Available MCP tools expose project/database operations, not Auth URL configuration. An authorized project administrator must verify/add the exact target callback in [URL Configuration](https://supabase.com/dashboard/project/liuysrdrxiksfgneprhs/auth/url-configuration). The narrow B14 candidate is:

`https://fido-staging-git-feat-b14-signin-continuation-eduradiusllc.vercel.app/app/auth/supabase/callback?state=*`

Only generated state needs variability; no host/path wildcard, production redirect or Site URL change is needed. A B15 preview requires the equivalent entry for its actual READY alias, recorded in the delivery report. A real confirmation must also prove the configured template preserves `.ConfirmationURL` / `.RedirectTo` and state. [Supabase redirect matching](https://supabase.com/docs/guides/auth/redirect-urls), [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow).

Read-only status checks confirm the approved owner exists, is email-confirmed/not banned, has active Fido platform approval/role and a bound Supabase identity, and is already MFA-enrolled with an unexpired MFA-verified session. Only booleans were selected. These facts do not identify a browser/session origin or certify a journey. Do not reset the owner's MFA or mint credentials for tests.

## Hosted twelve-path matrix

No local fixture, database status or unauthenticated GET can make these rows PASS.

| Hosted path | Gate / actual evidence still required |
|---|---|
| 1. Landing → sign-in → workspace | BLOCKED: approved identity/browser; real password, MFA, cookie and destination |
| 2. Protected link → MFA → original destination | BLOCKED: approved browser/identity; actual continuation and authorized target |
| 3. Confirmation → MFA → intended target | BLOCKED: working callback/template and an approved invited test identity |
| 4. Invalid password → retry | BLOCKED: approved credentials/browser; no credential/account leakage |
| 5. MFA enrollment/challenge | BLOCKED: approved unenrolled test identity/factor; preserve owner enrollment |
| 6. Recovery code | BLOCKED: authorized unused test recovery code; prove single use |
| 7. Expiry → reauthentication | BLOCKED: controlled dedicated hosted session, not an unrelated owner session |
| 8. Independent tabs | BLOCKED: approved browser/identity; distinct real continuation/PKCE cookies |
| 9. Firm selection/current membership | BLOCKED: approved tenant identity supported by a configured provider; no invented membership |
| 10. Restricted/unauthorized destination | BLOCKED: approved session/scoped fixture and actual canonical-route/RLS denial |
| 11. Logout/invalidation | BLOCKED: controlled hosted session; old-cookie/proof replay rejected |
| 12. Platform persona transition/return | BLOCKED: approved MFA controller/browser; explicit persona POST and current access |

Existing Chromium, HTTP and PostgreSQL suites remain local/synthetic-provider evidence. Supabase verification stays separate from Fido's current roles, membership and resource permissions. The Supabase adapter binds approved platform accounts; no tenant grant is synthesized to make a test pass.

## Audit, UX and evidence limits

Fido session/continuation rows record MFA time, rotation revocation and consumption. Selected failures and path-only metrics are recorded; invalid-password 401 and invalid-MFA 400 are not separate `security_events`. Hosted provider logs and complete operational auth-event auditing remain uncertified.

Original logo/wordmark/favicon, Navy/Indigo/Amber/Paper and typography remain. Local phone/desktop tests cover labels, focus, errors, 5.72:1 retry contrast, overflow and redirect loops. Hosted MFA/confirmation/denial/expiry screens require the execution above; local screenshots must not be relabeled hosted.

Sanitized hosted/callback/status evidence is in `dist/b15-hosted-auth/`; regression logs are in `dist/b15-auth/`. **Never recursively archive dist/b15-auth/**: its isolated PostgreSQL directory contains ignored local test credentials. Exact source/merge heads, final scans/checks, pass/fail/skip counts, artifact hashes and previews are recorded separately in the delivery report/PR.

## Owners and decisions

Engineering owns minimal fixes, complete regression and exact-head scans. The Supabase administrator owns callback/template configuration. The test operator supplies an approved identity, accessible browser and dedicated MFA/recovery fixtures. Security/release owners decide enforcement and audit policy; no operating history is invented.

Engineering GO requires final clean regression and scanner evidence. Protected hosted-pilot certification remains **NO-GO/BLOCKED** until applicable hosted paths have actual evidence or explicit release-owner disposition. Production remains **NO-GO**. No merge, production promotion, live email/payments or `FIDO_E_RELEASE_GATE` bypass. Public customer email origin/sender/reply-to remain unset and email mode remains mock.
