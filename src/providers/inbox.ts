// B13 provider webhook intake: verify the provider's signature (any rotated secret), then one inbox row
// per (provider, event id): a redelivery returns "duplicate" with no second effect. If applying fails, the
// row is removed so the provider's retry is processed. Bodies are not stored, only their SHA-256.
import { createHash } from 'node:crypto';
import type { Db } from '../db/client.ts';
import { SignatureError } from './webhooks.ts';
import { applyStripeEvent, verifyDocusignWebhook, verifyResendWebhook, verifyStripeWebhook } from './adapters.ts';

const h = (v: string | string[] | undefined) => Array.isArray(v) ? v[0] : v;
export async function receive(db: Db, provider: 'stripe' | 'resend' | 'docusign', raw: string, headers: Record<string, string | string[] | undefined>, env: NodeJS.ProcessEnv = process.env, now?: number) {
  if (provider === 'stripe') verifyStripeWebhook(raw, h(headers['stripe-signature']), env, now);
  else if (provider === 'resend') verifyResendWebhook(raw, { id: h(headers['svix-id']), timestamp: h(headers['svix-timestamp']), signature: h(headers['svix-signature']) }, env, now);
  else verifyDocusignWebhook(raw, headers, env);
  let ev: any;
  try { ev = JSON.parse(raw); } catch { throw new SignatureError('Body is not JSON'); }
  const id = provider === 'stripe' ? ev?.id : provider === 'resend' ? h(headers['svix-id']) : [ev?.data?.envelopeId, ev?.event, ev?.generatedDateTime].join(':');
  const type = String((provider === 'docusign' ? ev?.event : ev?.type) ?? 'unknown').slice(0, 120);
  if (!id || String(id).length > 200 || id === '::') throw new SignatureError('Event has no usable identifier');
  const ins = await db.admin.query(`insert into provider_webhook_events(provider, event_id, type, payload_sha256, outcome) values ($1, $2, $3, $4, 'processing') on conflict do nothing returning event_id`,
    [provider, id, type, createHash('sha256').update(raw).digest('hex')]);
  if (!ins.length) return { duplicate: true, outcome: 'duplicate' };
  try {
    const outcome = provider === 'stripe' ? await applyStripeEvent(db, ev) : 'recorded';  // email/signing events are recorded; mapping awaits sandbox certification
    await db.admin.query(`update provider_webhook_events set outcome = $3 where provider = $1 and event_id = $2`, [provider, id, outcome]);
    return { duplicate: false, outcome };
  } catch (e) {
    await db.admin.query(`delete from provider_webhook_events where provider = $1 and event_id = $2`, [provider, id]);
    throw e;
  }
}
