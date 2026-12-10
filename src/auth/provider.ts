// Identity provider contract. `live` is OpenID Connect (authorization code + PKCE, ID token
// signature, issuer, audience, nonce and expiry verified). `mock` is a labeled test adapter that
// is refused in production; a mock identity is never presented as production authentication.
import { createHash, createPublicKey, createVerify, randomBytes } from 'node:crypto';

export type VerifiedIdentity = { provider: string; subject: string; email: string; emailVerified: boolean; name: string };
export interface IdentityProvider {
  mode: 'mock' | 'live';
  label: string;
}

export function mockProviderAllowed(): boolean { return process.env.FIDO_ENV !== 'production'; }
/** Mock adapter: the caller asserts an email. Only for demo and staging firms outside production. */
export function mockIdentity(email: string, name: string): VerifiedIdentity {
  if (!mockProviderAllowed()) throw new Error('The test identity provider is disabled in production.');
  const e = email.trim().toLowerCase();
  return { provider: 'mock', subject: 'mock:' + e, email: e, emailVerified: false, name: name.trim() || e };
}

export type OidcConfig = { issuer: string; clientId: string; clientSecret: string; redirectUri: string };
export function oidcConfig(): OidcConfig | null {
  const { FIDO_OIDC_CLIENT_ID: clientId, FIDO_OIDC_CLIENT_SECRET: clientSecret, FIDO_OIDC_REDIRECT_URI: redirectUri } = process.env;
  // B13: Auth0 preset — the issuer is the tenant domain (proposed provider; MFA stays enforced by Fido's own TOTP step).
  const issuer = process.env.FIDO_OIDC_ISSUER || (process.env.FIDO_OIDC_PRESET === 'auth0' && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(process.env.AUTH0_DOMAIN ?? '') ? `https://${process.env.AUTH0_DOMAIN}/` : undefined);
  return issuer && clientId && clientSecret && redirectUri ? { issuer: issuer.replace(/\/$/, ''), clientId, clientSecret, redirectUri } : null;
}

type Discovery = { authorization_endpoint: string; token_endpoint: string; jwks_uri: string; issuer: string };
const cache = new Map<string, { d: Discovery; keys: any[]; at: number }>();
async function discover(c: OidcConfig) {
  const hit = cache.get(c.issuer);
  if (hit && Date.now() - hit.at < 3_600_000) return hit;
  const d = await (await fetch(c.issuer + '/.well-known/openid-configuration')).json() as Discovery;
  if (d.issuer.replace(/\/$/, '') !== c.issuer) throw new Error('OIDC issuer mismatch in discovery');
  const keys = (await (await fetch(d.jwks_uri)).json() as { keys: any[] }).keys;
  const v = { d, keys, at: Date.now() };
  cache.set(c.issuer, v);
  return v;
}

export type OidcStart = { url: string; state: string; nonce: string; verifier: string };
export async function oidcStart(c: OidcConfig): Promise<OidcStart> {
  const { d } = await discover(c);
  const state = randomBytes(16).toString('base64url'), nonce = randomBytes(16).toString('base64url'), verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const u = new URL(d.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: c.clientId, redirect_uri: c.redirectUri, scope: 'openid email profile',
    state, nonce, code_challenge: challenge, code_challenge_method: 'S256' })) u.searchParams.set(k, v);
  return { url: u.toString(), state, nonce, verifier };
}

const b64json = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString());
/** Verify an RS256/ES256 ID token against the issuer's JWKS. Throws on any failure. */
export function verifyIdToken(jwt: string, c: OidcConfig, keys: any[], nonce: string, now = Date.now()): VerifiedIdentity {
  const [h, p, s] = jwt.split('.');
  if (!h || !p || !s) throw new Error('malformed ID token');
  const header = b64json(h), claims = b64json(p);
  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) throw new Error('unknown signing key');
  const alg = header.alg === 'RS256' ? 'RSA-SHA256' : header.alg === 'ES256' ? 'SHA256' : null;
  if (!alg) throw new Error('unsupported ID token algorithm');
  const ok = createVerify(alg).update(`${h}.${p}`).verify(
    header.alg === 'ES256' ? { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' } : createPublicKey({ key: jwk, format: 'jwk' }),
    Buffer.from(s, 'base64url'));
  if (!ok) throw new Error('ID token signature invalid');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss?.replace(/\/$/, '') !== c.issuer) throw new Error('ID token issuer mismatch');
  if (!aud.includes(c.clientId)) throw new Error('ID token audience mismatch');
  if (claims.nonce !== nonce) throw new Error('ID token nonce mismatch');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < now - 60_000) throw new Error('ID token expired');
  if (!claims.sub || !claims.email) throw new Error('ID token lacks subject or email');
  return { provider: 'oidc:' + c.issuer, subject: String(claims.sub), email: String(claims.email).toLowerCase(),
    emailVerified: claims.email_verified === true, name: String(claims.name ?? claims.email) };
}

export async function oidcFinish(c: OidcConfig, code: string, verifier: string, nonce: string): Promise<VerifiedIdentity> {
  const { d, keys } = await discover(c);
  const res = await fetch(d.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: c.redirectUri, client_id: c.clientId,
      client_secret: c.clientSecret, code_verifier: verifier }) });
  if (!res.ok) throw new Error('OIDC token exchange failed: ' + res.status);
  const body = await res.json() as { id_token?: string };
  if (!body.id_token) throw new Error('OIDC response lacks an ID token');
  const id = verifyIdToken(body.id_token, c, keys, nonce);
  if (!id.emailVerified) throw new Error('The identity provider has not verified this email address.');
  return id;
}
