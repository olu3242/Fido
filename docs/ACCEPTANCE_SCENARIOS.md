# Acceptance scenarios

As of 2026-12-10. Columns: **Local** = embedded PGlite, **PG16** = PostgreSQL 16 cluster, **Hosted** = a Vercel deployment. "—" means not run there. Hosted runs wait on an approved preview target and a database (see "Hosted certification" below).

## Golden scenarios (GOLDEN-01–15)

| ID | Scenario | Tests | Local | PG16 | Hosted |
|---|---|---|---|---|---|
| GOLDEN-01 | Firm registration, invitation, MFA, workspace entry | identity | pass | pass | — |
| GOLDEN-02 | Inquiry → conflict → engagement → opening | workflow, e2e | pass | pass | — |
| GOLDEN-03 | A new revision invalidates an earlier approval | workflow | pass | pass | — |
| GOLDEN-04 | Restricted matters stay closed to owners, managers and staff | workspaces, identity, portal, commercial, bypass | pass | pass | — |
| GOLDEN-05 | $10,000 − 2,500 − 500 − 2,000 = $5,000 | trust | pass | pass | — |
| GOLDEN-06 | Concurrent disbursements cannot overspend | trust | pass | pass (parallel transactions) | — |
| GOLDEN-07 | Bank, control and client ledgers reconcile | trust, e2e | pass | pass | — |
| GOLDEN-08 | Unexplained differences block close | trust | pass | pass | — |
| GOLDEN-09 | Revocation blocks pending execution | workflow, trust | pass | pass | — |
| GOLDEN-10 | Duplicate provider events → one effect | billing, e2e | pass | pass | — |
| GOLDEN-11 | Portal isolation and grant revocation | portal | pass | pass | — |
| GOLDEN-12 | Invoice, partial and final payment, refund (mock provider) | billing | pass | pass | — |
| GOLDEN-13 | Agent timeout recovery without duplicates | agents | pass | pass | — |
| GOLDEN-14 | Clio import dry run reconciles | — | blocked | blocked | blocked |
| GOLDEN-15 | Inquiry → closure → retention | workflow, e2e | pass | pass | — |

## Serverless and platform scenarios (V01–V07)

| ID | Scenario | Test / evidence | Local | PG16 | Hosted |
|---|---|---|---|---|---|
| SV-01 | Concurrent cold starts migrate once (advisory lock) | serverless "concurrent migrate" | pass | pass | — |
| SV-02 | Documents are stored encrypted in PostgreSQL (AES-256-GCM, firm-bound AAD); the app role cannot read ciphertext; download stays authorized | serverless | pass | pass | — |
| SV-03 | Cron: 404 without a configured secret, 401 with a wrong one; concurrent drains create no duplicate effects | serverless | pass | pass | blocked (CRON_SECRET not set) |
| SV-04 | After-write drain runs queued work in the same invocation | serverless | pass | pass | — |
| SV-05 | Metrics are shared across instances (PostgreSQL) | serverless | pass | pass | — |
| SV-06 | Deployment guard: an unapproved production target refuses to serve; previews need synthetic data class and a non-production database | serverless (unit); Vercel `dpl_3Xtj3mdpteLrPrFB5BPyiEieNTtu` | pass | pass | **pass**: 503 plus a logged `deployment guard failed` |
| SV-11 | Startup states: liveness 200 with `ready:false` and codes; readiness and app routes 503; no values in bodies or logs | vercel_startup | pass | pass | **pass**: production `dpl_BbJyTZMSMduXf2LtGqFUzbsNrNLG` healthz 200 `ready:false` `FIDO_E_RELEASE_GATE`, readyz/app 503, landing 200 without form token; preview `dpl_FgQtSNBWz6tT8YU41KWmw9711PQe` healthz/readyz 200 |
| SV-07 | Data persists across a cold start | serverless (PG only) | skip | pass | blocked (no database approved) |
| SV-08 | Backup and restore with database-backed storage | serverless (PG only) | skip | pass | — |
| SV-09 | Build output holds no internal assets, tests or secrets; static assets come from the CDN with security headers | `scripts/vercel_build.mjs` guard; Vercel build log | pass | n/a | **pass**: 74 static files, 23 dependencies; `/assets/fido-mark.png` 200 with nosniff, DENY, same-origin |
| SV-10 | Deployment protection (Vercel Authentication) | Project setting `ssoProtection: all_except_custom_domains` | n/a | n/a | configured; an unauthenticated probe could not be made from this environment |

## Security bypass scenarios

| ID | Scenario | Test | Local | PG16 |
|---|---|---|---|---|
| BY-01 | Cross-firm read, update and insert blocked by RLS | bypass | pass | pass |
| BY-02 | DDL, audit/trust tampering, blob and security-event access denied to the app role | bypass | pass | pass |
| BY-03 | Service-level command on another firm's matter refused; restricted wall holds | bypass | pass | pass |
| BY-04 | No SQL interpolation outside an allowlist (static scan) | bypass | pass | pass |
| BY-05 | Split login role: `RESET ROLE` stays tenant-bound; escalation to owner denied | bypass | skip | pass |
| BY-06 | Billing mutation hardening: self-approved credit, intent on a draft, tampered amount or hash refused | billing | pass | pass |

## Hosted certification (§6): what is still needed

1. A preview target. Every Git deployment from the repo's only branch (also its default) is treated as production, so `main` must be created as the production branch (approval needed).
2. A database and storage (Supabase evaluated in ADR-020; provision after approval), with DATABASE_URL and DATABASE_APP_URL set for Preview only.
3. CRON_SECRET and FIDO_STORAGE_KEY set in the Vercel dashboard for Preview.
4. Then run `scripts/vercel_smoke.mjs` checks against the preview URL, the PG suite against the staging database, browser and a11y suites against the preview, and the load and recovery drills in RUNBOOK.md.
