# Fido lean MVP: $75/month planning ceiling

## Scope and release boundaries
**Foundation (synthetic protected Vercel preview):** Vercel web/API, isolated PostgreSQL,
encrypted PostgreSQL document storage, synthetic personas, governed mock agents and
mock integrations. No real client files, live funds or live legal decisions.

**Customer acquisition:** publish landing page and waitlist only after owner-approved
privacy/terms/contact copy, photography rights, verified sending domain, privacy/security
checks and working durable registration. Public release is a separate decision.

**Real design-partner operation:** requires independent authorization, identity/MFA,
approved contracts, security/legal review, backup/restore and appropriately scoped data.
Never use synthetic readiness alone to certify this phase.

## Monthly cost guardrail (illustrative, not a vendor quote)
| Area | MVP choice | Planning allowance |
|---|---|---:|
| Vercel | Existing project; verify commercial plan and actual billing | $20 |
| PostgreSQL | Free for disposable testing; paid tier for persistent pilot if needed | $0–25 |
| Resend | Mock until public waitlist; consider free tier after approval | $0 |
| Auth0 | Mock for synthetic pilot; free tier if suitable for real access | $0 |
| DocuSign / LawPay / bank feeds | Mock, no live legal funds | $0 |
| Anthropic | Deterministic mock initially; cap API spending when authorized | $0–10 |
| Other | Domain/usage buffer | $5–20 |

Budget guardrail: prefer <= $75/month for synthetic infrastructure.
Actual provider billing, backup retention, email/API overages, legal review and testing
are not included. Do NOT silently upgrade plans or start paid services to meet this target.
A commercial deployment must use a Vercel plan permitting commercial use.

## Already provided
- `env/integrations/*.env.example` is the canonical env variable inventory.
- `env/profiles/preview.env.example` is the safe mock-first staging profile.
- `scripts/check_mvp_preview_env.mjs` is a supplemental **configuration check**, not
  proof of provider connectivity, RLS or data protection.
- `tests/mvp_preview_env.test.mjs` proves the gate rejects unsafe configurations.

## Configure Preview safely
1. Select Vercel team `eduradiusllc`, project `fido`, **Preview** target.
2. Create a distinct, synthetic-only PostgreSQL database **after owner approval**.
   Use an owner/migration connection `DATABASE_URL` and a separate, restricted,
   non-owner, non-BYPASSRLS login `DATABASE_APP_URL`. Verify SQL grants, RLS,
   TLS, connection pooling and actual isolation in PostgreSQL; a name-only check
   is insufficient.
3. Set Preview variables from `env/profiles/preview.env.example`. In particular:
   `FIDO_ENV=staging`, `FIDO_DATA_CLASS=synthetic`, `FIDO_STORAGE=pg`,
   `FIDO_SEED=on`, `FIDO_WORKER=off`, `PG_POOL_MAX=3`,
   `FIDO_UPLOAD_MAX_BYTES=4000000`. Keep all six provider modes `mock`.
4. Create independent secrets *inside the approved secret manager*:
   `FIDO_SESSION_SECRET` (>=32 chars), `FIDO_STORAGE_KEY` and `FIDO_MFA_KEY`
   (independent 32-byte base64 keys); pilot cron: `CRON_SECRET` (>=32 chars).
   Never paste values into chat, log, Git, or committed templates.
5. Leave `FIDO_PRODUCTION_APPROVED` **unset**, `FIDO_LIVE_PROVIDERS` empty,
   and `FIDO_WORKER_EXPECTED` unset until worker heartbeat certification.
   Do not point preview at a production DB host. Only set `FIDO_MIGRATE=build`
   if migrations have been separately applied by an authorized owner.
6. Check **Presence/shape only** with:
   `node scripts/check_mvp_preview_env.mjs --phase=foundation`.
   Before certifying persistent agent execution, set CRON_SECRET and HTTPS
   `FIDO_PUBLIC_URL` and run `--phase=pilot`. This script never connects to providers.
7. Deploy **Preview only**, from a non-production branch. Inspect
   `/healthz` liveness separately from `/readyz` readiness; prove DB persistence
   after cold starts, upload/read/download integrity, correct role denial, outbox
   resume and authenticated cron. Confirm preview protection before sharing links.
8. Run existing PGlite and PostgreSQL tests, hosted browser/accessibility,
   finance/tenant controls and backup/restore. Record SHA, URL, deployment ID,
   findings and **actual** executed evidence. Avoid production promotion.

## Optional live integrations: staged decisions
- **Resend:** first permitted external service for the public waitlist after domain
  ownership and consent/privacy review. Test email delivery before claiming it.
- **Auth0:** activate only for real staff/client access with MFA and organization/
  tenant mapping, after evaluating free-tier feature limits.
- **Anthropic:** enable after model evaluation, explicit authorization and low
  per-firm monthly budget/usage alerts; no autonomous legal/financial authority.
- **Stripe:** only Fido SaaS subscription invoices, never client/trust funds.
- **DocuSign:** sandbox first, only when a real signing pilot requires it.
- **LawPay, bank feeds, Clio live import:** blocked pending contracts, verified
  export/API formats, legal/accounting controls and certification.

## Definition of done
- No secrets or payments credentials committed.
- Gate passes with the configured Preview env; negative tests pass.
- PostgreSQL 16, RLS grants and migration 022 tested on isolated data.
- Durable document encryption, backup and restore actually verified.
- /healthz and /readyz report truthfully.
- Mock integrations remain mock; trust funds disabled.
- Public waitlist and real legal data release decisions remain separate.
