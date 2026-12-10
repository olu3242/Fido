// Provider-independent payment adapter. Mock mode simulates a hosted checkout and signs its
// webhooks like a real provider would; nothing from mock mode ever counts as verified money.
// Live adapters (e.g. a proposed legal-payments provider) are not configured: they refuse.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export type ProviderEvent = { id: string; type: 'payment.succeeded' | 'payment.failed' | 'refund.succeeded' | 'dispute.opened' | 'dispute.closed' | 'payout.paid'; data: Record<string, any> };
export interface PaymentProvider {
  name: string; mode: 'mock' | 'live';
  createIntent(i: { amountCents: number; currency: string; idempotencyKey: string; returnUrl: string }): Promise<{ providerRef: string; checkoutUrl: string }>;
  refund(i: { paymentRef: string; amountCents: number; idempotencyKey: string }): Promise<{ providerRef: string }>;
  verify(rawBody: string, header: string | undefined, now?: number): ProviderEvent;
}
export class WebhookError extends Error { status = 400; }

const TOLERANCE_S = 300;
export function webhookSecret(): string {
  const s = process.env.FIDO_PAYMENT_WEBHOOK_SECRET;
  if (s) return s;
  if (process.env.FIDO_ENV === 'production') throw new Error('FIDO_PAYMENT_WEBHOOK_SECRET is required in production');
  return 'fido-mock-webhook-secret: synthetic data only';
}
/** Header format: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">. */
export function signWebhook(body: string, secret = webhookSecret(), t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret.split(',')[0].trim()).update(`${t}.${body}`).digest('hex')}`;
}
/** Rotation: the secret may be a comma-separated list (new first); any listed secret verifies. */
export function verifySignature(body: string, header: string | undefined, secret: string, now = Date.now()) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? '');
  if (!m) throw new WebhookError('Missing or malformed signature');
  if (Math.abs(now / 1000 - Number(m[1])) > TOLERANCE_S) throw new WebhookError('Signature timestamp outside tolerance (replay)');
  const ok = secret.split(',').map(s => s.trim()).filter(Boolean).some(s => timingSafeEqual(Buffer.from(createHmac('sha256', s).update(`${m[1]}.${body}`).digest('hex')), Buffer.from(m[2])));
  if (!ok) throw new WebhookError('Bad signature');
}

export const mockPayments: PaymentProvider = {
  name: 'mockpay', mode: 'mock',
  async createIntent(i) { const ref = 'mock_pi_' + randomUUID().replace(/-/g, '').slice(0, 20); return { providerRef: ref, checkoutUrl: `/app/billing/mock-checkout?ref=${ref}` }; },
  async refund(i) { return { providerRef: 'mock_re_' + createHmac('sha256', 'refund').update(i.idempotencyKey).digest('hex').slice(0, 20) }; },
  verify(raw, header, now) {
    verifySignature(raw, header, webhookSecret(), now);
    let e: ProviderEvent;
    try { e = JSON.parse(raw); } catch { throw new WebhookError('Body is not JSON'); }
    if (!e?.id || !e?.type || typeof e.data !== 'object') throw new WebhookError('Unexpected event shape');
    return e;
  },
};
export function paymentProvider(): PaymentProvider {
  const mode = process.env.FIDO_PAYMENTS_MODE ?? 'mock';
  if (mode === 'mock') return mockPayments;
  throw Object.assign(new Error('Live payment provider is not configured (release gate: provider selection, credentials and certification).'), { status: 409 });
}
