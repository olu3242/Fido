import * as OPS from '../ops/health.ts';
import * as WT from '../workflow/templates.ts';
import { templatesView } from './views_templates.ts';
import { gapRoutes } from './routes_gaps.ts';
import * as PracticeRoutes from './practice_routes.ts';
import { practicePanel } from './views_practice.ts';
import * as VG from './views_gaps.ts';
import * as PI from '../workflow/public_intake.ts';
import { randomUUID } from 'node:crypto';
import { background } from '../core/background.ts';
import * as TR from '../core/trace.ts';
import * as AR from '../agents/runtime.ts';
import * as PV from '../providers/inbox.ts';
import { probeProviders } from '../providers/adapters.ts';
import { goLive } from '../ops/golive.ts';
import { probeAnthropic } from '../agents/anthropic.ts';
const VT = { templatesView };
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import type { Db } from '../db/client.ts';
import type { BlobStore } from '../storage/blob.ts';
import * as S from '../auth/session.ts';
import { mockIdentity, mockProviderAllowed, oidcConfig, oidcFinish, oidcStart, type VerifiedIdentity } from '../auth/provider.ts';
import { otpauthUri } from '../auth/totp.ts';
import { checkFormToken, formToken, hashToken, hmac, safeEqual, seal, unseal } from '../core/secrets.ts';
import * as R from '../workspaces/read.ts';
import * as OA from '../workspaces/owner_analytics.ts';
import { ownerAnalyticsView } from './views_owner_analytics.ts';
import { canUseCommand } from '../workspaces/command.ts';
import * as V from './views.ts';
import * as VA from './views_admin.ts';
import * as WL from '../platform/waitlist.ts';
import * as VD from './views_demo.ts';
import { confirmationPage } from './views_public_confirmation.ts';
import { emailOrigin } from '../platform/email_config.ts';
import * as F from '../admin/firm.ts';
import { html, type Html } from './html.ts';
import { WORKSPACES, type Workspace } from '../domain/policy.ts';
import { extraRoutes, workflowContext } from './routes.ts';
import { readMultipart } from './multipart.ts';
import * as B from '../billing/billing.ts';
import { portalRoutes } from './portal_routes.ts';
import * as VP from './views_portal.ts';
import * as CM from '../commercial/commercial.ts';
import * as VC from './views_commercial.ts';
import * as P from '../portal/portal.ts';
import * as VW from './views_workflow.ts';
import * as VO from './views_ops.ts';
import { opsContext } from './routes.ts';
import { docsRoutes, docsTopbar } from './routes_docs.ts';
import { handleSupabaseRoutes, clearSupabaseFlowCookies } from './routes_supabase.ts';
import { supabaseConfig } from '../auth/supabase.ts';
import { safePersona, authQuery } from './views_supabase.ts';
import * as CONT from '../auth/continuation.ts';
import * as PA from '../auth/platform_access.ts';
import * as LAB from '../auth/persona_lab.ts';
import { splitControllerCookie, type LabController } from '../auth/lab_guard.ts';
import { personaLabPage, personaLabBanner } from './views_persona_lab.ts';

const ROOT = join(import.meta.dirname, '../..');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.js': 'text/javascript' };
// V01: Vercel functions accept request bodies up to 4.5 MB; stay below it there.
const UPLOAD_MAX = Number(process.env.FIDO_UPLOAD_MAX_BYTES ?? (process.env.VERCEL ? 4 * 1024 * 1024 : 6 * 1024 * 1024));
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
};

export type Ctx = { req: IncomingMessage; res: ServerResponse; url: URL; db: Db; blobs: BlobStore };
/** The demo "Open as client" control shows only where the server would allow it (P.demoOpenAsClient re-checks). */
export const demoOpen = (a: { method: string; actor: { environment: string } }) => process.env.FIDO_ENV !== 'production' && a.method === 'demo' && a.actor.environment === 'demo';
export type Auth = { sessionId: string; session: R.Session; actor: R.Actor; method: S.Method; platform: boolean; csrf: string; onboarding?: boolean; lab?: LabController; labPersona?: string | null };

export function send(res: ServerResponse, status: number, body: string | Buffer, type = 'text/html; charset=utf-8', extra: Record<string, string | string[]> = {}) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...SECURITY_HEADERS, ...extra });
  res.end(body);
}
export const redirect = (res: ServerResponse, to: string, extra: Record<string, string | string[]> = {}) => { res.writeHead(303, { 'cache-control': 'no-store', ...SECURITY_HEADERS, location: to, ...extra }); res.end(); };

export async function readForm(req: IncomingMessage, limit = 10_000): Promise<URLSearchParams> {
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > limit) throw Object.assign(new Error('Form too large'), { status: 413 }); }
  // B15: PostgreSQL rejects NUL in text; refuse it at the edge (400) instead of failing in the database (500).
  if (/%00|\u0000/i.test(body)) throw Object.assign(new Error('Invalid characters in form'), { status: 400 });
  return new URLSearchParams(body);
}

async function staticFile(res: ServerResponse, base: string, rel: string) {
  const p = normalize(join(base, rel));
  if (!p.startsWith(base)) return send(res, 404, 'Not found', 'text/plain');
  try {
    const data = await readFile(p);
    res.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream', 'cache-control': 'public, max-age=300', ...SECURITY_HEADERS });
    res.end(data);
  } catch { send(res, 404, 'Not found', 'text/plain'); }
}

const baseUrl = (req: IncomingMessage) => process.env.FIDO_PUBLIC_URL ?? `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
const secure = (req: IncomingMessage) => req.headers['x-forwarded-proto'] === 'https';
const demoSignInAllowed = () => process.env.FIDO_ENV !== 'production' && process.env.FIDO_DEMO_SIGNIN !== 'off';
const mockSignInAllowed = () => demoSignInAllowed() && mockProviderAllowed();
const clearPortalCookie = () => 'fido_portal=; Path=/portal; HttpOnly; SameSite=Lax; Max-Age=0';
const clearIntentCookie = () => 'fido_signin_intent=; Path=/app; HttpOnly; SameSite=Lax; Max-Age=0';
const clearAccessCookies = () => [S.clearCookie(), clearPortalCookie(), LAB.clearControllerCookie(), clearIntentCookie(), 'fido_oidc=; Path=/app/auth; HttpOnly; SameSite=Lax; Max-Age=0'];

/** The storefront may hand public GET entry points to the durable app, never credentials or POSTs. */
function appEntryOrigin(): string | null {
  const value = process.env.FIDO_APP_ORIGIN;
  if (!value) return null;
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash)
    throw new Error('FIDO_APP_ORIGIN must be an HTTPS origin.');
  return u.origin;
}

async function labController(c: Ctx): Promise<{ controller: LabController; value: string } | null> {
  for (const value of [LAB.readControllerCookie(c.req.headers.cookie), S.readCookie(c.req.headers.cookie)]) {
    if (!value) continue;
    const controller = await LAB.loadController(c.db, value);
    if (controller) return { controller, value };
  }
  return null;
}
/** Client address for rate limits. X-Forwarded-For is trusted only behind a declared proxy. */
// On Vercel the edge sets x-forwarded-for to the client address (it is not taken from the client), so it is
// trusted there; elsewhere only behind a declared proxy (FIDO_TRUST_PROXY=1).
const trustProxy = () => process.env.FIDO_TRUST_PROXY === '1' || (!!process.env.VERCEL && process.env.FIDO_TRUST_PROXY !== '0');
const clientKey = (req: IncomingMessage) => hashToken('ip:' + ((trustProxy() && (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0].trim()) || req.socket?.remoteAddress || '?'));
export const csrfFor = (sid: string) => hmac('csrf:' + sid);

function sameOrigin(req: IncomingMessage) {
  const origin = req.headers.origin;
  return !origin || origin === `http://${req.headers.host}` || origin === `https://${req.headers.host}`;
}

function appendCookies(res: ServerResponse, ...cookies: string[]) {
  const current = res.getHeader('set-cookie');
  res.setHeader('set-cookie', [...(Array.isArray(current) ? current.map(String) : current ? [String(current)] : []), ...cookies.filter(Boolean)]);
}
const continueTo = (path: string, id?: string) => path + authQuery(undefined, id);
async function continuationId(c: Ctx, value: unknown = c.url.searchParams.getAll('continue').length === 1 ? c.url.searchParams.get('continue') : null) {
  const row = await CONT.inspectContinuation(c.db, value, c.req.headers.cookie);
  return row?.id;
}
/** Capture only GET navigation, never a mutation body or unreviewed query values. */
async function captureContinuation(c: Ctx, destination = c.url.pathname + c.url.search) {
  let id = await continuationId(c);
  if (!id && ['GET', 'HEAD'].includes(c.req.method ?? '') &&
      await S.allow(c.db, 'continuation:' + clientKey(c.req), 300, 60)) {
    const started = await CONT.startContinuation(c.db, destination, c.req.headers.cookie, secure(c.req));
    if (started) {
      id = started.id;
      appendCookies(c.res, started.cookie);
      // The new proof cookie reaches the browser in this response; include it when binding now.
      const value = S.readCookie(c.req.headers.cookie);
      if (value) await CONT.bindContinuation(c.db, id, [c.req.headers.cookie, started.cookie.split(';')[0]].filter(Boolean).join('; '), value);
    }
  }
  return id;
}
async function requestSignIn(c: Ctx, target: '/app/sign-in' | '/app/mfa' = '/app/sign-in', destination = c.url.pathname + c.url.search) {
  const id = await captureContinuation(c, destination);
  if (target === '/app/sign-in') appendCookies(c.res, S.clearCookie());
  return redirect(c.res, continueTo(target, id));
}

async function bindSignInContinuation(c: Ctx, value: string, id?: string) {
  return id && await CONT.bindContinuation(c.db, id, c.req.headers.cookie, value) ? id : undefined;
}

/** Invalidated access ends at a clear denial instead of repeatedly restarting authentication. */
function accessDenied(c: Ctx) {
  return send(c.res, 403, V.layout({ title: 'Access unavailable', body: html`<section class="pub"><a class="brand" href="/"><img src="/assets/fido-mark.png" alt="" width="44" height="44">Fido</a><h1>Access unavailable</h1><p>Your current account no longer has access to this workspace. Contact your administrator or sign out to use another approved account.</p><form method="post" action="/app/sign-out"><button class="btn">Sign out</button></form></section>` }));
}

/** Platform administrators get an actor with no firm and no workspaces. */
function platformActor(p: { id: string; name: string }): R.Actor {
  return { id: p.id, name: p.name, title: 'Platform administrator', firmId: '', firmName: 'Fido platform', environment: 'platform',
    agentsPaused: false, roles: [], workspaces: [], notifications: 'digest' };
}

/** Session row → MFA state → re-checked membership (or platform role) → actor. */
async function authenticate(c: Ctx): Promise<Auth | 'mfa' | 'choose' | 'denied' | null> {
  const s = await S.loadSession(c.db, S.readCookie(c.req.headers.cookie));
  if (!s) return null;
  if (S.needsMfa(s)) return 'mfa';
  const csrf = csrfFor(s.id);
  const lc = await labController(c);
  const lab = lc ? { lab: lc.controller, labPersona: await LAB.currentPersona(c.db, lc.value, s.id) } : {};
  if (!s.firm_id) {
    const [{ admin }] = await c.db.tx({ firmId: null, personId: s.person_id }, q => q.query(`select is_platform_admin() admin`));
    const [p] = admin ? await c.db.admin.query(`select id, display_name name from persons where id = $1`, [s.person_id]) : [];
    if (admin && p) return { sessionId: s.id, session: { firmId: "", personId: s.person_id }, actor: platformActor(p as { id: string; name: string }), method: s.method, platform: true, csrf, ...lab };
    return 'choose';
  }
  const session = { firmId: s.firm_id, personId: s.person_id };
  const actor = await R.inSession(c.db, session, q => R.loadActor(q, s.person_id));
  if (!actor) return 'denied';
  if (s.method === 'demo' && actor.environment !== 'demo') return 'denied'; // demo personas only exist in demo firms
  const [fs] = await c.db.admin.query(`select status from firms where id = $1`, [s.firm_id]);
  if (!fs || !['active', 'onboarding'].includes(fs.status)) return 'denied';  // suspended or offboarded tenant
  return { sessionId: s.id, session, actor, method: s.method, platform: false, csrf, onboarding: fs.status === 'onboarding', ...lab };
}

async function landing(c: Ctx, file = 'index.html') {
  const page = await readFile(join(ROOT, 'landing', file), 'utf8');
  send(c.res, 200, page.replace('__FORM_TOKEN__', formToken()), 'text/html; charset=utf-8', { 'cache-control': 'no-store' });
}

/** Sign an identity in: link to an existing person, then pick a firm (or the platform). */
async function signInIdentity(c: Ctx, id: VerifiedIdentity, method: S.Method, continuation?: string) {
  const [row] = await c.db.admin.query(`update identities set last_login_at = now() where provider = $1 and subject = $2 returning person_id`, [id.provider, id.subject]);
  if (!row) return send(c.res, 403, V.layout({ title: 'No account', body: VA.resultPage('No Fido account for this identity', 'Ask your firm for an invitation. Identities are linked when an invitation is accepted.') }));
  const firms = await c.db.admin.query(`select f.id from memberships m join firms f on f.id = m.firm_id where m.person_id = $1 and m.status = 'active' and f.environment <> 'demo' and f.status in ('active','onboarding')`, [row.person_id]);
  const previous = await S.loadSession(c.db, S.readCookie(c.req.headers.cookie));
  if (previous) await S.revokeSession(c.db, previous.id, 'account signed in again');
  const cookie = await S.createSession(c.db, { personId: row.person_id, firmId: firms.length === 1 ? firms[0].id : null, method });
  const cid = await bindSignInContinuation(c, cookie, continuation);
  return redirect(c.res, continueTo(cid ? '/app/mfa' : '/app', cid), { 'set-cookie': S.sessionCookie(cookie, secure(c.req)) });
}

async function acceptInvite(c: Ctx, t: string, id: VerifiedIdentity, method: S.Method) {
  try {
    const [r] = await c.db.admin.query(`select out_firm, out_person from accept_invitation($1, $2, $3, $4, $5)`, [hashToken(t), id.provider, id.subject, id.email, id.name.slice(0, 120)]);
    const cookie = await S.createSession(c.db, { personId: r.out_person, firmId: r.out_firm, method });
    return redirect(c.res, '/app/mfa', { 'set-cookie': S.sessionCookie(cookie, secure(c.req)) });
  } catch (e) {
    const msg = (e as Error).message.match(/invitation: (.*)/)?.[1] ?? 'The invitation could not be accepted.';
    return send(c.res, 400, V.layout({ title: 'Invitation', body: VA.resultPage('Invitation not accepted', msg.charAt(0).toUpperCase() + msg.slice(1) + '.') }));
  }
}

async function invitation(db: Db, t: string) {
  if (!/^[\w-]{20,60}$/.test(t)) return null;
  const [i] = await db.admin.query(`select i.email, i.roles, f.name firm, f.environment from invitations i join firms f on f.id = i.firm_id
    where i.token_hash = $1 and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()`, [hashToken(t)]);
  return i as { firm: string; email: string; roles: string[]; environment: string } | undefined ?? null;
}

async function publicRoutes(c: Ctx): Promise<boolean> {
  const { req, res, url } = c;
  const path = url.pathname;
  const page = (title: string, body: Html, status = 200) => send(res, status, V.layout({ title, body }));
  if (path === '/early-access' && ['GET', 'HEAD'].includes(req.method ?? '')) { redirect(res, '/request-demo'); return true; }
  if (path === '/' || path === '/index.html') { await landing(c); return true; }
  if (path === '/privacy' || path === '/terms') {
    if (!['GET', 'HEAD'].includes(req.method ?? '')) { send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, HEAD' }); return true; }
    const file = path === '/privacy' ? 'privacy.html' : 'terms.html';
    await landing(c, file);
    return true;
  }
  if (path === '/tour' || path === '/tour/') {
    if (!['GET', 'HEAD'].includes(req.method ?? '')) { send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, HEAD' }); return true; }
    if (path === '/tour/') { redirect(res, '/tour'); return true; }
    await landing(c, 'tour.html'); return true;
  }
  if (path === '/request-demo/thank-you' || path === '/request-demo/thank-you/') {
    if (!['GET', 'HEAD'].includes(req.method ?? '')) { send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, HEAD' }); return true; }
    send(res, 200, VD.demoThankYou({ mockEmail: (process.env.FIDO_EMAIL_MODE ?? 'mock') === 'mock' }).__html);
    return true;
  }
  if (path === '/request-demo' || path === '/request-demo/') {
    const render = (o: Omit<Parameters<typeof VD.requestDemo>[0], 'token' | 'mockEmail'> = {}, status = 200) =>
      send(res, status, VD.requestDemo({ token: formToken(), mockEmail: (process.env.FIDO_EMAIL_MODE ?? 'mock') === 'mock', ...o }).__html, 'text/html; charset=utf-8', { 'cache-control': 'no-store' });
    if (req.method === 'GET' || req.method === 'HEAD') { render(); return true; }
    if (req.method !== 'POST') { send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, HEAD, POST' }); return true; }
    if (!sameOrigin(req)) { send(res, 403, 'Cross-origin request refused', 'text/plain'); return true; }
    if (!(await S.allow(c.db, 'wl:ip:' + clientKey(req), 3600, 20))) { render({ errors: [{ field: 'form', message: 'Too many requests. Please try again later.' }] }, 429); return true; }
    const f = await readForm(req);
    if ((f.get('website') ?? '') !== '' || !checkFormToken(f.get('ft'))) { redirect(res, '/request-demo/thank-you'); return true; }
    const v = WL.validateDemo(f);
    if (!v.ok) {
      const values = Object.fromEntries(['email', 'name', 'size', 'role', 'bottleneck'].map(k => [k, (f.get(k) ?? '').slice(0, k === 'email' ? 254 : 120)]));
      render({ errors: v.errors, values }, 400); return true;
    }
    await WL.requestDemo(c.db, v.value, baseUrl(req));
    redirect(res, '/request-demo/thank-you'); return true;
  }
  if (path === '/webhooks/payments/mock' && req.method === 'POST') {
    // Provider → Fido. No cookies or CSRF: authenticity is the HMAC signature over the raw body.
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 65_536) { send(res, 413, 'Too large', 'text/plain'); return true; } }
    try {
      const r = await B.handleWebhook(c.db, raw, req.headers['fido-signature'] as string | undefined);
      send(res, 200, JSON.stringify({ received: true, duplicate: r.duplicate }), 'application/json');
    } catch (e) {
      if ((e as any).status === 400) { send(res, 400, JSON.stringify({ error: (e as Error).message }), 'application/json'); return true; }
      throw e;  // 500: the provider retries; the inbox row makes the retry safe
    }
    return true;
  }
  const pw = path.match(/^\/webhooks\/providers\/(stripe|resend|docusign)$/);
  if (pw && req.method === 'POST') {
    // B13: provider → Fido. Authenticity is the provider's signature over the raw body; no cookies or CSRF.
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 262_144) { send(res, 413, 'Too large', 'text/plain', { connection: 'close' }); return true; } }
    try { const r = await PV.receive(c.db, pw[1] as any, raw, req.headers); send(res, 200, JSON.stringify({ received: true, duplicate: r.duplicate }), 'application/json'); }
    catch (e) { if ((e as any).status === 400) { send(res, 400, JSON.stringify({ error: (e as Error).message }), 'application/json'); return true; } throw e; }
    return true;
  }
  if (path === '/early-access' && req.method === 'POST') {
    if (!sameOrigin(req)) { send(res, 403, 'Cross-origin request refused', 'text/plain'); return true; }
    if (!(await S.allow(c.db, 'wl:ip:' + clientKey(req), 3600, 20))) { page('Too many requests', VA.resultPage('Too many requests', 'Please try again later.'), 429); return true; }
    const f = await readForm(req);
    // bots: honeypot filled or form submitted too fast / too late. Same answer as a real registration.
    if ((f.get('website') ?? '') !== '' || !checkFormToken(f.get('ft'))) { page('Check your email', VA.waitlistThanks()); return true; }
    const v = WL.validate(f);
    if (!v.ok) { page('Please check the form', VA.waitlistErrors(v.errors), 400); return true; }
    await WL.register(c.db, v.value, baseUrl(req));
    page('Check your email', VA.waitlistThanks());
    return true;
  }
  const pi = path.match(/^\/intake\/([\w-]{16,64})$/);
  if (pi) {
    // B12 (G04): public intake. Same-origin, rate-limited, honeypot + form token; one generic answer.
    if (req.method === 'GET') { page('Request a consultation', VG.publicIntakeForm(pi[1], formToken())); return true; }
    if (req.method !== 'POST') return false;
    if (!sameOrigin(req)) { send(res, 403, 'Cross-origin request refused', 'text/plain'); return true; }
    if (!(await S.allow(c.db, 'pi:ip:' + clientKey(req), 3600, 10))) { page('Too many requests', VA.resultPage('Too many requests', 'Please try again later.'), 429); return true; }
    const f = await readForm(req);
    if ((f.get('website') ?? '') !== '' || !checkFormToken(f.get('ft'))) { page('Request received', VG.publicIntakeThanks()); return true; }
    const v = PI.validate(f);
    if (!v.ok) { page('Please check the form', VG.publicIntakeForm(pi[1], formToken(), v.errors), 400); return true; }
    const o = await PI.submit(c.db, pi[1], v.value);
    if (o === 'unavailable') { page('Not available', VA.resultPage('Form not available', 'This intake form is not available.'), 404); return true; }
    page('Request received', VG.publicIntakeThanks());
    return true;
  }
  if (path === '/early-access/verify' || path === '/early-access/unsubscribe') {
    const verify = path.endsWith('verify');
    const confirm = (o: Parameters<typeof confirmationPage>[0], status = 200) =>
      send(res,status,confirmationPage({mockEmail:(process.env.FIDO_EMAIL_MODE??'mock')==='mock',...o}).__html);
    if (req.method === 'GET') {
      const t = url.searchParams.get('token') ?? '';
      confirm({ title:verify?'Confirm your email':'Leave the early-access list',status:'pending',
        message:verify?'Confirm that you asked to hear from Fido. A demo request is reviewed after verification; no meeting is booked.':'This withdraws your contact and marketing consent. We will not contact you about early access again.',
        detail:verify?'Verification links expire after 24 hours and work once. Opening this page does not confirm your email.':undefined,
        body:html`<form method="post" action="${path}" class="confirmation-form"><input type="hidden" name="token" value="${t}"><button class="button">${verify?'Confirm email':'Withdraw and stop contact'}</button></form>` });
      return true;
    }
    if (req.method === 'POST') {
      if (!sameOrigin(req)) { send(res, 403, 'Cross-origin request refused', 'text/plain'); return true; }
      const t = (await readForm(req)).get('token') ?? '';
      const ok = verify ? await WL.verify(c.db, t) : await WL.unsubscribe(c.db, t);
      if (verify) confirm(ok?{title:'You are on the list',pageTitle:'Email confirmed',status:'success',message:'Thank you. Your email is confirmed. We will be in touch about early access.',detail:'The team reviews demo requests before proposing a time. No meeting is booked.'}
        :{title:'Link not valid',status:'error',message:'This link is invalid, expired or already used. Submit the form again to get a new one.',secondaryAction:{label:'Request a new verification email',href:'/request-demo'}},ok?200:400);
      else confirm(ok?{title:'You have left the list',pageTitle:'Withdrawn',status:'success',message:'Your consent is withdrawn and we will not contact you about early access.'}
        :{title:'Link not valid',status:'error',message:'This link is invalid or expired.'},ok?200:400);
      return true;
    }
  }
  return false;
}

async function route(c: Ctx) {
  const { req, res, url } = c;
  const path = url.pathname;
  const appOrigin = appEntryOrigin();
  const handoff = appOrigin && req.headers.host?.toLowerCase() !== new URL(appOrigin).host.toLowerCase();
  if (handoff && ['GET', 'HEAD'].includes(req.method ?? '')) {
    const destination = CONT.safeDestination(path + url.search);
    if (destination) return redirect(res, new URL(destination, appOrigin).toString());
  }
  if (handoff && req.method === 'POST' && ['/app/sign-in', '/request-demo', '/request-demo/', '/early-access',
      '/app/auth/supabase/sign-in', '/app/auth/supabase/sign-up'].includes(path)) {
    const destination = new URL(path.startsWith('/app') ? '/app/sign-in' : '/request-demo', appOrigin!);
    return send(res, 409, V.layout({ title: 'Continue in Fido', body: html`<section class="card"><h1>Continue in Fido</h1><p>Open the account or request form, then submit it there.</p><p><a class="btn" href="${destination.toString()}">Continue</a></p></section>` }));
  }
  if (handoff && ['GET', 'HEAD'].includes(req.method ?? '') &&
      ['/app', '/app/', '/app/sign-in', '/app/auth/supabase/sign-up', '/request-demo', '/request-demo/', '/request-demo/thank-you', '/request-demo/thank-you/', '/tour', '/tour/', '/early-access', '/portal', '/portal/'].includes(path)) {
    const destination = new URL(path, appOrigin);
    const persona = safePersona(url.searchParams.get('persona'));
    if (persona) destination.searchParams.set('persona', persona);
    if (path === '/app/sign-in') {
      const pending = await CONT.inspectContinuation(c.db, url.searchParams.get('continue'), req.headers.cookie);
      const next = pending?.destination ?? (url.searchParams.getAll('next').length === 1 ? CONT.safeDestination(url.searchParams.get('next')) : null);
      if (next) destination.searchParams.set('next', next);
    }
    return redirect(res, destination.toString());
  }
  if (path === '/healthz') return send(res, 200, JSON.stringify({ ok: true, db: c.db.kind }), 'application/json');
  if (path === '/readyz') {
    const r = await OPS.readiness(c.db, { workerExpected: process.env.FIDO_WORKER_EXPECTED === '1' });
    return send(res, r.ok ? 200 : 503, JSON.stringify(r), 'application/json');
  }
  if (path === '/metrics') {
    // Off unless a scrape token is configured; aggregate counts only, no tenant data.
    const t = process.env.FIDO_METRICS_TOKEN;
    if (!t) return send(res, 404, 'Not found', 'text/plain');
    if (!safeEqual(req.headers.authorization ?? '', 'Bearer ' + t)) return send(res, 401, 'Unauthorized', 'text/plain', { 'www-authenticate': 'Bearer' });
    return send(res, 200, await OPS.metricsText(c.db), 'text/plain; version=0.0.4');
  }
  if (path === '/cron/tick') {
    // V04: Vercel Cron (GET, "Authorization: Bearer $CRON_SECRET"). Bounded, resumable: leased jobs and
    // idempotent dispatch make overlapping runs safe. Off (404) when no secret is configured.
    const t = process.env.CRON_SECRET;
    if (!t) return send(res, 404, 'Not found', 'text/plain');
    if (!safeEqual(req.headers.authorization ?? '', 'Bearer ' + t)) return send(res, 401, 'Unauthorized', 'text/plain', { 'www-authenticate': 'Bearer' });
    const out = await workerRun(c.db, c.blobs, 'cron', Number(process.env.FIDO_CRON_BUDGET_MS ?? 45_000));
    return send(res, out.ok ? 200 : 500, JSON.stringify(out), 'application/json');
  }
  if (await publicRoutes(c)) return;
  if (await portalRoutes(c, { send, redirect, readForm, sameOrigin, secure, baseUrl, csrfFor, layout: V.layout })) return;
  if (path.startsWith('/assets/')) return staticFile(res, join(ROOT, 'landing'), path.slice(1));
  if (path.startsWith('/app/static/')) return staticFile(res, join(ROOT, 'app'), path.slice('/app/static/'.length));
  const page = (title: string, body: Html, status = 200) => send(res, status, V.layout({ title, body }));

  if (await handleSupabaseRoutes(c, {
    config: supabaseConfig(), send, redirect, readForm, sameOrigin, secure, baseUrl, clientKey,
    allow: (bucket, windowS, max) => S.allow(c.db, bucket, windowS, max),
    validateContinuation: value => continuationId(c, value),
    render: (title, body) => V.layout({ title, body }),
    canSignUp: email => {
      const config = supabaseConfig();
      return config ? PA.canSignUp(c.db, 'supabase:' + config.url, email) : Promise.resolve(false);
    },
    completeSignIn: async (identity, intent) => {
      const personId = await PA.bindPlatformIdentity(c.db, identity);
      if (!personId) throw Object.assign(new Error('Access is not approved.'), { status: 403 });
      const previous = await S.loadSession(c.db, S.readCookie(req.headers.cookie));
      await LAB.endController(c.db, LAB.readControllerCookie(req.headers.cookie));
      if (previous) await S.revokeSession(c.db, previous.id, 'account signed in again');
      const value = await S.createSession(c.db, { personId, firmId: null, method: 'supabase' });
      const cid = await bindSignInContinuation(c, value, intent.continuation);
      // A role in a landing-page link is a preference only. All switching requires a later explicit POST.
      const cookie = [S.sessionCookie(value, secure(req)), LAB.clearControllerCookie(), clearPortalCookie(), intent.persona ?
        `fido_signin_intent=${seal(intent.persona, 'signin-intent')}; Path=/app; HttpOnly; SameSite=Lax; Max-Age=3600${secure(req) ? '; Secure' : ''}` : clearIntentCookie()];
      return { to: continueTo('/app/mfa', cid), cookie };
    },
  })) return;

  // Internal-only Demo Agent Studio. No public route, no direct static file exposure.
  // Reuse the Persona Lab's verified MFA platform controller; fixture sessions are insufficient.
  if (path === '/app/platform/demo-agent' || path.startsWith('/app/platform/demo-agent/')) {
    const lc = await labController(c);
    if (!lc) {
      // Recover only the page GET through the existing browser-bound continuation.
      // Never redirect assets or authenticated-but-ineligible accounts into a login loop.
      if (path === '/app/platform/demo-agent' && req.method === 'GET') {
        const session = await S.loadSession(c.db, S.readCookie(req.headers.cookie));
        if (!session && !S.readCookie(req.headers.cookie)) return requestSignIn(c, '/app/sign-in');
      }
      return send(res, 403, 'Platform administrator with verified MFA required.', 'text/plain', { 'cache-control': 'no-store' });
    }
    if (!['GET', 'HEAD'].includes(req.method ?? '')) return send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, HEAD' });
    const files: Record<string, [string, string]> = {
      '/app/platform/demo-agent': ['studio.html', 'text/html; charset=utf-8'],
      '/app/platform/demo-agent/style.css': ['style.css', 'text/css; charset=utf-8'],
      '/app/platform/demo-agent/runner.js': ['runner.js', 'text/javascript; charset=utf-8'],
    };
    const file = files[path];
    if (!file) return send(res, 404, 'Not found', 'text/plain');
    const content = await readFile(join(ROOT, 'src/http/demo_agent', file[0]), 'utf8');
    res.setHeader('set-cookie', LAB.controllerCookie(lc.value, secure(req)));
    return send(res, 200, content, file[1], { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' });
  }

  // Controller routes precede staff authentication so the client portal can return here too.
  if (path === '/app/platform/personas' || path.startsWith('/app/platform/personas/')) {
    if (path === '/app/platform/personas/sign-out' && req.method === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, 'Cross-origin request refused', 'text/plain');
      const value = LAB.readControllerCookie(req.headers.cookie), parsed = splitControllerCookie(value);
      const form = await readForm(req);
      if (!parsed || !safeEqual(form.get('_csrf') ?? '', csrfFor(parsed.id))) return send(res, 403, 'Form expired.', 'text/plain');
      await LAB.endController(c.db, value);
      return redirect(res, '/app/sign-in', { 'set-cookie': [...clearAccessCookies(), ...clearSupabaseFlowCookies(req, secure(req)), ...await CONT.cancelContinuations(c.db, req.headers.cookie, secure(req))] });
    }
    const lc = await labController(c);
    if (!lc) {
      const session = await S.loadSession(c.db, S.readCookie(req.headers.cookie));
      if (req.method === 'GET' && path === '/app/platform/personas' && (!session || S.needsMfa(session)))
        return requestSignIn(c, session ? '/app/mfa' : '/app/sign-in');
      return page('Platform sign-in required', VA.resultPage('Platform sign-in required', 'Sign in with your verified platform account and complete MFA to switch demo personas.'), 403);
    }
    const csrf = csrfFor(lc.controller.id);
    res.setHeader('set-cookie', LAB.controllerCookie(lc.value, secure(req)));
    if (req.method === 'GET' && path === '/app/platform/personas') {
      const current = await LAB.currentPersona(c.db, lc.value, S.readCookie(req.headers.cookie)?.split('.')[0], hashToken(S.readCookie(req.headers.cookie, 'fido_portal') ?? ''));
      const preferred = LAB.PERSONAS.find(p => p.key === safePersona(url.searchParams.get('persona')));
      return page('Switch demo persona', html`${personaLabBanner(lc.controller, current)}${preferred ? html`<p class="okmsg" role="status">You selected ${preferred.label}. Choose its Open button below to confirm switching.</p>` : ''}${personaLabPage(lc.controller, csrf, current)}`);
    }
    if (req.method !== 'POST') return send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, POST' });
    if (!sameOrigin(req)) return send(res, 403, 'Cross-origin request refused', 'text/plain');
    const form = await readForm(req);
    if (!safeEqual(form.get('_csrf') ?? '', csrf)) return send(res, 403, 'Form expired.', 'text/plain');
    if (path === '/app/platform/personas/sign-out') {
      await LAB.endController(c.db, lc.value);
      return redirect(res, '/app/sign-in', { 'set-cookie': [...clearAccessCookies(), ...clearSupabaseFlowCookies(req, secure(req)), ...await CONT.cancelContinuations(c.db, req.headers.cookie, secure(req))] });
    }
    if (path !== '/app/platform/personas/switch') return send(res, 404, 'Not found', 'text/plain');
    try {
      const result = await LAB.startPersona(c.db, lc.value, form.get('persona') ?? '', { clientAck: form.get('client_ack') === 'synthetic' });
      const cookies = [LAB.controllerCookie(lc.value, secure(req)),
        result.kind === 'client' ? S.clearCookie() : S.sessionCookie(result.sessionValue, secure(req)),
        result.kind === 'client' ? `fido_portal=${result.sessionValue}; Path=/portal; HttpOnly; SameSite=Lax; Max-Age=3600${secure(req) ? '; Secure' : ''}` : clearPortalCookie()];
      return redirect(res, result.destination, { 'set-cookie': cookies });
    } catch (error) {
      if (!(error as { status?: number }).status) throw error;
      return page('Switch demo persona', personaLabPage(lc.controller, csrf, undefined, (error as Error).message), (error as { status: number }).status);
    }
  }

  // ----- sign-in (demo personas; identity providers) -----
  if (path === '/app/sign-in' && req.method === 'GET') {
    // A mock public preview can retain the established protected Admin application for sign-in.
    // Only a configured origin receives this GET; credentials are never forwarded between hosts.
    const admin = process.env.FIDO_EMAIL_ADMIN_ORIGIN?.trim();
    if (!demoSignInAllowed() && !supabaseConfig() && !oidcConfig() && admin) {
      const target = new URL('/app/sign-in',emailOrigin(admin,(process.env.FIDO_EMAIL_MODE??'mock')==='mock',true));
      if (target.host.toLowerCase()!==req.headers.host?.toLowerCase()) {
        const persona=safePersona(url.searchParams.get('persona'));
        if (persona) target.searchParams.set('persona',persona);
        const pending=await CONT.inspectContinuation(c.db,url.searchParams.get('continue'),req.headers.cookie);
        const next=pending?.destination??(url.searchParams.getAll('next').length===1?CONT.safeDestination(url.searchParams.get('next')):null);
        if (next) target.searchParams.set('next',next);
        return redirect(res,target.toString());
      }
    }
    let cid = await continuationId(c);
    if (!cid && url.searchParams.getAll('next').length === 1) {
      const next = CONT.safeDestination(url.searchParams.get('next'));
      if (next && await S.allow(c.db, 'continuation:' + clientKey(req), 300, 60)) {
        const started = await CONT.startContinuation(c.db, next, req.headers.cookie, secure(req));
        if (started) { cid = started.id; appendCookies(res, started.cookie); }
      }
    }
    const demo = demoSignInAllowed() ? await S.demoDirectory(c.db) : [];
    return send(res, 200, V.signInPage(demo, undefined, { oidc: !!oidcConfig(), mock: mockSignInAllowed(), supabase: !!supabaseConfig(), persona: safePersona(url.searchParams.get('persona')), continuation: cid }));
  }
  if (path === '/app/sign-in' && req.method === 'POST') {
    if (!sameOrigin(req)) return send(res, 403, 'Cross-origin request refused', 'text/plain');
    const f = await readForm(req);
    const cid = f.getAll('continue').length === 1 ? await continuationId(c, f.get('continue')) : undefined;
    if (f.get('provider') === 'mock') {
      if (!mockSignInAllowed()) return send(res, 403, 'Test identity provider is disabled', 'text/plain');
      if (!(await S.allow(c.db, 'signin:' + clientKey(req), 300, 20))) return page('Too many attempts', VA.resultPage('Too many attempts', 'Please wait a few minutes.'), 429);
      return signInIdentity(c, mockIdentity(f.get('email') ?? '', ''), 'mock_idp', cid);
    }
    if (!demoSignInAllowed()) return send(res, 403, 'Public demo sign-in is disabled. Use your verified account.', 'text/plain');
    const person = f.get('person') ?? '', firm = f.get('firm') ?? '';
    const dir = await S.demoDirectory(c.db);
    const hit = UUID.test(person) && dir.find(d => d.person_id === person && (d.firm_id ?? '') === firm);
    if (!hit) return send(res, 400, V.signInPage(dir, 'Unknown persona.', { oidc: !!oidcConfig(), mock: mockProviderAllowed() }));
    const cookie = await S.createSession(c.db, { personId: person, firmId: hit.firm_id, method: 'demo' });
    const continued = await bindSignInContinuation(c, cookie, cid);
    return redirect(res, continueTo(continued ? '/app/continue' : '/app', continued), { 'set-cookie': S.sessionCookie(cookie, secure(req)) });
  }
  if (path === '/app/sign-out' && req.method === 'POST') {
    if (!sameOrigin(req)) return send(res, 403, 'Cross-origin request refused', 'text/plain');
    const s = await S.loadSession(c.db, S.readCookie(req.headers.cookie));
    if (s) await S.revokeSession(c.db, s.id, 'signed out');
    await LAB.endController(c.db, LAB.readControllerCookie(req.headers.cookie));
    return redirect(res, '/app/sign-in', { 'set-cookie': [...clearAccessCookies(), ...clearSupabaseFlowCookies(req, secure(req)), ...await CONT.cancelContinuations(c.db, req.headers.cookie, secure(req))] });
  }

  if (path === '/app/auth/cancel') {
    if (req.method !== 'POST') return send(res, 405, 'Use the sign-in form.', 'text/plain', { allow: 'POST' });
    if (!sameOrigin(req)) return send(res, 403, 'Cross-origin request refused', 'text/plain');
    const f = await readForm(req);
    if (!checkFormToken(f.get('ft'), Date.now(), 0, 3_600_000)) return send(res, 403, 'Form expired.', 'text/plain');
    const cid = f.getAll('continue').length === 1 ? await continuationId(c, f.get('continue')) : undefined;
    if (cid) {
      const pending = await CONT.inspectContinuation(c.db, cid, req.headers.cookie);
      const name = CONT.CONTINUATION_COOKIE_PREFIX + cid;
      const proof = (req.headers.cookie ?? '').split(';').find(v => v.trim().startsWith(name + '='));
      appendCookies(res, ...await CONT.cancelContinuations(c.db, proof, secure(req)));
      appendCookies(res, ...clearSupabaseFlowCookies(req, secure(req), cid));
      const value = S.readCookie(req.headers.cookie), s = await S.loadSession(c.db, value);
      if (s && S.needsMfa(s) && pending?.initial_session_id === s.id) { await S.revokeSession(c.db, s.id, 'sign-in cancelled'); appendCookies(res, S.clearCookie()); }
    }
    return redirect(res, '/app/sign-in');
  }

  // ----- invitations -----
  if (path === '/app/invite' && req.method === 'GET') {
    const t = url.searchParams.get('token') ?? '';
    return page('Invitation', VA.invitePage(await invitation(c.db, t), t, { mock: mockProviderAllowed(), oidc: !!oidcConfig() }));
  }
  if (path === '/app/invite' && req.method === 'POST') {
    if (!sameOrigin(req)) return send(res, 403, 'Cross-origin request refused', 'text/plain');
    if (!mockProviderAllowed()) return send(res, 403, 'Test identity provider is disabled in production', 'text/plain');
    const f = await readForm(req);
    const t = f.get('token') ?? '';
    const i = await invitation(c.db, t);
    if (i?.environment === 'production') return page('Invitation', VA.invitePage(i, t, { mock: false, oidc: !!oidcConfig() }, 'Production firms require the live identity provider.'), 400);
    return acceptInvite(c, t, mockIdentity(f.get('email') ?? '', f.get('name') ?? ''), 'mock_idp');
  }

  // ----- live OIDC -----
  if (path === '/app/auth/oidc/start') {
    const cfg = oidcConfig();
    if (!cfg) return page('Not configured', VA.resultPage('Identity provider not configured', 'No live identity provider is configured in this environment.'), 404);
    const st = await oidcStart(cfg);
    const invite = url.searchParams.get('invite') ?? '';
    const continuation = await continuationId(c);
    const sealed = seal(JSON.stringify({ ...st, invite, continuation, exp: Date.now() + 600_000 }), 'oidc');
    return redirect(res, st.url, { 'set-cookie': `fido_oidc=${sealed}; Path=/app/auth; HttpOnly; SameSite=Lax; Max-Age=600${secure(req) ? '; Secure' : ''}` });
  }
  if (path === '/app/auth/oidc/callback') {
    const cfg = oidcConfig();
    const raw = S.readCookie(req.headers.cookie, 'fido_oidc');
    let st: any = null;
    try { st = raw ? JSON.parse(unseal(raw, 'oidc')) : null; } catch { st = null; }
    const clear = { 'set-cookie': 'fido_oidc=; Path=/app/auth; HttpOnly; SameSite=Lax; Max-Age=0' };
    if (!cfg || !st || st.exp < Date.now() || !safeEqual(st.state, url.searchParams.get('state') ?? '')) return send(res, 400, V.layout({ title: 'Sign-in failed', body: VA.resultPage('Sign-in failed', 'The sign-in request expired or did not match. Start again.') }), undefined, clear);
    try {
      const id = await oidcFinish(cfg, url.searchParams.get('code') ?? '', st.verifier, st.nonce);
      res.setHeader('set-cookie', clear['set-cookie']);
      const continuation = await continuationId(c, st.continuation);
      return st.invite ? acceptInvite(c, st.invite, id, 'oidc') : signInIdentity(c, id, 'oidc', continuation);
    } catch (e) {
      console.error(JSON.stringify({ level: 'warn', msg: 'oidc callback rejected', error: (e as Error).message }));
      return send(res, 400, V.layout({ title: 'Sign-in failed', body: VA.resultPage('Sign-in failed', 'The identity provider response could not be verified.') }), undefined, clear);
    }
  }

  // ----- documentation center (public, staff and platform articles; existing sessions only) -----
  if (path === '/docs' || path.startsWith('/docs/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, HEAD' });
    const a = await authenticate(c);
    const auth = a && typeof a === 'object' ? a : null;
    return docsRoutes(c, auth ? (auth.platform ? { kind: 'platform' } : { kind: 'staff', roles: auth.actor.roles }) : { kind: 'anon' },
      (title, body, status = 200) => auth ? render(c, auth, title, body, 'docs', status)
        : send(res, status, V.layout({ title, body: html`${docsTopbar}${body}` })),
      (status, body, type, extra) => send(res, status, body, type, extra));
  }

  if (!path.startsWith('/app')) return send(res, 404, 'Not found', 'text/plain');

  // ----- MFA gate (identity-provider sessions) -----
  if (path.startsWith('/app/mfa')) return mfaRoutes(c);
  const auth = await authenticate(c);
  if (auth === 'mfa') return requestSignIn(c, '/app/mfa');
  if (auth === 'choose') return chooseFirm(c);
  if (auth === 'denied') return accessDenied(c);
  if (!auth) return requestSignIn(c);
  if (path === '/app/firm') return chooseFirm(c);
  if (path === '/app/continue') {
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET' });
    const cid = await continuationId(c);
    const destination = await CONT.consumeContinuation(c.db, cid, req.headers.cookie, S.readCookie(req.headers.cookie)!);
    if (cid) appendCookies(res, CONT.clearContinuationCookie(cid, secure(req)));
    // Permission is checked afresh by the canonical destination GET (including resource RLS).
    return redirect(res, destination ?? '/app');
  }

  if (req.method === 'POST') {
    if (!sameOrigin(req)) return send(res, 403, 'Cross-origin request refused', 'text/plain');
    let f: URLSearchParams;
    if (/^multipart\/form-data/i.test(req.headers['content-type'] ?? '')) {
      const mp = await readMultipart(req, UPLOAD_MAX);
      f = mp.fields; (c as any).files = mp.files;
    } else f = await readForm(req, 200_000);
    if (!safeEqual(f.get('_csrf') ?? '', auth.csrf)) return send(res, 403, 'Form expired. Go back, reload and try again.', 'text/plain');
    return postRoutes(c, auth, f);
  }
  return getRoutes(c, auth);
}

async function chooseFirm(c: Ctx) {
  const s = await S.loadSession(c.db, S.readCookie(c.req.headers.cookie));
  if (!s || S.needsMfa(s)) return requestSignIn(c, s ? '/app/mfa' : '/app/sign-in');
  let cid = await captureContinuation(c);
  const firms = await c.db.admin.query(`select f.id, f.name from memberships m join firms f on f.id = m.firm_id where m.person_id = $1 and m.status = 'active' and f.environment <> 'demo' and f.status in ('active','onboarding') order by f.name`, [s.person_id]);
  if (c.req.method === 'POST') {
    if (!sameOrigin(c.req)) return send(c.res, 403, 'Cross-origin request refused', 'text/plain');
    const f = await readForm(c.req);
    cid = f.getAll('continue').length === 1 ? await continuationId(c, f.get('continue')) : undefined;
    if (!safeEqual(f.get('_csrf') ?? '', csrfFor(s.id))) return send(c.res, 403, 'Form expired.', 'text/plain');
    const pick = firms.find(x => x.id === f.get('firm'));
    if (!pick || s.method === 'demo') return send(c.res, 400, 'Not a member of that firm', 'text/plain');
    await S.revokeSession(c.db, s.id, 'firm switched');
    const cookie = await S.createSession(c.db, { personId: s.person_id, firmId: pick.id, method: s.method, mfa: true });
    const bound = await bindSignInContinuation(c, cookie, cid);
    return redirect(c.res, continueTo(bound ? '/app/continue' : '/app', bound), { 'set-cookie': S.sessionCookie(cookie, secure(c.req)) });
  }
  if (!firms.length) return send(c.res, 403, V.layout({ title: 'No firm', body: VA.resultPage('No active firm', 'You have no active firm membership.') }));
  if (c.req.method !== 'GET') return send(c.res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, POST' });
  return send(c.res, 200, V.layout({ title: 'Choose a firm', body: VA.firmChooser(firms as any, csrfFor(s.id), cid) }));
}

async function mfaRoutes(c: Ctx) {
  const { req, res, url } = c;
  const s = await S.loadSession(c.db, S.readCookie(req.headers.cookie));
  if (!s) return requestSignIn(c);
  let cid = await continuationId(c);
  if (cid) await CONT.bindContinuation(c.db, cid, req.headers.cookie, S.readCookie(req.headers.cookie)!);
  if (s.method === 'demo' || !S.needsMfa(s)) return redirect(res, continueTo(cid ? '/app/continue' : '/app', cid));
  const csrf = csrfFor(s.id);
  const page = (title: string, body: Html, status = 200) => send(res, status, V.layout({ title, body }));
  const [p] = await c.db.admin.query(`select email from persons where id = $1`, [s.person_id]);
  const state = await S.mfaState(c.db, s.person_id);
  if (req.method === 'GET') {
    if (state === 'active') return page('Verify', VA.mfaChallengePage(csrf, undefined, cid));
    const secret = (state === 'pending' && await S.pendingSecret(c.db, s.person_id)) || await S.beginEnrollment(c.db, s.person_id);
    return page('Set up MFA', VA.mfaEnrollPage(secret, otpauthUri(secret, p.email), csrf, undefined, cid));
  }
  if (req.method !== 'POST') return send(res, 405, 'Method not allowed', 'text/plain', { allow: 'GET, POST' });
  if (!sameOrigin(req)) return send(res, 403, 'Cross-origin request refused', 'text/plain');
  const f = await readForm(req);
  cid = f.getAll('continue').length === 1 ? await continuationId(c, f.get('continue')) : undefined;
  if (cid) await CONT.bindContinuation(c.db, cid, req.headers.cookie, S.readCookie(req.headers.cookie)!);
  if (!safeEqual(f.get('_csrf') ?? '', csrf)) return send(res, 403, 'Form expired.', 'text/plain');
  if (!(await S.allow(c.db, 'mfa:' + s.person_id, 300, 6))) return page('Too many attempts', VA.resultPage('Too many attempts', 'Wait five minutes and try again.'), 429);
  const code = f.get('code') ?? '';
  if (url.pathname === '/app/mfa/enroll' && state === 'pending') {
    const codes = await S.confirmEnrollment(c.db, s.person_id, code);
    if (!codes) { const secret = (await S.pendingSecret(c.db, s.person_id))!; return page('Set up MFA', VA.mfaEnrollPage(secret, otpauthUri(secret, p.email), csrf, 'That code did not match. Check the time on your device.', cid), 400); }
    const rotated = await S.rotateMfaSession(c.db, S.readCookie(req.headers.cookie)!);
    if (!rotated) return accessDenied(c);
    appendCookies(res, S.sessionCookie(rotated, secure(req)));
    return page('Recovery codes', VA.recoveryCodesPage(codes, cid));
  }
  if (url.pathname === '/app/mfa/verify' && state === 'active') {
    if (!(await S.verifyMfa(c.db, s.person_id, code))) return page('Verify', VA.mfaChallengePage(csrf, 'That code did not match or was already used.', cid), 400);
    const rotated = await S.rotateMfaSession(c.db, S.readCookie(req.headers.cookie)!);
    if (!rotated) return accessDenied(c);
    return redirect(res, continueTo(cid ? '/app/continue' : '/app', cid), { 'set-cookie': S.sessionCookie(rotated, secure(req)) });
  }
  return redirect(res, continueTo('/app/mfa', cid));
}

function render(c: Ctx, a: Auth, title: string, body: Html, active?: string, status = 200, q?: string) {
  const nav: V.NavExtra[] = a.platform ? [{ href: '/app/platform/waitlist', label: 'Early-access pipeline', key: 'waitlist' }, { href: '/app/platform/tenants', label: 'Tenants', key: 'tenants' }, { href: '/app/platform/ops', label: 'Operations', key: 'ops' }, { href: '/app/platform/readiness', label: 'Go-live readiness', key: 'readiness' }, { href: '/docs', label: 'Documentation', key: 'docs' }]
    : [...(canUseCommand(a.actor) ? [{ href: '/app/command', label: 'Command Center', key: 'command' }] : []),
       { href: '/app/notifications', label: a.actor.unread ? `Notifications (${a.actor.unread} unread)` : 'Notifications', key: 'notifications' },
       ...(a.actor.roles.some(r => ['intake', 'manager', 'owner'].includes(r)) ? [{ href: '/app/intake/new', label: 'New inquiry', key: 'intake-new' }, { href: '/app/intake/public', label: 'Public intake', key: 'intake-public' }] : []),
       ...(a.actor.roles.some(r => ['owner', 'finance', 'lawyer', 'paralegal', 'manager'].includes(r)) ? [{ href: '/app/billing', label: 'Billing', key: 'billing' }] : []),
       ...(a.actor.roles.some(r => ['owner', 'manager', 'lawyer'].includes(r)) ? [{ href: '/app/tasks', label: 'Task overview', key: 'tasks' }] : []),
       { href: '/app/agents', label: 'Agents', key: 'agents' },
       ...(a.actor.roles.some(r => r === 'owner' || r === 'manager') ? [{ href: '/app/admin/plan', label: 'Plan and data', key: 'plan' }, { href: '/app/admin/practices', label: 'Practice configuration', key: 'practices' }, { href: '/app/admin/workflows', label: 'Workflow templates', key: 'workflows' }, { href: '/app/admin/policies', label: 'Policies', key: 'policies' }] : []),
       ...(a.actor.roles.some(r => r === 'owner' || r === 'finance') ? [{ href: '/app/trust', label: 'Trust accounting', key: 'trust' }] : []),
       ...(a.actor.roles.some(r => ['owner', 'manager', 'lawyer', 'paralegal'].includes(r)) ? [{ href: '/app/portal', label: 'Client portal', key: 'portal' }] : []),
       { href: '/app/documents', label: 'Documents', key: 'documents' },
       { href: '/app/reports', label: 'Reports', key: 'reports' },
       ...(a.actor.roles.some(r => ['owner', 'manager', 'lawyer', 'paralegal'].includes(r)) ? [{ href: '/app/admin/clauses', label: 'Clause library', key: 'clauses' }] : []),
       ...(a.actor.roles.some(r => r === 'owner' || r === 'manager') ? [{ href: '/app/workload', label: 'Workload', key: 'workload' }, { href: '/app/migrate', label: 'Migration', key: 'migrate' }, { href: '/app/admin', label: 'Administration', key: 'admin' }] : []),
       { href: '/docs', label: 'Documentation', key: 'docs' }];
  const badge = a.method === 'demo' ? 'Demo persona · fictional demo data' : a.method === 'mock_idp' ? 'Test identity (mock) · staging' : a.actor.environment === 'production' ? 'Signed in' : 'Signed in · staging';
  if (a.lab) {
    nav.unshift({ href: '/app/platform/personas', label: 'Switch demo persona', key: 'personas' });
    body = html`${personaLabBanner(a.lab, a.labPersona)}${body}`;
  }
  return send(c.res, status, V.layout({ title, actor: a.actor, active, body, q, nav, badge, noSearch: a.platform }));
}
export type Render = (title: string, body: Html, active?: string, status?: number) => void;

async function getRoutes(c: Ctx, auth: Auth) {
  const { res, url } = c;
  const path = url.pathname;
  const { session, actor } = auth;
  const view = (title: string, body: Html, active?: string, status = 200, q?: string) => render(c, auth, title, body, active, status, q);
  const msg = url.searchParams.get('ok'), err = url.searchParams.get('err');

  if (auth.platform) {
    if (path === '/app' || path === '/app/') {
      const value = S.readCookie(c.req.headers.cookie, 'fido_signin_intent');
      let persona: string | undefined;
      try { persona = value ? safePersona(unseal(value, 'signin-intent')) : undefined; } catch { /* expired or invalid preference */ }
      if (persona && auth.lab) return redirect(res, '/app/platform/personas?persona=' + persona, { 'set-cookie': clearIntentCookie() });
    }
    if (path === '/app' || path === '/app/') return redirect(res, '/app/platform/waitlist');
    if (path === '/app/platform/waitlist') {
      const st = url.searchParams.get('status') || undefined;
      const status = st && (WL.STATUSES as readonly string[]).includes(st) ? st : undefined;
      const body = await c.db.tx({ firmId: null, personId: session.personId }, async q => VA.waitlistQueue(await WL.queue(q, status), await WL.analytics(q), status, auth.csrf, await WL.conversion(q)));
      return view('Early-access pipeline', body, 'waitlist');
    }
    if (path === '/app/platform/ops') {
      const summary = (await c.db.tx({ firmId: null, personId: session.personId }, q => q.query(`select platform_ops_summary(24) s`)))[0].s;
      return view('Operations', html`${VC.opsView(await OPS.readiness(c.db, { workerExpected: process.env.FIDO_WORKER_EXPECTED === '1' }), summary)}${VG.alertsSection(await OPS.openAlerts(c.db))}${VG.providersSection(await providerHealth())}`, 'ops');
    }
    if (path === '/app/platform/readiness') return view('Go-live readiness', VG.goLiveView(goLive()), 'readiness');
    if (path === '/app/platform/tenants') return view('Tenants', VC.tenantsView(await CM.tenants(c.db, session.personId), auth.csrf, msg, err), 'tenants');
    const lw = path.match(/^\/app\/platform\/waitlist\/([0-9a-f-]{36})$/);
    if (lw && UUID.test(lw[1])) {
      const d = await c.db.tx({ firmId: null, personId: session.personId }, async q => { const l = await WL.lead(q, lw[1]); return l ? { l, ops: await WL.opsDetail(q, lw[1]) } : null; });
      if (!d) return view('Not found', V.notFoundView(), undefined, 404);
      return view(d.l.r.firm_name || 'Fido demo request', VA.waitlistLead(d.l, auth.csrf, err ?? undefined, d.ops, await WL.simulatedMessages(c.db, d.l.r as any)), 'waitlist');
    }
    return view('Not found', V.notFoundView(), undefined, 404);
  }

  // A firm still in onboarding lands its owner or manager on the setup checklist.
  if ((path === '/app' || path === '/app/') && auth.onboarding && actor.roles.some(r => r === 'owner' || r === 'manager')) return redirect(res, '/app/admin');
  if (path === '/app' || path === '/app/') return redirect(res, canUseCommand(actor) ? '/app/command' : actor.roles.length ? '/app/matters' : '/app/admin');
  if (path === '/app/admin') {
    if (!actor.roles.some(r => r === 'owner' || r === 'manager')) return view('Not available', V.forbiddenView('Administration is for owners and practice managers.'), undefined, 403);
    const o = await R.inSession(c.db, session, q => F.overview(q, actor));
    return view('Administration', VA.adminView(o, { id: actor.id, owner: actor.roles.includes('owner') }, auth.csrf, msg ?? undefined, err ?? undefined), 'admin');
  }
  if (path === '/app/admin/workflows') {
    if (!actor.roles.some(r => r === 'owner' || r === 'manager')) return view('Not available', V.forbiddenView('Workflow templates are for owners and practice managers.'), undefined, 403);
    const [rows, areas] = await R.inSession(c.db, session, async q => [await WT.overview(q), (await q.query(`select key from practice_templates where status = 'pilot' order by key`)).map(r => r.key)] as const);
    return view('Workflow templates', VT.templatesView(rows, { id: actor.id, owner: actor.roles.includes('owner') }, areas, WT.STARTER, auth.csrf, msg, err), 'workflows');
  }
  if (path === '/app/admin/plan') {
    if (!actor.roles.some(r => r === 'owner' || r === 'manager')) return view('Not available', V.forbiddenView('The plan page is for owners and practice managers.'), undefined, 403);
    const s = await R.inSession(c.db, session, q => CM.subscriptionState(q, actor));
    return view('Plan and data', VC.subscriptionView(s, actor.roles.includes('owner'), auth.csrf, msg, err), 'plan');
  }
  if (path === '/app/w/owner' || path === '/app/w/owner/export.csv') {
    if (!actor.roles.includes('owner')) return view('Not available', V.forbiddenView('Only a firm owner can view owner analytics.'), undefined, 403);
    let filters: OA.Filters;
    try { filters = OA.filters(url.searchParams); } catch (e) { if (e instanceof F.Invalid) return view('Invalid filters', html`<p role="alert">${e.message}</p><a href="/app/w/owner">Reset filters</a>`, 'owner', 400); throw e; }
    if (path.endsWith('.csv')) {
      const csv = await R.inSession(c.db, session, q => OA.analyticsCsv(q, actor, filters));
      return send(res, 200, csv, 'text/csv; charset=utf-8', { 'content-disposition': 'attachment; filename="fido-owner-dashboard.csv"', 'cache-control': 'no-store' });
    }
    const data = await R.inSession(c.db, session, async q => ({ analytics: await OA.ownerAnalytics(q, actor, filters), preference: await OA.preference(q, actor) }));
    return view('Owner dashboard', ownerAnalyticsView(data.analytics, data.preference, auth.csrf, msg, err), 'owner');
  }
  const w = path.match(/^\/app\/w\/(\w+)$/);
  if (w) {
    const ws = w[1] as Workspace;
    if (!(ws in WORKSPACES) || !actor.workspaces.includes(ws)) return view('Not available', V.forbiddenView('Your roles do not include this workspace.'), undefined, 403);
    const body = await R.inSession(c.db, session, async q => {
      switch (ws) {
        case 'owner': return html`<a href="/app/w/owner">Owner dashboard</a>`; // exact route handled above
        case 'manager': return V.managerView(await R.managerDashboard(q, actor));
        case 'lawyer': return V.lawyerView(await R.lawyerWorkspace(q, actor));
        case 'intake': return V.intakeView(await R.intakeQueue(q, actor));
        case 'paralegal': return V.paralegalView(await R.paralegalWorkspace(q, actor));
        case 'finance': return V.financeView(await R.financeQueue(q, actor));
      }
    });
    return view(WORKSPACES[ws].label, body, ws);
  }
  if (path === '/app/matters') {
    const ms = await R.inSession(c.db, session, q => R.matterSummaries(q, { includeClosed: true }));
    return view('Matters', V.mattersView(ms), 'matters');
  }
  const m = path.match(/^\/app\/matters\/([0-9a-f-]{36})$/);
  if (m) {
    const ws = UUID.test(m[1]) ? await R.inSession(c.db, session, q => R.matterWorkspace(q, m[1])) : null;
    if (!ws) return view('Not found', V.notFoundView(), undefined, 404);
    const panel = ws.summary.access === 'full' ? await R.inSession(c.db, session, async q => html`${VW.workflowPanel(await workflowContext(q, actor, m[1], ws), auth.csrf, msg, err)}${VO.opsPanel(await opsContext(q, m[1]), auth.csrf)}${actor.roles.some(r => ['lawyer', 'paralegal', 'owner', 'manager'].includes(r)) ? VP.portalPanel(await P.staffPortal(q, m[1]), m[1], auth.csrf, demoOpen(auth)) : ''}`) : undefined;
    return view(ws.summary.number, V.matterView(ws, html`${ws.practice ? practicePanel(ws.practice, auth.csrf, { roles: actor.roles }) : ''}${panel ?? ''}`), 'matters');
  }
  if (path === '/app/search') {
    const qs = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
    const r = qs ? await R.inSession(c.db, session, q => R.search(q, qs)) : { matters: [], documents: [] };
    return view('Search', V.searchView(qs, r), undefined, 200, qs);
  }
  const d = path.match(/^\/app\/documents\/([0-9a-f-]{36})\/(\d{1,4})$/);
  if (d) {
    const rev = UUID.test(d[1]) ? await R.inSession(c.db, session, q => R.documentRevisionForDownload(q, actor, d[1], Number(d[2]))) : null;
    if (!rev) return view('Not found', V.notFoundView(), undefined, 404);
    const bytes = await c.blobs.get(rev.firm_id, rev.storage_key);
    const name = `${rev.title.replace(/[^\w.-]+/g, '_')}_r${rev.revision}.txt`;
    return send(res, 200, bytes, rev.content_type, { 'content-disposition': `attachment; filename="${name}"`, 'x-content-sha256': rev.sha256 });
  }
  if (await PracticeRoutes.get(c, auth, view)) return;
  if (await gapRoutes.get(c, auth, view)) return;
  if (await extraRoutes.get(c, auth, view)) return;
  return view('Not found', V.notFoundView(), undefined, 404);
}

/** POST → command → redirect (PRG). Errors with a status come back as ?err=. */
async function postRoutes(c: Ctx, auth: Auth, f: URLSearchParams) {
  const { res, url } = c;
  const path = url.pathname;
  const { session, actor } = auth;
  const back = (to: string, e?: unknown, ok?: string) => {
    const err = e as Error & { status?: number };
    if (err && !err.status) throw err;
    const u = new URL(to, 'http://x');
    if (err) u.searchParams.set('err', err.message); else if (ok) u.searchParams.set('ok', ok);
    return redirect(res, u.pathname + u.search + u.hash);
  };
  const run = async (to: string, ok: string, fn: (q: any) => Promise<unknown>) => {
    try { await R.inSession(c.db, session, fn); return back(to, undefined, ok); } catch (e) { return back(to, e); }
  };
  if (auth.platform && path.startsWith('/app/platform/tenants/')) {
    const T = '/app/platform/tenants';
    try {
      if (path === '/app/platform/tenants/status') await CM.setTenantStatus(c.db, session.personId, f.get('firm') ?? '', f.get('status') ?? '', f.get('reason') ?? '');
      else if (path === '/app/platform/tenants/plan') await CM.setPlan(c.db, session.personId, f.get('firm') ?? '', f.get('plan') ?? '', f.get('status') ?? '', Number(f.get('trial') ?? 0));
      else return send(res, 404, 'Not found', 'text/plain');
      return back(T, undefined, 'Saved.');
    } catch (e) { return back(T, e); }
  }
  if (auth.platform) {
    const lw = path.match(/^\/app\/platform\/waitlist\/([0-9a-f-]{36})\/(status|note|invite|demo|demo-outcome|migration)$/);
    if (!lw || !UUID.test(lw[1])) return send(res, 404, 'Not found', 'text/plain');
    const to = `/app/platform/waitlist/${lw[1]}`;
    const ctx = { firmId: null, personId: session.personId };
    try {
      if (lw[2] === 'status') await c.db.tx(ctx, q => WL.transition(q, lw[1], f.get('to') ?? '', f.get('note') ?? ''));
      if (lw[2] === 'note') await c.db.tx(ctx, q => WL.addNote(q, session.personId, lw[1], f.get('body') ?? ''));
      if (lw[2] === 'invite') await WL.invitePilot(c.db, session, lw[1], f.get('firm_name') ?? '', f.get('email') ?? '', baseUrl(c.req));
      if (lw[2] === 'demo') await WL.scheduleDemo(c.db, session, lw[1], { when: (f.get('when') ?? '') + (/Z|[+-]\d\d:?\d\d$/.test(f.get('when') ?? '') ? '' : 'Z'), durationMin: Number(f.get('duration')), channel: f.get('channel') ?? '' });
      if (lw[2] === 'demo-outcome') await c.db.tx(ctx, q => WL.recordDemoOutcome(q, lw[1], (f.get('outcome') ?? '') as any, f.get('note') ?? ''));
      if (lw[2] === 'migration') await c.db.tx(ctx, q => WL.recordMigrationInterest(q, session.personId, lw[1], f));
      return back(to);
    } catch (e) {
      const m = (e as Error).message.match(/(?:waitlist|platform): (.*)/);
      return back(to, m ? Object.assign(new Error(m[1]), { status: 409 }) : e);
    }
  }
  if (path === '/app/w/owner/layout') {
    if (!actor.roles.includes('owner')) return send(res, 403, 'Only a firm owner can customize this dashboard.', 'text/plain');
    let filters: OA.Filters, layout: unknown, revision: number;
    try {
      filters = OA.filters(f);
      const encoded = f.get('layout') ?? '', version = f.get('revision') ?? '';
      if (f.getAll('layout').length !== 1 || f.getAll('revision').length !== 1 || encoded.length > 6000 || !/^(0|[1-9][0-9]{0,9})$/.test(version)) throw new F.Invalid('Invalid layout or revision.');
      try { layout = JSON.parse(encoded); } catch { throw new F.Invalid('Invalid layout JSON.'); }
      revision = Number(version);
    } catch (e) { return back('/app/w/owner', e); }
    return run(OA.dashboardUrl(filters), 'Personal layout saved and synced.', q => OA.savePreference(q, actor, layout, revision));
  }
  const A = '/app/admin';
  switch (path) {
    case '/app/admin/firm': return run(A, 'Profile saved.', q => F.updateFirm(q, actor, { name: f.get('name') ?? '', timezone: f.get('timezone') ?? '', jurisdiction: (f.get('jurisdiction') ?? '').toUpperCase() }));
    case '/app/admin/office': return run(A, 'Office added.', q => F.addOffice(q, actor, { name: f.get('name') ?? '', jurisdiction: (f.get('jurisdiction') ?? '').toUpperCase(), timezone: f.get('timezone') ?? '' }));
    case '/app/admin/areas': return run(A, 'Practice areas saved.', async q => { const on = new Set(f.getAll('area')); for (const k of F.AREA_KEYS) await F.setPracticeArea(q, actor, k, on.has(k)); });
    case '/app/admin/policy': return run(A, 'Approval policy saved as a new version.', q => F.setApprovalPolicy(q, actor, f.getAll('independent')));
    case '/app/admin/complete': return run(A, 'Onboarding complete. The firm is active.', q => F.completeOnboarding(q, actor));
    case '/app/admin/role/grant': return run(A, 'Role granted.', q => F.grantRole(q, actor, f.get('person') ?? '', f.get('role') ?? ''));
    case '/app/admin/role/revoke': return run(A, 'Role revoked.', q => F.revokeRole(q, actor, f.get('person') ?? '', f.get('role') ?? ''));
    case '/app/admin/deactivate': return run(A, 'Membership deactivated and sessions revoked.', q => F.deactivate(q, actor, f.get('person') ?? '', f.get('reason') ?? ''));
    case '/app/admin/invite/revoke': return run(A, 'Invitation revoked.', q => F.revokeInvitation(q, actor, f.get('id') ?? ''));
    case '/app/admin/workflows/create': {
      let def: unknown; try { def = JSON.parse(f.get('definition') ?? ''); } catch { return back('/app/admin/workflows', Object.assign(new Error('Definition is not valid JSON.'), { status: 400 })); }
      return run('/app/admin/workflows', 'Draft created. Another owner reviews and publishes it.', q => WT.createDraft(q, actor, { key: f.get('key') ?? '', name: f.get('name') ?? '', practiceArea: f.get('area') ?? '', jurisdiction: (f.get('jurisdiction') ?? '').toUpperCase(), definition: def }));
    }
    case '/app/admin/workflows/update': {
      let def: unknown; try { def = JSON.parse(f.get('definition') ?? ''); } catch { return back('/app/admin/workflows', Object.assign(new Error('Definition is not valid JSON.'), { status: 400 })); }
      return run('/app/admin/workflows', 'Draft saved.', q => WT.updateDraft(q, actor, f.get('id') ?? '', def, undefined, f.get('expected_hash') ?? undefined));
    }
    case '/app/admin/workflows/publish': return run('/app/admin/workflows', 'Published. New matters start on this version; existing matters keep theirs.', q => WT.publish(q, actor, f.get('id') ?? '', f.get('hash') ?? ''));
    case '/app/admin/workflows/retire': return run('/app/admin/workflows', 'Retired. Matters already on it keep it.', q => WT.retire(q, actor, f.get('id') ?? ''));
    case '/app/admin/workflows/version': return run('/app/admin/workflows', 'New draft version created.', q => WT.newVersionFrom(q, actor, f.get('id') ?? ''));
    case '/app/admin/export':
      try {
        const x = await R.inSession(c.db, session, q => CM.exportFirm(q, c.blobs, actor));
        return send(res, 200, x.body, 'application/json; charset=utf-8', { 'content-disposition': `attachment; filename="fido-export-${x.id}.json"`, 'x-content-sha256': x.sha256, 'cache-control': 'no-store' });
      } catch (e) { return back('/app/admin/plan', e); }
    case '/app/admin/invite':
      try { await F.inviteStaff(c.db, session, actor, { email: f.get('email') ?? '', roles: f.getAll('roles') }, baseUrl(c.req)); return back(A, undefined, 'Invitation sent (mock email).'); }
      catch (e) { return back(A, e); }
  }
  if (await PracticeRoutes.post(c, auth, f, back, (title, body, active, status) => render(c, auth, title, body, active, status))) return;
  if (await gapRoutes.post(c, auth, f, back)) return;
  if (await extraRoutes.post(c, auth, f, back)) return;
  return send(res, 404, 'Not found', 'text/plain');
}

/** One recorded worker run (cron, after a write, or manual): drain within a time budget, flush metrics. */
export async function workerRun(db: Db, blobs: BlobStore, trigger: 'cron' | 'after_write' | 'manual', budgetMs: number) {
  const trace = TR.current()?.traceId ?? null;
  const [{ id }] = await db.admin.query(`insert into worker_runs(trigger, trace_id) values ($1, $2) returning id`, [trigger, trace]);
  let ok = true, detail: any;
  try { detail = await AR.drain(db, blobs, { budgetMs, worker: `${trigger}-${process.pid}`, sweep: trigger !== 'after_write' }); await OPS.flushMetrics(db, true); }
  catch (e) { ok = false; detail = { error: (e as Error).message.slice(0, 300) }; }
  await db.admin.query(`update worker_runs set finished_at = now(), ok = $2, detail = $3 where id = $1`, [id, ok, JSON.stringify(detail)]);
  if (process.env.VERCEL && trigger !== 'after_write') {
    try { await OPS.evaluateAlerts(db, { workerExpected: process.env.FIDO_WORKER_EXPECTED === '1' }); }
    catch (e) {
      ok = false;
      detail = { ...detail, alerts_error: (e as Error).message.slice(0, 300) };
      await db.admin.query(`update worker_runs set ok = false, detail = $2 where id = $1`, [id, JSON.stringify(detail)]);
    }
  }
  return { ok, run: Number(id), ...detail };
}
let kicking: Promise<unknown> | null = null;
export type AppOptions = { /** run a short drain after successful writes (serverless: no resident worker) */ kickAfterWrite?: boolean };
let probeCache: { at: number; v: any[] } | null = null;
async function providerHealth() {
  if (!probeCache || Date.now() - probeCache.at > 60_000) probeCache = { at: Date.now(), v: await probeProviders(process.env, undefined, () => probeAnthropic()) };
  return probeCache.v;
}
export function createApp(db: Db, blobs: BlobStore, o: AppOptions = {}): Server {
  return createServer(handler(db, blobs, o));
}
/** The request handler, shared by the Node server and the Vercel function. */
export function handler(db: Db, blobs: BlobStore, o: AppOptions = {}) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const t0 = process.hrtime.bigint();
    // B12 (G39): a request ID on every response and error log line (inbound one kept when well-formed).
    const inbound = String(req.headers['x-request-id'] ?? '');
    const rid = /^[\w.-]{8,64}$/.test(inbound) ? inbound : randomUUID();
    res.setHeader('x-request-id', rid);
    const trace = TR.fromHeader(req.headers.traceparent as string | undefined);
    res.setHeader('traceparent', TR.header(trace));
    if (/%00|\u0000/i.test(req.url ?? '')) { send(res, 400, 'Bad request', 'text/plain'); return; }
    res.on('finish', () => {
      // B15: telemetry must never throw out of an event handler (an uncaught exception would end the process).
      try {
        OPS.observe(res.statusCode, Number(process.hrtime.bigint() - t0) / 1e9);
        const kind = OPS.securityKind(url.pathname, res.statusCode);
        if (kind) background(OPS.recordSecurity(db, kind, res.statusCode, req.method ?? '?', url.pathname, clientKey(req)), 'security event');
        background(OPS.flushMetrics(db), 'metrics flush');
        if (o.kickAfterWrite && req.method === 'POST' && res.statusCode < 400 && !kicking)
          kicking = background(workerRun(db, blobs, 'after_write', Number(process.env.FIDO_KICK_BUDGET_MS ?? 8000)), 'after-write drain').finally(() => { kicking = null; });
      } catch (e) { console.error(JSON.stringify({ level: 'error', request_id: rid, trace_id: trace.traceId, msg: 'telemetry failed', error: (e as Error).message })); }
    });
    try { await TR.withTrace(trace, () => route({ req, res, url, db, blobs })); }
    catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 403) return send(res, 403, V.layout({ title: 'Not available', body: V.forbiddenView(err.message) }));
      if (err.status === 413) { send(res, 413, 'Request too large', 'text/plain', { connection: 'close' }); return; }
      if (err.status === 400) return send(res, 400, 'Bad request', 'text/plain');
      console.error(JSON.stringify({ level: 'error', request_id: rid, trace_id: trace.traceId, path: url.pathname, error: err.message }));
      if (!res.headersSent) send(res, 500, `Something went wrong. The error was logged. Reference: ${rid}`, 'text/plain');
    }
  };
}
