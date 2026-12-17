// B11: the real public conversion pipeline, isolated from tenant work and never a calendar confirmation.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import { formToken } from '../src/core/secrets.ts';
import { deliver, mockInbox } from '../src/platform/email.ts';
import * as WL from '../src/platform/waitlist.ts';
import { firm, person, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => { w = await world(); server = createApp(w.db, w.blobs); await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
after(async () => { await new Promise<void>(r => server.close(() => r())); await w.db.close(); });
const fields = (over: Record<string, string> = {}) => ({ email: 'demo@sample-firm.example', name: '', size: '2-5', role: 'owner', bottleneck: 'coordination', privacy: 'yes', ft: formToken(Date.now() - 5000), ...over });
const post = (path: string, values: Record<string, string>, cookie?: string, origin = base) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin, ...(cookie ? { cookie } : {}) }, body: new URLSearchParams(values) });
const count = async (sql: string, params: unknown[] = []) => Number((await w.db.admin.query(sql, params))[0].n);
async function login(p: string, f = '') { const r = await post('/app/sign-in', { person: person(p), firm: f ? firm(f) : '' }); return r.headers.get('set-cookie')!.split(';')[0]; }

test('demo validation requires typed categorical fields and purpose-specific consent; contact name stays optional', () => {
  assert.ok(WL.validateDemo(new URLSearchParams(fields())).ok);
  for (const invalid of [{ email: 'bad' }, { privacy: '' }, { size: '1000' }, { role: 'manager' }, { bottleneck: '<script>' }, { name: 'n'.repeat(121) }] as Record<string, string>[])
    assert.equal(WL.validateDemo(new URLSearchParams(fields(invalid))).ok, false);
  const v = WL.validateDemo(new URLSearchParams(fields({ email: 'Demo@Sample-Firm.EXAMPLE', name: '   ' })));
  assert.ok(v.ok); assert.equal(v.value.name, ''); assert.equal(v.value.email, 'demo@sample-firm.example');
});

test('demo form persists a minimal lead, append-only request/consent, verification and configured staff notification', async () => {
  const previous = process.env.FIDO_DEMO_REVIEW_EMAIL; process.env.FIDO_DEMO_REVIEW_EMAIL = 'review@sample-firm.example';
  try {
    const response = await post('/request-demo', fields());
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/request-demo/thank-you');
    const body = await (await fetch(base+response.headers.get('location'))).text();
    assert.match(body, /No meeting has been scheduled\./);
    assert.match(body, /mock|simulat/i);
    const [r] = await w.db.admin.query(`select * from waitlist_registrations where email_norm = 'demo@sample-firm.example'`);
    assert.equal(r.full_name, ''); assert.equal(r.firm_name, ''); assert.equal(r.current_platform, 'unknown');
    assert.equal(r.demo_persona, 'owner'); assert.equal(r.demo_bottleneck, 'coordination'); assert.equal(r.status, 'registered'); assert.equal(r.marketing_consent, false);
    assert.equal(await count(`select count(*) n from consent_events where registration_id = $1 and source = 'request-demo form' and granted`, [r.id]), 1);
    assert.equal(await count(`select count(*) n from waitlist_events where registration_id = $1 and note like 'request-demo form%'`, [r.id]), 1);
    const [mail] = await mockInbox(w.db, 'demo@sample-firm.example');
    assert.ok(mail.data.text.includes('/early-access/verify?token='));
    const [review] = await mockInbox(w.db, 'review@sample-firm.example');
    assert.equal(review.data.kind, 'demo_review'); assert.equal(review.data.subject, 'New Fido demo request — review required');
    assert.ok(review.data.text.includes('/app/platform/waitlist/'+r.id));
    const token = mail.data.text.match(/verify\?token=([\w-]+)/)![1];
    assert.equal(await count(`select count(*) n from waitlist_tokens where token_hash = $1`, [token]), 0, 'plain tokens are not stored');
    assert.equal(await WL.verify(w.db, token), true);
    await w.db.tx({ firmId: null, personId: person('morgan') }, q => WL.transition(q, r.id, 'qualified', 'Request reviewed by human'));
    assert.equal((await w.db.admin.query(`select status from waitlist_registrations where id = $1`, [r.id]))[0].status, 'qualified');
    assert.equal(await count(`select count(*) n from waitlist_demos where registration_id = $1`, [r.id]), 0, 'qualification never schedules a meeting');
  } finally { if (previous === undefined) delete process.env.FIDO_DEMO_REVIEW_EMAIL; else process.env.FIDO_DEMO_REVIEW_EMAIL = previous; }
});

test('demo duplicates and normalized aliases preserve the first profile and one staff-review event', async () => {
  const reply = await post('/request-demo', fields({ email: 'DEMO+campaign@Sample-Firm.example', name: 'Replacement', role: 'finance', bottleneck: 'governance' }));
  assert.equal(reply.status, 303); assert.equal(reply.headers.get('location'), '/request-demo/thank-you');
  assert.equal(await count(`select count(*) n from waitlist_registrations where email_norm = 'demo@sample-firm.example'`), 1);
  const [r] = await w.db.admin.query(`select id, full_name, demo_persona, demo_bottleneck from waitlist_registrations where email_norm = 'demo@sample-firm.example'`);
  assert.deepEqual([r.full_name, r.demo_persona, r.demo_bottleneck], ['', 'owner', 'coordination']);
  assert.equal(await count(`select count(*) n from waitlist_events where registration_id = $1 and note like 'request-demo form%'`, [r.id]), 1);
  const [newReply, duplicateReply] = await Promise.all([post('/request-demo', fields({ email: 'generic@sample-firm.example' })), post('/request-demo', fields({ email: 'demo@sample-firm.example' }))]);
  assert.deepEqual([newReply.status,duplicateReply.status],[303,303]);
  assert.equal(newReply.headers.get('location'),duplicateReply.headers.get('location'));
  const a = await (await fetch(base+newReply.headers.get('location'))).text();
  const b = await (await fetch(base+duplicateReply.headers.get('location'))).text();
  assert.equal(a, b, 'confirmation never reveals existing registration status');
  const legacy = WL.validate(new URLSearchParams({ email: 'legacy@sample-firm.example', full_name: 'Original Contact', firm_name: 'Original Sample Firm', firm_size: 'solo', role: 'owner', platform: 'clio', consent: 'yes' }));
  assert.ok(legacy.ok); await WL.register(w.db, legacy.value, base);
  const [mail] = await mockInbox(w.db, 'legacy@sample-firm.example');
  assert.equal(await WL.verify(w.db, mail.data.text.match(/verify\?token=([\w-]+)/)![1]), true);
  assert.equal((await post('/request-demo', fields({ email: 'legacy@sample-firm.example', name: 'Unverified replacement', role: 'lawyer', bottleneck: 'intake' }))).status, 303);
  const [attached] = await w.db.admin.query(`select full_name, firm_name, current_platform, status, demo_persona, demo_bottleneck from waitlist_registrations where email_norm = 'legacy@sample-firm.example'`);
  assert.deepEqual([attached.full_name, attached.firm_name, attached.current_platform, attached.status, attached.demo_persona, attached.demo_bottleneck], ['Original Contact', 'Original Sample Firm', 'clio', 'email_verified', 'lawyer', 'intake']);
});

test('demo concurrent submissions deduplicate; withdrawal cannot be reactivated through the public form', async () => {
  const results = await Promise.all([1, 2].map(() => post('/request-demo', fields({ email: 'overlap@sample-firm.example', role: 'paralegal' }))));
  assert.ok(results.every(r => r.status === 303));
  assert.equal(await count(`select count(*) n from waitlist_registrations where email_norm = 'overlap@sample-firm.example'`), 1);
  // The first creation message includes the consent-withdrawal link; a later resend may not.
  const messages = await mockInbox(w.db, 'overlap@sample-firm.example');
  const unsub = messages.map(x => x.data.text.match(/unsubscribe\?token=([\w-]+)/)?.[1]).find(Boolean)!;
  assert.ok(unsub); assert.equal(await WL.unsubscribe(w.db, unsub), true);
  const beforeMail = await count(`select count(*) n from platform_messages where recipient = 'overlap@sample-firm.example'`);
  assert.equal((await post('/request-demo', fields({ email: 'overlap@sample-firm.example' }))).status, 303);
  const [r] = await w.db.admin.query(`select status, contact_consent_at from waitlist_registrations where email_norm = 'overlap@sample-firm.example'`);
  assert.equal(r.status, 'unsubscribed'); assert.equal(r.contact_consent_at, null);
  assert.equal(await count(`select count(*) n from platform_messages where recipient = 'overlap@sample-firm.example'`), beforeMail);
  if (w.db.kind === 'pg') {
    // Queue the actual legacy and demo HTTP requests behind one held normalized-address lock,
    // in both orders. Without the shared legacy lock, a legacy request escapes the barrier.
    for (const first of ['legacy', 'demo']) {
      const email = `mixed-${first}-first@sample-firm.example`;
      let unlock!: () => void, ready!: () => void;
      const unlocked = new Promise<void>(resolve => { unlock = resolve; });
      const locked = new Promise<void>(resolve => { ready = resolve; });
      const blocker = w.db.tx({ firmId: null }, async q => {
        await q.query(`select pg_advisory_xact_lock(hashtextextended($1, 11031))`, [email]);
        ready(); await unlocked;
      });
      await locked;
      const legacy = () => post('/early-access', { email, full_name: 'Legacy Contact', firm_name: 'Legacy Sample Firm', firm_size: 'solo', role: 'owner', platform: 'clio', consent: 'yes', ft: formToken(Date.now() - 5000) });
      const demo = () => post('/request-demo', fields({ email, name: 'Demo Contact', bottleneck: 'intake' }));
      const queued: Promise<Response>[] = [];
      const waitFor = async (n: number) => {
        for (let i = 0; i < 500; i++) {
          if (await count(`select count(*) n from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`) >= n) return;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.fail(`Expected ${n} public-form advisory-lock waiter(s)`);
      };
      try {
        queued.push(first === 'legacy' ? legacy() : demo()); await waitFor(1);
        queued.push(first === 'legacy' ? demo() : legacy()); await waitFor(2);
      } finally { unlock(); await blocker; }
      const replies = await Promise.all(queued);
      assert.deepEqual(replies.map(reply=>reply.status),first==='legacy'?[200,303]:[303,200], 'legacy remains200 and demo uses303 without a unique-constraint error');
      const profiles = await w.db.admin.query(`select full_name, firm_name, demo_persona from waitlist_registrations where email_norm = $1`, [email]);
      assert.equal(profiles.length, 1);
      assert.equal(profiles[0].full_name, first === 'legacy' ? 'Legacy Contact' : 'Demo Contact');
      assert.equal(profiles[0].firm_name, first === 'legacy' ? 'Legacy Sample Firm' : '');
      assert.equal(profiles[0].demo_persona, 'owner');
    }
  }
});

test('demo request data and qualification remain platform-only; seven application roles are not replaced', async () => {
  const owner = await login('dana', 'juniper'), platform = await login('morgan');
  assert.equal((await fetch(base + '/app/platform/waitlist', { headers: { cookie: owner } })).status, 404);
  const queue = await fetch(base + '/app/platform/waitlist', { headers: { cookie: platform } });
  assert.equal(queue.status, 200); assert.match(await queue.text(), /Demo request · firm name not provided/);
  await w.db.tx({ firmId: firm('juniper'), personId: person('dana') }, async q => {
    assert.equal((await q.query(`select * from waitlist_registrations`)).length, 0);
    await assert.rejects(WL.queue(q), /Platform administration only/);
  });
  const [r] = await w.db.admin.query(`select id from waitlist_registrations where email_norm = 'demo@sample-firm.example'`);
  const detail = await fetch(base + '/app/platform/waitlist/' + r.id, { headers: { cookie: platform } });
  assert.match(await detail.text(), /Matter coordination/);
  await assert.rejects(w.db.tx({ firmId: null }, q => q.query(`update waitlist_registrations set demo_persona = 'finance' where id = $1`, [r.id])), /permission denied/);
});

test('demo edge controls reject cross-origin, missing consent and oversized input; bots leave no lead', async () => {
  assert.equal((await post('/request-demo', fields({ email: 'cross@sample-firm.example' }), undefined, 'https://other.example')).status, 403);
  assert.equal((await post('/request-demo', fields({ privacy: '' }))).status, 400);
  for (const over of [{ email: 'bot@sample-firm.example', website: 'filled' }, { email: 'fast@sample-firm.example', ft: formToken() }, { email: 'expired@sample-firm.example', ft: formToken(Date.now() - 90_000_000) }] as Record<string, string>[]) {
    assert.equal((await post('/request-demo', fields(over))).status, 303);
    assert.equal(await count(`select count(*) n from waitlist_registrations where email = $1`, [over.email]), 0);
  }
  assert.equal((await post('/request-demo', fields({ name: 'x'.repeat(11_000) }))).status, 413);
  assert.equal((await fetch(base + '/request-demo', { method: 'PUT' })).status, 405);
  assert.equal((await post('/request-demo', fields({ email: 'stale@sample-firm.example', name: 'Sample Stale Contact' }))).status, 303);
  const [stale] = await w.db.admin.query(`select id from waitlist_registrations where email_norm = 'stale@sample-firm.example'`);
  // A normalized alias's resend and a platform demo notification are lead contact material.
  // A firm/client mail to the same address has its own retention scope and must stay intact.
  await deliver(w.db, { kind: 'demo_scheduled', to: 'stale+demo@sample-firm.example', subject: 'Sample demonstration', text: 'Sample contact details and https://sample.example/demo?token=private-link', idempotencyKey: 'demo-retention:' + stale.id });
  await deliver(w.db, { kind: 'demo_review', to: 'review@sample-firm.example', subject: 'Sample staff review', text: `${base}/app/platform/waitlist/${stale.id}`, idempotencyKey: 'demo-review:' + stale.id });
  await deliver(w.db, { kind: 'client_invoice', to: 'stale@sample-firm.example', subject: 'Preserved sample client invoice', text: 'Separate firm/client correspondence', idempotencyKey: 'client-preserve:' + stale.id });
  const beforePurge = await w.db.admin.query(`select id, idempotency_key, status, mode, created_at from platform_messages where idempotency_key in ($1,$2,$3) order by idempotency_key`, ['demo-retention:' + stale.id, 'demo-review:' + stale.id, 'client-preserve:' + stale.id]);
  await w.db.admin.query(`update waitlist_registrations set created_at = now() - interval '40 days' where email_norm = 'stale@sample-firm.example'`);
  await w.db.admin.query(`select waitlist_purge()`);
  const [purged] = await w.db.admin.query(`select email, full_name, firm_name, purged_at from waitlist_registrations where email_norm like 'purged:%'`);
  assert.ok(purged.purged_at); assert.deepEqual([purged.email, purged.full_name, purged.firm_name], ['', '', '']);
  assert.equal(await count(`select count(*) n from waitlist_tokens where registration_id = $1`, [stale.id]), 0);
  const retained = await w.db.admin.query(`select id, idempotency_key, status, mode, created_at from platform_messages where idempotency_key in ($1,$2,$3) order by idempotency_key`, ['demo-retention:' + stale.id, 'demo-review:' + stale.id, 'client-preserve:' + stale.id]);
  assert.deepEqual(retained, beforePurge, 'retention preserves delivery/idempotency audit metadata');
  const [redacted] = await w.db.admin.query(`select recipient from platform_messages where idempotency_key = $1`, ['demo-retention:' + stale.id]);
  assert.equal(redacted.recipient, '');
  const [body] = await w.db.admin.query(`select data from mock_provider_state where provider = 'email' and idempotency_key = $1`, ['demo-review:' + stale.id]);
  assert.equal(body.data.redacted, true); assert.doesNotMatch(JSON.stringify(body.data), /https?:|token=|sample-firm[.]example/);
  const inbox = await mockInbox(w.db, 'stale@sample-firm.example');
  assert.deepEqual(inbox.map(x => x.data.kind), ['client_invoice'], 'lead verification bodies are removed, firm/client mail is untouched');
});

test('demo rate limits share the existing per-client and normalized-email budgets', async () => {
  const [r] = await w.db.admin.query(`select count(*)::int n from rate_limits where bucket like 'wl:ip:%'`); assert.ok(r.n > 0);
  const email = 'limited@sample-firm.example';
  const v = WL.validateDemo(new URLSearchParams(fields({ email }))); assert.ok(v.ok);
  for (let i = 0; i < 3; i++) assert.notEqual(await WL.requestDemo(w.db, v.value, base), 'throttled');
  assert.equal(await WL.requestDemo(w.db, v.value, base), 'throttled');
  await w.db.admin.query(`update rate_limits set hits = 20 where bucket like 'wl:ip:%'`);
  assert.equal((await post('/request-demo', fields({ email: 'ip-limited@sample-firm.example' }))).status, 429);
});
