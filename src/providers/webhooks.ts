// B13 signed-webhook verification per provider contract, with secret rotation (any listed secret verifies)
// and replay tolerance where the contract carries a timestamp. Implemented from the providers' public
// documentation; not yet verified against sandbox accounts (see docs/PROVIDERS.md).
import { createHmac, timingSafeEqual } from 'node:crypto';
export class SignatureError extends Error { status = 400; }
const eq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const TOLERANCE_S = 300;
function fresh(t: number, now: number) { if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > TOLERANCE_S) throw new SignatureError('Signature timestamp outside tolerance (replay)'); }

/** Stripe: `Stripe-Signature: t=<unix>,v1=<hex>[,v1=<hex>…]`, HMAC-SHA256 over `${t}.${rawBody}`. */
export function verifyStripe(raw: string, header: string | undefined, secrets: string[], now = Date.now()) {
  const parts = (header ?? '').split(',').map(p => p.trim().split('='));
  const t = Number(parts.find(p => p[0] === 't')?.[1]);
  const sigs = parts.filter(p => p[0] === 'v1' && /^[0-9a-f]{64}$/.test(p[1] ?? '')).map(p => p[1]);
  if (!t || !sigs.length || !secrets.length) throw new SignatureError('Missing or malformed signature');
  fresh(t, now);
  if (!secrets.some(s => { const want = createHmac('sha256', s).update(`${t}.${raw}`).digest('hex'); return sigs.some(v => eq(v, want)); })) throw new SignatureError('Bad signature');
}
export const signStripe = (raw: string, secret: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;

/** Svix (used by Resend): headers svix-id, svix-timestamp, svix-signature `v1,<base64>` (space-separated list);
 *  HMAC-SHA256 over `${id}.${timestamp}.${rawBody}` with the base64 key after the `whsec_` prefix. */
export function verifySvix(raw: string, h: { id?: string; timestamp?: string; signature?: string }, secrets: string[], now = Date.now()) {
  if (!h.id || !h.timestamp || !h.signature || !secrets.length) throw new SignatureError('Missing or malformed signature');
  fresh(Number(h.timestamp), now);
  const sigs = h.signature.split(' ').map(s => s.split(',')).filter(p => p[0] === 'v1' && p[1]).map(p => p[1]);
  const ok = secrets.some(s => { const want = createHmac('sha256', Buffer.from(s.replace(/^whsec_/, ''), 'base64')).update(`${h.id}.${h.timestamp}.${raw}`).digest('base64'); return sigs.some(v => eq(v, want)); });
  if (!ok) throw new SignatureError('Bad signature');
}
export const signSvix = (raw: string, secret: string, id: string, ts = Math.floor(Date.now() / 1000)) =>
  ({ id, timestamp: String(ts), signature: 'v1,' + createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${ts}.${raw}`).digest('base64') });

/** DocuSign Connect HMAC: X-DocuSign-Signature-1..N, base64 HMAC-SHA256 of the raw body. No timestamp in the
 *  contract, so replay protection is the event-ID inbox (one effect per event). */
export function verifyDocusign(raw: string, headers: Record<string, string | string[] | undefined>, secrets: string[]) {
  const sigs = Object.entries(headers).filter(([k]) => /^x-docusign-signature-\d+$/i.test(k)).map(([, v]) => String(v));
  if (!sigs.length || !secrets.length) throw new SignatureError('Missing or malformed signature');
  if (!secrets.some(s => { const want = createHmac('sha256', s).update(raw).digest('base64'); return sigs.some(v => eq(v, want)); })) throw new SignatureError('Bad signature');
}
export const signDocusign = (raw: string, secret: string) => createHmac('sha256', secret).update(raw).digest('base64');
