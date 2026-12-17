# Environment configuration

Every environment variable Fido reads, grouped by integration. These files are **templates**: values are blank
or safe defaults. Real values live only in the intended Vercel project's Settings → Environment
Variables, scoped Preview or Production, or in a git-ignored local `.env`. Project `fido` currently has an
ephemeral synthetic Preview; separate project `fido-staging` has PostgreSQL and a restricted request login.
Do not copy staging secrets into the other project or a production environment. Never commit a secret here;
`tests/env_catalog.test.ts` fails if a secret-bearing variable has a value, or if code reads a variable that no
file declares.

B12 used only the new `fido-staging` Preview branch's nonsecret `FIDO_CRON_SCHEDULE`/`FIDO_CRON_MAX_AGE_S` overrides for an expiring 15-minute recurring test. After two actual scheduled successes they were restored to daily `17 7 * * *` and `90000`; the temporary branch schedule was disabled. Final deployments must bake that restored contract. The existing integration-branch daily worker stays active; neither production nor the ephemeral `fido` schedule was activated. Exact samples and final verification belong in `docs/RELEASE_CERTIFICATION.md` and PR #24.

## Layout
| Path | Purpose |
|---|---|
| `integrations/*.env.example` | Source of truth: one file per integration, each variable declared once, with its rules. |
| `profiles/local.env.example` | Local development (PGlite, demo sign-in, all mocks). `cp env/profiles/local.env.example .env`, then `node --env-file=.env src/main.ts`. |
| `profiles/preview.env.example` | Vercel Preview: protected synthetic staging. |
| `profiles/production.env.example` | Vercel Production (branch `main`). Not certified; the release gate refuses until owner approval. |

## Integration matrix

Branded transactional mail uses HTML/plaintext templates and the existing delivery ledger. The
owner decision for this feature keeps `FIDO_EMAIL_MODE=mock`; public origin, sender, verified
sender domain and reply-to remain unset. Private Vercel URLs are used only for staff review,
never as customer email links. Controlled loopback/reserved test origins support synthetic
tests only. See [transactional email](../docs/TRANSACTIONAL_EMAIL.md).
Live email requires separate authorization and the approved settings in
`integrations/email-resend.env.example`. Production preflight rejects missing public HTTPS
origin or verified sender-domain configuration, in addition to provider credentials/approval.
| Integration | File | Mode switch | Status | Needed to go live |
|---|---|---|---|---|
| Core runtime, release gate | `core` | `FIDO_ENV`, `FIDO_PRODUCTION_APPROVED` | in use | owner approval after certification |
| PostgreSQL | `database` | `DATABASE_URL` set or blank (PGlite) | `fido` Preview: ephemeral PGlite; `fido-staging` Preview: PostgreSQL, separate runtime login, 30 migrations observed | Hosted transaction/restart/recovery acceptance; separately approved production database |
| Document storage | `storage` | `FIDO_STORAGE` | encrypted in PostgreSQL | per-environment `FIDO_STORAGE_KEY` |
| Sessions, MFA | `security` | — | in use | per-environment secrets |
| Identity (OIDC / Auth0) | `identity-oidc` | OIDC vars set or blank | test identity provider only | Auth0 tenant and application |
| Email (Resend) | `email-resend` | `FIDO_EMAIL_MODE` | mock | verified domain, key, webhook secret, `resend` in `FIDO_LIVE_PROVIDERS` |
| SaaS billing (Stripe) | `billing-stripe` | `FIDO_SAAS_BILLING_MODE` | mock | test-mode keys, webhook secret, certification |
| Client payments | `payments` | `FIDO_PAYMENTS_MODE` | mock only; live refused | a certified provider (none chosen) |
| Trust bank feeds | `trust-bank-feed` | `FIDO_BANK_FEED_MODE` | mock only; live refused | a selected, verified bank-feed provider (none chosen) |
| E-signature (DocuSign) | `signing-docusign` | `FIDO_SIGNING_MODE` | mock | demo account, JWT grant consent, Connect secret |
| AI drafting (Anthropic) | `ai-anthropic` | `FIDO_AI_MODE` | mock locally; `off` observed on PostgreSQL staging | API key, evaluation run, `anthropic` in `FIDO_LIVE_PROVIDERS` |
| Worker and schedules | `worker-cron` | `FIDO_WORKER`, `FIDO_WORKER_EXPECTED`, `CRON_SECRET`, cadence contract | `fido-staging` implementation `20d3123`: authenticated native Schedule invocation changed readiness 503 → 200; intended Preview schedule activated at 22:28 UTC on 2026-12-16 | Observe actual recurring cadence and complete authenticated durability/queue/recovery acceptance |
| Metrics and alerts | `observability` | tokens set or blank | off | scrape token, alert endpoint |

## Rules
- A provider runs live only when its mode is `live`, its name is in `FIDO_LIVE_PROVIDERS` (a recorded approval) and its
  credentials are set; otherwise startup refuses. Mock or redirect results never count as confirmation.
- Preview and production use different secrets, keys and databases. A preview that points at
  `FIDO_PRODUCTION_DB_HOST` refuses to start.
- Never set `FIDO_PRODUCTION_APPROVED` to make a health check green (ADR-022).
- Rotation: webhook secrets are comma lists, so add the new secret, deploy, then remove the old one.

## Worker execution contract

`FIDO_WORKER=off` disables a resident Node worker; it does not disable the authenticated Vercel route.
When `FIDO_WORKER_EXPECTED=1`, Node retains a heartbeat limit of 120 seconds. Vercel instead requires a
recent successful durable `worker_runs` record for trigger `cron`; missing, failed or stale invocations
fail readiness. Records whose trigger is `after_write` or `manual` cannot establish scheduler health. The latest result is
invocation evidence, not proof that a recurring schedule is active or has met its cadence.

The shared scheduler definition uses `fido-worker`, `GET /cron/tick`, and default `FIDO_CRON_SCHEDULE=17 7 * * *`.
`FIDO_CRON_MAX_AGE_S` defaults to 90000 seconds (25 hours) only for that daily expression. A custom expression
requires an explicit value from 60 to 2764800 seconds; invalid or unbounded configuration fails closed.
Align that allowance with the actual enabled cadence; it is not permission to hide missed executions.
An explicit allowance for the default daily expression cannot be below 86400 seconds. The build ships
nonsecret `worker-schedule.json`; runtime schedule/window overrides must match it or readiness fails.
Rebuild when changing this contract.

Native Schedules replace the legacy build-output `crons` list. New static Preview schedules start inactive;
select the project and Preview branch explicitly before activation or invocation. See the scoped procedure
and authenticated management context in `docs/RUNBOOK.md` and [Vercel's management guide](https://vercel.com/docs/schedules/manage).
No schedule activation, provider enablement or production approval is implied by these templates.

Observed staging evidence, 2026-12-16: implementation `20d312395117da3218c789103c06a16fedec54e0` at
`fido-staging-li55dscrj-eduradiusllc.vercel.app` reports PostgreSQL health 200 and readiness 200 after
authenticated manual invocation. At 22:27:23 UTC, the last successful invocation was 29 seconds old under
the 90000-second daily window. Native `fido-worker` Schedule `sch_01MA0FA50X9F3BEWZM6J7NB0AW` was activated
at 22:28 UTC only for `fido-staging`, branch `integration/b07-b10-readiness`, namespace `default`.
Recurring execution has not yet been observed; no production or ephemeral `fido` schedule was activated.
Exact implementation CI and hosted proof are in `docs/RELEASE_CERTIFICATION.md` and EV-025/EV-026.
