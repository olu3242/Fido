// Managed-auth contract tests use a local HTTP issuer and synthetic accounts only.
// No external credentials, hosted identity, database or provider email is involved.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { beginSignup, createPkceStart, finishPkce, passwordSignIn, supabaseConfig, SupabaseAuthError, type SupabaseConfig } from '../src/auth/supabase.ts';
import { handleSupabaseRoutes, SUPABASE_FLOW_COOKIE, type SupabaseRouteHelpers } from '../src/http/routes_supabase.ts';
import { formToken, seal } from '../src/core/secrets.ts';
import type { VerifiedIdentity } from '../src/auth/provider.ts';

const subject = '2a473f2b-d804-4df5-a043-11d6579c6d87', otherSubject = 'fe1505b7-5d28-46c5-9147-707a881b3785';
const email = 'invited@synthetic.example', password = randomBytes(24).toString('base64url');
const publicKey = 'sb_publishable_' + randomBytes(24).toString('base64url');
const accessToken = [Buffer.from('{"alg":"none"}').toString('base64url'), Buffer.from(JSON.stringify({
  sub: otherSubject, email: 'forged@synthetic.example', role: 'service_role', user_metadata: { platform_admin: true },
})).toString('base64url'), randomBytes(12).toString('base64url')].join('.');
const refreshToken = randomBytes(40).toString('base64url');
type Mode = 'ok' | 'unconfirmed' | 'wrong_email' | 'wrong_id' | 'user_denied' | 'rate' | 'redirect' | 'signup' | 'broken' | 'missing_token' | 'weak_password' | 'signup_disabled' | 'large_success' | 'large_error' | 'large_chunked_error' | 'malformed_error';
let mode: Mode = 'ok', config: SupabaseConfig, issuer: Server, app: Server, base: string;
let requests: { path: string; method: string; body: Record<string, unknown>; authorization?: string; apikey?: string }[] = [];
let complete: { identity: VerifiedIdentity; persona?: string }[] = [], allowRequests: string[] = [], allowResult = true;
let allowSignup = true, configured = true, completionTo = '/app/mfa/enroll', signupRedirect = '';
const sessionValue = randomBytes(32).toString('base64url');

async function listen(server: Server): Promise<string> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function form(req: IncomingMessage): Promise<URLSearchParams> {
  let body = ''; for await (const chunk of req) body += chunk;
  return new URLSearchParams(body);
}
function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value));
}
const user = () => ({ id: subject, email: mode === 'wrong_email' ? 'someone-else@synthetic.example' : email,
  email_confirmed_at: mode === 'unconfirmed' ? null : '2026-01-01T00:00:00Z', confirmed_at: '2026-01-01T00:00:00Z',
  user_metadata: { platform_admin: true, roles: ['owner', 'platform'] }, app_metadata: { role: 'service_role' } });
const tokenResponse = () => ({ access_token: accessToken, refresh_token: refreshToken, token_type: 'bearer',
  user: { ...user(), id: mode === 'wrong_id' ? otherSubject : subject } });

before(async () => {
  issuer = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    let text = ''; for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) as Record<string, unknown> : {};
    requests.push({ path: url.pathname + url.search, method: req.method!, body,
      authorization: req.headers.authorization, apikey: String(req.headers.apikey ?? '') });
    if (mode === 'redirect') { res.writeHead(302, { location: '/credential-sink' }); res.end(); return; }
    if (mode === 'rate') { send(res, 429, { message: accessToken + password }); return; }
    if (mode === 'large_success' || mode === 'large_error' || mode === 'large_chunked_error') {
      const body = JSON.stringify({ code: 'weak_password', diagnostic: password + 'x'.repeat(131_073) });
      res.writeHead(mode === 'large_success' ? 200 : 400, { 'content-type': 'application/json',
        ...(mode === 'large_chunked_error' ? {} : { 'content-length': Buffer.byteLength(body) }) });
      res.write(body.slice(0, 100)); res.end(body.slice(100)); return;
    }
    if (mode === 'malformed_error') { res.writeHead(400); res.end('not JSON: ' + password); return; }
    if (mode === 'broken') { res.writeHead(200); res.end('not JSON: ' + accessToken); return; }
    if (mode === 'weak_password' || mode === 'signup_disabled') { send(res, mode === 'signup_disabled' ? 403 : 422, { code: mode, message: accessToken + password }); return; }
    if (url.pathname === '/auth/v1/user') {
      if (mode === 'user_denied' || req.headers.authorization !== 'Bearer ' + accessToken) send(res, 401, { message: accessToken });
      else send(res, 200, user());
    } else if (url.pathname === '/auth/v1/signup') {
      signupRedirect = url.searchParams.get('redirect_to') ?? '';
      send(res, 200, mode === 'signup' ? { id: subject, email } : tokenResponse());
    } else if (url.pathname === '/auth/v1/token') {
      send(res, 200, mode === 'missing_token' ? { user: user() } : tokenResponse());
    } else send(res, 404, {});
  });
  const origin = await listen(issuer);
  config = supabaseConfig({ FIDO_ENV: 'test', FIDO_SUPABASE_URL: origin, FIDO_SUPABASE_PUBLISHABLE_KEY: publicKey }, { allowLoopbackHttp: true })!;
  app = createServer(async (req, res) => {
    const helpers: SupabaseRouteHelpers = {
      config: configured ? config : null,
      send: (response, status, body, type, headers) => { response.writeHead(status, { 'content-type': type ?? 'text/html', 'cache-control': 'no-store', ...headers }); response.end(body); },
      redirect: (response, to, headers) => { response.writeHead(303, { location: to, ...headers }); response.end(); },
      readForm: form, sameOrigin: request => !request.headers.origin || request.headers.origin === base,
      secure: () => false, baseUrl: () => base, clientKey: () => 'synthetic-ip',
      allow: async bucket => { allowRequests.push(bucket); return allowResult; },
      render: (title, body) => '<!doctype html><title>' + title + '</title>' + body.__html,
      canSignUp: async () => allowSignup,
      completeSignIn: async (identity, intent) => { complete.push({ identity, ...intent }); return { to: completionTo, cookie: 'fido_session=' + sessionValue + '; Path=/app; HttpOnly; SameSite=Lax' }; },
    };
    try {
      if (!await handleSupabaseRoutes({ req, res, url: new URL(req.url!, base) }, helpers)) { res.writeHead(404); res.end(); }
    } catch { res.writeHead(500); res.end('unexpected handler failure'); }
  });
  base = await listen(app);
});
beforeEach(() => {
  mode = 'ok'; requests = []; complete = []; allowRequests = []; allowResult = true;
  allowSignup = true; configured = true; completionTo = '/app/mfa/enroll'; signupRedirect = '';
});
after(async () => { await Promise.all([issuer, app].map(server => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())))); });

function post(path: string, over: Record<string, string> = {}, headers: Record<string, string> = {}) {
  return fetch(base + path, { method: 'POST', redirect: 'manual', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams({ ft: formToken(), email, password, ...over }) });
}
function flowCookie(response: Response): string {
  return response.headers.getSetCookie().find(v => v.startsWith(SUPABASE_FLOW_COOKIE + '_'))!.split(';')[0];
}
/** Provider output may supply query state, never the network destination of this test client. */
function fetchCallback(value: string | URL, suppliedCookie?: string): Promise<Response> {
  const generated = new URL(value), path = '/app/auth/supabase/callback';
  assert.equal(generated.origin, base); assert.equal(generated.pathname, path);
  assert.equal(generated.username, ''); assert.equal(generated.password, ''); assert.equal(generated.hash, '');
  for (const key of generated.searchParams.keys()) assert.ok(key === 'state' || key === 'code');
  const port = (app.address() as AddressInfo).port;
  return new Promise((resolve, reject) => {
    const request = httpRequest({ protocol: 'http:', hostname: '127.0.0.1', port, method: 'GET',
      path: path + generated.search, headers: suppliedCookie ? { cookie: suppliedCookie } : {},
      signal: AbortSignal.timeout(10_000) }, response => {
      const chunks: Buffer[] = [], headers = new Headers();
      for (let i = 0; i < response.rawHeaders.length; i += 2) headers.append(response.rawHeaders[i], response.rawHeaders[i + 1]);
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('error', reject);
      response.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: response.statusCode!, headers })));
    });
    request.on('error', reject); request.end();
  });
}
async function assertNoProviderSecrets(response: Response) {
  const text = await response.text(), headers = JSON.stringify([...response.headers]);
  for (const value of [password, accessToken, refreshToken]) {
    assert.equal(text.includes(value), false); assert.equal(headers.includes(value), false);
  }
  return text;
}

test('config is optional, normalized, and refuses secret keys and unsafe origins', () => {
  assert.equal(supabaseConfig({}), null);
  assert.deepEqual(supabaseConfig({ FIDO_SUPABASE_URL: 'https://project.supabase.co/', FIDO_SUPABASE_PUBLISHABLE_KEY: publicKey }),
    { url: 'https://project.supabase.co', publishableKey: publicKey });
  const legacy = (role: string) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'synthetic_signature'].join('.');
  assert.ok(supabaseConfig({ FIDO_SUPABASE_URL: 'https://project.supabase.co', FIDO_SUPABASE_PUBLISHABLE_KEY: legacy('anon') }));
  for (const key of ['sb_secret_' + randomBytes(24).toString('base64url'), legacy('service_role'), accessToken, ''])
    assert.throws(() => supabaseConfig({ FIDO_SUPABASE_URL: 'https://project.supabase.co', FIDO_SUPABASE_PUBLISHABLE_KEY: key }), SupabaseAuthError);
  for (const url of ['http://project.supabase.co', 'https://user:pass@project.supabase.co', 'https://project.supabase.co/auth/v1', 'https://project.supabase.co?key=x', 'https://project.supabase.co#fragment'])
    assert.throws(() => supabaseConfig({ FIDO_SUPABASE_URL: url, FIDO_SUPABASE_PUBLISHABLE_KEY: publicKey }), SupabaseAuthError);
  assert.throws(() => supabaseConfig({ FIDO_ENV: 'production', FIDO_SUPABASE_URL: config.url, FIDO_SUPABASE_PUBLISHABLE_KEY: publicKey }, { allowLoopbackHttp: true }), SupabaseAuthError);
});

test('callback fixture transport refuses foreign origins, credentials, routes and unreviewed parameters', () => {
  for (const value of ['https://attacker.invalid/app/auth/supabase/callback?code=fixture',
    new URL('/app/sign-in?code=fixture', base).toString(),
    new URL('/app/auth/supabase/callback?next=https://attacker.invalid', base).toString()])
    assert.throws(() => fetchCallback(value, 'synthetic-cookie'));
  const credentialUrl = new URL('/app/auth/supabase/callback', base); credentialUrl.username = 'synthetic';
  assert.throws(() => fetchCallback(credentialUrl));
});

test('password sign-in uses the project user API, ignores forged claims and never returns roles or tokens', async () => {
  const id = await passwordSignIn(config, ' INVITED@SYNTHETIC.EXAMPLE ', password);
  assert.deepEqual(id, { provider: 'supabase:' + config.url, subject, email, emailVerified: true, name: email });
  assert.deepEqual(requests.map(r => r.method + ' ' + r.path), ['POST /auth/v1/token?grant_type=password', 'GET /auth/v1/user']);
  assert.equal(requests[0].body.email, email); assert.equal(requests[0].body.password, password);
  assert.equal(requests[1].authorization, 'Bearer ' + accessToken);
  assert.ok(requests.every(r => r.apikey === publicKey));
});

test('unconfirmed, mismatched, unauthorized and tokenless responses cannot produce an identity', async () => {
  for (const [fixture, code] of [['unconfirmed', 'unverified_email'], ['wrong_email', 'identity_mismatch'], ['wrong_id', 'identity_mismatch'],
    ['user_denied', 'credentials'], ['missing_token', 'credentials']] as const) {
    mode = fixture;
    await assert.rejects(passwordSignIn(config, email, password), error => error instanceof SupabaseAuthError && error.code === code);
  }
  assert.deepEqual(complete, []);
});

test('provider rate limits, malformed bodies and redirects fail with sanitized errors', async () => {
  for (const [fixture, code] of [['rate', 'rate_limited'], ['broken', 'unavailable'], ['redirect', 'unavailable']] as const) {
    mode = fixture;
    await assert.rejects(passwordSignIn(config, email, password), error => {
      assert.ok(error instanceof SupabaseAuthError); assert.equal(error.code, code);
      for (const secret of [password, accessToken, refreshToken]) assert.equal(String(error).includes(secret), false);
      return true;
    });
  }
  assert.equal(requests.some(r => r.path.includes('credential-sink')), false);
});

test('provider error bodies obey the same size bound as successful responses and remain sanitized', async () => {
  for (const fixture of ['large_success', 'large_error', 'large_chunked_error'] as const) {
    mode = fixture;
    await assert.rejects(passwordSignIn(config, email, password), error => {
      assert.ok(error instanceof SupabaseAuthError); assert.equal(error.code, 'unavailable');
      assert.equal(String(error).includes(password), false); return true;
    });
  }
  mode = 'malformed_error';
  await assert.rejects(passwordSignIn(config, email, password), { code: 'credentials' });
  assert.equal(complete.length, 0);
});

test('signup sends only email/password and S256 challenge; immediate sessions also require authoritative verification', async () => {
  const pkce = createPkceStart(), redirect = base + '/app/auth/supabase/callback?state=' + pkce.state;
  assert.equal(pkce.challenge, createHash('sha256').update(pkce.verifier).digest('base64url'));
  mode = 'signup';
  assert.deepEqual(await beginSignup(config, email, password, redirect, pkce.challenge), { kind: 'confirmation_required' });
  assert.equal(signupRedirect, redirect);
  assert.deepEqual(Object.keys(requests[0].body).sort(), ['code_challenge', 'code_challenge_method', 'email', 'password']);
  assert.equal(requests[0].body.code_challenge, pkce.challenge); assert.equal(requests[0].body.code_challenge_method, 's256');
  assert.equal(requests.some(r => r.path === '/auth/v1/user'), false);
  mode = 'ok'; assert.equal((await beginSignup(config, email, password, redirect, pkce.challenge)).kind, 'verified');
  mode = 'unconfirmed'; await assert.rejects(beginSignup(config, email, password, redirect, pkce.challenge), { code: 'unverified_email' });
  await assert.rejects(beginSignup(config, email, password, 'https://user:pass@example.com/', pkce.challenge), { code: 'invalid_callback' });
});

test('PKCE exchange binds the stored verifier and retrieves the current verified user', async () => {
  const pkce = createPkceStart(), code = randomBytes(24).toString('base64url');
  assert.equal((await finishPkce(config, code, pkce.verifier, email)).subject, subject);
  assert.equal(requests[0].path, '/auth/v1/token?grant_type=pkce');
  assert.deepEqual(requests[0].body, { auth_code: code, code_verifier: pkce.verifier });
  assert.equal(requests[1].path, '/auth/v1/user');
  await assert.rejects(finishPkce(config, code, 'bad', email), { code: 'invalid_callback' });
});

test('account setup gives safe policy guidance without exposing provider diagnostic messages', async () => {
  for (const fixture of ['weak_password', 'signup_disabled'] as const) {
    mode = fixture;
    const response = await post('/app/auth/supabase/sign-up');
    assert.equal(response.status, fixture === 'signup_disabled' ? 403 : 400);
    const text = await assertNoProviderSecrets(response);
    assert.match(text, fixture === 'signup_disabled' ? /Account creation is unavailable/ : /Choose a longer password/);
  }
});

test('HTTP sign-in hands only verified identity and a safe persona preference to Fido MFA', async () => {
  const response = await post('/app/auth/supabase/sign-in', { persona: 'owner' });
  assert.equal(response.status, 303); assert.equal(response.headers.get('location'), '/app/mfa/enroll');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.match(response.headers.get('set-cookie')!, /fido_session=/);
  assert.match(response.headers.get('set-cookie')!, /fido_supabase_flow=;.*Max-Age=0/);
  assert.equal(complete.length, 1); assert.equal(complete[0].identity.emailVerified, true); assert.equal(complete[0].persona, 'owner');
  await assertNoProviderSecrets(response);
  const other = await post('/app/auth/supabase/sign-in', { persona: '//attacker.example' });
  assert.equal(other.status, 303); assert.equal(complete[1].persona, undefined);
});

test('HTTP auth refuses cross-origin, expired forms, rate limits and absent config before contacting provider', async () => {
  assert.equal((await post('/app/auth/supabase/sign-in', {}, { origin: 'https://attacker.example' })).status, 403);
  assert.equal((await post('/app/auth/supabase/sign-in', { ft: formToken(Date.now() - 3_600_001) })).status, 403);
  assert.equal((await post('/app/auth/supabase/sign-in', { ft: 'forged' })).status, 403);
  allowResult = false; assert.equal((await post('/app/auth/supabase/sign-in')).status, 429);
  configured = false; assert.equal((await post('/app/auth/supabase/sign-in')).status, 503);
  assert.equal(requests.length, 0); assert.equal(complete.length, 0);
});

test('account form pages and retry errors preserve same-origin POST headers', async () => {
  const signup = await fetch(base + '/app/auth/supabase/sign-up');
  assert.equal(signup.status, 200);
  assert.equal(signup.headers.get('referrer-policy'), 'same-origin');
  assert.match(await signup.text(), /<form[^>]+action="\/app\/auth\/supabase\/sign-up"/);
  const signupError = await post('/app/auth/supabase/sign-up', { password: '' });
  assert.equal(signupError.status, 401);
  assert.equal(signupError.headers.get('referrer-policy'), 'same-origin');
  assert.match(await signupError.text(), /<form[^>]+action="\/app\/auth\/supabase\/sign-up"/);
  const signinError = await post('/app/auth/supabase/sign-in', { password: '' });
  assert.equal(signinError.status, 401);
  assert.equal(signinError.headers.get('referrer-policy'), 'same-origin');
  assert.match(await signinError.text(), /<form[^>]+action="\/app\/auth\/supabase\/sign-in"/);
  assert.equal(requests.length, 0);
});

test('literal null and foreign origins remain denied before rate counters or provider contact', async () => {
  for (const origin of ['null', 'https://attacker.example']) {
    for (const path of ['/app/auth/supabase/sign-up', '/app/auth/supabase/sign-in']) {
      const response = await post(path, {}, { origin });
      assert.equal(response.status, 403);
      assert.equal(response.headers.get('referrer-policy'), 'same-origin');
      await assertNoProviderSecrets(response);
    }
  }
  assert.equal(allowRequests.length, 0);
  assert.equal(requests.length, 0);
  assert.equal(complete.length, 0);
});

test('unapproved signup gets the same confirmation page without making a provider request', async () => {
  allowSignup = false;
  const response = await post('/app/auth/supabase/sign-up', { persona: 'platform' });
  assert.equal(response.status, 200); assert.match(await assertNoProviderSecrets(response), /If this email has an approved Fido invitation/);
  assert.equal(requests.length, 0); assert.equal(complete.length, 0); assert.equal(response.headers.get('set-cookie'), null);
  assert.ok(allowRequests.some(v => v.startsWith('supabase:signup:email:')));
  assert.ok(allowRequests.every(v => !v.includes(email)));
});

test('email confirmation flow binds state, browser, project, identity and persona; cookies contain no plain secrets', async () => {
  mode = 'signup';
  const started = await post('/app/auth/supabase/sign-up', { persona: 'platform' });
  assert.equal(started.status, 200);
  const cookie = flowCookie(started), redirect = new URL(signupRedirect);
  assert.equal(redirect.origin, base); assert.equal(redirect.pathname, '/app/auth/supabase/callback');
  assert.match(started.headers.get('set-cookie')!, /HttpOnly; SameSite=Lax/);
  for (const value of [email, password, accessToken, refreshToken, String(requests[0].body.code_challenge)]) assert.equal(cookie.includes(value), false);
  await assertNoProviderSecrets(started);
  mode = 'ok'; redirect.searchParams.set('code', randomBytes(24).toString('base64url'));
  const callback = await fetchCallback(redirect, cookie);
  assert.equal(callback.status, 303); assert.equal(callback.headers.get('location'), '/app/mfa/enroll');
  assert.equal(callback.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(complete.length, 1); assert.equal(complete[0].persona, 'platform');
  assert.equal(requests.at(-1)!.path, '/auth/v1/user');
  await assertNoProviderSecrets(callback);
});

test('missing, altered, expired and mismatched callback state never exchanges a token', async () => {
  mode = 'signup';
  const started = await post('/app/auth/supabase/sign-up'), cookie = flowCookie(started), redirect = new URL(signupRedirect);
  mode = 'ok'; requests = [];
  redirect.searchParams.set('code', randomBytes(24).toString('base64url'));
  const missingCookie = await fetchCallback(redirect.toString());
  assert.equal(missingCookie.status, 400);
  assert.equal(missingCookie.headers.get('referrer-policy'), 'no-referrer');
  assert.equal((await fetchCallback(redirect.toString(), cookie + 'corrupted')).status, 400);
  const wrongState = new URL(redirect); wrongState.searchParams.set('state', randomBytes(32).toString('base64url'));
  assert.equal((await fetchCallback(wrongState.toString(), cookie)).status, 400);
  const duplicate = new URL(redirect); duplicate.searchParams.append('state', redirect.searchParams.get('state')!);
  assert.equal((await fetchCallback(duplicate.toString(), cookie)).status, 400);
  const expired = seal(JSON.stringify({ state: redirect.searchParams.get('state'), verifier: createPkceStart().verifier,
    email, origin: base, provider: config.url, expires: Date.now() - 1000 }), 'fido:supabase-pkce:v1');
  assert.equal((await fetchCallback(redirect.toString(), SUPABASE_FLOW_COOKIE + '=' + expired)).status, 400);
  const wrongProvider = seal(JSON.stringify({ state: redirect.searchParams.get('state'), verifier: createPkceStart().verifier,
    email, origin: base, provider: 'https://other-project.supabase.co', expires: Date.now() + 30_000 }), 'fido:supabase-pkce:v1');
  assert.equal((await fetchCallback(redirect.toString(), SUPABASE_FLOW_COOKIE + '=' + wrongProvider)).status, 400);
  assert.equal(requests.length, 0); assert.equal(complete.length, 0);
});

test('provider failures and unsafe completion redirects never expose credentials or set a Fido session', async () => {
  mode = 'unconfirmed';
  const denied = await post('/app/auth/supabase/sign-in');
  assert.equal(denied.status, 401); assert.equal(denied.headers.get('set-cookie'), null); await assertNoProviderSecrets(denied);
  mode = 'ok';
  for (const destination of ['https://attacker.example/', '/application', '/app\\attacker', '/app\r\nheader']) {
    completionTo = destination;
    const unsafe = await post('/app/auth/supabase/sign-in');
    assert.equal(unsafe.status, 400); assert.equal(unsafe.headers.get('set-cookie'), null); await assertNoProviderSecrets(unsafe);
  }
});


test('ordinary signup tabs keep independent PKCE state without protected destinations', async () => {
  mode = 'signup';
  const first = await post('/app/auth/supabase/sign-up'), firstCookie = flowCookie(first), firstCallback = new URL(signupRedirect);
  const second = await post('/app/auth/supabase/sign-up', {}, { cookie: firstCookie });
  const secondCookie = flowCookie(second), secondCallback = new URL(signupRedirect);
  assert.notEqual(firstCookie.split('=')[0], secondCookie.split('=')[0]);
  assert.equal(firstCallback.searchParams.get('state'), firstCookie.split('=')[0].slice((SUPABASE_FLOW_COOKIE + '_').length));
  const bothCookies = firstCookie + '; ' + secondCookie;
  mode = 'ok';
  for (const [callback, cookie, other] of [[firstCallback, firstCookie, secondCookie], [secondCallback, secondCookie, firstCookie]] as const) {
    callback.searchParams.set('code', randomBytes(24).toString('base64url'));
    const response = await fetchCallback(callback, bothCookies);
    assert.equal(response.status, 303);
    assert.ok(response.headers.getSetCookie().some(value => value.startsWith(cookie.split('=')[0] + '=;')));
    assert.equal(response.headers.getSetCookie().some(value => value.startsWith(other.split('=')[0] + '=;')), false);
  }
  assert.equal(complete.length, 2);
});

test('ordinary signup caps pending flows before contacting the provider', async () => {
  mode = 'signup';
  const cookies = Array.from({ length: 8 }, () => SUPABASE_FLOW_COOKIE + '_' + createPkceStart().state + '=pending').join('; ');
  const response = await post('/app/auth/supabase/sign-up', {}, { cookie: cookies });
  assert.equal(response.status, 429); assert.equal(requests.length, 0); assert.equal(complete.length, 0);
});

test('legacy shared PKCE cookies remain accepted and are cleared at both historical paths', async () => {
  const state = createPkceStart();
  const cookie = SUPABASE_FLOW_COOKIE + '=' + seal(JSON.stringify({ state: state.state, verifier: state.verifier,
    email, origin: base, provider: config.url, expires: Date.now() + 30_000 }), 'fido:supabase-pkce:v1');
  const callback = new URL('/app/auth/supabase/callback', base);
  callback.searchParams.set('state', state.state); callback.searchParams.set('code', randomBytes(24).toString('base64url'));
  const response = await fetchCallback(callback, cookie);
  assert.equal(response.status, 303);
  const cleared = response.headers.getSetCookie().filter(value => value.startsWith(SUPABASE_FLOW_COOKIE + '=;'));
  assert.equal(cleared.length, 2);
  assert.ok(cleared.some(value => value.includes('Path=/app;')));
  assert.ok(cleared.some(value => value.includes('Path=/app/auth/supabase;')));
});
