// B14 authorization/session integration. Isolated seeded PostgreSQL only: the session fixture
// represents an already verified OIDC identity; real HTTP MFA, continuation and RLS run below.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/http/server.ts';
import * as S from '../src/auth/session.ts';
import { stepAt, totp } from '../src/auth/totp.ts';
import { formToken } from '../src/core/secrets.ts';
import { firm, matter, person, world, type World } from './helpers.ts';

type Jar = Map<string, string>;
type Reply = { status: number; text: string; location: string | null; cookies: string[] };
let w: World, server: Server, base: string;
const codes = new Map<string, string[]>();
const env = { FIDO_ENV: 'test', FIDO_DEMO_SIGNIN: 'off', FIDO_DATA_CLASS: 'synthetic',
  FIDO_APP_ORIGIN: undefined, FIDO_PUBLIC_URL: undefined, VERCEL: undefined, VERCEL_ENV: undefined };
const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));

before(async () => {
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  w = await world(); server = createApp(w.db, w.blobs);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  await w?.db.close();
  for (const [k, v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

async function request(path: string, jar: Jar = new Map(), fields?: Record<string, string>, extra: Record<string, string> = {}): Promise<Reply> {
  const r = await fetch(base + path, { method: fields ? 'POST' : 'GET', redirect: 'manual',
    ...(fields ? { body: new URLSearchParams(fields) } : {}),
    headers: { ...(jar.size ? { cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') } : {}),
      ...(fields ? { origin: base, 'content-type': 'application/x-www-form-urlencoded' } : {}), ...extra } });
  const cookies = r.headers.getSetCookie();
  for (const cookie of cookies) {
    const pair = cookie.split(';')[0], at = pair.indexOf('='), k = pair.slice(0, at), v = pair.slice(at + 1);
    if (/Max-Age=0(?:;|$)/i.test(cookie)) jar.delete(k); else jar.set(k, v);
  }
  return { status: r.status, text: await r.text(), location: r.headers.get('location'), cookies };
}
// Decode each original attribute entity once; a nested entity remains encoded.
const unescape = (s: string) => s.replace(/&(?:amp|quot|#39);/g, entity =>
  entity === '&amp;' ? '&' : entity === '&quot;' ? '"' : "'");
function hidden(text: string): Record<string, string> {
  return Object.fromEntries([...text.matchAll(/<input\b[^>]*type="hidden"[^>]*>/g)].map(([tag]) => {
    const name = /name="([^"]+)"/.exec(tag)?.[1], value = /value="([^"]*)"/.exec(tag)?.[1];
    return [name ?? '', unescape(value ?? '')];
  }).filter(([name]) => name));
}

test('hidden form fixtures preserve nested entities without double decoding', () => {
  assert.deepEqual(hidden('<input type="hidden" name="fixture" value="&amp;quot;&quot;&amp;#39;&#39;&amp;amp;">'),
    { fixture: '&quot;"&#39;\'&amp;' });
});
async function recovery(p: string): Promise<string> {
  if (!codes.has(p)) {
    const secret = await S.beginEnrollment(w.db, person(p));
    const generated = await S.confirmEnrollment(w.db, person(p), totp(secret, stepAt()));
    assert.ok(generated); codes.set(p, generated);
  }
  const code = codes.get(p)!.shift(); assert.ok(code, 'test has an unused recovery fixture'); return code;
}
async function pending(p = 'dana', f = 'juniper') {
  const value = await S.createSession(w.db, { personId: person(p), firmId: firm(f), method: 'oidc' });
  return new Map([['fido_session', value]]);
}
async function start(target: string, p = 'dana') {
  await recovery(p).then(code => codes.get(p)!.unshift(code));
  const jar = await pending(p), beforeCookie = jar.get('fido_session')!;
  const gate = await request(target, jar);
  assert.equal(gate.status, 303); assert.ok(gate.location);
  const u = new URL(gate.location, base); assert.equal(u.pathname, '/app/mfa');
  const id = u.searchParams.get('continue'); assert.ok(id, 'MFA gate preserves the protected destination');
  return { jar, beforeCookie, id };
}
async function verify(jar: Jar, id: string, p = 'dana') {
  const page = await request('/app/mfa?continue=' + id, jar);
  assert.equal(page.status, 200);
  const fields = hidden(page.text); assert.equal(fields.continue, id);
  const r = await request('/app/mfa/verify', jar, { ...fields, code: await recovery(p) });
  assert.equal(r.status, 303); assert.equal(r.location, '/app/continue?continue=' + id);
  return r;
}
async function destination(jar: Jar, id: string) {
  const r = await request('/app/continue?continue=' + id, jar);
  assert.equal(r.status, 303); assert.ok(r.location); return r;
}

test('MFA recovery rotates the session, rejects the predecessor and consumes the destination only once', async () => {
  const { jar, beforeCookie, id } = await start('/app/tasks?status=overdue');
  const oldJar = new Map(jar), verified = await verify(jar, id);
  const fresh = jar.get('fido_session'); assert.ok(fresh); assert.notEqual(fresh, beforeCookie);
  assert.equal(await S.loadSession(w.db, beforeCookie), null, 'pre-MFA cookie cannot become a privileged cookie');
  assert.equal((await S.loadSession(w.db, fresh))?.mfa_verified_at != null, true);
  assert.ok(verified.cookies.some(c => c.startsWith('fido_session=') && /Path=\/app;/.test(c) && /HttpOnly/.test(c) && /SameSite=Lax/.test(c)));
  assert.notEqual((await request('/app/tasks', oldJar)).status, 200);
  const result = await destination(jar, id);
  assert.equal(new URL(result.location!, base).pathname, '/app/tasks');
  assert.equal((await request(result.location!, jar)).status, 200);
  assert.equal((await destination(jar, id)).location, '/app', 'single-use state cannot replay');
});

test('MFA preserves filtered Task Overview and rechecks practice administration access', async () => {
  const tasks = '/app/tasks?scope=mine&bucket=overdue&assignee=' + person('priya');
  for (const [target, who, status] of [[tasks, 'priya', 200], ['/app/admin/practices', 'priya', 200],
    ['/app/admin/practices', 'jordan', 403]] as const) {
    const { jar, id } = await start(target, who);
    await verify(jar, id, who);
    const next = await destination(jar, id);
    assert.equal(next.location, target);
    assert.equal((await request(target, jar)).status, status);
  }
});

test('restricted and cross-tenant matters remain unavailable after successful MFA continuation', async () => {
  for (const key of ['m1007', 'm2001']) {
    const target = '/app/matters/' + matter(key), { jar, id } = await start(target);
    await verify(jar, id);
    const next = await destination(jar, id); assert.equal(next.location, target);
    const page = await request(next.location!, jar);
    assert.equal(page.status, 404, key + ' is still hidden by matter/tenant RLS');
    assert.doesNotMatch(page.text, /Whitaker estate plan|Confidential family memo|Carla Rivera|C-2001/);
  }
});

test('role revoked while MFA is pending cannot be restored by the saved destination', async () => {
  const { jar, id } = await start('/app/w/manager', 'priya');
  const grants = await w.db.admin.query('update role_grants set revoked_at = now() where person_id = $1 and firm_id = $2 and role = $3 and revoked_at is null returning id', [person('priya'), firm('juniper'), 'manager']);
  try {
    await verify(jar, id, 'priya');
    const r = await destination(jar, id);
    const denied = await request(r.location!, jar);
    assert.equal(denied.status, 403); assert.match(denied.text, /roles do not include|not available/i);
  } finally {
    for (const grant of grants) await w.db.admin.query('update role_grants set revoked_at = null where id = $1', [grant.id]);
  }
});

test('membership revoked during MFA prevents completion and access to its original tenant', async () => {
  const { jar, id, beforeCookie } = await start('/app/tasks', 'ortega');
  const mfa = await request('/app/mfa?continue=' + id, jar), fields = hidden(mfa.text);
  await w.db.admin.query("update memberships set status = 'deactivated' where person_id = $1 and firm_id = $2", [person('ortega'), firm('juniper')]);
  try {
    const attempt = await request('/app/mfa/verify', jar, { ...fields, code: await recovery('ortega') });
    assert.equal(await S.loadSession(w.db, beforeCookie), null);
    assert.notEqual(attempt.location, '/app/continue?continue=' + id);
    assert.notEqual((await request('/app/tasks', jar)).status, 200);
    assert.notEqual((await request('/app/continue?continue=' + id, jar)).location, '/app/tasks');
  } finally { await w.db.admin.query("update memberships set status = 'active' where person_id = $1 and firm_id = $2", [person('ortega'), firm('juniper')]); }
});

test('pending continuation cannot enter a different identity session on the same browser', async () => {
  const { jar, id } = await start('/app/admin/workflows');
  await verify(jar, id);
  const other = await S.createSession(w.db, { personId: person('rosa'), firmId: firm('juniper'), method: 'oidc', mfa: true });
  jar.set('fido_session', other);
  const r = await destination(jar, id);
  assert.equal(r.location, '/app', 'browser proof does not replace the person binding');
  assert.equal((await request('/app/admin/workflows', jar)).status, 403);
});

test('tampered and foreign-browser continuation IDs cannot redirect a verified session', async () => {
  const { jar, id } = await start('/app/tasks');
  await verify(jar, id);
  const outsider = new Map([['fido_session', jar.get('fido_session')!]]);
  assert.equal((await destination(outsider, id)).location, '/app', 'copied URL and auth session lack the browser flow proof');
  assert.equal((await destination(jar, id + 'tampered')).location, '/app');
  assert.equal((await destination(jar, id)).location, '/app/tasks', 'rejected third-party use did not consume the valid state');
});

test('logout cancels browser continuations; a fresh authenticated session cannot revive one', async () => {
  const { jar, id } = await start('/app/tasks');
  await verify(jar, id);
  const saved = new Map(jar);
  assert.equal((await request('/app/sign-out', jar, {})).location, '/app/sign-in');
  assert.equal([...jar.keys()].some(k => k.startsWith('fido_continue_')), false);
  saved.set('fido_session', await S.createSession(w.db, { personId: person('dana'), firmId: firm('juniper'), method: 'oidc', mfa: true }));
  assert.equal((await destination(saved, id)).location, '/app');
});

test('invalid session suffix, revoked cookie and expired session never regain authentication through a destination', async () => {
  const cookie = await S.createSession(w.db, { personId: person('lee'), firmId: firm('juniper'), method: 'oidc', mfa: true });
  assert.equal(await S.loadSession(w.db, cookie + '.suffix'), null, 'strict cookie parsing refuses appended components');
  await S.revokeSession(w.db, cookie.split('.')[0], 'security test');
  assert.equal(await S.loadSession(w.db, cookie), null);
  const expired = await S.createSession(w.db, { personId: person('lee'), firmId: firm('juniper'), method: 'oidc', mfa: true });
  await w.db.admin.query("update auth_sessions set expires_at = now() - interval '1 second' where id = $1", [expired.split('.')[0]]);
  const jar = new Map([['fido_session', expired]]), gate = await request('/app/matters/' + matter('m1004'), jar);
  assert.equal(gate.status, 303); assert.equal(new URL(gate.location!, base).pathname, '/app/sign-in');
  assert.ok(new URL(gate.location!, base).searchParams.get('continue'));
});

test('cross-origin logout cannot cancel a valid session or its pending continuation', async () => {
  const { jar, id } = await start('/app/tasks', 'sam');
  await verify(jar, id, 'sam');
  const cookie = jar.get('fido_session');
  assert.equal((await request('/app/sign-out', jar, {}, { origin: 'https://attacker.invalid' })).status, 403);
  assert.ok(await S.loadSession(w.db, cookie));
  assert.equal((await destination(jar, id)).location, '/app/tasks');
});

test('two pending tabs keep distinct destinations after the shared browser completes MFA', async () => {
  const { jar, id } = await start('/app/tasks', 'priya');
  const otherTarget = '/app/matters/' + matter('m1004');
  const otherGate = await request(otherTarget, jar);
  assert.equal(otherGate.status, 303);
  const otherId = new URL(otherGate.location!, base).searchParams.get('continue');
  assert.ok(otherId); assert.notEqual(otherId, id);
  assert.ok(jar.has('fido_continue_' + id)); assert.ok(jar.has('fido_continue_' + otherId));
  await verify(jar, id, 'priya');
  assert.equal((await destination(jar, otherId)).location, otherTarget);
  assert.equal((await destination(jar, id)).location, '/app/tasks');
  assert.equal((await request(otherTarget, jar)).status, 200);
});

test('expired continuation cannot redirect even when the session and browser proof remain valid', async () => {
  const { jar, id } = await start('/app/tasks', 'lee');
  await verify(jar, id, 'lee');
  await w.db.admin.query("update auth_continuations set created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' where id = $1", [id]);
  assert.equal((await destination(jar, id)).location, '/app');
  assert.ok(await S.loadSession(w.db, jar.get('fido_session')), 'expiring navigation state does not end a valid identity session');
});

test('cancel requires same-origin and a valid form token, retires one flow and revokes its unfinished session', async () => {
  const { jar, id, beforeCookie } = await start('/app/tasks', 'ava');
  const other = await request('/app/matters/' + matter('m1007'), jar);
  const otherId = new URL(other.location!, base).searchParams.get('continue'); assert.ok(otherId);
  assert.equal((await request('/app/auth/cancel', jar, { continue: id, ft: formToken() }, { origin: 'https://attacker.invalid' })).status, 403);
  assert.equal((await request('/app/auth/cancel', jar, { continue: id, ft: 'forged' })).status, 403);
  assert.ok(await S.loadSession(w.db, beforeCookie));
  const cancelled = await request('/app/auth/cancel', jar, { continue: id, ft: formToken() });
  assert.equal(cancelled.status, 303); assert.equal(cancelled.location, '/app/sign-in');
  assert.equal(await S.loadSession(w.db, beforeCookie), null);
  assert.equal(jar.has('fido_continue_' + id), false);
  const [remaining] = await w.db.admin.query('select consumed_at from auth_continuations where id = $1', [otherId]);
  assert.ok(remaining); assert.equal(remaining.consumed_at, null, 'cancel does not consume another tab');
  assert.ok(jar.has('fido_continue_' + otherId));
  jar.set('fido_session', (await pending('ava')).get('fido_session')!);
  await verify(jar, otherId, 'ava');
  const resumed = await destination(jar, otherId);
  assert.equal((await request(resumed.location!, jar)).status, 200, 'a new sign-in safely retries the other tab');
});

test('firm selection preserves the original protected destination and refuses foreign-origin or nonmember choices', async () => {
  await w.db.admin.query("update firms set environment = 'staging' where id = $1", [firm('juniper')]);
  try {
    const initial = await S.createSession(w.db, { personId: person('dana'), firmId: null, method: 'oidc', mfa: true });
    const jar = new Map([['fido_session', initial]]), chooser = await request('/app/tasks', jar);
    assert.equal(chooser.status, 200); assert.match(chooser.text, /Choose a firm/);
    const fields = hidden(chooser.text), id = fields.continue;
    assert.ok(id, 'a session without a selected firm retains the original requested path');
    const pick = { ...fields, firm: firm('juniper') };
    assert.equal((await request('/app/firm', jar, pick, { origin: 'https://attacker.invalid' })).status, 403);
    assert.ok(await S.loadSession(w.db, initial), 'foreign submission cannot rotate the session');
    assert.equal((await request('/app/firm', jar, { ...pick, firm: firm('cedar') })).status, 400);
    assert.equal((await S.loadSession(w.db, initial))?.firm_id, null, 'nonmember selection grants no tenant');
    const chosen = await request('/app/firm', jar, pick);
    assert.equal(chosen.status, 303); assert.equal(chosen.location, '/app/continue?continue=' + id);
    assert.notEqual(jar.get('fido_session'), initial); assert.equal(await S.loadSession(w.db, initial), null);
    assert.equal((await S.loadSession(w.db, jar.get('fido_session')))?.firm_id, firm('juniper'));
    const resumed = await destination(jar, id); assert.equal(resumed.location, '/app/tasks');
    assert.equal((await request(resumed.location!, jar)).status, 200);
  } finally { await w.db.admin.query("update firms set environment = 'demo' where id = $1", [firm('juniper')]); }
});

test('firm membership removed after the chooser was displayed cannot be revived by its saved form', async () => {
  await w.db.admin.query("update firms set environment = 'staging' where id = $1", [firm('juniper')]);
  try {
    const initial = await S.createSession(w.db, { personId: person('jordan'), firmId: null, method: 'oidc', mfa: true });
    const jar = new Map([['fido_session', initial]]), chooser = await request('/app/matters', jar);
    assert.equal(chooser.status, 200); const fields = hidden(chooser.text); assert.ok(fields.continue);
    await w.db.admin.query("update memberships set status = 'deactivated' where person_id = $1 and firm_id = $2", [person('jordan'), firm('juniper')]);
    try {
      const refused = await request('/app/firm', jar, { ...fields, firm: firm('juniper') });
      assert.equal(refused.status, 400);
      assert.equal((await S.loadSession(w.db, initial))?.firm_id, null, 'a stale chooser cannot create a selected tenant session');
      assert.notEqual((await request('/app/continue?continue=' + fields.continue, jar)).status, 303, 'no destination redirect before an authorized firm selection');
    } finally { await w.db.admin.query("update memberships set status = 'active' where person_id = $1 and firm_id = $2", [person('jordan'), firm('juniper')]); }
  } finally { await w.db.admin.query("update firms set environment = 'demo' where id = $1", [firm('juniper')]); }
});
