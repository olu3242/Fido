// B01 acceptance over HTTP: early-access waitlist, platform administration, pilot invitation →
// onboarding (GOLDEN-01), staff invitations, MFA, role management, deactivation, the wall, CSRF
// and the live OIDC adapter against a local test issuer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { createApp, csrfFor } from '../src/http/server.ts';
import { formToken } from '../src/core/secrets.ts';
import { totp, stepAt } from '../src/auth/totp.ts';
import { verifyIdToken } from '../src/auth/provider.ts';
import * as S from '../src/auth/session.ts';
import { mockInbox } from '../src/platform/email.ts';
import { firm, matter, person, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const form = 'application/x-www-form-urlencoded';
const get = (path: string, cookie?: string) => fetch(base + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });
const sid = (cookie: string) => cookie.split('=')[1].split('.')[0];
function post(path: string, fields: Record<string, string | string[]>, cookie?: string, csrf = true) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) body.append(k, x);
  if (cookie && csrf) body.set('_csrf', csrfFor(sid(cookie)));
  return fetch(base + path, { method: 'POST', redirect: 'manual', body, headers: { 'content-type': form, origin: base, ...(cookie ? { cookie } : {}) } });
}
const msgOf = (r: Response) => { const u = new URL(r.headers.get('location') ?? '/', base); return u.searchParams.get('err') ?? u.searchParams.get('ok') ?? ''; };
const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0];
async function demo(p: string, f: string | null = 'juniper') {
  const r = await post('/app/sign-in', { person: person(p), firm: f ? firm(f) : '' });
  assert.equal(r.status, 303);
  return cookieOf(r);
}
const lead = (over: Record<string, string | string[]> = {}) => ({
  full_name: 'Avery Sample', email: 'avery@sample-firm.example', firm_name: 'Sample & Co · Test', firm_size: '2-5', role: 'owner',
  platform: 'clio', interests: ['migration', 'trust'], consent: 'yes', ft: formToken(Date.now() - 5000), ...over,
});
const linkIn = async (to: string, path: string) => {
  const [m] = await mockInbox(w.db, to);
  return m?.data.text.match(new RegExp(`${path}\\?token=([\\w-]+)`))?.[1];
};
const count = async (sql: string, p: unknown[] = []) => Number((await w.db.admin.query(sql, p))[0].n);

test('waitlist: validated registration, generic answer, verification link single-use', async () => {
  const bad = await post('/early-access', lead({ email: 'not-an-email', consent: '' }));
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /valid business email[\s\S]*agree to be contacted/);
  const r = await post('/early-access', lead());
  assert.equal(r.status, 200);
  assert.match(await r.text(), /If this address can join/);
  const t = await linkIn('avery@sample-firm.example', '/early-access/verify');
  assert.ok(t, 'mock inbox holds the verification link');
  assert.equal(await count(`select count(*) n from waitlist_registrations where email_norm = 'avery@sample-firm.example' and status = 'registered'`), 1);
  assert.equal(await count(`select count(*) n from waitlist_tokens where token_hash like '%' || $1`, [t]), 0, 'plain tokens are never stored');
  assert.match(await (await get('/early-access/verify?token=' + t)).text(), /Confirm your email/, 'GET only shows a confirm button (link scanners do not verify)');
  assert.equal((await post('/early-access/verify', { token: t! })).status, 200);
  assert.equal((await post('/early-access/verify', { token: t! })).status, 400, 'replay refused');
  assert.equal(await count(`select count(*) n from waitlist_registrations where email_norm = 'avery@sample-firm.example' and status = 'email_verified'`), 1);
  const consents = await w.db.admin.query(`select kind, granted from consent_events c join waitlist_registrations r on r.id = c.registration_id where r.email_norm = 'avery@sample-firm.example' order by c.id`);
  assert.deepEqual(consents.map(c => `${c.kind}:${c.granted}`), ['contact:true', 'marketing:false'], 'transactional and marketing consent recorded separately');
});

test('waitlist: duplicates, +tags, bots and expired tokens leave no trace and reveal nothing', async () => {
  const again = await post('/early-access', lead({ email: 'Avery+news@Sample-Firm.example' }));
  assert.match(await again.text(), /If this address can join/, 'same answer for an existing address');
  assert.equal(await count(`select count(*) n from waitlist_registrations where email_norm = 'avery@sample-firm.example'`), 1);
  await post('/early-access', lead({ email: 'bot@sample-firm.example', website: 'http://spam.example' }));
  await post('/early-access', lead({ email: 'fast@sample-firm.example', ft: formToken() }));
  await post('/early-access', lead({ email: 'forged@sample-firm.example', ft: '123.bad' }));
  assert.equal(await count(`select count(*) n from waitlist_registrations where email in ('bot@sample-firm.example','fast@sample-firm.example','forged@sample-firm.example')`), 0);
  await post('/early-access', lead({ email: 'late@sample-firm.example' }));
  const t = await linkIn('late@sample-firm.example', '/early-access/verify');
  await w.db.admin.query(`update waitlist_tokens set expires_at = now() - interval '1 minute' where registration_id = (select id from waitlist_registrations where email = 'late@sample-firm.example')`);
  assert.equal((await post('/early-access/verify', { token: t! })).status, 400, 'expired');
  for (let i = 0; i < 3; i++) await post('/early-access', lead({ email: 'late@sample-firm.example' }));
  assert.ok(await count(`select count(*) n from rate_limits where bucket like 'wl:email:%' and hits > 3`) >= 1, 'per-email throttle engaged');
  assert.equal((await post('/early-access', lead({ email: 'x@sample-firm.example' }), undefined)).status === 200, true);
  assert.equal((await fetch(base + '/early-access', { method: 'POST', headers: { 'content-type': form, origin: 'https://evil.example' }, body: '' })).status, 403);
});

test('waitlist: per-client rate limit', async () => {
  let last = 0;
  for (let i = 0; i < 22; i++) last = (await post('/early-access', lead({ email: `burst${i}@sample-firm.example` }))).status;
  assert.equal(last, 429);
  await w.db.admin.query(`delete from rate_limits where bucket like 'wl:ip:%'`);
});

test('waitlist: opt-out withdraws consent; retention anonymizes stale leads', async () => {
  await post('/early-access', lead({ email: 'optout@sample-firm.example', marketing: 'yes' }));
  const t = await linkIn('optout@sample-firm.example', '/early-access/unsubscribe');
  assert.equal((await post('/early-access/unsubscribe', { token: t! })).status, 200);
  assert.equal((await post('/early-access/unsubscribe', { token: t! })).status, 200, 'repeatable');
  const [r] = await w.db.admin.query(`select status, marketing_consent, contact_consent_at from waitlist_registrations where email = 'optout@sample-firm.example'`);
  assert.deepEqual([r.status, r.marketing_consent, r.contact_consent_at], ['unsubscribed', false, null]);
  const before = await count(`select count(*) n from waitlist_registrations where email like 'burst%'`);
  assert.ok(before >= 1);
  await w.db.admin.query(`update waitlist_registrations set created_at = now() - interval '31 days' where email like 'burst%'`);
  const [{ n }] = await w.db.admin.query(`select waitlist_purge() n`);
  assert.equal(n, before, 'unverified leads past 30 days are anonymized');
  assert.equal(await count(`select count(*) n from waitlist_registrations where email like 'burst%'`), 0, 'contact details removed');
  assert.ok(await count(`select count(*) n from waitlist_events e join waitlist_registrations r on r.id = e.registration_id where r.purged_at is not null`) >= before, 'history kept');
});

test('platform administration: only platform admins see leads; firm owners and RLS see nothing', async () => {
  const dana = await demo('dana');
  assert.equal((await get('/app/platform/waitlist', dana)).status, 404);
  const rows = await w.db.tx({ firmId: firm('juniper'), personId: person('dana') }, q => q.query(`select * from waitlist_registrations`));
  assert.equal(rows.length, 0, 'RLS: firm sessions read no waitlist data');
  const morgan = await demo('morgan', null);
  assert.equal((await get('/app', morgan)).headers.get('location'), '/app/platform/waitlist');
  const page = await (await get('/app/platform/waitlist', morgan)).text();
  assert.match(page, /Sample &amp; Co · Test/);
  assert.equal((await get(`/app/matters/${matter('m1002')}`, morgan)).status, 404, 'platform admin has no matter access');
  const none = await w.db.tx({ firmId: firm('juniper'), personId: person('morgan') }, q => q.query(`select id from matters`));
  assert.equal(none.length, 0, 'not a firm member: the wall admits nothing');
});

test('concurrent first-time MFA tabs share one pending factor and preserve the enrolled factor', async () => {
  const pid = person('mfa-tabs');
  await w.db.admin.query(`insert into persons(id, display_name, email) values ($1, 'MFA Tabs Fixture', 'mfa-tabs@synthetic.example')`, [pid]);
  await w.db.admin.query(`insert into memberships(firm_id, person_id, status) values ($1, $2, 'active')`, [firm('juniper'), pid]);
  const value = await S.createSession(w.db, { personId: pid, firmId: firm('juniper'), method: 'mock_idp' });
  const cookie = S.COOKIE + '=' + value;
  const responses = await Promise.all(Array.from({ length: 4 }, () => get('/app/mfa', cookie)));
  assert.deepEqual(responses.map(r => r.status), [200, 200, 200, 200], 'every concurrent setup page must render successfully');
  const pages = await Promise.all(responses.map(r => r.text()));
  const secret = await S.pendingSecret(w.db, pid); assert.ok(secret);
  const displayed = secret.replace(/(.{4})/g, '$1 ').trim();
  assert.ok(pages.every(text => text.includes(displayed)), 'every setup tab must show the same pending factor');
  assert.equal(await count(`select count(*) n from mfa_factors where person_id = $1 and disabled_at is null`, [pid]), 1);
  const repeated = await Promise.all(Array.from({ length: 4 }, () => S.beginEnrollment(w.db, pid)));
  assert.ok(repeated.every(value => value === secret), 'repeated setup must retain the pending authenticator key');
  const enrolled = await post('/app/mfa/enroll', { code: totp(secret, stepAt()) }, cookie);
  assert.equal(enrolled.status, 200); assert.match(await enrolled.text(), /Save your recovery codes/);
  const [factor] = await w.db.admin.query(`select id, secret_enc from mfa_factors where person_id = $1 and disabled_at is null`, [pid]);
  await assert.rejects(S.beginEnrollment(w.db, pid), /already active/);
  const [unchanged] = await w.db.admin.query(`select id, secret_enc from mfa_factors where person_id = $1 and disabled_at is null`, [pid]);
  assert.ok(unchanged.id === factor.id && unchanged.secret_enc === factor.secret_enc, 'a confirmed factor must never be replaced');
  assert.equal(await S.loadSession(w.db, value), null, 'enrollment still rotates and revokes the pending session');
});

test('GOLDEN-01: lead → pilot invitation → owner accepts, enrols MFA, onboards the firm', async () => {
  const morgan = await demo('morgan', null);
  const [r] = await w.db.admin.query(`select id from waitlist_registrations where email = 'avery@sample-firm.example'`);
  const L = `/app/platform/waitlist/${r.id}`;
  const bad = await post(L + '/status', { to: 'activated' }, morgan);
  assert.match(bad.headers.get('location')!, /err=/, 'no manual jump to activated');
  await assert.rejects(w.db.tx({ firmId: null, personId: person('morgan') }, q => q.query(`update waitlist_registrations set status = 'invited' where id = $1`, [r.id])), /set only by its own workflow|not allowed/);
  for (const to of ['qualified', 'demo_scheduled', 'demo_completed', 'pilot_approved']) {
    const res = await post(L + '/status', { to, note: 'test' }, morgan);
    assert.doesNotMatch(res.headers.get('location')!, /err=/, to);
  }
  assert.equal((await post(L + '/status', { to: 'qualified' }, morgan, false)).status, 403, 'CSRF token required');
  await post(L + '/invite', { firm_name: 'Sample & Co · Pilot', email: 'avery@sample-firm.example' }, morgan);
  const [f] = await w.db.admin.query(`select id, environment, status from firms where name = 'Sample & Co · Pilot'`);
  assert.deepEqual([f.environment, f.status], ['staging', 'onboarding']);
  const t = await linkIn('avery@sample-firm.example', '/app/invite');
  // Mock email: the lead page shows the simulated owner invitation so a protected preview can continue.
  const leadPage = await (await get(L, morgan)).text();
  assert.match(leadPage, /Mock provider · not delivered/);
  assert.ok(leadPage.includes(`/app/invite?token=${t}`), 'simulated invitation link on the lead page');
  assert.match(await (await get('/app/invite?token=' + t)).text(), /Test identity provider \(mock\)/);
  const wrong = await post('/app/invite', { token: t!, email: 'someone@else.example', name: 'X' });
  assert.equal(wrong.status, 400, 'identity email must match the invitation');
  const acc = await post('/app/invite', { token: t!, email: 'avery@sample-firm.example', name: 'Avery Sample' });
  assert.equal(acc.headers.get('location'), '/app/mfa');
  let c = cookieOf(acc);
  assert.equal((await post('/app/invite', { token: t!, email: 'avery@sample-firm.example', name: 'Avery' })).status, 400, 'invitation replay refused');
  assert.equal(new URL((await get('/app/w/owner', c)).headers.get('location')!, base).pathname, '/app/mfa', 'no workspace before MFA');
  const enrol = await (await get('/app/mfa', c)).text();
  const secret = enrol.match(/class="secret">([A-Z2-7 ]+)</)![1].replace(/ /g, '');
  const code = totp(secret, stepAt());
  const ok = await post('/app/mfa/enroll', { code }, c);
  const oldCookie = c; c = cookieOf(ok);
  assert.notEqual(c, oldCookie, 'MFA enrollment rotates the session cookie');
  assert.equal(await S.loadSession(w.db, oldCookie.split('=')[1]), null, 'the pending session stays revoked');
  const codes = [...(await ok.text()).matchAll(/<code>([a-z0-9]{8})<\/code>/g)].map(m => m[1]);
  assert.equal(codes.length, 10, 'recovery codes shown once');
  assert.equal((await get('/app/w/owner', c)).status, 200);
  // onboarding gates: the owner lands on the setup checklist until the firm is active
  assert.equal((await get('/app', c)).headers.get('location'), '/app/admin', 'onboarding firm lands on setup');
  assert.match(await (await get('/app/admin', c)).text(), /0 of 4 required steps done/);
  const done = await post('/app/admin/complete', {}, c);
  assert.match(msgOf(done), /jurisdiction, an office, a practice area, an approval policy/);
  await post('/app/admin/firm', { name: 'Sample & Co · Pilot', jurisdiction: 'US-IL', timezone: 'America/Chicago' }, c);
  await post('/app/admin/office', { name: 'Chicago', jurisdiction: 'US-IL', timezone: 'America/Chicago' }, c);
  await post('/app/admin/areas', { area: ['estate'] }, c);
  await post('/app/admin/policy', { independent: ['open_matter', 'engagement_approval', 'trust_disbursement'] }, c);
  assert.match(await (await get('/app/admin', c)).text(), /4 of 4 required steps done/);
  const fin = await post('/app/admin/complete', {}, c);
  assert.match(fin.headers.get('location')!, /ok=/);
  const [f2] = await w.db.admin.query(`select status, jurisdiction from firms where id = $1`, [f.id]);
  assert.deepEqual([f2.status, f2.jurisdiction], ['active', 'US-IL']);
  const [r2] = await w.db.admin.query(`select status from waitlist_registrations where id = $1`, [r.id]);
  assert.equal(r2.status, 'activated', 'lead converted');
  assert.notEqual((await get('/app', c)).headers.get('location'), '/app/admin', 'active firm: normal landing');
  assert.doesNotMatch(await (await get('/app/admin', c)).text(), /required steps done/, 'checklist gone once active');
  // Firm-originated mail never reaches the platform view.
  await post('/app/admin/invite', { email: 'staffer@sample-firm.example', roles: ['paralegal'] }, c);
  assert.ok((await linkIn('staffer@sample-firm.example', '/app/invite')), 'staff invitation sent (mock)');
  assert.ok(!(await (await get(L, morgan)).text()).includes('staffer@sample-firm.example'), 'platform admin does not see tenant mail');
  const evs = await w.db.admin.query(`select to_status from waitlist_events where registration_id = $1 order by id`, [r.id]);
  assert.deepEqual(evs.map(e => e.to_status), ['registered', 'email_verified', 'qualified', 'demo_scheduled', 'demo_completed', 'pilot_approved', 'invited', 'onboarding', 'activated']);
  // later sign-in: identity + MFA challenge; codes are single-use
  const si = await post('/app/sign-in', { provider: 'mock', email: 'avery@sample-firm.example' });
  let c2 = cookieOf(si);
  assert.equal(new URL((await get('/app/w/owner', c2)).headers.get('location')!, base).pathname, '/app/mfa');
  assert.equal((await post('/app/mfa/verify', { code }, c2)).status, 400, 'TOTP step already used: replay refused');
  assert.equal((await post('/app/mfa/verify', { code: '000000' }, c2)).status, 400);
  const recovered = await post('/app/mfa/verify', { code: codes[0] }, c2);
  assert.equal(recovered.status, 303);
  const staleCookie = c2; c2 = cookieOf(recovered);
  assert.notEqual(c2, staleCookie, 'MFA recovery rotates the session cookie');
  assert.equal(await S.loadSession(w.db, staleCookie.split('=')[1]), null);
  assert.equal((await get('/app/w/owner', c2)).status, 200);
  const si3 = cookieOf(await post('/app/sign-in', { provider: 'mock', email: 'avery@sample-firm.example' }));
  assert.equal((await post('/app/mfa/verify', { code: codes[0] }, si3)).status, 400, 'recovery code works once');
  await w.db.admin.query(`delete from rate_limits where bucket like 'mfa:%'`);
});

test('staff invitations: role limits, exact grants, demo sessions confined to demo firms', async () => {
  const priya = await demo('priya');
  const deny = await post('/app/admin/invite', { email: 'fin@juniper-row.example', roles: ['finance'] }, priya);
  assert.match(msgOf(deny), /lawyers, intake and paralegals only/);
  const ok = await post('/app/admin/invite', { email: 'new.para@juniper-row.example', roles: ['paralegal'] }, priya);
  assert.match(ok.headers.get('location')!, /ok=/);
  const dup = await post('/app/admin/invite', { email: 'new.para@juniper-row.example', roles: ['paralegal'] }, priya);
  assert.match(msgOf(dup), /open invitation already exists/);
  const t = await linkIn('new.para@juniper-row.example', '/app/invite');
  const c = cookieOf(await post('/app/invite', { token: t!, email: 'new.para@juniper-row.example', name: 'New Para' }));
  const [pid] = await w.db.admin.query(`select id from persons where email = 'new.para@juniper-row.example'`);
  const roles = await w.db.admin.query(`select role from role_grants where person_id = $1 and revoked_at is null`, [pid.id]);
  assert.deepEqual(roles.map(r => r.role), ['paralegal']);
  assert.equal(new URL((await get('/app', c)).headers.get('location')!, base).pathname, '/app/mfa');
  const [s] = await w.db.admin.query(`select method from auth_sessions where id = $1`, [sid(c)]);
  assert.equal(s.method, 'mock_idp', 'never recorded as production authentication');
  // a demo session for a non-demo firm is refused
  const [pilot] = await w.db.admin.query(`select id from firms where name = 'Sample & Co · Pilot'`);
  const forged = await post('/app/sign-in', { person: person('dana'), firm: pilot.id });
  assert.equal(forged.status, 400);
});

test('owner hierarchy confers no restricted access; grants come from the responsible lawyer', async () => {
  const dana = await demo('dana'), priya = await demo('priya');
  const { assignMatter, grantAccess, revokeAccess } = await import('../src/admin/firm.ts');
  const R = await import('../src/workspaces/read.ts');
  const run = (p: string, fn: (q: any, a: any) => Promise<unknown>) => R.inSession(w.db, { firmId: firm('juniper'), personId: person(p) }, async q => fn(q, await R.loadActor(q, person(p))));
  await assert.rejects(run('priya', (q, a) => assignMatter(q, a, matter('m1007'), person('lee'), 'team')), /not available/i);
  await assert.rejects(run('dana', (q, a) => grantAccess(q, a, matter('m1007'), person('lee'), 'cover')), /responsible lawyer/);
  const [resp] = await w.db.admin.query(`select p.id, p.email from matter_assignments a join persons p on p.id = a.person_id where a.matter_id = $1 and a.kind = 'responsible' and a.ended_at is null`, [matter('m1007')]);
  const key = resp.email.split('@')[0] === 'marisol' ? 'ortega' : resp.email.split('@')[0];
  await run(key, (q, a) => grantAccess(q, a, matter('m1007'), person('lee'), 'leave cover'));
  const lee = await demo('lee');
  assert.equal((await get(`/app/matters/${matter('m1007')}`, lee)).status, 200);
  await run(key, (q, a) => revokeAccess(q, a, matter('m1007'), person('lee')));
  assert.equal((await get(`/app/matters/${matter('m1007')}`, lee)).status, 404, 'revocation is immediate');
  await run('priya', (q, a) => assignMatter(q, a, matter('m1004'), person('lee'), 'backup'));
  await assert.rejects(run('priya', (q, a) => assignMatter(q, a, matter('m1004'), person('ava'), 'reviewing')), /Only a lawyer/);
  void priya;
});

test('deactivation revokes live sessions at once; last owner protected', async () => {
  const ava = await demo('ava');
  assert.equal((await get('/app/w/paralegal', ava)).status, 200);
  const dana = await demo('dana');
  const r = await post('/app/admin/deactivate', { person: person('ava'), reason: 'left the firm' }, dana);
  assert.match(r.headers.get('location')!, /ok=/);
  const [s] = await w.db.admin.query(`select revoked_reason from auth_sessions where id = $1`, [sid(ava)]);
  assert.equal(s.revoked_reason, 'membership deactivated');
  assert.equal((await get('/app/w/paralegal', ava)).status, 303);
  const self = await post('/app/admin/role/revoke', { person: person('dana'), role: 'owner' }, dana);
  assert.match(msgOf(self), /at least one owner/);
  const audit = await w.db.admin.query(`select action from audit_events where firm_id = $1 and action = 'membership.deactivated'`, [firm('juniper')]);
  assert.equal(audit.length, 1);
});

test('live OIDC adapter: ID token verification and the full code flow against a local issuer', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  let issuer = '';
  let lastNonce = '';
  const sign = (claims: object) => {
    const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${h}.${p}.${createSign('RSA-SHA256').update(`${h}.${p}`).sign(privateKey).toString('base64url')}`;
  };
  const idp = createServer(async (req, res) => {
    const u = new URL(req.url!, issuer);
    if (u.pathname === '/.well-known/openid-configuration') return res.end(JSON.stringify({ issuer, authorization_endpoint: issuer + '/auth', token_endpoint: issuer + '/token', jwks_uri: issuer + '/jwks' }));
    if (u.pathname === '/jwks') return res.end(JSON.stringify({ keys: [jwk] }));
    if (u.pathname === '/token') {
      let b = ''; for await (const ch of req) b += ch;
      const f = new URLSearchParams(b);
      if (f.get('code') !== 'good-code' || !f.get('code_verifier')) { res.statusCode = 400; return res.end('{}'); }
      return res.end(JSON.stringify({ id_token: sign({ iss: issuer, aud: 'fido-test', sub: 'idp-sub-1', email: 'new.para@juniper-row.example', email_verified: true, nonce: lastNonce, exp: Math.floor(Date.now() / 1000) + 300 }) }));
    }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>(r => idp.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;
  const cfg = { issuer, clientId: 'fido-test', clientSecret: 'test-secret', redirectUri: base + '/app/auth/oidc/callback' };
  const good = { iss: issuer, aud: 'fido-test', sub: 's', email: 'a@b.example', email_verified: true, nonce: 'n', exp: Math.floor(Date.now() / 1000) + 60 };
  assert.equal(verifyIdToken(sign(good), cfg, [jwk], 'n').subject, 's');
  assert.throws(() => verifyIdToken(sign({ ...good, aud: 'other' }), cfg, [jwk], 'n'), /audience/);
  assert.throws(() => verifyIdToken(sign({ ...good, iss: 'https://evil.example' }), cfg, [jwk], 'n'), /issuer/);
  assert.throws(() => verifyIdToken(sign(good), cfg, [jwk], 'other-nonce'), /nonce/);
  assert.throws(() => verifyIdToken(sign({ ...good, exp: 1 }), cfg, [jwk], 'n'), /expired/);
  const forged = sign(good).split('.'); forged[1] = Buffer.from(JSON.stringify({ ...good, sub: 'admin' })).toString('base64url');
  assert.throws(() => verifyIdToken(forged.join('.'), cfg, [jwk], 'n'), /signature/);
  const env = { FIDO_OIDC_ISSUER: issuer, FIDO_OIDC_CLIENT_ID: 'fido-test', FIDO_OIDC_CLIENT_SECRET: 'test-secret', FIDO_OIDC_REDIRECT_URI: cfg.redirectUri };
  Object.assign(process.env, env);
  try {
    const start = await get('/app/auth/oidc/start');
    const to = new URL(start.headers.get('location')!);
    assert.equal(to.searchParams.get('code_challenge_method'), 'S256');
    lastNonce = to.searchParams.get('nonce')!;
    const st = cookieOf(start);
    const badState = await get(`/app/auth/oidc/callback?code=good-code&state=wrong`, st);
    assert.equal(badState.status, 400);
    const cb = await get(`/app/auth/oidc/callback?code=good-code&state=${to.searchParams.get('state')}`, st);
    assert.equal(cb.status, 403, 'unknown identity: no account is created by signing in');
    // link: the invited paralegal accepted earlier with the mock provider; an OIDC identity is linked through an invitation only
    const [{ n }] = await w.db.admin.query(`select count(*)::int n from identities where provider = $1`, ['oidc:' + issuer]);
    assert.equal(n, 0);
  } finally { for (const k of Object.keys(env)) delete process.env[k]; idp.close(); }
});
