# Providers (B13)

Every provider is **proposed, not selected or certified**. Each adapter runs in `mock` mode by default.
`live` mode starts only when both of these hold:
- the provider is named in `FIDO_LIVE_PROVIDERS`;
- its credentials are set.

Otherwise preflight refuses to start.

A mock result or a redirect never counts as confirmation. Only a signed webhook or an authenticated API read does.

## Status

| Provider | Purpose | Adapter | Contract tested against | Status |
|---|---|---|---|---|
| Auth0 (OIDC) | Sign-in. Fido still enforces MFA. | `src/auth/provider.ts` (`FIDO_OIDC_PRESET=auth0`) | Existing OIDC code-flow + PKCE tests | Sandbox-ready. Tenant not provisioned. |
| Resend | Transactional email | `src/providers/adapters.ts` `resendEmail` | Fake server (`tests/providers.test.ts`) | Sandbox-ready. Domain not verified. |
| Stripe | Fido's own SaaS subscriptions only. Never client funds. | `stripeSaas`, `applyStripeEvent` | Fake server + signed events | Sandbox-ready. Account and prices not created. |
| DocuSign | E-signature envelopes | `docusign()` | Fake server, create→reconcile | Partial. The JWT grant (token minting) is not implemented, so a token must be supplied. |
| LawPay | Client payments | none | none | `contract_unverified`. No public sandbox contract was available. Payments stay `mock`. |
| Bank feed (none selected) | Trust bank activity between statements | `src/trust/feeds.ts` (`mockFeed` only) | Mock provider + injected failing providers (`tests/trust_feeds.test.ts`) | Provider not selected. `FIDO_BANK_FEED_MODE` must stay `mock` (preflight). Feed lines never post, clear funds or replace a statement. |
| Anthropic | Agent drafting (agents propose; commands execute) | `src/agents/anthropic.ts` (official SDK) | Fake server: retry, fallback, refusal, empty output | Sandbox-ready. Needs a key and an approved evaluation. |

## Shared guarantees
These are tested in `tests/providers.test.ts`.

- **Retries** (`src/providers/http.ts`):
  - Bounded: 3 by default.
  - Retried: network errors and 408, 429, 5xx and 529.
  - `Retry-After` is honoured, capped at 30 s.
  - 4xx responses are never retried.
- **Idempotency:**
  - Every write carries an `idempotency-key`.
  - A write without a key that hits a network error is marked `uncertain` and is not retried.
  - The caller then reconciles. DocuSign does this by looking up its `fido_envelope_id` custom field.
- **Signed webhooks:**
  - Endpoint: `POST /webhooks/providers/{stripe|resend|docusign}`, raw body, 256 KB limit.
  - Stripe: `t=,v1=` with 300 s tolerance.
  - Resend: Svix `whsec_`.
  - DocuSign: HMAC `X-DocuSign-Signature-N`.
  - Events are recorded once in `provider_webhook_events` (key: provider + event id). Duplicates are acknowledged and not re-applied.
  - A Stripe subscription event older than the last applied one is ignored.
- **Credential rotation:**
  - Every `*_WEBHOOK_SECRETS` / `*_CONNECT_SECRETS` variable is a comma list. Add the new secret, deploy, switch at the provider, then remove the old one.
  - `FIDO_PAYMENT_WEBHOOK_SECRET` is a comma list too. Its first entry signs.
- **Health:**
  - `probeProviders` reports configuration and, for live modes, an authenticated read.
  - Results are cached for 60 s and shown on the platform ops page.
  - The probe sends no content.

## Activation (per provider, after approval)
1. Create a sandbox account under the firm's own legal entity. Record who approved it.
2. Set credentials in the platform's secret store. Never put them in the repository.
3. Add the provider to `FIDO_LIVE_PROVIDERS` and set its mode to `live`.
4. Run the provider's contract tests against its sandbox, then check the ops page probe shows `authenticated`.
5. Payments, native trust funds and production onboarding stay disabled until certification (`docs/RELEASE_CERTIFICATION.md`).
