// Step 2 acceptance over HTTP: demo sign-in, session re-check, denied states, downloads, search.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import { authMode } from '../src/auth/session.ts';
import { doc, firm, matter, person, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

async function signIn(p: string, f = 'juniper'): Promise<string> {
  const res = await fetch(base + '/app/sign-in', {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
    body: new URLSearchParams({ person: person(p), firm: firm(f) }),
  });
  assert.equal(res.status, 303);
  return res.headers.get('set-cookie')!.split(';')[0];
}
const get = (path: string, cookie?: string) => fetch(base + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });

test('landing and health are public; workspaces require sign-in', async () => {
  assert.equal((await get('/')).status, 200);
  assert.equal((await get('/assets/fido-mark.png')).status, 200);
  assert.equal((await get('/assets/../../package.json')).status, 404);
  const r = await get('/app/w/owner');
  assert.equal(r.status, 303);
  const continuation = new URL(r.headers.get('location')!, base);
  assert.equal(continuation.pathname, '/app/sign-in');
  assert.deepEqual([...continuation.searchParams.keys()], ['continue']);
  assert.match(continuation.searchParams.get('continue')!, /^[A-Za-z0-9_-]{24}$/);
  assert.ok(r.headers.getSetCookie().some(c => c.startsWith('fido_continue_') && /HttpOnly/.test(c) && /SameSite=Lax/.test(c)));
  const page = await (await get('/app/sign-in')).text();
  assert.match(page, /Demo sign-in/);
  assert.match(page, /Dana Whitfield/);
});

test('sign-in refuses cross-origin posts and unknown personas', async () => {
  const cross = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' }, body: `person=${person('dana')}&firm=${firm('juniper')}` });
  assert.equal(cross.status, 403);
  const wrongFirm = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base }, body: `person=${person('dana')}&firm=${firm('cedar')}` });
  assert.equal(wrongFirm.status, 400);
});

test('owner lands on Command Center and retains the same workspace and restricted matter boundaries', async () => {
  const c = await signIn('dana');
  assert.equal((await get('/app', c)).headers.get('location'), '/app/command');
  assert.equal((await get('/app/command', c)).status, 200);
  const dash = await (await get('/app/w/owner', c)).text();
  assert.match(dash, /Restricted matters \(no access\)/);
  assert.doesNotMatch(dash, /Whitaker/);
  assert.equal((await get('/app/w/lawyer', c)).status, 200, 'role combination: owner + lawyer');
  assert.equal((await get('/app/w/manager', c)).status, 403);
  const r = await get(`/app/matters/${matter('m1007')}`, c);
  assert.equal(r.status, 404);
  assert.doesNotMatch(await r.text(), /Whitaker/);
  assert.equal((await get(`/app/matters/${matter('m2001')}`, c)).status, 404, 'cross-firm');
});

test('matter workspace shows the four answers and the superseded decision', async () => {
  const c = await signIn('sam');
  const html = await (await get(`/app/matters/${matter('m1003')}`, c)).text();
  for (const s of ['Who owns it?', 'Marisol Ortega', 'Review signed agreement, revision 2', 'Matter opening: evidence changed after approval',
    'Who can clear it: Sam Okafor', 'Signed engagement agreement r2', 'Superseded', 'Lee Tanaka']) assert.ok(html.includes(s), s);
  assert.doesNotMatch(html, /<script/i, 'no client script needed');
});

test('downloads are authorized per request and audited', async () => {
  const sam = await signIn('sam'), dana = await signIn('dana'), hank = await signIn('hank', 'cedar');
  const path = `/app/documents/${doc('m1007', 'memo')}/1`;
  const ok = await get(path, sam);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-disposition')!, /attachment/);
  assert.match(await ok.text(), /SAMPLE RESTRICTED MEMO/);
  assert.equal((await get(path, dana)).status, 404);
  assert.equal((await get(path, hank)).status, 404);
  const [a] = await w.db.admin.query(`select count(*)::int n from audit_events where action = 'document.downloaded' and subject_id = $1`, [doc('m1007', 'memo')]);
  assert.equal(a.n, 1, 'only the authorized download is recorded');
});

test('search stays inside the firm and the wall', async () => {
  const hank = await (await get('/app/search?q=Rivera', await signIn('hank', 'cedar'))).text();
  assert.match(hank, /C-2001/);
  assert.doesNotMatch(hank, /M-1002/);
  const dana = await (await get('/app/search?q=memo', await signIn('dana'))).text();
  assert.doesNotMatch(dana, /Confidential family memo/);
  const sam = await (await get('/app/search?q=memo', await signIn('sam'))).text();
  assert.match(sam, /Confidential family memo/);
});

test('tampered, expired or revoked sessions are signed out', async () => {
  const c = await signIn('priya');
  const [name, value] = c.split('=');
  const [sid] = value.split('.');
  assert.equal((await get('/app/w/manager', `${name}=${sid}.forged-token-value`)).status, 303, 'forged token');
  assert.equal((await get('/app/w/manager', c)).status, 200);
  const c2 = await signIn('priya');
  await w.db.admin.query(`update auth_sessions set expires_at = now() - interval '1 second' where id = $1`, [c2.split('=')[1].split('.')[0]]);
  assert.equal((await get('/app/w/manager', c2)).status, 303, 'expired server-side');
  const c3 = await signIn('priya');
  await fetch(base + '/app/sign-out', { method: 'POST', redirect: 'manual', headers: { cookie: c3 } });
  assert.equal((await get('/app/w/manager', c3)).status, 303, 'signed-out session is revoked, not just cleared');
  await w.db.admin.query(`update memberships set status = 'deactivated' where person_id = $1`, [person('priya')]);
  try { assert.equal((await get('/app/w/manager', c)).status, 303, 'membership re-checked on every request'); }
  finally { await w.db.admin.query(`update memberships set status = 'active' where person_id = $1`, [person('priya')]); }
});

test('security headers are set', async () => {
  const r = await get('/app/sign-in');
  assert.match(r.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});

test('demo sign-in refuses to run in production', () => {
  const prev = process.env.FIDO_ENV;
  process.env.FIDO_ENV = 'production';
  try { assert.throws(() => authMode(), /disabled in production/); }
  finally { if (prev === undefined) delete process.env.FIDO_ENV; else process.env.FIDO_ENV = prev; }
});
