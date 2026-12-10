// Tokens, token hashes and small-secret encryption. Plain tokens are only ever sent to the
// user (cookie, email link); the database stores SHA-256 hashes.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const token = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const hashToken = (t: string) => createHash('sha256').update('fido-token:' + t).digest('hex');
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const prod = () => process.env.FIDO_ENV === 'production';

/** Key for MFA secrets (FIDO_MFA_KEY, 32 bytes base64). A labeled dev key outside production. */
export function mfaKey(): Buffer {
  const raw = process.env.FIDO_MFA_KEY;
  if (raw) {
    const k = Buffer.from(raw, 'base64');
    if (k.length !== 32) throw new Error('FIDO_MFA_KEY must be 32 bytes, base64');
    return k;
  }
  if (prod()) throw new Error('FIDO_MFA_KEY is required in production');
  return createHash('sha256').update('fido-dev-mfa-key: not for production').digest();
}

/** Server secret for signed form tokens (FIDO_SESSION_SECRET). */
export function serverSecret(): string {
  const s = process.env.FIDO_SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (prod()) throw new Error('FIDO_SESSION_SECRET (>= 32 chars) is required in production');
  return 'fido-dev-server-secret-synthetic-data-only';
}
export const hmac = (data: string, secret = serverSecret()) => createHmac('sha256', secret).update(data).digest('base64url');

export function seal(plain: string, aad: string, key = mfaKey()): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map(b => b.toString('base64url')).join('.');
}
export function unseal(sealed: string, aad: string, key = mfaKey()): string {
  const [iv, tag, body] = sealed.split('.').map(s => Buffer.from(s, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString('utf8');
}

/** Anti-automation form token: signed issue time. Valid after minAgeMs, for maxAgeMs. */
export function formToken(now = Date.now()) { const t = String(now); return `${t}.${hmac('form:' + t)}`; }
export function checkFormToken(v: string | null, now = Date.now(), minAgeMs = 2000, maxAgeMs = 86_400_000): boolean {
  const [t, mac] = (v ?? '').split('.');
  if (!t || !mac || !safeEqual(mac, hmac('form:' + t))) return false;
  const age = now - Number(t);
  return age >= minAgeMs && age <= maxAgeMs;
}
