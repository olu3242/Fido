// Customer mail never borrows a request Host header or a private deployment URL.
// Only local/reserved synthetic fixtures may fall back to the caller's base URL in mock mode.
import { isIP } from 'node:net';
import type { EmailBrand } from './email_templates.ts';

const fixture = (host: string) => /\.(example|test|invalid)$/.test(host);
const loopback = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);
export function emailOrigin(value: string, simulated: boolean, internal = false): string {
  if (/[\u0000-\u0020\u007f\\]/.test(value)) throw new Error('Email origins cannot contain whitespace, controls or backslashes.');
  const u = new URL(value);
  if (u.username || u.password || u.hostname.endsWith('.') || u.pathname !== '/' || u.search || u.hash ||
      (u.protocol !== 'https:' && !(simulated && loopback(u.hostname) && u.protocol === 'http:')))
    throw new Error('Email links require a configured HTTPS origin without credentials, path or query.');
  if (!internal && (u.hostname === 'vercel.app' || u.hostname.endsWith('.vercel.app') || /\.(local|internal|localhost)$/.test(u.hostname) ||
      (!simulated && (loopback(u.hostname) || fixture(u.hostname) || isIP(u.hostname.replace(/^\[|\]$/g, ''))))))
    throw new Error('Customer email cannot use a private preview, internal or synthetic origin.');
  return u.origin;
}

export function emailAddress(value: string): string {
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error('Email addresses cannot contain control characters.');
  const address = value.trim();
  if (address.length > 254 || !/^[^\s@<>()"',;\u0000-\u001f\u007f]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(address))
    throw new Error('Email configuration requires a single valid address.');
  return address;
}

export function emailBrand(baseUrl = '', env: NodeJS.ProcessEnv = process.env): EmailBrand {
  for (const value of [env.FIDO_EMAIL_PUBLIC_ORIGIN,env.FIDO_EMAIL_ADMIN_ORIGIN,env.FIDO_PUBLIC_URL,env.FIDO_EMAIL_PRIVACY_URL,env.FIDO_EMAIL_LEGAL_URL,env.FIDO_EMAIL_REPLY_TO])
    if (value && /[\u0000-\u001f\u007f\\]/.test(value)) throw new Error('Email configuration contains unsafe control characters.');
  const simulated = (env.FIDO_EMAIL_MODE ?? 'mock') === 'mock';
  let publicOrigin: string | undefined;
  if (env.FIDO_EMAIL_PUBLIC_ORIGIN?.trim()) publicOrigin = emailOrigin(env.FIDO_EMAIL_PUBLIC_ORIGIN.trim(), simulated);
  else if (simulated && baseUrl) {
    try {
      const u = new URL(baseUrl);
      if (loopback(u.hostname) || fixture(u.hostname)) publicOrigin = emailOrigin(baseUrl, true);
    } catch { /* missing fixture origin means a clearly simulated message with no external CTA */ }
  }
  if (!simulated && !publicOrigin) throw new Error('Live email requires FIDO_EMAIL_PUBLIC_ORIGIN.');
  const adminValue = env.FIDO_EMAIL_ADMIN_ORIGIN?.trim() || env.FIDO_PUBLIC_URL?.trim();
  const adminOrigin = adminValue ? emailOrigin(adminValue, simulated, true) : publicOrigin;
  const publicPage = (value: string | undefined) => {
    if (!value?.trim()) return undefined;
    const u = new URL(value.trim());
    if (!publicOrigin || u.origin !== publicOrigin || u.username || u.password || u.search || u.hash)
      throw new Error('Email legal links must use the configured public origin.');
    return u.href;
  };
  const replyTo = env.FIDO_EMAIL_REPLY_TO?.trim() ? emailAddress(env.FIDO_EMAIL_REPLY_TO) : undefined;
  return { simulated, publicOrigin, adminOrigin, replyTo, contactEmail: replyTo,
    privacyUrl: publicPage(env.FIDO_EMAIL_PRIVACY_URL), legalUrl: publicPage(env.FIDO_EMAIL_LEGAL_URL) };
}

/** An explicit domain record is separate from the provider approval and sender address. */
export function requireEmailSender(env: NodeJS.ProcessEnv, testTransport = false): { from: string; replyTo?: string } {
  const from = env.FIDO_EMAIL_FROM?.trim() ?? '';
  if (/[\u0000-\u001f\u007f]/.test(env.FIDO_EMAIL_FROM??'')) throw new Error('The approved email sender is invalid.');
  const match = /^(?:[^<>\r\n]+<([^<>]+)>|([^<>]+))$/.exec(from);
  const address = emailAddress(match?.[1] ?? match?.[2] ?? '');
  if (/[\u0000-\u0020\u007f]/.test(env.FIDO_EMAIL_VERIFIED_DOMAIN??'')) throw new Error('The approved sender domain is invalid.');
  const domain = env.FIDO_EMAIL_VERIFIED_DOMAIN?.trim().toLowerCase();
  if (!domain || address.split('@')[1].toLowerCase() !== domain)
    throw new Error('Live email requires FIDO_EMAIL_VERIFIED_DOMAIN matching the approved sender.');
  if (!env.FIDO_EMAIL_PUBLIC_ORIGIN?.trim()) throw new Error('Live email requires FIDO_EMAIL_PUBLIC_ORIGIN.');
  emailBrand('', { ...env, FIDO_EMAIL_MODE: testTransport ? 'mock' : 'live' });
  return { from, replyTo: env.FIDO_EMAIL_REPLY_TO?.trim() ? emailAddress(env.FIDO_EMAIL_REPLY_TO) : undefined };
}
