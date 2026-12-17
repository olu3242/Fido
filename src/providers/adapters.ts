// B13 live adapters behind Fido's provider-independent contracts. Each is off unless the environment
// selects live mode AND lists the provider in FIDO_LIVE_PROVIDERS (approval). Base URLs are injectable
// so contracts are tested against local fake servers; nothing here has been run against a real account.
import { createHmac, createPrivateKey, createSign } from 'node:crypto';
import type { Db } from '../db/client.ts';
import type { EmailProvider, Message } from '../platform/email.ts';
import { request, requireLive, secretList, ProviderError } from './http.ts';
import { verifyStripe, verifySvix, verifyDocusign } from './webhooks.ts';
import { requireEmailSender } from '../platform/email_config.ts';

type Env = NodeJS.ProcessEnv;
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();

// ---------- Resend (transactional email) ----------
export function resendEmail(env: Env = process.env, fetchImpl?: typeof fetch): EmailProvider {
  requireLive('resend', ['RESEND_API_KEY', 'FIDO_EMAIL_FROM'], env);
  const base = env.RESEND_BASE_URL ?? 'https://api.resend.com';
  const origin = new URL(base);
  const testTransport = env.FIDO_ENV === 'test' && ['localhost','127.0.0.1','[::1]'].includes(origin.hostname);
  if ((origin.protocol !== 'https:' && !(testTransport && origin.protocol === 'http:')) || origin.username || origin.password || origin.search || origin.hash)
    throw new Error('Resend requires a trusted HTTPS API origin.');
  const sender = requireEmailSender(env, testTransport);
  return {
    mode: 'live',
    // A configuration MAC keyed by the provider credential, not a stored password hash.
    // Re-keying or changing any approved destination suppresses replay of an older message.
    identity: createHmac('sha256', env.RESEND_API_KEY!).update('fido:resend-config:v2:' +
      JSON.stringify([base,sender.from,sender.replyTo??'',env.FIDO_EMAIL_PUBLIC_ORIGIN,env.FIDO_EMAIL_VERIFIED_DOMAIN])).digest('hex'),
    async send(_db: Db, m: Message) {
      const result = await request(`${base}/emails`, { method: 'POST', fetchImpl, idempotencyKey: m.idempotencyKey,
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: sender.from, to: [m.to], subject: m.subject, text: m.text,
          ...(m.html ? { html:m.html } : {}), ...((m.replyTo??sender.replyTo) ? { reply_to:m.replyTo??sender.replyTo } : {}) }) });
      if (typeof result.json?.id !== 'string' || !result.json.id || result.json.id.length>200)
        throw new ProviderError('Email provider acceptance could not be reconciled.',result.status,false,true);
      return { id:result.json.id };
    },
  };
}
export const verifyResendWebhook = (raw: string, h: { id?: string; timestamp?: string; signature?: string }, env: Env = process.env, now?: number) =>
  verifySvix(raw, h, secretList(env.RESEND_WEBHOOK_SECRETS), now);

// ---------- Stripe (Fido's own SaaS subscriptions only; never client funds or trust money) ----------
export const STRIPE_STATUS: Record<string, 'active' | 'trialing' | 'past_due' | 'cancelled'> = { active: 'active', trialing: 'trialing', past_due: 'past_due', unpaid: 'past_due', incomplete: 'past_due', canceled: 'cancelled', incomplete_expired: 'cancelled' };
export function stripeSaas(env: Env = process.env, fetchImpl?: typeof fetch) {
  requireLive('stripe', ['STRIPE_SECRET_KEY'], env);
  const base = env.STRIPE_BASE_URL ?? 'https://api.stripe.com';
  const auth = { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' };
  return {
    async checkout(firmId: string, priceId: string, successUrl: string, cancelUrl: string, idempotencyKey: string) {
      const r = await request(`${base}/v1/checkout/sessions`, { method: 'POST', fetchImpl, idempotencyKey, headers: auth,
        body: form({ mode: 'subscription', 'line_items[0][price]': priceId, 'line_items[0][quantity]': '1', client_reference_id: firmId,
          'subscription_data[metadata][fido_firm_id]': firmId, success_url: successUrl, cancel_url: cancelUrl }) });
      return { id: r.json.id as string, url: r.json.url as string };
    },
  };
}
export const verifyStripeWebhook = (raw: string, header: string | undefined, env: Env = process.env, now?: number) => verifyStripe(raw, header, secretList(env.STRIPE_WEBHOOK_SECRETS), now);
/** Apply a subscription event to the firm's SaaS plan state. Out-of-order events are ignored by event time. */
export async function applyStripeEvent(db: Db, e: any) {
  if (!/^customer\.subscription\.(created|updated|deleted)$/.test(e?.type)) return 'ignored';
  const sub = e.data?.object ?? {};
  const firmId = sub.metadata?.fido_firm_id, status = STRIPE_STATUS[sub.status];
  if (!firmId || !status) return 'unmatched';
  const r = await db.admin.query(`update subscriptions set status = $2, provider_ref = $3, provider_event_at = to_timestamp($4), updated_at = now()
     where firm_id = $1 and billing_mode = 'live' and (provider_event_at is null or provider_event_at <= to_timestamp($4)) returning firm_id`, [firmId, status, sub.id, e.created]);
  return r.length ? 'applied' : 'stale_or_not_live';
}

// ---------- DocuSign (e-signature) ----------
// Access tokens come from the JWT grant, which needs an integration key, RSA key and admin consent: not
// configured (blocked). With a token, envelopes are created with Fido's envelope ID as a custom field so an
// uncertain create is reconciled by searching that field rather than creating a second envelope.
/** DocuSign JWT grant (service integration): an RS256 assertion for the impersonated user, exchanged for
 *  an access token at the account server, cached until a minute before expiry. One-time user consent
 *  for the integration key is an external step in DocuSign; until it is given the server answers
 *  consent_required, which is surfaced as-is. */
export function docusignJwt(env: Env = process.env, fetchImpl?: typeof fetch, now = () => Date.now()) {
  let cached: { token: string; until: number } | null = null;
  const auth = env.DOCUSIGN_AUTH_SERVER ?? 'account-d.docusign.com';  // demo by default; production: account.docusign.com
  const pem = (env.DOCUSIGN_PRIVATE_KEY ?? '').includes('BEGIN') ? env.DOCUSIGN_PRIVATE_KEY! : Buffer.from(env.DOCUSIGN_PRIVATE_KEY ?? '', 'base64').toString('utf8');
  const b64u = (x: string | Buffer) => Buffer.from(x).toString('base64url');
  return async function token(): Promise<string> {
    if (cached && now() < cached.until) return cached.token;
    const iat = Math.floor(now() / 1000);
    const unsigned = `${b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64u(JSON.stringify({ iss: env.DOCUSIGN_INTEGRATION_KEY, sub: env.DOCUSIGN_USER_ID, aud: auth, iat, exp: iat + 3600, scope: 'signature impersonation' }))}`;
    const assertion = `${unsigned}.${b64u(createSign('RSA-SHA256').update(unsigned).sign(createPrivateKey(pem)))}`;
    const r = await request(`https://${auth}/oauth/token`, { method: 'POST', fetchImpl, retries: 2, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString() });
    if (!r.json?.access_token) throw new ProviderError('DocuSign token response had no access_token', r.status, false);
    cached = { token: r.json.access_token, until: now() + (Number(r.json.expires_in ?? 3600) - 60) * 1000 };
    return cached.token;
  };
}
export function docusign(env: Env = process.env, fetchImpl?: typeof fetch) {
  const jwt = !env.DOCUSIGN_ACCESS_TOKEN;
  requireLive('docusign', ['DOCUSIGN_BASE_URI', 'DOCUSIGN_ACCOUNT_ID', ...(jwt ? ['DOCUSIGN_INTEGRATION_KEY', 'DOCUSIGN_USER_ID', 'DOCUSIGN_PRIVATE_KEY'] : ['DOCUSIGN_ACCESS_TOKEN'])], env);
  const api = `${env.DOCUSIGN_BASE_URI}/restapi/v2.1/accounts/${env.DOCUSIGN_ACCOUNT_ID}`;
  const token = jwt ? docusignJwt(env, fetchImpl) : async () => env.DOCUSIGN_ACCESS_TOKEN!;
  const auth = async () => ({ authorization: `Bearer ${await token()}`, 'content-type': 'application/json' });
  async function find(fidoEnvelopeId: string) {
    const r = await request(`${api}/envelopes?from_date=2020-01-01&custom_field=${encodeURIComponent('fido_envelope_id=' + fidoEnvelopeId)}`, { fetchImpl, headers: await auth() });
    return (r.json?.envelopes ?? [])[0]?.envelopeId as string | undefined;
  }
  return {
    find,
    async createEnvelope(fidoEnvelopeId: string, doc: { name: string; base64: string }, signers: { name: string; email: string }[]) {
      const body = JSON.stringify({ emailSubject: 'Please sign (sample)', status: 'sent',
        documents: [{ documentId: '1', name: doc.name, fileExtension: 'txt', documentBase64: doc.base64 }],
        recipients: { signers: signers.map((s, i) => ({ recipientId: String(i + 1), routingOrder: '1', name: s.name, email: s.email, tabs: { signHereTabs: [{ documentId: '1', pageNumber: '1', xPosition: '100', yPosition: '100' }] } })) },
        customFields: { textCustomFields: [{ name: 'fido_envelope_id', value: fidoEnvelopeId, show: 'false' }] } });
      try { return (await request(`${api}/envelopes`, { method: 'POST', fetchImpl, headers: await auth(), body, retries: 0 })).json.envelopeId as string; }
      catch (e) {
        if (!(e instanceof ProviderError) || !(e.uncertain || e.status === null || (e.status ?? 0) >= 500)) throw e;
        const existing = await find(fidoEnvelopeId);  // reconcile: did the first attempt land?
        if (existing) return existing;
        throw Object.assign(new Error('DocuSign create outcome uncertain and no envelope found; retry later (no duplicate was created).'), { status: 503 });
      }
    },
  };
}
export const verifyDocusignWebhook = (raw: string, headers: Record<string, any>, env: Env = process.env) => verifyDocusign(raw, headers, secretList(env.DOCUSIGN_CONNECT_SECRETS));

// ---------- LawPay (proposed legal-payments provider) ----------
// Contract not verified: no sandbox documentation or account has been provided. No adapter is written
// against guessed endpoints; client payments stay in mock mode and live client payments stay disabled.
export const LAWPAY_STATUS = 'contract_unverified' as const;

// ---------- health probes ----------
export type Probe = { provider: string; mode: 'mock' | 'live' | 'unverified'; ok: boolean | null; ms?: number; detail: string };
export async function probeProviders(env: Env = process.env, fetchImpl?: typeof fetch, ai?: () => Promise<string>): Promise<Probe[]> {
  const live = (k: string) => env[k] === 'live';
  const timed = async (provider: string, fn: () => Promise<string>): Promise<Probe> => {
    const t = Date.now();
    try { return { provider, mode: 'live', ok: true, ms: Date.now() - t, detail: await fn() }; }
    catch (e) { return { provider, mode: 'live', ok: false, ms: Date.now() - t, detail: (e as Error).message.slice(0, 200) }; }
  };
  const out: Probe[] = [];
  out.push(live('FIDO_EMAIL_MODE') ? await timed('resend', async () => { requireLive('resend', ['RESEND_API_KEY'], env); await request(`${env.RESEND_BASE_URL ?? 'https://api.resend.com'}/domains`, { fetchImpl, retries: 0, headers: { authorization: `Bearer ${env.RESEND_API_KEY}` } }); return 'authenticated'; })
    : { provider: 'resend', mode: 'mock', ok: null, detail: 'mock email (simulated inbox); not probed' });
  out.push(live('FIDO_SAAS_BILLING_MODE') ? await timed('stripe', async () => { requireLive('stripe', ['STRIPE_SECRET_KEY'], env); await request(`${env.STRIPE_BASE_URL ?? 'https://api.stripe.com'}/v1/products?limit=1`, { fetchImpl, retries: 0, headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}` } }); return 'authenticated'; })
    : { provider: 'stripe', mode: 'mock', ok: null, detail: 'SaaS billing in mock mode; not probed' });
  out.push(live('FIDO_SIGNING_MODE') ? await timed('docusign', async () => { requireLive('docusign', ['DOCUSIGN_BASE_URI', 'DOCUSIGN_ACCOUNT_ID', 'DOCUSIGN_ACCESS_TOKEN'], env); await request(`${env.DOCUSIGN_BASE_URI}/restapi/v2.1/accounts/${env.DOCUSIGN_ACCOUNT_ID}`, { fetchImpl, retries: 0, headers: { authorization: `Bearer ${env.DOCUSIGN_ACCESS_TOKEN}` } }); return 'authenticated'; })
    : { provider: 'docusign', mode: 'mock', ok: null, detail: 'mock envelopes; not probed' });
  out.push(live('FIDO_AI_MODE') && ai ? await timed('anthropic', ai) : { provider: 'anthropic', mode: 'mock', ok: null, detail: 'mock model; not probed' });
  out.push({ provider: 'lawpay', mode: 'unverified', ok: null, detail: 'contract unverified; client payments stay mock' });
  out.push({ provider: 'bank_feed', mode: 'unverified', ok: null, detail: 'provider not selected; trust bank feeds run in mock mode with synthetic lines' });
  return out;
}
