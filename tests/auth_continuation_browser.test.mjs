// B14 uses Chromium, real application/session/permission code and synthetic provider HTTP only.
// No hosted identity, provider email, credentials or production data participates.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/http/server.ts';
import { stepAt, totp } from '../src/auth/totp.ts';
import * as S from '../src/auth/session.ts';
import { world } from './helpers.ts';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* setup reports the missing requirement */ }
const issuer = 'https://continuation-browser.supabase.example';
const password = 'Synthetic-continuation-password-only!';
const accessPrefix = 'synthetic-continuation-access-', refresh = 'synthetic-continuation-refresh';
const env = { FIDO_ENV: 'test', FIDO_DEMO_SIGNIN: 'off', FIDO_DATA_CLASS: 'synthetic', FIDO_EMAIL_MODE: 'mock',
  FIDO_SUPABASE_URL: issuer, FIDO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_continuation_browser_fixture_123456',
  FIDO_APP_ORIGIN: undefined, FIDO_PUBLIC_URL: undefined, VERCEL: undefined, VERCEL_ENV: undefined };
const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
const realFetch = globalThis.fetch;
const users = new Map(), pendingCodes = new Map(), evidence = join(import.meta.dirname, '../dist/session-continuation');
const observations = [];
let w, server, base, browser, providerRequests = 0;

before(async () => {
  assert.ok(chromium, 'Playwright is required for B14 browser certification');
  for (const [key, value] of Object.entries(env)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== issuer) return realFetch(input, init);
    providerRequests++;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.pathname === '/auth/v1/signup') {
      const user = users.get(body.email);
      if (!user || body.password !== password) return Response.json({ code: 'weak_password' }, { status: 400 });
      const code = 'synthetic-pkce-' + randomUUID();
      user.callback = new URL(url.searchParams.get('redirect_to'));
      user.callback.searchParams.set('code', code);
      pendingCodes.set(code, { user, challenge: body.code_challenge });
      return Response.json({ user: { id: user.subject }, session: null });
    }
    if (url.pathname === '/auth/v1/token') {
      let user;
      if (url.searchParams.get('grant_type') === 'password') {
        user = users.get(body.email);
        if (body.password !== password) user = undefined;
      } else if (url.searchParams.get('grant_type') === 'pkce') {
        const pending = pendingCodes.get(body.auth_code);
        if (pending && createHash('sha256').update(body.code_verifier).digest('base64url') === pending.challenge) {
          user = pending.user; pendingCodes.delete(body.auth_code);
        }
      }
      if (!user) return Response.json({ code: 'invalid_credentials' }, { status: 400 });
      return Response.json({ access_token: accessPrefix + user.subject, refresh_token: refresh,
        user: { id: user.subject, user_metadata: { role: 'platform_admin' } } });
    }
    if (url.pathname === '/auth/v1/user') {
      const authorization = new Headers(init?.headers).get('authorization');
      const user = [...users.values()].find(value => authorization === 'Bearer ' + accessPrefix + value.subject);
      if (!user) return Response.json({}, { status: 401 });
      return Response.json({ id: user.subject, email: user.email, email_confirmed_at: new Date().toISOString() });
    }
    throw new Error('Unexpected synthetic continuation-provider request');
  };
  w = await world();
  server = createApp(w.db, w.blobs).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  mkdirSync(evidence, { recursive: true });
});

beforeEach(async () => { await w.db.admin.query('delete from rate_limits'); });
after(async () => {
  mkdirSync(evidence, { recursive: true });
  const filtered = process.execArgv.some(value => value.startsWith('--test-name-pattern'));
  writeFileSync(join(evidence, filtered ? 'browser-matrix-filtered.json' : 'browser-matrix.json'), JSON.stringify({ localOnly: true, hostedAuthenticated: false,
    providerBoundary: 'synthetic server HTTP only', providerRequests, observations }, null, 2));
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await w?.db.close(); globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
});

async function account(label) {
  const user = { email: label + '@continuation-browser.example', subject: randomUUID() };
  users.set(user.email, user);
  await w.db.admin.query(`insert into platform_access_approvals(provider, email_norm, display_name, expires_at)
    values ($1, $2, 'Continuation Browser Operator', now() + interval '7 days')`, ['supabase:' + issuer, user.email]);
  return user;
}
async function context(viewport = { width: 1360, height: 1000 }) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await context.newPage(), errors = [], remote = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (new URL(request.url()).origin === issuer) remote.push(request.url()); });
  return { context, page, errors, remote };
}
async function privateState(page) {
  const storage = await page.evaluate(() => ({ cookies: document.cookie, local: JSON.stringify(localStorage), session: JSON.stringify(sessionStorage) }));
  const cookies = await page.context().cookies(), html = await page.content();
  for (const secret of [password, accessPrefix, refresh]) {
    assert.equal(html.includes(secret) || page.url().includes(secret), false, 'provider secrets never enter HTML or URLs');
    assert.equal(Object.values(storage).some(value => value.includes(secret)), false, 'provider secrets never enter script-visible browser state');
    assert.equal(cookies.some(cookie => cookie.value.includes(secret)), false, 'only Fido state reaches cookies');
  }
  for (const cookie of cookies.filter(c => c.name.startsWith('fido_'))) {
    assert.equal(cookie.httpOnly, true); assert.equal(cookie.sameSite, 'Lax');
  }
}
const at = (page, path) => page.waitForURL(url => url.pathname === path);
async function signIn(page, user, value = password) {
  const form = page.locator('form[action^="/app/auth/supabase/sign-in"]');
  await form.locator('[name=email]').fill(user.email);
  await form.locator('[name=password]').fill(value);
  const [response] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/app/auth/supabase/sign-in'),
    page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
    form.getByRole('button', { name: 'Sign in to your account', exact: true }).click(),
  ]);
  return response;
}
async function finishMfa(page, recoveryCode) {
  await at(page, '/app/mfa');
  const enrollment = await page.getByRole('heading', { name: 'Set up multi-factor authentication', exact: true }).count();
  let codes = [];
  if (enrollment) {
    const secret = (await page.locator('code.secret').textContent()).replace(/\s+/g, '');
    await page.locator('input[name=code]').fill(totp(secret, stepAt()));
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.getByRole('button', { name: 'Verify and continue', exact: true }).click()]);
    await page.getByRole('heading', { name: 'Save your recovery codes', exact: true }).waitFor();
    codes = await page.locator('.codes code').allTextContents(); assert.equal(codes.length, 10);
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.getByRole('link', { name: 'Continue to Fido', exact: true }).click()]);
  } else {
    assert.ok(recoveryCode, 'test supplies a single-use recovery code for an active MFA factor');
    await page.locator('input[name=code]').fill(recoveryCode);
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.getByRole('button', { name: 'Verify', exact: true }).click()]);
  }
  return codes;
}
async function deepLink(page, destination) {
  await page.goto(base + destination);
  assert.equal(new URL(page.url()).pathname, '/app/sign-in');
  const id = new URL(page.url()).searchParams.get('continue'); assert.ok(id, 'protected path creates opaque continuation');
  assert.equal(new URL(page.url()).searchParams.has('next'), false, 'raw target does not travel through auth');
  const cookie = (await page.context().cookies()).find(c => c.name === 'fido_continue_' + id);
  assert.ok(cookie); assert.equal(cookie.path, '/app'); assert.equal(cookie.httpOnly, true); assert.equal(cookie.sameSite, 'Lax');
  return id;
}
function currentPath(page) { const url = new URL(page.url()); return url.pathname + url.search; }

test('landing and demo sign-in keep the canonical brand and safe default on desktop and phone', async () => {
  for (const [entry, viewport, label] of [['/', { width: 1360, height: 1000 }, 'landing'], ['/request-demo', { width: 390, height: 844 }, 'demo']]) {
    const { context: ctx, page, errors, remote } = await context(viewport), user = await account('public-' + label);
    await page.goto(base + entry); await page.getByRole('link', { name: 'Log In', exact: true }).first().click();
    await at(page, '/app/sign-in');
    assert.equal(new URL(page.url()).searchParams.has('continue'), false);
    await page.getByRole('heading', { name: 'Sign in to Fido', exact: true }).waitFor();
    assert.ok(await page.locator('a.brand[href="/"] img[src="/assets/fido-mark.png"]').count());
    assert.equal(await page.getByLabel('Email', { exact: true }).getAttribute('autocomplete'), 'username');
    assert.equal(await page.getByLabel('Password', { exact: true }).getAttribute('autocomplete'), 'current-password');
    await page.getByLabel('Email', { exact: true }).focus(); assert.equal(await page.getByLabel('Email', { exact: true }).evaluate(el => document.activeElement === el), true);
    await page.keyboard.press('Tab'); assert.equal(await page.getByLabel('Password', { exact: true }).evaluate(el => document.activeElement === el), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(evidence, `signin-${viewport.width}.png`), fullPage: true });
    assert.equal((await signIn(page, user)).status(), 303); await finishMfa(page);
    assert.equal(currentPath(page), '/app/platform/waitlist'); await privateState(page);
    assert.deepEqual(errors, []); assert.deepEqual(remote, []); await ctx.close();
    observations.push({ path: 'public-' + label, passed: true, destination: '/app/platform/waitlist', viewport: viewport.width });
  }
});

test('protected destination survives wrong-password retry and MFA enrollment, then consumes once', async () => {
  const { context: ctx, page, errors, remote } = await context(), user = await account('deep-enrollment');
  const destination = '/app/platform/waitlist?status=verified', id = await deepLink(page, destination);
  const rejected = await signIn(page, user, 'synthetic-wrong-password'); assert.equal(rejected.status(), 401);
  await page.getByRole('alert').waitFor();
  assert.equal(await page.locator('form[action^="/app/auth/supabase/sign-in"] input[name=continue]').inputValue(), id);
  assert.equal(await page.getByRole('alert').evaluate(el => document.activeElement === el), true, 'retry moves focus to its accessible error');
  const errorContrast = await page.getByRole('alert').evaluate(el => {
    const style = getComputedStyle(el), rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
    const luminance = color => rgb(color).map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const a = luminance(style.color), b = luminance(style.backgroundColor);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  assert.ok(errorContrast >= 4.5, 'authentication error has WCAG AA text contrast');
  assert.equal((await ctx.cookies()).some(c => c.name === 'fido_session'), false);
  await page.screenshot({ path: join(evidence, 'signin-retry-1360.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(evidence, 'signin-retry-390.png'), fullPage: true });
  assert.equal((await signIn(page, user)).status(), 303); assert.equal(new URL(page.url()).searchParams.get('continue'), id);
  const pendingSession = (await ctx.cookies()).find(cookie => cookie.name === 'fido_session'); assert.ok(pendingSession);
  await finishMfa(page); assert.equal(currentPath(page), destination);
  assert.notEqual((await ctx.cookies()).find(cookie => cookie.name === 'fido_session')?.value, pendingSession.value);
  assert.equal(await S.loadSession(w.db, pendingSession.value), null, 'MFA revokes the original unverified session');
  await privateState(page); assert.deepEqual(errors, []); assert.deepEqual(remote, []);
  const replay = await ctx.request.get(base + '/app/continue?continue=' + id, { maxRedirects: 0 });
  assert.ok([303, 400, 409].includes(replay.status()));
  assert.notEqual(replay.headers().location, destination, 'consumed target cannot be replayed');
  observations.push({ path: 'deep-link-password-retry-enrollment', passed: true, destination, replayStatus: replay.status(), errorContrast: Number(errorContrast.toFixed(2)) });
  await ctx.close();
});

test('first-time signup callback carries browser-bound continuation through enrollment', async () => {
  const { context: ctx, page } = await context(), user = await account('signup-confirmation');
  const destination = '/app/platform/tenants', id = await deepLink(page, destination);
  await page.getByRole('link', { name: 'First time here? Set up your invited account', exact: true }).click();
  await at(page, '/app/auth/supabase/sign-up'); assert.equal(new URL(page.url()).searchParams.get('continue'), id);
  const form = page.locator('form[action^="/app/auth/supabase/sign-up"]');
  await form.locator('[name=email]').fill(user.email); await form.locator('[name=password]').fill(password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), form.getByRole('button', { name: 'Create account and confirm email', exact: true }).click()]);
  await page.getByRole('heading', { name: 'Check your email', exact: true }).waitFor(); assert.ok(user.callback);
  assert.equal((await ctx.cookies()).some(c => c.name === 'fido_session'), false);
  const foreign = await browser.newContext();
  const foreignResponse = await foreign.request.get(user.callback.toString(), { maxRedirects: 0 });
  assert.equal(foreignResponse.status(), 400); await foreign.close();
  await page.goto(user.callback.toString()); await at(page, '/app/mfa');
  assert.equal((await ctx.cookies()).some(cookie => cookie.name.startsWith('fido_supabase_flow')), false, 'callback clears its browser PKCE cookie');
  assert.equal(new URL(page.url()).searchParams.get('continue'), id);
  await finishMfa(page); assert.equal(currentPath(page), destination); await privateState(page);
  const replay = await ctx.request.get(user.callback.toString(), { maxRedirects: 0 }); assert.equal(replay.status(), 400);
  observations.push({ path: 'signup-confirmation-enrollment', passed: true, destination, foreignBrowserStatus: 400, callbackReplayStatus: 400 });
  await ctx.close();
});

test('signup cancellation clears Path-scoped callback state and permits safe retry; default callback clears per-state material', async () => {
  const { context: ctx, page } = await context(), user = await account('signup-cancel');
  const destination = '/app/platform/tenants', oldId = await deepLink(page, destination);
  await page.getByRole('link', { name: 'First time here? Set up your invited account', exact: true }).click();
  let form = page.locator('form[action^="/app/auth/supabase/sign-up"]');
  await form.locator('[name=email]').fill(user.email); await form.locator('[name=password]').fill(password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), form.getByRole('button', { name: 'Create account and confirm email', exact: true }).click()]);
  await page.getByRole('heading', { name: 'Check your email', exact: true }).waitFor();
  assert.equal((await ctx.cookies()).filter(cookie => cookie.name.startsWith('fido_supabase_flow_')).length, 1);
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.getByRole('button', { name: 'Cancel sign-in', exact: true }).click()]);
  await at(page, '/app/sign-in');
  assert.equal((await ctx.cookies()).some(cookie => cookie.name.startsWith('fido_supabase_flow')), false, 'actual browser sends and clears pending callback cookie on cancel');
  assert.equal((await ctx.cookies()).some(cookie => cookie.name === 'fido_continue_' + oldId), false);
  const rejected = await ctx.request.get(user.callback.toString(), { maxRedirects: 0 }); assert.equal(rejected.status(), 400);
  const newId = await deepLink(page, destination); assert.notEqual(newId, oldId);
  await signIn(page, user); await finishMfa(page); assert.equal(currentPath(page), destination);
  await ctx.close();

  const { context: legacyContext, page: legacyPage } = await context(), legacyUser = await account('signup-default');
  await legacyPage.goto(base + '/app/auth/supabase/sign-up');
  form = legacyPage.locator('form[action^="/app/auth/supabase/sign-up"]');
  await form.locator('[name=email]').fill(legacyUser.email); await form.locator('[name=password]').fill(password);
  await Promise.all([legacyPage.waitForNavigation({ waitUntil: 'domcontentloaded' }), form.getByRole('button', { name: 'Create account and confirm email', exact: true }).click()]);
  await legacyPage.getByRole('heading', { name: 'Check your email', exact: true }).waitFor();
  assert.equal((await legacyContext.cookies()).filter(cookie => cookie.name.startsWith('fido_supabase_flow_')).length, 1);
  await legacyPage.goto(legacyUser.callback.toString()); await at(legacyPage, '/app/mfa');
  assert.equal((await legacyContext.cookies()).some(cookie => cookie.name.startsWith('fido_supabase_flow')), false, 'default callback clears its per-state cookie');
  await finishMfa(legacyPage); assert.equal(currentPath(legacyPage), '/app/platform/waitlist');
  observations.push({ path: 'signup-cancel-safe-retry-and-default-callback', passed: true, callbackCookiesCleared: true, cancelledCallbackStatus: 400 });
  await privateState(legacyPage); await legacyContext.close();
});

test('recovery challenge, expired session and explicit logout retain only the newly requested destination', async () => {
  const { context: ctx, page } = await context(), user = await account('session-recovery');
  await deepLink(page, '/app/platform/tenants'); await signIn(page, user); const codes = await finishMfa(page);
  const initial = (await ctx.cookies()).find(c => c.name === 'fido_session'); assert.ok(initial);
  await w.db.admin.query(`update auth_sessions set expires_at = now() - interval '1 second' where id = $1`, [initial.value.split('.')[0]]);
  const destination = '/app/platform/waitlist?status=registered'; await deepLink(page, destination);
  await signIn(page, user); await finishMfa(page, codes[0]); assert.equal(currentPath(page), destination);
  const renewed = (await ctx.cookies()).find(c => c.name === 'fido_session'); assert.notEqual(renewed.value, initial.value);
  assert.equal(await S.loadSession(w.db, initial.value), null);
  await page.goto(base + '/app/platform/personas');
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.getByRole('button', { name: 'Sign out of platform and all demo personas', exact: true }).click()]);
  await at(page, '/app/sign-in');
  assert.equal((await ctx.cookies()).some(c => c.name.startsWith('fido_continue_')), false, 'logout drops pending continuation cookies');
  await signIn(page, user); await finishMfa(page, codes[1]); assert.equal(currentPath(page), '/app/platform/waitlist');
  await privateState(page); observations.push({ path: 'expired-session-recovery-logout', passed: true, rotatedSession: true, freshDefaultAfterLogout: true });
  await ctx.close();
});

test('two tabs keep separate destinations instead of overwriting the first pending return', async () => {
  const { context: ctx, page: first } = await context(), second = await ctx.newPage(), user = await account('two-tabs');
  const a = '/app/platform/waitlist?status=registered', b = '/app/platform/tenants';
  const aId = await deepLink(first, a), bId = await deepLink(second, b); assert.notEqual(aId, bId);
  await signIn(first, user); const codes = await finishMfa(first); assert.equal(currentPath(first), a);
  await signIn(second, user); await finishMfa(second, codes[0]); assert.equal(currentPath(second), b);
  assert.equal(currentPath(first), a); await privateState(first); await privateState(second);
  observations.push({ path: 'two-tabs', passed: true, destinations: [a, b], opaqueFlowsDistinct: true });
  await ctx.close();
});

test('two signup tabs retain independent PKCE cookies and the correct destination after each confirmation', async () => {
  const { context: ctx, page: first } = await context(), second = await ctx.newPage(), user = await account('two-signup-tabs');
  const destinations = ['/app/platform/waitlist?status=verified', '/app/platform/tenants'], callbacks = [];
  for (const [index, page] of [first, second].entries()) {
    await deepLink(page, destinations[index]);
    await page.getByRole('link', { name: 'First time here? Set up your invited account', exact: true }).click();
    const form = page.locator('form[action^="/app/auth/supabase/sign-up"]');
    await form.locator('[name=email]').fill(user.email); await form.locator('[name=password]').fill(password);
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), form.getByRole('button', { name: 'Create account and confirm email', exact: true }).click()]);
    await page.getByRole('heading', { name: 'Check your email', exact: true }).waitFor();
    callbacks.push(user.callback.toString());
  }
  assert.notEqual(callbacks[0], callbacks[1]);
  assert.equal((await ctx.cookies()).filter(cookie => cookie.name.startsWith('fido_supabase_flow_')).length, 2);
  await first.goto(callbacks[0]); const codes = await finishMfa(first); assert.equal(currentPath(first), destinations[0]);
  assert.equal((await ctx.cookies()).filter(cookie => cookie.name.startsWith('fido_supabase_flow_')).length, 1, 'first callback preserves the other tab state');
  await second.goto(callbacks[1]); await finishMfa(second, codes[0]); assert.equal(currentPath(second), destinations[1]);
  assert.equal((await ctx.cookies()).some(cookie => cookie.name.startsWith('fido_supabase_flow')), false);
  assert.equal(currentPath(first), destinations[0]); await privateState(second);
  observations.push({ path: 'two-signup-tabs', passed: true, destinations, distinctPkceFlows: true });
  await ctx.close();
});

test('revocation during authentication prevents the pending destination from restoring platform permission', async () => {
  const { context: ctx, page } = await context(), user = await account('revoked-during-mfa');
  await deepLink(page, '/app/platform/tenants'); await signIn(page, user);
  const secret = (await page.locator('code.secret').textContent()).replace(/\s+/g, '');
  await w.db.admin.query(`update platform_access_approvals set revoked_at = now() where email_norm = $1`, [user.email]);
  await page.locator('input[name=code]').fill(totp(secret, stepAt()));
  const response = await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.getByRole('button', { name: 'Verify and continue', exact: true }).click()]);
  assert.notEqual(new URL(page.url()).pathname, '/app/platform/tenants');
  assert.ok([200, 400, 403].includes(response[0]?.status()));
  assert.equal(await page.getByRole('heading', { name: 'Tenants', exact: true }).count(), 0);
  assert.equal(await page.getByRole('heading', { name: 'Save your recovery codes', exact: true }).count(), 0);
  await privateState(page); observations.push({ path: 'revocation-during-authentication', passed: true, unauthorizedDestinationOpened: false });
  await ctx.close();
});

test('external and loop destinations fall back safely without carrying privileged URL parameters', async () => {
  const { context: ctx, page } = await context(), user = await account('redirect-rejection');
  for (const next of ['https://attacker.example/steal', '//attacker.example/steal', '/%2f%2fattacker.example', '/app/mfa', '/app/sign-in']) {
    await page.goto(base + '/app/sign-in?' + new URLSearchParams({ next, access_token: 'must-not-forward', role: 'platform_admin' }));
    assert.equal(new URL(page.url()).origin, base);
    assert.equal(await page.locator('input[name=next]').count(), 0);
    assert.equal(await page.locator('input[name=role]').count(), 0);
    assert.equal(await page.locator('input[name=access_token]').count(), 0);
    const fields = await page.locator('form input[type=hidden]').evaluateAll(els => els.map(el => el.value));
    assert.equal(fields.some(value => value.includes('attacker.example') || value.includes('must-not-forward')), false);
  }
  await signIn(page, user); await finishMfa(page); assert.equal(currentPath(page), '/app/platform/waitlist');
  await privateState(page); observations.push({ path: 'redirect-rejection', passed: true, rejectedDestinations: 5 });
  await ctx.close();
});
