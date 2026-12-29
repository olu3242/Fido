// Real Fido HTTP integration; only the external managed-auth HTTP boundary is synthetic.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as S from '../src/auth/session.ts';
import { stepAt, totp } from '../src/auth/totp.ts';
import { hashToken } from '../src/core/secrets.ts';
import { firm, person, world, type World } from './helpers.ts';

const issuer = 'https://http-integration.supabase.example';
const password = 'Synthetic-password-for-tests-only!';
const accessPrefix = 'synthetic-provider-access-', refresh = 'synthetic-provider-refresh-never-browser';
const realFetch = globalThis.fetch;
const env = { FIDO_ENV: 'test', FIDO_DEMO_SIGNIN: 'off', FIDO_DATA_CLASS: 'synthetic', FIDO_SUPABASE_URL: issuer,
  FIDO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_http_integration_fixture_123456', FIDO_APP_ORIGIN: undefined,
  FIDO_PUBLIC_URL: undefined, VERCEL: undefined, VERCEL_ENV: undefined };
const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
const users = new Map<string, { subject: string; confirmed: boolean }>();
let w: World, server: Server, base: string;
let providerCalls = 0;
type Jar = Map<string, string>;
type Reply = { status: number; text: string; location: string | null; cookies: string[]; headers: Headers };
before(async () => {
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== issuer) return realFetch(input, init);
    providerCalls++;
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const body = JSON.parse(String(init?.body)), user = users.get(body.email);
      if (!user || body.password !== password) return Response.json({ code: 'invalid_credentials' }, { status: 400 });
      return Response.json({ access_token: accessPrefix + user.subject, refresh_token: refresh,
        user: { id: user.subject, user_metadata: { platform_admin: true } } });
    }
    if (url.pathname === '/auth/v1/user') {
      const authorization = new Headers(init?.headers).get('authorization');
      const match = [...users].find(([, user]) => authorization === 'Bearer ' + accessPrefix + user.subject);
      if (!match) return Response.json({}, { status: 401 });
      return Response.json({ id: match[1].subject, email: match[0], email_confirmed_at: match[1].confirmed ? new Date().toISOString() : null,
        user_metadata: { role: 'platform_admin' }, app_metadata: { role: 'platform_admin' } });
    }
    throw new Error('Unexpected synthetic provider request');
  };
  w = await world(); server = createApp(w.db, w.blobs);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  await w?.db.close();
  for (const [k, v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

async function request(path: string, jar: Jar = new Map(), fields?: Record<string, string>, headers: Record<string, string> = {}): Promise<Reply> {
  const response = await realFetch(base + path, { method: fields ? 'POST' : 'GET', redirect: 'manual',
    ...(fields ? { body: new URLSearchParams(fields) } : {}),
    headers: { ...(fields ? { origin: base, 'content-type': 'application/x-www-form-urlencoded' } : {}),
      ...(jar.size ? { cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') } : {}), ...headers } });
  const cookies = response.headers.getSetCookie();
  for (const cookie of cookies) {
    const [pair] = cookie.split(';'), at = pair.indexOf('='), key = pair.slice(0, at), value = pair.slice(at + 1);
    if (/max-age=0(?:;|$)/i.test(cookie)) jar.delete(key); else jar.set(key, value);
  }
  const text = await response.text();
  for (const secret of [password, accessPrefix, refresh]) {
    assert.equal(text.includes(secret), false, 'provider credentials/tokens stay out of HTML');
    assert.equal(cookies.some(c => c.includes(secret)), false, 'provider credentials/tokens stay out of cookies');
    assert.equal(response.headers.get('location')?.includes(secret) ?? false, false, 'provider credentials/tokens stay out of redirects');
  }
  return { status: response.status, text, location: response.headers.get('location'), cookies, headers: response.headers };
}
function hidden(text: string, name: string): string {
  const value = new RegExp(`name="${name}" value="([^"]+)"`).exec(text)?.[1];
  assert.ok(value, 'real form contains expected hidden field'); return value;
}
async function account(email: string, approved = true, confirmed = true) {
  users.set(email, { subject: randomUUID(), confirmed });
  if (approved) await w.db.admin.query(`insert into platform_access_approvals(provider, email_norm, display_name, expires_at)
    values ($1, $2, 'Integration Operator', now() + interval '7 days')`, ['supabase:' + issuer, email]);
  return email;
}
async function signIn(email: string, persona = 'owner', jar: Jar = new Map()) {
  const page = await request('/app/sign-in?persona=' + persona, jar);
  const response = await request('/app/auth/supabase/sign-in', jar, { ft: hidden(page.text, 'ft'), email, password, persona });
  return { jar, response };
}
const controllerId = (jar: Jar) => (jar.get('fido_lab_controller') ?? jar.get('fido_session'))!.split('.')[0];
const csrf = (jar: Jar) => csrfFor(controllerId(jar));
async function enroll(email: string, persona = 'owner') {
  const { jar, response } = await signIn(email, persona);
  assert.equal(response.status, 303); assert.equal(response.location, '/app/mfa');
  const pendingCookie = jar.get('fido_session')!, pendingId = pendingCookie.split('.')[0];
  const [session] = await w.db.admin.query('select person_id, mfa_verified_at, method from auth_sessions where id = $1', [pendingId]);
  assert.equal(session.method, 'supabase'); assert.equal(session.mfa_verified_at, null);
  const gate = await request('/app/platform/personas', jar);
  assert.equal(gate.status, 303); assert.equal(new URL(gate.location!, base).pathname, '/app/mfa', 'MFA required before entering lab');
  assert.ok(new URL(gate.location!, base).searchParams.get('continue'));
  const mfa = await request('/app/mfa', jar);
  assert.match(mfa.text, /Set up multi-factor authentication/);
  assert.match(mfa.text, /aria-label="Authenticator setup QR code"/);
  assert.equal(mfa.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(mfa.text, /otpauth:\/\/|Setup URI/);
  const secret = await S.pendingSecret(w.db, session.person_id); assert.ok(secret);
  const enrolled = await request('/app/mfa/enroll', jar, { _csrf: csrfFor(pendingId), code: totp(secret, stepAt()) });
  assert.equal(enrolled.status, 200); assert.match(enrolled.text, /Save your recovery codes/);
  const codes = [...enrolled.text.matchAll(/<li><code>([a-z0-9]{8})<\/code><\/li>/g)].map(m => m[1]);
  assert.equal(codes.length, 10);
  const sessionId = jar.get('fido_session')!.split('.')[0];
  assert.notEqual(sessionId, pendingId, 'MFA replaces the pre-authentication session');
  assert.equal(await S.loadSession(w.db, pendingCookie), null, 'pre-MFA cookie stays revoked');
  return { jar, personId: String(session.person_id), sessionId, codes };
}

test('public entry accepts persona intent without exposing people or allowing seeded/mock login', async () => {
  const jar: Jar = new Map(), page = await request('/app/sign-in?persona=finance&next=https://untrusted.example', jar);
  assert.equal(page.status, 200); assert.match(page.text, /name="persona" value="finance"/);
  assert.doesNotMatch(page.text, /name="person"|Seeded workspaces|name="provider" value="mock"/);
  assert.equal(jar.has('fido_session'), false);
  const protectedEntry = await request('/app/platform/personas?persona=owner', jar);
  assert.equal(protectedEntry.status, 303); assert.equal(new URL(protectedEntry.location!, base).pathname, '/app/sign-in');
  assert.ok(new URL(protectedEntry.location!, base).searchParams.get('continue'));
  assert.equal((await request('/app/sign-in', jar, { person: person('dana'), firm: firm('juniper') })).status, 403);
  assert.equal((await request('/app/sign-in', jar, { provider: 'mock', email: 'forged@access.example' })).status, 403);
  const sanitized = await request('/app/sign-in?persona=platform_admin', jar);
  assert.doesNotMatch(sanitized.text, /name="persona"/);
});

test('authoritative confirmation and explicit approval gate password sign-in; metadata grants no access', async () => {
  const before = Number((await w.db.admin.query('select count(*) n from auth_sessions'))[0].n);
  const unknown = await account('unapproved@http-access.example', false);
  const denied = await signIn(unknown);
  assert.equal(denied.response.status, 403); assert.equal(denied.jar.has('fido_session'), false);
  assert.equal((await w.db.admin.query('select id from persons where email = $1', [unknown])).length, 0);
  const unconfirmed = await account('unconfirmed@http-access.example', true, false);
  const pending = await signIn(unconfirmed);
  assert.equal(pending.response.status, 401); assert.equal(pending.jar.has('fido_session'), false);
  assert.equal(Number((await w.db.admin.query('select count(*) n from auth_sessions'))[0].n), before);
  assert.ok(providerCalls >= 4, 'token response is followed by authoritative /user verification');
  const jar: Jar = new Map(), form = await request('/app/sign-in', jar), calls = providerCalls;
  const fields = { ft: hidden(form.text, 'ft'), email: unknown, password };
  assert.equal((await request('/app/auth/supabase/sign-in', jar, fields, { origin: 'https://untrusted.example' })).status, 403);
  assert.equal((await request('/app/auth/supabase/sign-in', jar, { ...fields, ft: 'forged' })).status, 403);
  assert.equal(providerCalls, calls, 'Origin/form rejection happens before provider use');
});

test('verified account enrolls MFA, explicitly opens all eight roles and restores its own platform session', async () => {
  const email = await account('all-roles@http-access.example');
  const { jar, personId, sessionId } = await enroll(email, 'finance');
  let reply = await request('/app', jar);
  assert.equal(reply.location, '/app/platform/personas?persona=finance');
  reply = await request(reply.location!, jar);
  assert.equal(reply.status, 200); assert.match(reply.text, /All eight roles/); assert.match(reply.text, new RegExp(email));
  assert.equal((await w.db.admin.query('select id from persona_lab_sessions where controller_session_id = $1', [sessionId])).length, 0, 'GET intent never switches');
  const original = jar.get('fido_lab_controller'); assert.ok(original);
  assert.equal((await request('/app/platform/personas/switch', jar, { persona: 'owner', _csrf: 'invalid' })).status, 403);
  assert.equal((await request('/app/platform/personas/switch', jar, { persona: 'owner', _csrf: csrf(jar) }, { origin: 'https://untrusted.example' })).status, 403);
  assert.equal((await request('/app/platform/personas/switch?persona=owner', jar)).status, 405);
  for (const role of ['owner', 'manager', 'lawyer', 'paralegal', 'intake', 'finance']) {
    reply = await request('/app/platform/personas/switch', jar, { persona: role, _csrf: csrf(jar) });
    assert.equal(reply.status, 303); assert.equal(reply.location, '/app/w/' + role);
    const workspace = await request(reply.location!, jar);
    assert.equal(workspace.status, 200); assert.match(workspace.text, /Synthetic persona session/);
    assert.equal(jar.get('fido_lab_controller'), original);
    const [child] = await w.db.admin.query(`select s.method, s.person_id, l.target_role from auth_sessions s join persona_lab_sessions l on l.staff_session_id = s.id where s.id = $1`, [jar.get('fido_session')!.split('.')[0]]);
    assert.equal(child.method, 'demo'); assert.equal(child.target_role, role); assert.notEqual(child.person_id, personId);
  }
  assert.equal((await request('/app/platform/personas/switch', jar, { persona: 'client', _csrf: csrf(jar) })).status, 403, 'client requires explicit fictional-account acknowledgement');
  reply = await request('/app/platform/personas/switch', jar, { persona: 'client', client_ack: 'synthetic', _csrf: csrf(jar) });
  assert.equal(reply.location, '/portal'); assert.equal(jar.has('fido_session'), false); assert.ok(jar.get('fido_portal'));
  const portalToken = jar.get('fido_portal')!;
  const portal = await request('/portal', jar);
  assert.equal(portal.status, 200); assert.match(portal.text, /Demo persona: Client/); assert.match(portal.text, /Switch persona or return to platform administration/);
  assert.equal((await request('/app/platform/personas', jar)).status, 200, 'controller returns from client portal without a staff cookie');
  reply = await request('/app/platform/personas/switch', jar, { persona: 'platform', _csrf: csrf(jar) });
  assert.equal(reply.location, '/app/platform/personas'); assert.equal(jar.get('fido_session'), original); assert.equal(jar.has('fido_portal'), false);
  assert.equal((await S.loadSession(w.db, original))?.person_id, personId);
  assert.equal((await w.db.admin.query('select revoked_at from portal_sessions where token_hash = $1', [hashToken(portalToken)]))[0].revoked_at !== null, true);
  assert.equal(Number((await w.db.admin.query('select count(*) n from persona_lab_sessions where controller_session_id = $1 and revoked_at is null', [sessionId]))[0].n), 0);
  assert.equal((await request('/app/platform/personas/sign-out', jar, { _csrf: csrf(jar) })).location, '/app/sign-in');
  assert.equal(await S.loadSession(w.db, original), null); assert.equal(jar.has('fido_lab_controller'), false);
});

test('recovery codes are single-use and portal sign-out revokes the controller and every child', async () => {
  const email = await account('recovery@http-access.example');
  const enrolled = await enroll(email);
  await request('/app', enrolled.jar); await request('/app/platform/personas', enrolled.jar);
  await request('/app/platform/personas/sign-out', enrolled.jar, { _csrf: csrf(enrolled.jar) });
  const { jar, response } = await signIn(email, 'client'); assert.equal(response.location, '/app/mfa');
  const activeId = jar.get('fido_session')!.split('.')[0];
  assert.match((await request('/app/mfa', jar)).text, /Verify it is you/);
  assert.equal((await request('/app/mfa/verify', jar, { _csrf: csrfFor(activeId), code: enrolled.codes[0] })).location, '/app');
  await request('/app', jar); await request('/app/platform/personas', jar);
  const controller = jar.get('fido_lab_controller')!;
  await request('/app/platform/personas/switch', jar, { persona: 'owner', _csrf: csrf(jar) });
  const staff = jar.get('fido_session')!;
  await request('/app/platform/personas/switch', jar, { persona: 'client', client_ack: 'synthetic', _csrf: csrf(jar) });
  const portalToken = jar.get('fido_portal')!;
  const portal = await request('/portal', jar);
  const signedOut = await request('/portal/sign-out', jar, { _csrf: hidden(portal.text, '_csrf') });
  assert.equal(signedOut.location, '/app/sign-in');
  assert.equal(await S.loadSession(w.db, controller), null); assert.equal(await S.loadSession(w.db, staff), null);
  assert.equal(jar.size, 0);
  const replay = new Map([['fido_portal', portalToken], ['fido_lab_controller', controller]]);
  assert.doesNotMatch((await request('/portal', replay)).text, /Demo persona: Client/);
  const again = await signIn(email, 'owner');
  const newId = again.jar.get('fido_session')!.split('.')[0];
  assert.equal((await request('/app/mfa/verify', again.jar, { _csrf: csrfFor(newId), code: enrolled.codes[0] })).status, 400);
  assert.equal((await request('/app/mfa/verify', again.jar, { _csrf: csrfFor(newId), code: enrolled.codes[1] })).status, 303);
  await request('/app/sign-out', again.jar, {});
});

test('storefront handoff forwards only approved GET paths and persona values', async () => {
  process.env.FIDO_APP_ORIGIN = 'https://backend.integration.example';
  try {
    for (const path of ['/app', '/app/', '/app/sign-in', '/app/auth/supabase/sign-up', '/request-demo', '/request-demo/', '/tour', '/tour/', '/early-access', '/portal', '/portal/']) {
      const reply = await request(path + '?persona=lawyer&code=discard&token=discard&next=https://untrusted.example');
      assert.equal(reply.status, 303); assert.equal(reply.location, 'https://backend.integration.example' + path + '?persona=lawyer');
      assert.equal((await request(path + '?persona=administrator')).location, 'https://backend.integration.example' + path);
    }
    const head = await realFetch(base + '/app/sign-in?persona=finance&token=discard', { method: 'HEAD', redirect: 'manual' });
    assert.equal(head.headers.get('location'), 'https://backend.integration.example/app/sign-in?persona=finance');
    const calls = providerCalls;
    for (const path of ['/app/sign-in', '/request-demo', '/request-demo/', '/early-access', '/app/auth/supabase/sign-in', '/app/auth/supabase/sign-up']) {
      const blocked = await request(path, new Map(), { ft: 'invalid', email: 'not-forwarded@access.example', password });
      assert.equal(blocked.status, 409, path + ' refuses submission on the storefront');
      assert.equal(blocked.location, null, 'POST is never redirected or forwarded');
      assert.match(blocked.text, /https:\/\/backend\.integration\.example\/(?:app\/sign-in|request-demo)/);
    }
    assert.equal(providerCalls, calls);
    assert.equal((await request('/docs')).status, 200, 'documentation stays local');
    assert.equal((await request('/app/auth/supabase/callback?code=discard&state=discard')).status, 400, 'provider callback queries stay on their original host');
    assert.equal((await request('/app/mfa')).location, '/app/sign-in');
    process.env.FIDO_APP_ORIGIN = 'https://' + new URL(base).host;
    for (const path of ['/app/sign-in', '/request-demo', '/tour']) {
      const canonical = await request(path);
      assert.equal(canonical.status, 200, path + ' does not redirect to itself behind TLS termination');
      assert.equal(canonical.location, null);
    }
    const legacy = await request('/early-access');
    assert.equal(legacy.status, 303); assert.equal(legacy.location, '/request-demo', 'legacy entry resolves to the live local request form');
    assert.equal((await request('/app/auth/supabase/sign-in', new Map(), { ft: 'invalid', email: 'not-forwarded@access.example', password })).status, 403, 'canonical host runs normal form validation');
  } finally { delete process.env.FIDO_APP_ORIGIN; }
});

test('reauthentication retires old controller and portal child before requiring fresh MFA', async () => {
  const email = await account('reauthentication@http-access.example');
  const first = await enroll(email, 'client'), jar = first.jar;
  await request('/app', jar); await request('/app/platform/personas', jar);
  const previousController = jar.get('fido_lab_controller')!;
  await request('/app/platform/personas/switch', jar, { persona: 'client', client_ack: 'synthetic', _csrf: csrf(jar) });
  const previousPortal = jar.get('fido_portal')!;
  assert.ok(previousPortal);
  const again = await signIn(email, 'owner', jar);
  assert.equal(again.response.location, '/app/mfa');
  assert.equal(jar.has('fido_lab_controller'), false); assert.equal(jar.has('fido_portal'), false);
  assert.ok(again.response.cookies.some(c => c.startsWith('fido_lab_controller=;') && /Path=\//.test(c) && /Max-Age=0/.test(c)));
  assert.ok(again.response.cookies.some(c => c.startsWith('fido_portal=;') && /Path=\/portal/.test(c) && /Max-Age=0/.test(c)));
  assert.equal(await S.loadSession(w.db, previousController), null);
  assert.ok((await w.db.admin.query('select revoked_at from portal_sessions where token_hash = $1', [hashToken(previousPortal)]))[0].revoked_at);
  const labGate = await request('/app/platform/personas', jar);
  assert.equal(labGate.status, 303); assert.equal(new URL(labGate.location!, base).pathname, '/app/mfa', 'old MFA proof cannot authorize the new login');
  assert.equal(new URL((await request('/app', jar)).location!, base).pathname, '/app/mfa');
  const [session] = await w.db.admin.query('select mfa_verified_at from auth_sessions where id = $1', [jar.get('fido_session')!.split('.')[0]]);
  assert.equal(session.mfa_verified_at, null);
  await request('/app/sign-out', jar, {});
});

test('mock public preview can link to the established Admin login without forwarding credentials', async () => {
  const oldAdmin=process.env.FIDO_EMAIL_ADMIN_ORIGIN, oldUrl=process.env.FIDO_SUPABASE_URL, oldKey=process.env.FIDO_SUPABASE_PUBLISHABLE_KEY;
  try {
    process.env.FIDO_EMAIL_ADMIN_ORIGIN='https://admin.integration.example';
    delete process.env.FIDO_SUPABASE_URL; delete process.env.FIDO_SUPABASE_PUBLISHABLE_KEY;
    const before=providerCalls;
    const entry=await request('/app/sign-in?persona=finance&code=private&next=https://foreign.example');
    assert.equal(entry.status,303); assert.equal(entry.location,'https://admin.integration.example/app/sign-in?persona=finance');
    const continued=await request('/app/sign-in?persona=finance&next='+encodeURIComponent('/app/tasks?status=open')+'&code=private');
    assert.equal(continued.location,'https://admin.integration.example/app/sign-in?persona=finance&next=%2Fapp%2Ftasks%3Fstatus%3Dopen');
    assert.equal((await request('/app/sign-in',new Map(),{provider:'mock',email:'private@access.example'})).status,403);
    const blocked=await request('/app/auth/supabase/sign-in',new Map(),{email:'private@access.example',password});
    assert.equal(blocked.status,503); assert.equal(blocked.location,null); assert.equal(providerCalls,before);
    process.env.FIDO_EMAIL_ADMIN_ORIGIN='https://'+new URL(base).host;
    const canonical=await request('/app/sign-in'); assert.equal(canonical.status,200); assert.equal(canonical.location,null);
  } finally {
    for (const [key,value] of Object.entries({FIDO_EMAIL_ADMIN_ORIGIN:oldAdmin,FIDO_SUPABASE_URL:oldUrl,FIDO_SUPABASE_PUBLISHABLE_KEY:oldKey}))
      if (value===undefined) delete process.env[key]; else process.env[key]=value;
  }
});
