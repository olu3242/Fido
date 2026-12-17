// Chromium uses real app routes and Path-scoped cookies. Only provider HTTP is synthetic.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/http/server.ts';
import { stepAt, totp } from '../src/auth/totp.ts';
import * as S from '../src/auth/session.ts';
import { hashToken } from '../src/core/secrets.ts';
import { world } from './helpers.ts';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* asserted in setup */ }
const issuer = 'https://browser-integration.supabase.example';
const email = 'operator@browser-access.example', subject = randomUUID();
const password = 'Synthetic-browser-password-only!';
const access = 'synthetic-browser-provider-access', refresh = 'synthetic-browser-provider-refresh';
const env = { FIDO_ENV: 'test', FIDO_DEMO_SIGNIN: 'off', FIDO_DATA_CLASS: 'synthetic', FIDO_SUPABASE_URL: issuer,
  FIDO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_browser_integration_fixture_123456', FIDO_APP_ORIGIN: undefined,
  FIDO_PUBLIC_URL: undefined, VERCEL: undefined, VERCEL_ENV: undefined };
const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
const realFetch = globalThis.fetch;
const evidence = join(import.meta.dirname, '../dist/admin-access-browser');
let w, server, base, browser;
let tokenRequests = 0, authoritativeRequests = 0;
before(async () => {
  assert.ok(chromium, 'Playwright is required for personal account browser acceptance');
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== issuer) return realFetch(input, init);
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      tokenRequests++;
      const body = JSON.parse(String(init?.body));
      if (body.email !== email || body.password !== password) return Response.json({ code: 'invalid_credentials' }, { status: 400 });
      return Response.json({ access_token: access, refresh_token: refresh, user: { id: subject, user_metadata: { role: 'platform_admin' } } });
    }
    if (url.pathname === '/auth/v1/user') {
      authoritativeRequests++;
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + access);
      return Response.json({ id: subject, email, email_confirmed_at: new Date().toISOString(), user_metadata: { name: 'Untrusted Name' } });
    }
    throw new Error('Unexpected synthetic browser provider request');
  };
  w = await world();
  await w.db.admin.query(`insert into platform_access_approvals(provider, email_norm, display_name, expires_at)
    values ($1, $2, 'Browser Platform Operator', now() + interval '7 days')`, ['supabase:' + issuer, email]);
  server = createApp(w.db, w.blobs).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  mkdirSync(evidence, { recursive: true });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await w?.db.close(); globalThis.fetch = realFetch;
  for (const [k, v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});
async function submitSignIn(page) {
  const form = page.locator('form[action="/app/auth/supabase/sign-in"]');
  await form.locator('[name=email]').fill(email); await form.locator('[name=password]').fill(password);
  await Promise.all([page.waitForURL('**/app/mfa'), form.getByRole('button', { name: 'Sign in to your account' }).click()]);
}
async function assertNoProviderSecrets(page) {
  const content = await page.content(), url = page.url();
  const state = await page.evaluate(() => ({ cookie: document.cookie, local: JSON.stringify(localStorage), session: JSON.stringify(sessionStorage) }));
  const cookies = await page.context().cookies();
  for (const secret of [password, access, refresh]) {
    assert.equal(content.includes(secret), false, 'provider credentials/tokens stay out of page HTML');
    assert.equal(url.includes(secret), false, 'provider credentials/tokens stay out of URLs');
    assert.equal(Object.values(state).some(value => value.includes(secret)), false, 'provider credentials/tokens stay out of browser storage');
    assert.equal(cookies.some(cookie => cookie.value.includes(secret)), false, 'browser cookies carry Fido sessions only');
  }
  for (const cookie of cookies.filter(c => ['fido_session', 'fido_lab_controller', 'fido_portal'].includes(c.name))) assert.equal(cookie.httpOnly, true);
}

test('personal browser sign-in, MFA, all eight persona workspaces and portal return preserve scoped cookies', async () => {
  const context = await browser.newContext({ viewport: { width: 1360, height: 1000 }, reducedMotion: 'reduce' });
  const page = await context.newPage(), errors = [], providerBrowserRequests = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (new URL(r.url()).origin === issuer) providerBrowserRequests.push(r.url()); });
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error('CSP violation: ' + e.violatedDirective)));
  page.on('console', m => { if (m.type() === 'error' && /CSP violation/.test(m.text())) errors.push(m.text()); });
  await page.goto(base + '/request-demo');
  await page.getByRole('tab', { name: 'Finance & Admin', exact: true }).click();
  await page.locator('#persona-finance .workspace-link').click();
  assert.equal(new URL(page.url()).pathname, '/app/sign-in');
  assert.equal(new URL(page.url()).searchParams.get('persona'), 'finance');
  assert.equal(await page.locator('.personas').count(), 0, 'public seeded directory is disabled');
  assert.equal((await page.content()).includes(email), false, 'private platform account is not advertised publicly');
  assert.equal((await context.cookies()).some(c => c.name === 'fido_session'), false);
  await submitSignIn(page);
  await page.getByRole('heading', { name: 'Set up multi-factor authentication', exact: true }).waitFor();
  const secret = (await page.locator('code.secret').textContent()).replace(/\s+/g, '');
  await page.locator('input[name=code]').fill(totp(secret, stepAt()));
  await page.getByRole('button', { name: 'Verify and continue', exact: true }).click();
  await page.getByRole('heading', { name: 'Save your recovery codes', exact: true }).waitFor();
  const recovery = await page.locator('.codes code').allTextContents();
  assert.equal(recovery.length, 10);
  await page.getByRole('link', { name: 'Continue to Fido', exact: true }).click();
  await page.getByRole('heading', { name: 'Switch demo persona', exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('persona'), 'finance');
  assert.equal(await page.locator('section[aria-labelledby=persona-roles] .persona-card').count(), 8);
  const controller = (await context.cookies()).find(c => c.name === 'fido_lab_controller'); assert.ok(controller);
  assert.equal(controller.path, '/'); assert.equal(controller.httpOnly, true);
  const [personal] = await w.db.admin.query('select person_id from auth_sessions where id = $1', [controller.value.split('.')[0]]);
  assert.equal((await w.db.admin.query('select display_name from persons where id = $1', [personal.person_id]))[0].display_name, 'Browser Platform Operator');
  assert.equal(Number((await w.db.admin.query('select count(*) n from persona_lab_sessions where controller_session_id = $1', [controller.value.split('.')[0]]))[0].n), 0, 'GET intent does not auto-switch');
  await assertNoProviderSecrets(page);
  await page.screenshot({ path: join(evidence, 'platform-personas-1360.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth <= 1), 'lab has no phone overflow');
  await page.screenshot({ path: join(evidence, 'platform-personas-390.png'), fullPage: true });
  await page.setViewportSize({ width: 1360, height: 1000 });
  const visited = [];
  for (const [role, label] of [['owner', 'Owner'], ['manager', 'Manager'], ['lawyer', 'Lawyer'], ['paralegal', 'Paralegal'], ['intake', 'Intake'], ['finance', 'Finance']]) {
    await page.getByRole('button', { name: 'Open ' + label, exact: true }).click();
    await page.waitForURL('**/app/w/' + role);
    const banner = page.getByRole('complementary', { name: 'Synthetic persona session', exact: true });
    assert.match(await banner.textContent(), new RegExp('Demo persona: ' + label));
    assert.equal(await page.locator('body').getAttribute('data-ws'), role);
    assert.equal((await context.cookies()).find(c => c.name === 'fido_lab_controller').value, controller.value);
    assert.ok((await context.cookies()).find(c => c.name === 'fido_session').path === '/app');
    await assertNoProviderSecrets(page);
    if (role === 'finance') await page.screenshot({ path: join(evidence, 'platform-finance-1360.png'), fullPage: true });
    visited.push(role);
    await banner.getByRole('link', { name: 'Switch persona or return to platform administration', exact: true }).click();
    await page.getByRole('heading', { name: 'Switch demo persona', exact: true }).waitFor();
  }
  const client = page.locator('.persona-card').filter({ has: page.getByRole('button', { name: 'Open Client', exact: true }) });
  await client.getByRole('checkbox').check(); await client.getByRole('button', { name: 'Open Client', exact: true }).click();
  await page.waitForURL('**/portal');
  assert.match(await page.getByRole('complementary', { name: 'Synthetic persona session', exact: true }).textContent(), /Demo persona: Client/);
  const portalCookie = (await context.cookies()).find(c => c.name === 'fido_portal'); assert.ok(portalCookie); assert.equal(portalCookie.path, '/portal');
  assert.equal((await context.cookies()).some(c => c.name === 'fido_session'), false);
  await assertNoProviderSecrets(page);
  await page.screenshot({ path: join(evidence, 'platform-client-1360.png'), fullPage: true });
  await page.getByRole('link', { name: 'Switch persona or return to platform administration', exact: true }).click();
  await page.getByRole('heading', { name: 'Switch demo persona', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Return to my platform account', exact: true }).click();
  await page.getByRole('heading', { name: 'Switch demo persona', exact: true }).waitFor();
  assert.equal((await context.cookies()).find(c => c.name === 'fido_session').value, controller.value);
  assert.equal((await context.cookies()).some(c => c.name === 'fido_portal'), false);
  assert.equal((await S.loadSession(w.db, controller.value)).person_id, personal.person_id);
  visited.push('client', 'platform');
  await page.getByRole('button', { name: 'Sign out of platform and all demo personas', exact: true }).click();
  await page.waitForURL('**/app/sign-in');
  assert.equal(await S.loadSession(w.db, controller.value), null);
  assert.equal((await context.cookies()).some(c => ['fido_session', 'fido_portal', 'fido_lab_controller'].includes(c.name)), false);
  await submitSignIn(page);
  await page.getByRole('heading', { name: 'Verify it is you', exact: true }).waitFor();
  await page.locator('input[name=code]').fill(recovery[0]);
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await page.waitForURL('**/app/platform/waitlist');
  await page.goto(base + '/app/platform/personas');
  const clientAgain = page.locator('.persona-card').filter({ has: page.getByRole('button', { name: 'Open Client', exact: true }) });
  await clientAgain.getByRole('checkbox').check(); await clientAgain.getByRole('button', { name: 'Open Client', exact: true }).click();
  await page.waitForURL('**/portal');
  const activeController = (await context.cookies()).find(c => c.name === 'fido_lab_controller').value;
  const activePortal = (await context.cookies()).find(c => c.name === 'fido_portal').value;
  await page.locator('form[action="/portal/sign-out"]').getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.waitForURL('**/app/sign-in');
  assert.equal(await S.loadSession(w.db, activeController), null);
  assert.equal((await w.db.admin.query('select revoked_at from portal_sessions where token_hash = $1', [hashToken(activePortal)]))[0].revoked_at !== null, true);
  assert.equal((await context.cookies()).some(c => ['fido_session', 'fido_portal', 'fido_lab_controller'].includes(c.name)), false);
  assert.deepEqual(providerBrowserRequests, []); assert.deepEqual(errors, []);
  assert.equal(tokenRequests, 2); assert.equal(authoritativeRequests, 2);
  writeFileSync(join(evidence, 'admin-access-browser.json'), JSON.stringify({ localOnly: true, visited, cookiePaths: { controller: '/', staff: '/app', client: '/portal' }, providerVerifiedOnServer: true, tokenRequests, authoritativeRequests, errors }, null, 2));
  await context.close();
});
