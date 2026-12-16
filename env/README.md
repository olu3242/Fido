# Environment configuration

Every environment variable Fido reads, grouped by integration. These files are **templates**: values are blank
or safe defaults. Real values live only in the intended Vercel project's Settings → Environment
Variables, scoped Preview or Production, or in a git-ignored local `.env`. Project `fido` currently has an
ephemeral synthetic Preview; separate project `fido-staging` has PostgreSQL and a restricted request login.
Do not copy staging secrets into the other project or a production environment. Never commit a secret here;
`tests/env_catalog.test.ts` fails if a secret-bearing variable has a value, or if code reads a variable that no
file declares.

## Layout
| Path | Purpose |
|---|---|
| `integrations/*.env.example` | Source of truth: one file per integration, each variable declared once, with its rules. |
| `profiles/local.env.example` | Local development (PGlite, demo sign-in, all mocks). `cp env/profiles/local.env.example .env`, then `node --env-file=.env src/main.ts`. |
| `profiles/preview.env.example` | Vercel Preview: protected synthetic staging. |
| `profiles/production.env.example` | Vercel Production (branch `main`). Not certified; the release gate refuses until owner approval. |

## Integration matrix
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
| Worker and schedules | `worker-cron` | `FIDO_WORKER`, `FIDO_WORKER_EXPECTED`, `CRON_SECRET`, cadence contract | Staging cron key is configured; previous head lacked a worker heartbeat. Native `fido-worker` Schedule and runtime-specific readiness require deployment/activation evidence | Correct Preview branch activation, authenticated invocation, recurring cadence and durable queue/recovery acceptance |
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
