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
  validateContinuation?: (value: string | null) => Promise<string | undefined>;
  completeSignIn: (identity: VerifiedIdentity, intent: { persona?: string; continuation?: string }) => Promise<{ to: string; cookie: string | string[] }>;
};

export const SUPABASE_FLOW_COOKIE = 'fido_supabase_flow';
const CALLBACK = '/app/auth/supabase/callback', SIGNIN = '/app/auth/supabase/sign-in', SIGNUP = '/app/auth/supabase/sign-up';
const FLOW_TTL = 60 * 60_000, FLOW_AAD = 'fido:supabase-pkce:v1';
type Flow = { state: string; verifier: string; email: string; persona?: string; continuation?: string; origin: string; provider: string; expires: number };
const flowName = (state?: string) => state && /^[A-Za-z0-9_-]{43}$/.test(state) ? SUPABASE_FLOW_COOKIE + '_' + state : SUPABASE_FLOW_COOKIE;
const flowCookie = (value: string, secure: boolean, maxAge = FLOW_TTL / 1000, state?: string) =>
  `${flowName(state)}=${value}; Path=/app; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
const cookieValue = (req: IncomingMessage, state?: string) => {
  const cookies = (req.headers.cookie ?? '').split(';').map(v => v.trim());
  for (const name of [flowName(state), SUPABASE_FLOW_COOKIE]) {
    const found = cookies.filter(v => v.startsWith(name + '='));
    if (found.length === 1) return found[0].slice(name.length + 1);
    if (found.length > 1) return undefined;
  }
};

/** Clear callback material on logout, or only this cancelled tab's encrypted flow. */
export function clearSupabaseFlowCookies(req: IncomingMessage, secure: boolean, continuation?: string): string[] {
  const clear: string[] = [];
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const index = part.indexOf('='), name = part.slice(0, index).trim(), value = part.slice(index + 1);
    if (index < 0 || !(name === SUPABASE_FLOW_COOKIE || /^fido_supabase_flow_[A-Za-z0-9_-]{43}$/.test(name))) continue;
    if (continuation) {
      try { if (JSON.parse(unseal(value, FLOW_AAD)).continuation !== continuation) continue; }
      catch { continue; }
    }
    for (const path of ['/app', '/app/auth/supabase'])
      clear.push(`${name}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
  }
  if (!continuation) for (const path of ['/app', '/app/auth/supabase'])
    clear.push(`${SUPABASE_FLOW_COOKIE}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
  return clear;
}

function callbackOrigin(req: IncomingMessage, h: SupabaseRouteHelpers): string {
  try {
    const url = new URL(h.baseUrl(req));
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))))
      throw new Error();
    return url.origin;
  } catch { throw new SupabaseAuthError('configuration'); }
}

function readFlow(req: IncomingMessage, c: SupabaseConfig, h: SupabaseRouteHelpers, state?: string): Flow {
  const value = cookieValue(req, state);
  if (!value || value.length > 3000) throw new SupabaseAuthError('invalid_callback');
  try {
    const flow: unknown = JSON.parse(unseal(value, FLOW_AAD));
    if (!flow || typeof flow !== 'object') throw new Error();
    const f = flow as Partial<Flow>;
    if (typeof f.state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(f.state) || typeof f.verifier !== 'string' ||
      !/^[A-Za-z0-9_-]{43,128}$/.test(f.verifier) || typeof f.email !== 'string' ||
      normalizedEmail(f.email) !== f.email || typeof f.expires !== 'number' || !Number.isFinite(f.expires) ||
      f.expires <= Date.now() || f.expires > Date.now() + FLOW_TTL || f.provider !== c.url || f.origin !== callbackOrigin(req, h) ||
      (f.persona !== undefined && safePersona(f.persona) !== f.persona) ||
      (f.continuation !== undefined && !/^[A-Za-z0-9_-]{24}$/.test(f.continuation))) throw new Error();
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
  const callbackState = path === CALLBACK ? url.searchParams.get('state') ?? undefined : undefined;
  const selectedState = callbackState && (req.headers.cookie ?? '').split(';').some(v => v.trim().startsWith(flowName(callbackState) + '=')) ? callbackState : undefined;
  const clear = [flowCookie('', h.secure(req), 0, selectedState),
    flowCookie('', h.secure(req), 0, selectedState).replace('Path=/app;', 'Path=/app/auth/supabase;')];
  const validated = (value: string | null) => h.validateContinuation?.(value) ?? Promise.resolve(undefined);
  let continuation = url.searchParams.getAll('continue').length === 1 ? await validated(url.searchParams.get('continue')) : undefined;
  // Native form POSTs under no-referrer send Origin:null. Keep their same-origin check working;
  // only callback documents carrying authorization codes suppress all referrers.
  const reply = (status: number, title: string, body: Html, headers: Headers = {}) =>
    h.send(res, status, h.render(title, body), 'text/html; charset=utf-8', { 'referrer-policy': path === CALLBACK ? 'no-referrer' : 'same-origin', ...headers });
  const complete = async (identity: VerifiedIdentity, persona?: string) => {
    const signedIn = await h.completeSignIn(identity, { persona, continuation });
    // Only fixed local application paths are allowed as post-authentication destinations.
    if (!/^\/app(?:[/?#]|$)/.test(signedIn.to) || /[\u0000-\u0020\u007f\\]/.test(signedIn.to))
      throw new SupabaseAuthError('invalid_callback');
    h.redirect(res, signedIn.to, { 'set-cookie': [...[signedIn.cookie].flat(), ...clear], 'referrer-policy': 'no-referrer' });
  };
  if (!h.config) {
    reply(503, 'Account sign-in unavailable', supabaseCallbackError('Account sign-in is not configured in this environment.'));
    return true;
  }
  if (req.method === 'GET' && path === SIGNUP) {
    reply(200, 'Set up your Fido account', supabaseSignUpPage({ persona: safePersona(url.searchParams.get('persona')), continuation }));
    return true;
  }
  if (req.method === 'GET' && path === CALLBACK) {
    try {
      if (!await h.allow('supabase:callback:ip:' + h.clientKey(req), 300, 20)) throw new SupabaseAuthError('rate_limited');
      const flow = readFlow(req, h.config, h, callbackState), states = url.searchParams.getAll('state'), codes = url.searchParams.getAll('code');
      if (url.searchParams.has('error') || url.searchParams.has('access_token') || url.searchParams.has('refresh_token') ||
        states.length !== 1 || codes.length !== 1 || !safeEqual(states[0], flow.state)) throw new SupabaseAuthError('invalid_callback');
      continuation = await validated(flow.continuation ?? null);
      if (flow.continuation && !continuation) throw new SupabaseAuthError('invalid_callback');
      const identity = await finishPkce(h.config, codes[0], flow.verifier, flow.email);
      await complete(identity, flow.persona);
    } catch (error) {
      const e = errorResponse(error);
      reply(e.status, 'Confirmation not completed', supabaseCallbackError(e.message, continuation), { 'set-cookie': clear });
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
    continuation = form.getAll('continue').length === 1 ? await validated(form.get('continue')) : undefined;
    if (!checkFormToken(form.get('ft'), Date.now(), 0, FLOW_TTL)) {
      reply(403, 'Sign-in not completed', supabaseCallbackError('This form has expired. Please return to sign in and try again.', continuation));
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
        reply(200, 'Check your email', supabaseConfirmationPage(persona, continuation));
        return true;
      }
      const start = createPkceStart(), origin = callbackOrigin(req, h);
      const callback = new URL(CALLBACK, origin); callback.searchParams.set('state', start.state);
      if (continuation && (req.headers.cookie ?? '').split(';').filter(v => v.trim().startsWith(SUPABASE_FLOW_COOKIE + '_')).length >= 8)
        throw new SupabaseAuthError('rate_limited');
      const flow: Flow = { state: start.state, verifier: start.verifier, email, persona, continuation, origin, provider: h.config.url, expires: Date.now() + FLOW_TTL };
      const result = await beginSignup(h.config, email, password, callback.toString(), start.challenge);
      if (result.kind === 'verified') await complete(result.identity, persona);
      else reply(200, 'Check your email', supabaseConfirmationPage(persona, continuation), { 'set-cookie': flowCookie(seal(JSON.stringify(flow), FLOW_AAD), h.secure(req), FLOW_TTL / 1000, continuation ? start.state : undefined) });
    }
  } catch (error) {
    const e = errorResponse(error);
    reply(e.status, path === SIGNUP ? 'Set up your Fido account' : 'Sign in to Fido', path === SIGNUP ?
      supabaseSignUpPage({ persona, continuation, error: e.message }) : supabaseSignInPage({ persona, continuation, error: e.message }));
  }
  return true;
}
