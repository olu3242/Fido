// Supabase manages passwords and email confirmation. Fido keeps its own authorization,
// session and MFA records; provider responses and user metadata never grant a Fido role.
import { createHash, randomBytes } from 'node:crypto';
import type { VerifiedIdentity } from './provider.ts';

export type SupabaseConfig = Readonly<{ url: string; publishableKey: string }>;
export type SupabaseErrorCode = 'configuration' | 'credentials' | 'unverified_email' | 'identity_mismatch' |
  'rate_limited' | 'unavailable' | 'invalid_callback' | 'signup_disabled' | 'weak_password';
const MESSAGES: Record<SupabaseErrorCode, string> = {
  configuration: 'Account sign-in is not configured correctly. Please contact your administrator.',
  credentials: 'Sign-in could not be completed. Check your email and password, and confirm your email first.',
  unverified_email: 'Confirm your email address before signing in to Fido.',
  identity_mismatch: 'The verified account did not match this sign-in. Please start again.',
  rate_limited: 'Too many attempts. Please wait a few minutes and try again.',
  unavailable: 'Account sign-in is temporarily unavailable. Please try again shortly.',
  invalid_callback: 'This confirmation could not be completed. Open the link in the browser where you created your account, or sign in after confirming your email.',
  signup_disabled: 'Account creation is unavailable. Please contact your administrator.',
  weak_password: 'Choose a longer password with a mix of letters, numbers and symbols, then try again.',
};

/** Errors deliberately contain no provider response, password, token or callback code. */
export class SupabaseAuthError extends Error {
  readonly code: SupabaseErrorCode;
  constructor(code: SupabaseErrorCode) { super(MESSAGES[code]); this.name = 'SupabaseAuthError'; this.code = code; }
  get status(): number {
    return this.code === 'rate_limited' ? 429 : this.code === 'configuration' || this.code === 'unavailable' ? 503 :
      this.code === 'credentials' || this.code === 'unverified_email' ? 401 : this.code === 'signup_disabled' ? 403 : 400;
  }
}

function publicKey(key: string): boolean {
  if (/^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(key)) return true;
  // Legacy anon keys remain supported during Supabase's API-key transition. A secret or
  // service_role key is never needed for managed user sign-in and is refused here.
  try {
    const parts = key.split('.');
    return parts.length === 3 && parts.every(p => /^[A-Za-z0-9_-]+$/.test(p)) &&
      JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'anon';
  } catch { return false; }
}

/** Missing config disables this provider; partial/unsafe config fails closed. */
export function supabaseConfig(env: NodeJS.ProcessEnv = process.env, options: { allowLoopbackHttp?: boolean } = {}): SupabaseConfig | null {
  const urlValue = env.FIDO_SUPABASE_URL?.trim(), key = env.FIDO_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!urlValue && !key) return null;
  if (!urlValue || !key || key.length > 8192 || !publicKey(key)) throw new SupabaseAuthError('configuration');
  try {
    const url = new URL(urlValue);
    const loopbackTest = options.allowLoopbackHttp === true && env.FIDO_ENV === 'test' &&
      ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) && url.protocol === 'http:';
    if ((url.protocol !== 'https:' && !loopbackTest) || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
      throw new Error('invalid origin');
    return Object.freeze({ url: url.origin, publishableKey: key });
  } catch { throw new SupabaseAuthError('configuration'); }
}

export function normalizedEmail(email: string): string {
  const value = email.trim().toLowerCase();
  if (value.length > 254 || !/^[^\s@\u0000-\u001f]+@[^\s@\u0000-\u001f]+\.[^\s@\u0000-\u001f]+$/.test(value))
    throw new SupabaseAuthError('credentials');
  return value;
}

function credentials(email: string, password: string, signup = false): string {
  const e = normalizedEmail(email);
  if (password.length < (signup ? 8 : 1) || Buffer.byteLength(password) > 1024 || /\u0000/.test(password))
    throw new SupabaseAuthError('credentials');
  return e;
}

type Json = Record<string, unknown>;
const record = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
async function request(c: SupabaseConfig, path: string, body?: Json, accessToken?: string): Promise<Json> {
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(c.url + '/auth/v1/' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: controller.signal,
      headers: { apikey: c.publishableKey, 'x-supabase-api-version': '2024-01-01',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(accessToken ? { authorization: 'Bearer ' + accessToken } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 429 || res.status >= 500) {
      // These statuses need no diagnostic body; release the connection immediately.
      await res.body?.cancel().catch(() => {});
      throw new SupabaseAuthError(res.status === 429 ? 'rate_limited' : 'unavailable');
    }
    if (Number(res.headers.get('content-length') ?? 0) > 131_072) {
      await res.body?.cancel().catch(() => {});
      throw new SupabaseAuthError('unavailable');
    }
    // Bound successful AND error bodies, including chunked responses. Provider errors
    // can echo credentials too; do not parse them through an unbounded res.json().
    const reader = res.body?.getReader();
    if (!reader) throw new SupabaseAuthError('unavailable');
    const chunks: Uint8Array[] = []; let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 131_072) { await reader.cancel().catch(() => {}); throw new SupabaseAuthError('unavailable'); }
      chunks.push(value);
    }
    let value: unknown;
    try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { value = null; }
    if (!res.ok) {
      // Only documented machine codes affect the public response. Diagnostics never
      // appear in logs, URLs or HTML; malformed errors retain the generic denial.
      if (record(value) && value.code === 'signup_disabled') throw new SupabaseAuthError('signup_disabled');
      if (record(value) && value.code === 'email_not_confirmed') throw new SupabaseAuthError('unverified_email');
      if (record(value) && value.code === 'weak_password') throw new SupabaseAuthError('weak_password');
      throw new SupabaseAuthError('credentials');
    }
    if (!record(value)) throw new SupabaseAuthError('unavailable');
    return value;
  } catch (error) {
    if (error instanceof SupabaseAuthError) throw error;
    throw new SupabaseAuthError('unavailable');
  } finally { clearTimeout(timeout); }
}

async function verifiedUser(c: SupabaseConfig, response: Json, expectedEmail: string): Promise<VerifiedIdentity> {
  const accessToken = response.access_token;
  if (typeof accessToken !== 'string' || !accessToken || accessToken.length > 16_384 || /[\r\n]/.test(accessToken))
    throw new SupabaseAuthError('credentials');
  // Do not decode a token or trust token-response user data. This call verifies the
  // bearer token with this exact Supabase project and retrieves the current user.
  const user = await request(c, 'user', undefined, accessToken);
  if (typeof user.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id) ||
    typeof user.email !== 'string') throw new SupabaseAuthError('credentials');
  if (user.is_anonymous === true || typeof user.email_confirmed_at !== 'string' ||
    !Number.isFinite(Date.parse(user.email_confirmed_at)) || Date.parse(user.email_confirmed_at) > Date.now() + 60_000)
    throw new SupabaseAuthError('unverified_email');
  const email = normalizedEmail(user.email);
  if (email !== expectedEmail || (record(response.user) && response.user.id !== undefined && response.user.id !== user.id))
    throw new SupabaseAuthError('identity_mismatch');
  return { provider: 'supabase:' + c.url, subject: user.id, email, emailVerified: true, name: email };
}

/** Password and Supabase tokens remain only in this request's server memory. */
export async function passwordSignIn(c: SupabaseConfig, email: string, password: string): Promise<VerifiedIdentity> {
  const expected = credentials(email, password);
  return verifiedUser(c, await request(c, 'token?grant_type=password', { email: expected, password }), expected);
}

export type PkceStart = { state: string; verifier: string; challenge: string };
export function createPkceStart(): PkceStart {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, state: randomBytes(32).toString('base64url'), challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export type SignupResult = { kind: 'confirmation_required' } | { kind: 'verified'; identity: VerifiedIdentity };
/** User-initiated account setup only. A Fido invite is still required after verification. */
export async function beginSignup(c: SupabaseConfig, email: string, password: string, redirectUrl: string, challenge: string): Promise<SignupResult> {
  const expected = credentials(email, password, true);
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new SupabaseAuthError('invalid_callback');
  let redirect: URL;
  try {
    redirect = new URL(redirectUrl);
    if (redirect.username || redirect.password || redirect.hash || !['https:', 'http:'].includes(redirect.protocol)) throw new Error();
    if (redirect.protocol === 'http:' && !['127.0.0.1', '[::1]', 'localhost'].includes(redirect.hostname)) throw new Error();
  } catch { throw new SupabaseAuthError('invalid_callback'); }
  const result = await request(c, 'signup?' + new URLSearchParams({ redirect_to: redirect.toString() }), {
    email: expected, password, code_challenge: challenge, code_challenge_method: 's256',
  });
  // Confirmation-required and an existing account receive the same public response.
  if (!result.access_token) return { kind: 'confirmation_required' };
  return { kind: 'verified', identity: await verifiedUser(c, result, expected) };
}

export async function finishPkce(c: SupabaseConfig, code: string, verifier: string, email: string): Promise<VerifiedIdentity> {
  if (!/^[A-Za-z0-9._~-]{1,2048}$/.test(code) || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier))
    throw new SupabaseAuthError('invalid_callback');
  return verifiedUser(c, await request(c, 'token?grant_type=pkce', { auth_code: code, code_verifier: verifier }), normalizedEmail(email));
}
