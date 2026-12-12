# Environment configuration

Every environment variable Fido reads, grouped by integration. These files are **templates**: values are blank
or safe defaults. Real values live only in the platform (Vercel → Project `fido` → Settings → Environment
Variables, scoped Preview or Production) or in a git-ignored local `.env`. Never commit a secret here;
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
| PostgreSQL | `database` | `DATABASE_URL` set or blank (PGlite) | PGlite on previews; managed database not provisioned | approved staging and production databases (Supabase evaluated) |
| Document storage | `storage` | `FIDO_STORAGE` | encrypted in PostgreSQL | per-environment `FIDO_STORAGE_KEY` |
| Sessions, MFA | `security` | — | in use | per-environment secrets |
| Identity (OIDC / Auth0) | `identity-oidc` | OIDC vars set or blank | test identity provider only | Auth0 tenant and application |
| Email (Resend) | `email-resend` | `FIDO_EMAIL_MODE` | mock | verified domain, key, webhook secret, `resend` in `FIDO_LIVE_PROVIDERS` |
| SaaS billing (Stripe) | `billing-stripe` | `FIDO_SAAS_BILLING_MODE` | mock | test-mode keys, webhook secret, certification |
| Client payments | `payments` | `FIDO_PAYMENTS_MODE` | mock only; live refused | a certified provider (none chosen) |
| Trust bank feeds | `trust-bank-feed` | `FIDO_BANK_FEED_MODE` | mock only; live refused | a selected, verified bank-feed provider (none chosen) |
| E-signature (DocuSign) | `signing-docusign` | `FIDO_SIGNING_MODE` | mock | demo account, JWT grant consent, Connect secret |
| AI drafting (Anthropic) | `ai-anthropic` | `FIDO_AI_MODE` | mock | API key, evaluation run, `anthropic` in `FIDO_LIVE_PROVIDERS` |
| Worker and cron | `worker-cron` | `CRON_SECRET` set or blank | after-write drain; hosted cron off | `CRON_SECRET` per environment |
| Metrics and alerts | `observability` | tokens set or blank | off | scrape token, alert endpoint |

## Rules
- A provider runs live only when its mode is `live`, its name is in `FIDO_LIVE_PROVIDERS` (a recorded approval) and its
  credentials are set; otherwise startup refuses. Mock or redirect results never count as confirmation.
- Preview and production use different secrets, keys and databases. A preview that points at
  `FIDO_PRODUCTION_DB_HOST` refuses to start.
- Never set `FIDO_PRODUCTION_APPROVED` to make a health check green (ADR-022).
- Rotation: webhook secrets are comma lists, so add the new secret, deploy, then remove the old one.
