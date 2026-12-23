// "Open as client (demo)": a staff member on the matter, signed in as a demo persona in a sample firm, opens
// the client portal as a client who has access, through the same single-use link an email would carry.
// Refused in production, for non-demo sessions and firms, off the matter wall, for revoked grants and
// disabled accounts; the link works once; every use is recorded in the matter history.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as R from '../src/workspaces/read.ts';
import * as P from '../src/portal/portal.ts';
import * as VP from '../src/http/views_portal.ts';
import type { Q } from '../src/db/client.ts';
import { firm, matter, person, sess, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const run = <T>(p: string, fn: (q: Q, a: any) => Promise<T>) => W.inCommand(w.db, sess(p, 'juniper'), async q => fn(q, (await R.loadActor(q, person(p)))!));
const rows = (sql: string, p: unknown[] = []) => w.db.admin.query(sql, p);
const status = (n: number) => (e: any) => e?.status === n;
async function signIn(p: string) {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: firm('juniper') }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie')!.split(';')[0];
}
const sid = (cookie: string) => cookie.split('=')[1].split('.')[0];
const get = (path: string, cookie: string) => fetch(base + path, { headers: { cookie }, redirect: 'manual' });
const spost = (path: string, cookie: string, o: Record<string, string> = {}) => fetch(base + path, { method: 'POST', redirect: 'manual',
  body: new URLSearchParams({ _idem: crypto.randomUUID(), ...o, _csrf: csrfFor(sid(cookie)) }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie } });
const accept = (token: string, consent = true) => fetch(base + '/portal/accept', { method: 'POST', redirect: 'manual',
  body: new URLSearchParams({ token, ...(consent ? { consent: '1' } : {}) }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
const errOf = (r: Response) => new URL(r.headers.get('location') ?? '/', base).searchParams.get('err');

test('open as client (demo): the matter team opens the portal as an invited client with a one-time link', async () => {
  const inv = await run('lee', (q, a) => P.inviteClient(q, a, matter('m1004'), { email: 'demo.open@client.example', scopes: ['progress', 'messages', 'uploads'] }, base));
  const lee = await signIn('lee');
  // The control shows on the matter panel and on the firm portal page.
  const panel = await (await get(`/app/matters/${matter('m1004')}`, lee)).text();
  assert.match(panel, /Open as client \(demo\)/);
  assert.match(panel, new RegExp(`action="/app/matters/${matter('m1004')}/portal/demo-open"`));
  assert.match(await (await get('/app/portal', lee)).text(), /Open as client \(demo\)/);

  const r = await spost(`/app/matters/${matter('m1004')}/portal/demo-open`, lee, { account: inv.accountId });
  assert.equal(r.status, 303);
  const loc = new URL(r.headers.get('location')!, base);
  assert.equal(loc.pathname, '/portal/accept');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  const token = loc.searchParams.get('token')!;
  // The invited account still agrees to the terms first, exactly as from the email.
  assert.match(await (await fetch(base + loc.pathname + loc.search)).text(), /I agree to use this portal/);
  assert.equal((await accept(token, false)).status, 400);
  const ok = await accept(token);
  assert.equal(ok.status, 303);
  const client = ok.headers.get('set-cookie')!.split(';')[0];
  const home = await (await get('/portal', client)).text();
  assert.doesNotMatch(home, /href="\/app\/command"/);
  const staff = await get('/app/command', client);
  assert.equal(staff.status, 303);
  assert.match(staff.headers.get('location')!, /^\/app\/sign-in\?continue=/);
  assert.match(home, /M-1004/);
  assert.match(home, /Okoro will update/);
  assert.equal((await accept(token)).status, 400, 'the link works once');
  const [t] = await rows(`select purpose, expires_at - created_at ttl from portal_tokens where account_id = $1 order by created_at desc limit 1`, [inv.accountId]);
  assert.equal(t.purpose, 'invitation');
  // Recorded in the matter history, by person.
  const [a] = await rows(`select actor_person, matter_id, data from audit_events where action = 'portal.demo_opened' and subject_id = $1`, [inv.accountId]);
  assert.equal(a.actor_person, person('lee'));
  assert.equal(a.matter_id, matter('m1004'));
  // The entry names the client and the kind of link, so the timeline says who was opened, not only that it happened.
  assert.deepEqual(a.data, { demo: true, client: 'demo.open@client.example', link: 'invitation', expires_in: '5 minutes' });
  const tl = await (await get(`/app/matters/${matter('m1004')}`, lee)).text();
  assert.match(tl, /portal\.demo_opened/);
  const entry = (action: string) => new RegExp(`<b>${action.replace('.', '\\.')}</b> <span class="muted">by ([^<]+)</span><small>([^<]*)</small>`).exec(tl);
  const opened = entry('portal.demo_opened')!;
  assert.equal(opened[1], 'Lee Tanaka');
  for (const part of ['client: demo.open@client.example', 'link: invitation', 'expires in: 5 minutes']) assert.ok(opened[2].includes(part), part);
  // The client's own sign-in (a firm-level event) also shows on the matter they have access to.
  const signedIn = entry('portal.signed_in')!;
  assert.equal(signedIn[1], 'the client (portal)');
  for (const part of ['client: demo.open@client.example', 'purpose: invitation']) assert.ok(signedIn[2].includes(part), part);

  // An active account gets a plain sign-in link (no terms needed again).
  const r2 = await spost(`/app/matters/${matter('m1004')}/portal/demo-open`, lee, { account: inv.accountId });
  const t2 = new URL(r2.headers.get('location')!, base).searchParams.get('token')!;
  assert.equal((await accept(t2, false)).status, 303);
});

test('open as client (demo) is refused off the wall, without access, outside demo sessions, firms and deployments', async () => {
  const inv = await run('lee', (q, a) => P.inviteClient(q, a, matter('m1004'), { email: 'demo.refuse@client.example', scopes: ['progress'] }, base));
  const open = (p: string, m: string, acct = inv.accountId, method = 'demo') => run(p, (q, a) => P.demoOpenAsClient(q, a, method, matter(m), acct));
  await open('lee', 'm1004');
  // Finance does not manage the portal; the owner is not on the restricted matter's wall.
  await assert.rejects(open('rosa', 'm1004'), status(403));
  const resp = (await rows(`select person_id from matter_assignments where matter_id = $1 and kind = 'responsible' and ended_at is null`, [matter('m1007')]))[0].person_id;
  assert.notEqual(resp, person('dana'));
  await assert.rejects(open('dana', 'm1007'), (e: any) => e?.status === 403 || e?.status === 404);
  // Access belongs to another matter, or the grant was revoked, or the account is disabled.
  await assert.rejects(open('dana', 'm1005'), (e: any) => e?.status === 403 || e?.status === 409);
  const [g] = await rows(`select id from portal_grants where account_id = $1 and revoked_at is null`, [inv.accountId]);
  await run('lee', (q, a) => P.revokeGrant(q, a, g.id));
  await assert.rejects(open('lee', 'm1004'), status(409));
  const inv2 = await run('lee', (q, a) => P.inviteClient(q, a, matter('m1004'), { email: 'demo.disabled@client.example', scopes: ['progress'] }, base));
  await run('dana', (q, a) => P.disableAccount(q, a, inv2.accountId));
  await assert.rejects(open('lee', 'm1004', inv2.accountId), status(409));
  // Only demo persona sessions, only demo firms, never in production.
  const inv3 = await run('lee', (q, a) => P.inviteClient(q, a, matter('m1004'), { email: 'demo.guard@client.example', scopes: ['progress'] }, base));
  for (const method of ['mock_idp', 'oidc']) await assert.rejects(open('lee', 'm1004', inv3.accountId, method), status(403));
  await rows(`update firms set environment = 'staging' where id = $1`, [firm('juniper')]);
  try { await assert.rejects(open('lee', 'm1004', inv3.accountId), status(403)); }
  finally { await rows(`update firms set environment = 'demo' where id = $1`, [firm('juniper')]); }
  const prev = process.env.FIDO_ENV;
  process.env.FIDO_ENV = 'production';
  try { await assert.rejects(open('lee', 'm1004', inv3.accountId), status(403)); }
  finally { if (prev === undefined) delete process.env.FIDO_ENV; else process.env.FIDO_ENV = prev; }
  // Over HTTP a refusal lands back on the matter with a message, not a portal link.
  const rosa = await signIn('rosa');
  const r = await spost(`/app/matters/${matter('m1004')}/portal/demo-open`, rosa, { account: inv3.accountId });
  assert.equal(r.status, 303);
  assert.ok(errOf(r));
  assert.doesNotMatch(r.headers.get('location') ?? '', /token=/);
  // No control is rendered where it would be refused.
  const s = await run('lee', q => P.staffPortal(q, matter('m1004')));
  assert.doesNotMatch(VP.portalPanel(s, matter('m1004'), 'x', false).__html, /Open as client/);
  assert.match(VP.portalPanel(s, matter('m1004'), 'x', true).__html, /Open as client/);
});

test('client sign-ins appear on a matter timeline only while the client had access to that matter', async () => {
  const inv = await run('lee', (q, a) => P.inviteClient(q, a, matter('m1004'), { email: 'timeline.window@client.example', scopes: ['progress'] }, base));
  const signInWith = async (t: string, consent = true) => assert.equal((await accept(t, consent)).status, 303);
  await signInWith(/token=([A-Za-z0-9_-]+)/.exec(inv.message.text)![1]);
  const shown = (p: string, m: string) => run(p, async (q, a) => (await R.matterWorkspace(q, matter(m)))!.timeline
    .filter((e: any) => e.action === 'portal.signed_in' && /timeline\.window@client\.example/.test(e.detail)).length);
  assert.equal(await shown('lee', 'm1004'), 1);
  // Not on another matter the client has no grant on, even for someone who can see that matter.
  assert.equal(await shown('dana', 'm1005'), 0);
  // A sign-in while the client had no grant here does not show; the earlier one stays; a re-grant shows again.
  const [g] = await rows(`select id from portal_grants where account_id = $1 and revoked_at is null`, [inv.accountId]);
  await run('lee', (q, a) => P.revokeGrant(q, a, g.id));
  await rows(`insert into audit_events(firm_id, actor_agent, action, subject_type, subject_id, data) values ($1, 'client-portal', 'portal.signed_in', 'portal_account', $2, '{"purpose":"sign_in"}')`, [firm('juniper'), inv.accountId]);
  assert.equal(await shown('lee', 'm1004'), 1, 'the sign-in without access is not on m1004');
  const again = await run('lee', (q, a) => P.inviteClient(q, a, matter('m1004'), { email: 'timeline.window@client.example', scopes: ['progress'] }, base));
  await signInWith(/token=([A-Za-z0-9_-]+)/.exec(again.message.text)![1], false);
  assert.equal(await shown('lee', 'm1004'), 2);
});
