// Standalone request handlers: the application owns database authorization, Fido session
// creation and MFA. No Supabase token is written to a browser, URL, cookie or database.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { VerifiedIdentity } from '../auth/provider.ts';
import { beginSignup, createPkceStart, finishPkce, normalizedEmail, passwordSignIn, SupabaseAuthError, type SupabaseConfig } from '../auth/supabase.ts';
import { checkFormToken, hashToken, safeEqual, seal, unseal } from '../core/secrets.ts';
import type { Html } from './html.ts';
import { safePersona, supabaseCallbackError, supabaseConfirmationPage, supabaseSignInPage, supabaseSignUpPage } from './views_supabase.ts';

type Headers = Record<string, string | string[]>;
export type SupabaseRouteContext = { req: IncomingMessage; res: ServerResponse; url: URL };
export type SupabaseRouteHelpers = {
  config: SupabaseConfig | null;
  send: (res: ServerResponse, status: number, body: string, type?: string, headers?: Headers) => void;
  redirect: (res: ServerResponse, to: string, headers?: Headers) => void;
  readForm: (req: IncomingMessage, limit?: number) => Promise<URLSearchParams>;
  sameOrigin: (req: IncomingMessage) => boolean;
  secure: (req: IncomingMessage) => boolean;
  baseUrl: (req: IncomingMessage) => string;
  clientKey: (req: IncomingMessage) => string;
  allow: (bucket: string, windowS: number, max: number) => Promise<boolean>;
  render: (title: string, body: Html) => string;
  canSignUp: (email: string) => Promise<boolean>;
  completeSignIn: (identity: VerifiedIdentity, intent: { persona?: string }) => Promise<{ to: string; cookie: string | string[] }>;
};

export const SUPABASE_FLOW_COOKIE = 'fido_supabase_flow';
const CALLBACK = '/app/auth/supabase/callback', SIGNIN = '/app/auth/supabase/sign-in', SIGNUP = '/app/auth/supabase/sign-up';
const FLOW_TTL = 60 * 60_000, FLOW_AAD = 'fido:supabase-pkce:v1';
type Flow = { state: string; verifier: string; email: string; persona?: string; origin: string; provider: string; expires: number };
const flowCookie = (value: string, secure: boolean, maxAge = FLOW_TTL / 1000) =>
  `${SUPABASE_FLOW_COOKIE}=${value}; Path=/app/auth/supabase; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
const cookieValue = (req: IncomingMessage) => (req.headers.cookie ?? '').split(';').map(v => v.trim()).find(v => v.startsWith(SUPABASE_FLOW_COOKIE + '='))?.slice(SUPABASE_FLOW_COOKIE.length + 1);

function callbackOrigin(req: IncomingMessage, h: SupabaseRouteHelpers): string {
  try {
    const url = new URL(h.baseUrl(req));
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))))
      throw new Error();
    return url.origin;
  } catch { throw new SupabaseAuthError('configuration'); }
}

function readFlow(req: IncomingMessage, c: SupabaseConfig, h: SupabaseRouteHelpers): Flow {
  const value = cookieValue(req);
  if (!value || value.length > 3000) throw new SupabaseAuthError('invalid_callback');
  try {
    const flow: unknown = JSON.parse(unseal(value, FLOW_AAD));
    if (!flow || typeof flow !== 'object') throw new Error();
    const f = flow as Partial<Flow>;
    if (typeof f.state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(f.state) || typeof f.verifier !== 'string' ||
      !/^[A-Za-z0-9_-]{43,128}$/.test(f.verifier) || typeof f.email !== 'string' ||
      normalizedEmail(f.email) !== f.email || typeof f.expires !== 'number' || !Number.isFinite(f.expires) ||
      f.expires <= Date.now() || f.expires > Date.now() + FLOW_TTL || f.provider !== c.url || f.origin !== callbackOrigin(req, h) ||
      (f.persona !== undefined && safePersona(f.persona) !== f.persona)) throw new Error();
    return f as Flow;
  } catch { throw new SupabaseAuthError('invalid_callback'); }
}

function errorResponse(error: unknown): { status: number; message: string } {
  if (error instanceof SupabaseAuthError) return { status: error.status, message: error.message };
  if (error && typeof error === 'object' && 'status' in error && error.status === 403)
    return { status: 403, message: 'Your verified account does not have approved Fido access. Please contact your administrator.' };
  if (error && typeof error === 'object' && 'status' in error && error.status === 413)
    return { status: 413, message: 'This form is too large. Please try again.' };
  return { status: 503, message: 'Account sign-in is temporarily unavailable. Please try again shortly.' };
}

/** Returns false for unrelated paths so it can be mounted before session authentication. */
export async function handleSupabaseRoutes(c: SupabaseRouteContext, h: SupabaseRouteHelpers): Promise<boolean> {
  const { req, res, url } = c, path = url.pathname;
  if (![SIGNIN, SIGNUP, CALLBACK].includes(path)) return false;
  const clear = flowCookie('', h.secure(req), 0);
  // Native form POSTs under no-referrer send Origin:null. Keep their same-origin check working;
  // only callback documents carrying authorization codes suppress all referrers.
  const reply = (status: number, title: string, body: Html, headers: Headers = {}) =>
    h.send(res, status, h.render(title, body), 'text/html; charset=utf-8', { 'referrer-policy': path === CALLBACK ? 'no-referrer' : 'same-origin', ...headers });
  const complete = async (identity: VerifiedIdentity, persona?: string) => {
    const signedIn = await h.completeSignIn(identity, { persona });
    // Only fixed local application paths are allowed as post-authentication destinations.
    if (!/^\/app(?:[/?#]|$)/.test(signedIn.to) || /[\u0000-\u0020\u007f\\]/.test(signedIn.to))
      throw new SupabaseAuthError('invalid_callback');
    h.redirect(res, signedIn.to, { 'set-cookie': [...[signedIn.cookie].flat(), clear], 'referrer-policy': 'no-referrer' });
  };
  if (!h.config) {
    reply(503, 'Account sign-in unavailable', supabaseCallbackError('Account sign-in is not configured in this environment.'));
    return true;
  }
  if (req.method === 'GET' && path === SIGNUP) {
    reply(200, 'Set up your Fido account', supabaseSignUpPage({ persona: safePersona(url.searchParams.get('persona')) }));
    return true;
  }
  if (req.method === 'GET' && path === CALLBACK) {
    try {
      if (!await h.allow('supabase:callback:ip:' + h.clientKey(req), 300, 20)) throw new SupabaseAuthError('rate_limited');
      const flow = readFlow(req, h.config, h), states = url.searchParams.getAll('state'), codes = url.searchParams.getAll('code');
      if (url.searchParams.has('error') || url.searchParams.has('access_token') || url.searchParams.has('refresh_token') ||
        states.length !== 1 || codes.length !== 1 || !safeEqual(states[0], flow.state)) throw new SupabaseAuthError('invalid_callback');
      const identity = await finishPkce(h.config, codes[0], flow.verifier, flow.email);
      await complete(identity, flow.persona);
    } catch (error) {
      const e = errorResponse(error);
      reply(e.status, 'Confirmation not completed', supabaseCallbackError(e.message), { 'set-cookie': clear });
    }
    return true;
  }
  if (req.method !== 'POST' || ![SIGNIN, SIGNUP].includes(path)) {
    reply(405, 'Use the account form', supabaseCallbackError('Please continue from the sign-in form.'), { allow: path === CALLBACK ? 'GET' : path === SIGNUP ? 'GET, POST' : 'POST' });
    return true;
  }
  let persona: string | undefined;
  try {
    if (!h.sameOrigin(req)) {
      reply(403, 'Sign-in not completed', supabaseCallbackError('Please submit the form from Fido.'));
      return true;
    }
    if (!await h.allow('supabase:auth:ip:' + h.clientKey(req), 300, 20)) throw new SupabaseAuthError('rate_limited');
    const form = await h.readForm(req, 12_000);
    persona = safePersona(form.get('persona'));
    if (!checkFormToken(form.get('ft'), Date.now(), 0, FLOW_TTL)) {
      reply(403, 'Sign-in not completed', supabaseCallbackError('This form has expired. Please return to sign in and try again.'));
      return true;
    }
    const email = normalizedEmail(form.get('email') ?? ''), password = form.get('password') ?? '';
    if (!await h.allow('supabase:auth:email:' + hashToken(email), 300, 10)) throw new SupabaseAuthError('rate_limited');
    if (path === SIGNIN) {
      await complete(await passwordSignIn(h.config, email, password), persona);
    } else {
      // Validate the public form equally for eligible and ineligible emails before
      // checking invitation approval. Unknown addresses trigger no provider email.
      if (password.length < 8 || Buffer.byteLength(password) > 1024 || /\u0000/.test(password)) throw new SupabaseAuthError('credentials');
      if (!await h.allow('supabase:signup:email:' + hashToken(email), 3600, 3)) throw new SupabaseAuthError('rate_limited');
      if (!await h.canSignUp(email)) {
        reply(200, 'Check your email', supabaseConfirmationPage(persona));
        return true;
      }
      const start = createPkceStart(), origin = callbackOrigin(req, h);
      const callback = new URL(CALLBACK, origin); callback.searchParams.set('state', start.state);
      const flow: Flow = { state: start.state, verifier: start.verifier, email, persona, origin, provider: h.config.url, expires: Date.now() + FLOW_TTL };
      const result = await beginSignup(h.config, email, password, callback.toString(), start.challenge);
      if (result.kind === 'verified') await complete(result.identity, persona);
      else reply(200, 'Check your email', supabaseConfirmationPage(persona), { 'set-cookie': flowCookie(seal(JSON.stringify(flow), FLOW_AAD), h.secure(req)) });
    }
  } catch (error) {
    const e = errorResponse(error);
    reply(e.status, path === SIGNUP ? 'Set up your Fido account' : 'Sign in to Fido', path === SIGNUP ?
      supabaseSignUpPage({ persona, error: e.message }) : supabaseSignInPage({ persona, error: e.message }));
  }
  return true;
}
