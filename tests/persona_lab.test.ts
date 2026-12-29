// Persona switching preserves the real controller while existing tenant/matter RLS runs
// as a fixed fictional person. Tests use a trusted owner-created OIDC/MFA fixture;
// actual provider verification is tested separately by the authentication integration.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as S from '../src/auth/session.ts';
import * as L from '../src/auth/persona_lab.ts';
import * as G from '../src/auth/lab_guard.ts';
import * as P from '../src/portal/portal.ts';
import { personaLabBanner, personaLabPage } from '../src/http/views_persona_lab.ts';
import { layout } from '../src/http/views.ts';
import { createApp } from '../src/http/server.ts';
import { hashToken } from '../src/core/secrets.ts';
import { bindPlatformIdentity } from '../src/auth/platform_access.ts';
import { firm, matter, person, world, type World } from './helpers.ts';

let w: World;
before(async () => { w = await world(); });
after(async () => { await w?.db.close(); });
const rows = (sql: string, p: unknown[] = []) => w.db.admin.query(sql, p);
const sid = (cookie: string) => cookie.split('.')[0];
const forbidden = (e: any) => e?.status === 403;
const controller = () => S.createSession(w.db, { personId: person('morgan'), firmId: null, method: 'oidc', mfa: true });

async function withEnv(values: Record<string, string | undefined>, fn: () => Promise<void>) {
  const prev = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]]));
  for (const [k, v] of Object.entries(values)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { await fn(); } finally {
    for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

test('lab requires an authenticated platform controller with current MFA; public personas never authorize it', async () => {
  const good = await controller();
  assert.equal((await G.loadController(w.db, good))?.personId, person('morgan'));
  for (const [method, mfa] of [['demo', true], ['mock_idp', true], ['oidc', false]] as const) {
    const cookie = await S.createSession(w.db, { personId: person('morgan'), firmId: null, method, mfa });
    await assert.rejects(L.startPersona(w.db, cookie, 'owner'), forbidden);
  }
  const staff = await S.createSession(w.db, { personId: person('dana'), firmId: firm('juniper'), method: 'oidc', mfa: true });
  await assert.rejects(L.startPersona(w.db, staff, 'owner'), forbidden);
  for (const cookie of [undefined, 'invalid', good + '.', good + '..', good + '.extra', good.slice(0, -1) + (good.endsWith('a') ? 'b' : 'a')]) {
    assert.equal(await G.loadController(w.db, cookie), null);
  }
  await assert.rejects(L.startPersona(w.db, good, person('dana')), forbidden, 'posted person IDs do not select arbitrary targets');
  await rows(`update auth_sessions set expires_at = now() - interval '1 second' where id = $1`, [sid(good)]);
  await assert.rejects(L.startPersona(w.db, good, 'owner'), forbidden);
});

test('all eight roles and fixed alternate people retain tenant and role scope, expiry and controller provenance', async () => {
  assert.deepEqual(L.PERSONAS.filter(p => !p.extra).map(p => p.role).sort(), ['client', 'finance', 'intake', 'lawyer', 'manager', 'owner', 'paralegal', 'platform']);
  const c = await controller();
  await rows(`update auth_sessions set expires_at = now() + interval '25 minutes' where id = $1`, [sid(c)]);
  let previous: string | undefined;
  for (const p of L.PERSONAS.filter(p => p.kind === 'staff')) {
    const child = await L.startPersona(w.db, c, p.key);
    assert.equal(child.kind, 'staff');
    assert.equal(child.destination, '/app/w/' + p.role);
    assert.equal(await G.validAppChild(w.db, sid(child.sessionValue)), true);
    if (previous) assert.equal(await G.validAppChild(w.db, sid(previous)), false, 'switching retires the previous child');
    const loaded = await S.loadSession(w.db, child.sessionValue);
    assert.ok(loaded);
    assert.equal(loaded.person_id, person(p.person!));
    assert.equal(loaded.firm_id, firm(p.firm!));
    assert.equal(loaded.method, 'demo');
    const [mapping] = await rows(`select l.*, a.expires_at <= c.expires_at bounded,
      a.expires_at <= now() + interval '1 hour' short_lived from persona_lab_sessions l
      join auth_sessions a on a.id = l.staff_session_id join auth_sessions c on c.id = l.controller_session_id
      where l.staff_session_id = $1`, [loaded.id]);
    assert.equal(mapping.controller_session_id, sid(c));
    assert.equal(mapping.target_role, p.role);
    assert.equal(mapping.bounded, true);
    assert.equal(mapping.short_lived, true);
    assert.equal(await L.currentPersona(w.db, c, loaded.id), p.key);
    const visible = await w.db.tx({ firmId: loaded.firm_id, personId: loaded.person_id }, q => q.query(`select distinct firm_id from matters`));
    assert.ok(visible.every(r => r.firm_id === loaded.firm_id), 'existing RLS never admits another firm');
    if (p.key === 'owner') {
      const restricted = await w.db.tx({ firmId: loaded.firm_id, personId: loaded.person_id }, q => q.query(`select id from matters where id = $1`, [matter('m1007')]));
      assert.deepEqual(restricted, [], 'ownership does not open a restricted matter');
    }
    assert.equal(JSON.stringify(mapping).includes(child.sessionValue), false, 'audit metadata contains no bearer credential');
    previous = child.sessionValue;
  }
  const restored = await L.startPersona(w.db, c, 'platform');
  assert.equal(restored.sessionValue, c, 'platform restores the original verified identity');
  assert.equal(restored.controller.personId, person('morgan'));
  assert.equal(await G.validAppChild(w.db, sid(previous!)), false);
  assert.ok((await G.loadController(w.db, c))?.id);
  const history = await rows(`select revoked_at from persona_lab_sessions where controller_session_id = $1`, [sid(c)]);
  assert.equal(history.length, L.PERSONAS.filter(p => p.kind === 'staff').length);
  assert.ok(history.every(r => r.revoked_at), 'switch history is retained after returning');
  assert.deepEqual(await rows(`select firm_id from memberships where person_id = $1`, [person('morgan')]), [], 'switches never grant the controller a firm membership');
  await assert.rejects(w.db.tx({ firmId: null, personId: person('morgan') }, q => q.query(`select id from persona_lab_sessions`)), /permission denied/i, 'controller audit/session metadata is owner-service only');
});

test('controller grant, MFA, expiry and session revocation are rechecked for existing children', async () => {
  const changes = [
    [`update platform_staff set revoked_at = now() where person_id = $1`, [person('morgan')], `update platform_staff set revoked_at = null where person_id = $1`, [person('morgan')]],
    [`update auth_sessions set mfa_verified_at = null where id = $1`, null, `update auth_sessions set mfa_verified_at = now() where id = $1`, null],
    [`update auth_sessions set expires_at = now() - interval '1 second' where id = $1`, null, `update auth_sessions set expires_at = now() + interval '1 hour' where id = $1`, null],
    [`update auth_sessions set revoked_at = now() where id = $1`, null, `update auth_sessions set revoked_at = null where id = $1`, null],
  ] as const;
  for (const [change, params, reset, resetParams] of changes) {
    for (const key of ['lawyer', 'client']) {
      const c = await controller(), child = await L.startPersona(w.db, c, key, { clientAck: true });
      try {
        await rows(change, params ? [...params] : [sid(c)]);
        if (key === 'lawyer') {
          assert.equal(await G.validAppChild(w.db, sid(child.sessionValue)), false);
          assert.equal(await S.loadSession(w.db, child.sessionValue), null, 'staff loader must apply the guard');
        } else {
          assert.equal(await G.validPortalChild(w.db, hashToken(child.sessionValue)), false);
          assert.equal(await P.loadSession(w.db, child.sessionValue), null, 'portal loader must apply the guard');
        }
        await assert.rejects(L.startPersona(w.db, c, 'owner'), forbidden);
      } finally { await rows(reset, resetParams ? [...resetParams] : [sid(c)]); }
      await L.endController(w.db, c);
    }
  }
});

test('Supabase sessions and both child kinds require the currently approved exact provider binding', async () => {
  const unapproved = await S.createSession(w.db, { personId: person('morgan'), firmId: null, method: 'supabase', mfa: true });
  assert.equal(await S.loadSession(w.db, unapproved), null);
  assert.equal(await G.loadController(w.db, unapproved), null);
  const provider = 'supabase:https://persona-lab.supabase.example', email = 'supabase-controller@persona-lab.example';
  const [approval] = await rows(`insert into platform_access_approvals(provider,email_norm,display_name,expires_at)
    values ($1,$2,'Approved synthetic controller',now() + interval '1 day') returning id`, [provider, email]);
  const pid = await bindPlatformIdentity(w.db, { provider, subject: randomUUID(), email, emailVerified: true, name: 'Untrusted name' });
  assert.ok(pid);
  for (const key of ['lawyer', 'client']) {
    const c = await S.createSession(w.db, { personId: pid, firmId: null, method: 'supabase', mfa: true });
    const child = await L.startPersona(w.db, c, key, { clientAck: true });
    assert.ok(await S.loadSession(w.db, c));
    try {
      await rows(`update platform_access_approvals set revoked_at = now() where id = $1`, [approval.id]);
      assert.equal(await S.loadSession(w.db, c), null);
      assert.equal(await G.loadController(w.db, c), null);
      if (key === 'lawyer') {
        assert.equal(await G.validAppChild(w.db, sid(child.sessionValue)), false);
        assert.equal(await S.loadSession(w.db, child.sessionValue), null);
      } else {
        assert.equal(await G.validPortalChild(w.db, hashToken(child.sessionValue)), false);
        assert.equal(await P.loadSession(w.db, child.sessionValue), null);
      }
      await L.endController(w.db, c);
      assert.ok((await rows(`select revoked_at from auth_sessions where id = $1`, [sid(c)]))[0].revoked_at);
    } finally { await rows(`update platform_access_approvals set revoked_at = null where id = $1`, [approval.id]); }
  }
});

test('target role, membership and firm environment changes invalidate a staff child immediately', async () => {
  const c = await controller();
  let child = await L.startPersona(w.db, c, 'lawyer');
  try {
    await rows(`update role_grants set revoked_at = now() where person_id = $1 and firm_id = $2 and role = 'lawyer'`, [person('sam'), firm('juniper')]);
    assert.equal(await G.validAppChild(w.db, sid(child.sessionValue)), false);
    await assert.rejects(L.startPersona(w.db, c, 'lawyer'), forbidden);
  } finally { await rows(`update role_grants set revoked_at = null where person_id = $1 and firm_id = $2 and role = 'lawyer'`, [person('sam'), firm('juniper')]); }
  child = await L.startPersona(w.db, c, 'lawyer');
  try {
    await rows(`update memberships set status = 'deactivated' where person_id = $1 and firm_id = $2`, [person('sam'), firm('juniper')]);
    assert.equal(await G.validAppChild(w.db, sid(child.sessionValue)), false);
    await assert.rejects(L.startPersona(w.db, c, 'lawyer'), forbidden);
  } finally { await rows(`update memberships set status = 'active' where person_id = $1 and firm_id = $2`, [person('sam'), firm('juniper')]); }
  child = await L.startPersona(w.db, c, 'lawyer');
  try {
    await rows(`update firms set environment = 'staging' where id = $1`, [firm('juniper')]);
    assert.equal(await G.validAppChild(w.db, sid(child.sessionValue)), false);
    await assert.rejects(L.startPersona(w.db, c, 'lawyer'), forbidden);
  } finally { await rows(`update firms set environment = 'demo' where id = $1`, [firm('juniper')]); }
  await L.endController(w.db, c);
});

test('production and nonsynthetic hosted deployments close mapped sessions; ordinary sessions remain unchanged', async () => {
  const c = await controller(), child = await L.startPersona(w.db, c, 'owner');
  for (const env of [{ FIDO_ENV: 'production' }, { VERCEL_ENV: 'production' }, { VERCEL: '1', FIDO_DATA_CLASS: 'live' }]) {
    await withEnv(env, async () => {
      assert.equal(await G.loadController(w.db, c), null);
      assert.equal(await G.validAppChild(w.db, sid(child.sessionValue)), false);
      await assert.rejects(L.startPersona(w.db, c, 'lawyer'), forbidden);
      assert.equal(await G.validAppChild(w.db, sid(c)), true, 'unmapped authentication belongs to its existing loader');
      assert.equal(await G.validPortalChild(w.db, 'ordinary-unmapped-portal-session'), true);
    });
  }
  await withEnv({ FIDO_ENV: 'demo', VERCEL_ENV: 'preview', VERCEL: '1', FIDO_DATA_CLASS: 'synthetic' }, async () => {
    assert.equal(await G.validAppChild(w.db, sid(child.sessionValue)), true);
  });
  await L.endController(w.db, c);
});

test('client persona requires acknowledgement and opens only its fixed explicitly granted sample portal', async () => {
  const c = await controller();
  await assert.rejects(L.startPersona(w.db, c, 'client'), forbidden);
  const child = await L.startPersona(w.db, c, 'client', { clientAck: true });
  assert.equal(child.destination, '/portal');
  assert.equal(child.kind, 'client');
  assert.equal(await G.validPortalChild(w.db, hashToken(child.sessionValue)), true);
  const loaded = await P.loadSession(w.db, child.sessionValue);
  assert.ok(loaded);
  assert.equal(loaded.accountId, G.LAB_CLIENT_ID);
  assert.equal(loaded.firmId, firm('juniper'));
  const home = await P.inPortal(w.db, loaded, P.home);
  assert.match(JSON.stringify(home), /M-1004/);
  assert.doesNotMatch(JSON.stringify(home), /M-1005|M-1007|C-2001/);
  const staffMatters = await P.inPortal(w.db, loaded, q => q.query(`select id from matters`));
  assert.deepEqual(staffMatters, [], 'a portal child has no staff person or matter authority');
  const grants = await rows(`select matter_id from portal_grants where account_id = $1 and revoked_at is null`, [G.LAB_CLIENT_ID]);
  assert.deepEqual(grants.map(r => r.matter_id), [matter('m1004')]);
  const consents = await rows(`select text_version from portal_consents where account_id = $1`, [G.LAB_CLIENT_ID]);
  assert.equal(consents.length, 2);
  assert.ok(consents.every(r => r.text_version.includes('not real-client consent')));
  const [mapping] = await rows(`select l.*, s.expires_at <= c.expires_at bounded from persona_lab_sessions l
    join portal_sessions s on s.token_hash = l.portal_token_hash join auth_sessions c on c.id = l.controller_session_id
    where l.portal_token_hash = $1`, [hashToken(child.sessionValue)]);
  assert.equal(mapping.bounded, true);
  assert.equal(mapping.controller_session_id, sid(c));
  assert.equal(mapping.target_person_id, null);
  assert.equal(await L.currentPersona(w.db, c, undefined, hashToken(child.sessionValue)), 'client');
  assert.equal(JSON.stringify(mapping).includes(child.sessionValue), false);
  await rows(`update platform_staff set revoked_at = now() where person_id = $1`, [person('morgan')]);
  try {
    assert.equal(await G.validPortalChild(w.db, hashToken(child.sessionValue)), false);
    assert.equal(await P.loadSession(w.db, child.sessionValue), null, 'portal loader must apply the guard');
  } finally { await rows(`update platform_staff set revoked_at = null where person_id = $1`, [person('morgan')]); }
  await L.endController(w.db, c);
});

test('disabled sample client and revoked grants are never silently restored by a switch', async () => {
  const c = await controller();
  let child = await L.startPersona(w.db, c, 'client', { clientAck: true });
  try {
    await rows(`update portal_accounts set status = 'disabled', disabled_at = now() where id = $1`, [G.LAB_CLIENT_ID]);
    assert.equal(await G.validPortalChild(w.db, hashToken(child.sessionValue)), false);
    await assert.rejects(L.startPersona(w.db, c, 'client', { clientAck: true }), forbidden);
    assert.equal((await rows(`select status from portal_accounts where id = $1`, [G.LAB_CLIENT_ID]))[0].status, 'disabled');
  } finally { await rows(`update portal_accounts set status = 'active', disabled_at = null where id = $1`, [G.LAB_CLIENT_ID]); }
  child = await L.startPersona(w.db, c, 'client', { clientAck: true });
  try {
    await rows(`update portal_grants set revoked_at = now() where account_id = $1`, [G.LAB_CLIENT_ID]);
    assert.equal(await G.validPortalChild(w.db, hashToken(child.sessionValue)), false);
    await assert.rejects(L.startPersona(w.db, c, 'client', { clientAck: true }), forbidden);
    assert.deepEqual(await rows(`select id from portal_grants where account_id = $1 and revoked_at is null`, [G.LAB_CLIENT_ID]), []);
  } finally { await rows(`update portal_grants set revoked_at = null where account_id = $1`, [G.LAB_CLIENT_ID]); }
  await L.endController(w.db, c);
});

test('returning to platform and signing out end staff and portal children while retaining audit rows', async () => {
  const c = await controller(), staff = await L.startPersona(w.db, c, 'owner');
  const client = await L.startPersona(w.db, c, 'client', { clientAck: true });
  assert.equal(await S.loadSession(w.db, staff.sessionValue), null);
  await L.endController(w.db, c);
  assert.equal(await G.loadController(w.db, c), null);
  assert.equal(await G.validAppChild(w.db, sid(staff.sessionValue)), false);
  assert.equal(await G.validPortalChild(w.db, hashToken(client.sessionValue)), false);
  assert.equal(await P.loadSession(w.db, client.sessionValue), null);
  assert.equal(await S.loadSession(w.db, c), null);
  const history = await rows(`select revoked_at, revoked_reason from persona_lab_sessions where controller_session_id = $1`, [sid(c)]);
  assert.equal(history.length, 2);
  assert.ok(history.every(r => r.revoked_at && r.revoked_reason));
});

test('sign-out can revoke a proved controller and all children after its MFA or platform access is withdrawn', async () => {
  const c = await controller(), child = await L.startPersona(w.db, c, 'client', { clientAck: true });
  await rows(`update auth_sessions set mfa_verified_at = null where id = $1`, [sid(c)]);
  assert.equal(await G.loadController(w.db, c), null);
  await withEnv({ FIDO_ENV: 'production' }, () => L.endController(w.db, c));
  const [ended] = await rows(`select revoked_at from auth_sessions where id = $1`, [sid(c)]);
  assert.ok(ended.revoked_at);
  const [mapping] = await rows(`select revoked_at, revoked_reason from persona_lab_sessions where portal_token_hash = $1`, [hashToken(child.sessionValue)]);
  assert.ok(mapping.revoked_at);
  assert.equal(mapping.revoked_reason, 'persona controller signed out');
  assert.equal(await P.loadSession(w.db, child.sessionValue), null);
});

test('lab view labels impersonation and client acknowledgement without placing credentials in page content', async () => {
  const c = await controller(), verified = (await G.loadController(w.db, c))!;
  const page = personaLabPage(verified, 'form-token', 'lawyer', '<script>alert(1)</script>').__html;
  for (const label of ['All eight roles', 'Platform Admin', 'Owner', 'Manager', 'Lawyer', 'Paralegal', 'Intake', 'Finance', 'Client']) assert.ok(page.includes(label), label);
  assert.match(page, /name="client_ack" value="synthetic" required/);
  assert.match(page, /not real-client consent/);
  assert.match(page, /class="card persona-card r-client"/);
  assert.match(page, /&lt;script&gt;/);
  assert.ok(!page.includes(c));
  const banner = personaLabBanner(verified, 'client').__html;
  assert.match(banner, /Demo persona: Client/);
  assert.match(banner, /href="\/app\/platform\/personas"/);
  assert.match(G.controllerCookie(c, true), /Path=\/; HttpOnly; SameSite=Lax; Max-Age=28800; Secure$/);
  assert.equal(G.readControllerCookie(`other=x; ${G.CONTROLLER_COOKIE}=${c}`), c);
  assert.match(G.clearControllerCookie(), /Max-Age=0$/);
  await L.endController(w.db, c);
});

test('persona lab browser: labelled controls, visible keyboard focus, role accents and phone layout', async () => {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch(process.env.FIDO_TEST_CHROMIUM_PATH ? { executablePath: process.env.FIDO_TEST_CHROMIUM_PATH } : {});
  const c = await controller(), verified = (await G.loadController(w.db, c))!;
  try {
    for (const width of [1280, 375]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.route('https://fonts.googleapis.com/**', (route: any) => route.abort());
      await page.route('https://fonts.gstatic.com/**', (route: any) => route.abort());
      await page.setContent(layout({ title: 'Switch demo persona', body: personaLabPage(verified, 'browser-form-token') }), { waitUntil: 'domcontentloaded' });
      await page.addStyleTag({ content: readFileSync(new URL('../app/app.css', import.meta.url), 'utf8') });
      assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1);
      const acknowledgement = page.getByRole('checkbox', { name: /I understand this is a fictional client account/ });
      assert.equal(await acknowledgement.getAttribute('required'), '');
      await acknowledgement.check();
      assert.equal(await acknowledgement.isChecked(), true);
      const metrics = await page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth,
        shortButtons: [...document.querySelectorAll('.persona-card button')].filter(e => e.getBoundingClientRect().height < 44).length,
        accents: [...document.querySelectorAll('.persona-card')].map(e => getComputedStyle(e).borderTopColor),
      }));
      assert.ok(metrics.scroll <= metrics.width + 1, `phone/desktop overflow at ${width}px`);
      assert.equal(metrics.shortButtons, 0);
      assert.equal(new Set(metrics.accents.slice(0, 8)).size, 8, 'all eight roles have a named, distinct accent');
      await page.getByRole('link', { name: 'Skip to content' }).focus();
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
      assert.equal(focus, 'solid');
      await page.close();
    }
  } finally { await browser.close(); await L.endController(w.db, c); }
});

test('internal demo agent only serves a verified MFA platform administrator and rejects public assets/actions', async () => {
  const server = createApp(w.db, w.blobs).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;
  const paths = ['/app/platform/demo-agent','/app/platform/demo-agent/runner.js','/app/platform/demo-agent/style.css'];
  const run = (path: string, cookie?: string, method = 'GET') => fetch(base + path, {
    method, headers: cookie ? { cookie } : {},
    redirect: 'manual'
  });
  const c = await controller();
  const cookie = S.sessionCookie(c, false);
  try {
    for (const path of paths) {
      const anonymous = await run(path);
      if (path === '/app/platform/demo-agent') {
        assert.equal(anonymous.status, 303, 'anonymous studio page must preserve login continuity');
        const location = anonymous.headers.get('location') ?? '';
        assert.match(location, /^\/app\/sign-in\?continue=/);
      } else assert.equal(anonymous.status, 403, path + ' anonymous');
      assert.equal((await run(path, 'fido_session=forged')).status, 403, path + ' forged');
      const response = await run(path, cookie);
      assert.equal(response.status, 200, path + ' platform MFA');
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/);
      const body = await response.text();
      assert.ok(body.length > 50, path + ' substantive response');
      if (path.endsWith('demo-agent')) assert.match(body, /Internal Platform Administrator Studio/);
      if (path.endsWith('runner.js')) {
        assert.match(body, /manual dry run/);
        assert.match(body, /FIDO-AGT-INT-001/);
        assert.match(body, /DEMO_AGENT_IDENTITIES/);
        assert.doesNotMatch(body, /\bfetch\s*\(|XMLHttpRequest|navigator\.sendBeacon/);
      }
    }
    assert.equal((await run('/app/platform/demo-agent', cookie, 'POST')).status, 405);
    assert.equal((await run('/assets/demo-agent.js')).status, 404);
    assert.equal((await run('/assets/demo-agent.css')).status, 404);
    assert.equal((await run('/demo-agent')).status, 404);
    const child = await L.startPersona(w.db, c, 'owner');
    assert.equal((await run('/app/platform/demo-agent', S.sessionCookie(child.sessionValue, false))).status, 403, 'demo firm child is not platform controller');
    await rows('update auth_sessions set mfa_verified_at = null where id = $1', [sid(c)]);
    assert.equal((await run('/app/platform/demo-agent', cookie)).status, 403, 'MFA revocation cuts off studio');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await L.endController(w.db, c);
  }
});


test('B29 illustrative agent capability IDs are unique, stable and non-executable', async () => {
  const runner = readFileSync(new URL('../src/http/demo_agent/runner.js', import.meta.url), 'utf8');
  const matches = [...runner.matchAll(/id:'(FIDO-AGT-[A-Z]{3}-[0-9]{3})'/g)].map(x => x[1]);
  assert.equal(matches.length, 12, 'twelve fixed illustrative capability IDs');
  assert.equal(new Set(matches).size, matches.length, 'no reused capability identifiers');
  assert.match(runner, /DEMO_AGENT_IDENTITIES/);
  assert.doesNotMatch(runner, /\bfetch\s*\(|XMLHttpRequest|navigator\.sendBeacon/);
  const html = readFileSync(new URL('../src/http/demo_agent/studio.html', import.meta.url), 'utf8');
  for (const id of ['agent-id', 'agent-key', 'agent-version']) assert.match(html, new RegExp('id="' + id + '"'));
});


test('B31 Demo Agent accessibility and protected destination continuity contract', () => {
  const studio = readFileSync(new URL('../src/http/demo_agent/studio.html', import.meta.url), 'utf8');
  const runner = readFileSync(new URL('../src/http/demo_agent/runner.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/http/demo_agent/style.css', import.meta.url), 'utf8');
  assert.match(studio, /<main id="demo-main" tabindex="-1">/);
  assert.match(studio, /id="studio" tabindex="-1"/);
  assert.match(studio, /id="run-state" role="status" aria-live="polite"/);
  assert.match(studio, /id="outcome" role="status" hidden/);
  assert.doesNotMatch(studio, /Simulation only:<\/strong>/);
  assert.match(runner, /\.focus\(\{preventScroll:true\}\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test('B32 internal demo agent remains dry-run only with all eight practice selectors', () => {
  const studio = readFileSync(new URL('../src/http/demo_agent/studio.html', import.meta.url), 'utf8');
  const runner = readFileSync(new URL('../src/http/demo_agent/runner.js', import.meta.url), 'utf8');
  const practice = studio.match(/<select id="practice">([\s\S]*?)<\/select>/)?.[1] ?? '';
  for (const key of ['estate','immigration','civil','family','crim','pi','corp','re']) {
    assert.ok(practice.includes('value="' + key + '"'), key);
    assert.ok(runner.includes(key + ":['"), key);
  }
  assert.equal((practice.match(/<option /g) ?? []).length, 8);
  assert.doesNotMatch(runner, /\bfetch\s*\(|XMLHttpRequest|navigator\.sendBeacon/);
});
