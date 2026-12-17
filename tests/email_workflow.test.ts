// Branded lead mail still uses the existing consent/token/qualification pipeline.
// All recipients, domains and scheduling details in this suite are synthetic.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../src/db/client.ts';
import type { AddressInfo } from 'node:net';
import { mockInbox, retryFailed } from '../src/platform/email.ts';
import * as WL from '../src/platform/waitlist.ts';
import { createApp } from '../src/http/server.ts';
import { formToken, hashToken } from '../src/core/secrets.ts';
import { person, world, type World } from './helpers.ts';

let w: World;
const PUBLIC = 'https://fido.integration.example', ADMIN = 'https://admin.integration.example';
const REVIEW = 'review@sample-firm.example';
const SETTINGS = { FIDO_EMAIL_MODE: 'mock', FIDO_EMAIL_PUBLIC_ORIGIN: PUBLIC, FIDO_EMAIL_ADMIN_ORIGIN: ADMIN,
  FIDO_PUBLIC_URL: ADMIN, FIDO_DEMO_REVIEW_EMAIL: REVIEW, FIDO_EMAIL_REPLY_TO: 'coordination@sample-firm.example' };
const previous = Object.fromEntries(Object.keys(SETTINGS).map(k => [k, process.env[k]]));
before(async () => { Object.assign(process.env, SETTINGS); w = await world(); });
after(async () => {
  await w?.db.close();
  for (const [k, v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});
const rows = (sql: string, p: unknown[] = []) => w.db.admin.query(sql, p);
const count = async (sql: string, p: unknown[] = []) => Number((await rows(sql, p))[0].n);
const inbox = async (to: string) => (await mockInbox(w.db, to)).map(x => x.data as Record<string, any>);
const tokenOf = (body: string, kind = 'verify') => new RegExp(`${kind}\\?token=([\\w-]+)`).exec(body)![1];
const demo = (email: string, name = 'Quinn Sample'): WL.DemoRequest => ({ email, name, size: '2-5', role: 'owner', bottleneck: 'coordination' });
const register = (email: string, name = 'Ada Sample') => WL.register(w.db, { email, fullName: name, firmName: 'Fictional Sample Firm',
  firmSize: 'solo', role: 'owner', platform: 'none', interests: ['early_access'], jurisdiction: null, practiceArea: null,
  contactConsent: true, marketingConsent: false }, 'https://untrusted.invalid');
const leadFor = async (email: string) => (await rows(`select * from waitlist_registrations where email_norm = $1`, [WL.normalizeEmail(email)]))[0];
const admin = <T>(fn: (q: any) => Promise<T>) => w.db.tx({ firmId: null, personId: person('morgan') }, fn);

function reviewFailure(kind = 'demo_review', observe?: (message: Record<string, any>) => void): Db {
  return { ...w.db, admin: { query: async (sql: string, params?: unknown[]) => {
    if (/insert into mock_provider_state/i.test(sql) && typeof params?.[1] === 'string') {
      const message = JSON.parse(params[1]);
      if (message.kind === kind) { observe?.(message); throw new Error('Synthetic notification transport failure'); }
    }
    return w.db.admin.query(sql, params);
  } } } as Db;
}

test('demo verification and staff review are branded, escaped and bound to the durable original lead', async () => {
  const email = 'branded-demo@sample-firm.example', name = 'Quinn <img src=x onerror=alert(1)>';
  assert.equal(await WL.requestDemo(w.db, demo(email, name), 'https://untrusted.invalid'), 'created');
  const lead = await leadFor(email), [customer] = await inbox(email);
  assert.equal(customer.subject, 'Confirm your Fido demo request');
  assert.ok(customer.preheader && customer.html);
  assert.match(customer.html, /SIMULATED DELIVERY/);
  assert.equal(customer.simulated, true);
  assert.match(customer.text, /24 hours/);
  assert.match(customer.text, /no meeting|not.*scheduled/i);
  assert.match(customer.text, new RegExp(PUBLIC + '/early-access/verify\\?token='));
  assert.match(customer.text, /unsubscribe\?token=/);
  assert.match(customer.html, /\/assets\/fido-mark\.png/);
  assert.doesNotMatch(customer.html, /<img src=x|untrusted\.invalid|vercel\.app/);
  assert.match(customer.html, /&lt;img/);
  const [review] = (await inbox(REVIEW)).filter(m => m.idempotencyKey === 'demo-review:' + lead.id || m.text.includes(lead.id));
  assert.ok(review);
  assert.equal(review.subject, 'New Fido demo request — review required');
  for (const detail of [name, email, '2–5 people', 'Managing Partner', 'Matter coordination']) assert.ok(review.text.includes(detail), detail);
  assert.match(review.text, /registered/i);
  assert.match(review.text, /verif|qualif/i);
  assert.ok(review.text.includes(ADMIN + '/app/platform/waitlist/' + lead.id));
  assert.match(review.html, /&lt;img/);
  assert.doesNotMatch(review.html, /<img src=x/);
  assert.equal(await count(`select count(*) n from waitlist_events where registration_id = $1 and note like 'request-demo form%'`, [lead.id]), 1);
  assert.equal(await count(`select count(*) n from consent_events where registration_id = $1 and source = 'request-demo form' and granted`, [lead.id]), 1);
  assert.equal(await count(`select count(*) n from waitlist_demos where registration_id = $1`, [lead.id]), 0);
});

test('verification tokens remain hashed, 24-hour, single-use and superseded on resend', async () => {
  const email = 'verification-demo@sample-firm.example';
  await WL.requestDemo(w.db, demo(email), PUBLIC);
  const first = (await inbox(email))[0], oldToken = tokenOf(first.text);
  const originalUnsubscribe = tokenOf(first.text, 'unsubscribe');
  assert.equal(await count(`select count(*) n from waitlist_tokens where token_hash = $1`, [oldToken]), 0);
  const lead = await leadFor(email);
  const [ttl] = await rows(`select extract(epoch from expires_at - created_at) seconds from waitlist_tokens where registration_id = $1 and purpose = 'verify'`, [lead.id]);
  assert.equal(Number(ttl.seconds), 86_400);
  await WL.requestDemo(w.db, demo(email), PUBLIC);
  assert.equal(await WL.verify(w.db, oldToken), false);
  const fresh = (await inbox(email))[0], newToken = tokenOf(fresh.text);
  assert.notEqual(newToken, oldToken);
  assert.equal(await WL.verify(w.db, newToken), true);
  assert.equal(await WL.verify(w.db, newToken), false);
  assert.equal(await WL.verify(w.db, 'invalid'), false);
  assert.equal(await WL.unsubscribe(w.db, originalUnsubscribe), true, 'resending verification never invalidates the original opt-out link');
  const expiredEmail = 'expired-demo@sample-firm.example';
  await WL.requestDemo(w.db, demo(expiredEmail), PUBLIC);
  const expiredToken = tokenOf((await inbox(expiredEmail))[0].text);
  await rows(`update waitlist_tokens set expires_at = now() - interval '1 second' where registration_id = $1 and purpose = 'verify'`, [(await leadFor(expiredEmail)).id]);
  assert.equal(await WL.verify(w.db, expiredToken), false);
});

test('concurrent verification resends keep a usable opt-out when the creation email is superseded', async () => {
  for (const form of ['demo', 'early-access']) {
    const email = `concurrent-optout-${form}@sample-firm.example`;
    const submit = (db: Db) => form === 'demo' ? WL.requestDemo(db, demo(email), PUBLIC) : WL.register(db, {
      email, fullName: 'Concurrent Sample Contact', firmName: 'Sample Firm', firmSize: 'solo', role: 'owner', platform: 'none',
      interests: ['early_access'], jurisdiction: null, practiceArea: null, contactConsent: true, marketingConsent: false,
    }, PUBLIC);
    let created!: () => void, resume!: () => void;
    const committed = new Promise<void>(resolve => { created = resolve; });
    const released = new Promise<void>(resolve => { resume = resolve; });
    const paused = { ...w.db, tx: async (ctx: any, fn: any) => {
      const result: any = await w.db.tx(ctx, fn), outcome = result?.[0]?.o;
      // Pause only after the first registration transaction committed, so both
      // resends can supersede its verification token before any original mail.
      if (outcome === 'created' || outcome?.outcome === 'created') { created(); await released; }
      return result;
    } } as Db;
    const first = submit(paused);
    await committed;
    try { await Promise.all([submit(w.db), submit(w.db)]); }
    finally { resume(); await first; }
    const messages = await inbox(email);
    assert.ok(messages.length > 0, form);
    for (const mail of messages) assert.match(mail.text, /unsubscribe\?token=[\w-]+/, form);
    const lead = await leadFor(email);
    const tokens = await rows(`select token_hash,expires_at=created_at+interval '3 years' correct_ttl,used_at
      from waitlist_tokens where registration_id=$1 and purpose='unsubscribe'`, [lead.id]);
    assert.equal(tokens.length, 3, form);
    assert.ok(tokens.every(t => t.correct_ttl && !t.used_at), form);
    const [active] = await rows(`select token_hash from waitlist_tokens where registration_id=$1 and purpose='verify' and used_at is null and expires_at>now()`, [lead.id]);
    const latest = messages.find(m => hashToken(tokenOf(m.text)) === active.token_hash)!;
    assert.ok(latest, 'the currently valid verification email reaches the simulated inbox');
    const unsubscribe = tokenOf(latest.text, 'unsubscribe');
    assert.ok(tokens.every(t => t.token_hash !== unsubscribe), 'only token hashes are persisted');
    assert.equal(await WL.verify(w.db, tokenOf(latest.text)), true, form);
    assert.equal(await WL.unsubscribe(w.db, unsubscribe), true, form);
    assert.equal((await leadFor(email)).contact_consent_at, null, form);
    assert.equal((await leadFor(email)).status, 'unsubscribed', form);
    const before = await count(`select count(*) n from waitlist_tokens where registration_id=$1`, [lead.id]);
    assert.equal(await submit(w.db), 'throttled', 'resends retain the shared email rate budget');
    assert.equal(await count(`select count(*) n from waitlist_tokens where registration_id=$1`, [lead.id]), before);
  }
});

test('a pending resend cannot mint an opt-out token after withdrawal or retention', async () => {
  for (const change of ['withdrawal', 'retention']) {
    const email = `no-optout-recreation-${change}@sample-firm.example`;
    await WL.requestDemo(w.db, demo(email), PUBLIC);
    const lead = await leadFor(email), original = (await inbox(email))[0];
    let entered!: () => void, resume!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const released = new Promise<void>(resolve => { resume = resolve; });
    const paused = { ...w.db, admin: { query: async (sql: string, params?: unknown[]) => {
      if (/insert into waitlist_tokens/i.test(sql) && sql.includes("'unsubscribe'")) { entered(); await released; }
      return w.db.admin.query(sql, params);
    } } } as Db;
    const resending = WL.requestDemo(paused, demo(email), PUBLIC);
    await ready;
    let expected!: number;
    try {
      if (change === 'withdrawal') await WL.unsubscribe(w.db, tokenOf(original.text, 'unsubscribe'));
      else {
        await rows(`update waitlist_registrations set created_at=now()-interval '40 days' where id=$1`, [lead.id]);
        await rows(`select waitlist_purge()`);
      }
      expected = await count(`select count(*) n from waitlist_tokens where registration_id=$1`, [lead.id]);
    } finally { resume(); }
    await resending;
    assert.equal(await count(`select count(*) n from waitlist_tokens where registration_id=$1`, [lead.id]), expected, change);
    assert.equal((await inbox(email)).length, change === 'retention' ? 0 : 1, 'no new verification is sent without its persisted opt-out');
  }
});

test('early-access branding preserves unsubscribe, no marketing opt-in and withdrawn consent', async () => {
  const email = 'early-brand@sample-firm.example';
  await register(email, 'Ada <script>alert(1)</script>');
  const [mail] = await inbox(email), lead = await leadFor(email);
  assert.equal(mail.subject, 'Confirm your Fido early-access request');
  assert.match(mail.html, /&lt;script&gt;/);
  assert.doesNotMatch(mail.html, /<script\b/i);
  assert.match(mail.text, /24 hours/);
  assert.ok(mail.text.includes(PUBLIC + '/early-access/verify?token='));
  assert.equal(lead.marketing_consent, false);
  const unsubscribe = tokenOf(mail.text, 'unsubscribe');
  assert.equal(await WL.unsubscribe(w.db, unsubscribe), true);
  assert.equal(await WL.unsubscribe(w.db, unsubscribe), true);
  const before = await count(`select count(*) n from platform_messages where recipient = $1`, [email]);
  assert.equal(await register(email), 'noop');
  assert.equal(await WL.requestDemo(w.db, demo(email), PUBLIC), 'noop');
  assert.equal(await count(`select count(*) n from platform_messages where recipient = $1`, [email]), before);
  assert.equal((await leadFor(email)).contact_consent_at, null);
});

test('duplicate aliases preserve original profile and one internal review notification', async () => {
  const email = 'first-profile@sample-firm.example';
  await register(email, 'Original Contact');
  await WL.verify(w.db, tokenOf((await inbox(email))[0].text));
  await WL.requestDemo(w.db, demo('first-profile+campaign@sample-firm.example', 'Unverified replacement'), PUBLIC);
  const lead = await leadFor(email), key = 'demo-review:' + lead.id;
  const [review] = (await inbox(REVIEW)).filter(m => m.text.includes(lead.id));
  assert.ok(review.text.includes('Original Contact'));
  assert.ok(review.text.includes(email));
  assert.doesNotMatch(review.text, /Unverified replacement/);
  await WL.requestDemo(w.db, demo(email, 'Second replacement'), PUBLIC);
  assert.equal(await count(`select count(*) n from platform_messages where idempotency_key = $1`, [key]), 1);
  assert.equal((await leadFor(email)).full_name, 'Original Contact');
});

test('staff queue survives notification failure; explicit retry replays the original immutable message once', async () => {
  const email = 'transport-failed@sample-firm.example';
  assert.equal(await WL.requestDemo(reviewFailure(), demo(email, 'Original Notification Contact'), PUBLIC), 'created');
  const lead = await leadFor(email), key = 'demo-review:' + lead.id;
  assert.equal((await rows(`select status from platform_messages where idempotency_key = $1`, [key]))[0].status, 'failed');
  assert.ok((await admin(q => WL.queue(q))).some((r: any) => r.id === lead.id));
  await WL.verify(w.db, tokenOf((await inbox(email))[0].text));
  await WL.requestDemo(w.db, demo(email, 'Later Untrusted Contact'), PUBLIC);
  assert.equal(await retryFailed(w.db, key), 'sent');
  const [review] = (await inbox(REVIEW)).filter(m => m.text.includes(lead.id));
  assert.ok(review.text.includes('Original Notification Contact'));
  assert.doesNotMatch(review.text, /Later Untrusted Contact/);
  assert.match(review.text, /registered/i, 'retry uses the original status, not the later verified state');
  assert.notEqual(await retryFailed(w.db, key), 'sent');
  assert.equal((await inbox(REVIEW)).filter(m => m.text.includes(lead.id)).length, 1);
});

test('notification failure keeps HTTP acceptance generic through 303 and the durable review queue', async () => {
  const server = createApp(reviewFailure(), w.blobs);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const email = 'http-failed-notification@sample-firm.example';
  try {
    const submit = () => fetch(base + '/request-demo', { method: 'POST', redirect: 'manual',
      headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, name: 'HTTP Sample Contact', size: '2-5', role: 'owner', bottleneck: 'coordination', privacy: 'yes', ft: formToken(Date.now() - 5000) }) });
    const response = await submit();
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/request-demo/thank-you');
    assert.equal((await submit()).headers.get('location'), response.headers.get('location'));
    const thanks = await fetch(base + response.headers.get('location'));
    assert.equal(thanks.status, 200);
    const page = await thanks.text();
    assert.match(page, /[Nn]o meeting|not.*booked|not.*scheduled/);
    assert.ok(!page.includes(email));
    const lead = await leadFor(email);
    assert.ok((await admin(q => WL.queue(q))).some((r: any) => r.id === lead.id));
    assert.equal((await rows(`select status from platform_messages where idempotency_key = $1`, ['demo-review:' + lead.id]))[0].status, 'failed');
    assert.equal(await count(`select count(*) n from waitlist_events where registration_id = $1 and note like 'request-demo form%'`, [lead.id]), 1);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('withdrawal prevents replay of a previously failed notification', async () => {
  const email = 'no-replay@sample-firm.example';
  await WL.requestDemo(reviewFailure(), demo(email), PUBLIC);
  const lead = await leadFor(email), [mail] = await inbox(email);
  await WL.unsubscribe(w.db, tokenOf(mail.text, 'unsubscribe'));
  assert.notEqual(await retryFailed(w.db, 'demo-review:' + lead.id), 'sent');
  assert.equal((await inbox(REVIEW)).filter(m => m.text.includes(lead.id)).length, 0);
});

test('a failed verification is not replayed after its token is superseded or used', async () => {
  const supersededEmail = 'superseded-verification@sample-firm.example';
  await WL.requestDemo(reviewFailure('waitlist_verify'), demo(supersededEmail), PUBLIC);
  const [failed] = await rows(`select idempotency_key from platform_messages where recipient = $1 and kind = 'waitlist_verify' and status = 'failed'`, [supersededEmail]);
  await WL.requestDemo(w.db, demo(supersededEmail), PUBLIC);
  const before = (await inbox(supersededEmail)).length;
  assert.equal(before, 1);
  assert.notEqual(await retryFailed(w.db, failed.idempotency_key), 'sent');
  assert.equal((await inbox(supersededEmail)).length, before);

  const usedEmail = 'used-verification@sample-firm.example';
  let acceptedText: string | undefined;
  // Model an uncertain provider result: it received the message but the transport
  // reported failure. Capture only this synthetic test body's text in memory.
  await WL.requestDemo(reviewFailure('waitlist_verify', m => { acceptedText = m.text; }), demo(usedEmail), PUBLIC);
  assert.ok(acceptedText);
  const [used] = await rows(`select idempotency_key from platform_messages where recipient = $1 and kind = 'waitlist_verify' and status = 'failed'`, [usedEmail]);
  assert.equal(await WL.verify(w.db, tokenOf(acceptedText)), true);
  assert.notEqual(await retryFailed(w.db, used.idempotency_key), 'sent');
  assert.deepEqual(await inbox(usedEmail), []);
});

test('a failed proposal is not replayed after rescheduling, cancellation or platform-role revocation', async () => {
  for (const change of ['rescheduled', 'cancelled', 'actor-revoked']) {
    const email = `stale-proposal-${change}@sample-firm.example`;
    await WL.requestDemo(w.db, demo(email), PUBLIC);
    const lead = await leadFor(email);
    await WL.verify(w.db, tokenOf((await inbox(email))[0].text));
    await admin(q => WL.transition(q, lead.id, 'qualified', 'Synthetic staff review'));
    const input = { when: new Date(Date.now() + 3 * 86_400_000).toISOString(), durationMin: 30, channel: 'video' };
    const failed = await WL.scheduleDemo(reviewFailure('demo_scheduled'), { personId: person('morgan') }, lead.id, input);
    assert.equal(failed.emailed, false);
    if (change === 'rescheduled') await WL.scheduleDemo(w.db, { personId: person('morgan') }, lead.id,
      { ...input, when: new Date(Date.now() + 4 * 86_400_000).toISOString() });
    if (change === 'cancelled') await admin(q => WL.recordDemoOutcome(q, lead.id, 'cancelled', 'Synthetic cancellation'));
    if (change === 'actor-revoked') await rows(`update platform_staff set revoked_at = now() where person_id = $1`, [person('morgan')]);
    try {
      const before = (await inbox(email)).filter(m => m.kind === 'demo_scheduled').length;
      assert.notEqual(await retryFailed(w.db, 'demo:' + failed.demoId), 'sent', change);
      assert.equal((await inbox(email)).filter(m => m.kind === 'demo_scheduled').length, before, change);
    } finally {
      if (change === 'actor-revoked') await rows(`update platform_staff set revoked_at = null where person_id = $1`, [person('morgan')]);
    }
  }
});

test('a hand-entered demo time sends only a proposal and carries an explicit confirmation blocker', async () => {
  const email = 'proposed-time@sample-firm.example';
  await WL.requestDemo(w.db, demo(email), PUBLIC);
  const lead = await leadFor(email);
  await WL.verify(w.db, tokenOf((await inbox(email))[0].text));
  await admin(q => WL.transition(q, lead.id, 'qualified', 'Synthetic staff review'));
  const proposed = await WL.scheduleDemo(w.db, { personId: person('morgan') }, lead.id,
    { when: new Date(Date.now() + 3 * 86_400_000).toISOString(), durationMin: 30, channel: 'video' });
  assert.equal(proposed.emailed, true);
  assert.equal(proposed.bookingConfirmed, false);
  assert.match(proposed.confirmationBlocker, /independently verified calendar provider/);
  const mail = (await inbox(email)).find(m => m.kind === 'demo_scheduled')!;
  assert.equal(mail.subject, 'Proposed time for your Fido demonstration');
  assert.match(mail.text, /UTC/);
  assert.match(mail.text, /30 minutes/);
  assert.match(mail.text, /No calendar booking is confirmed\./);
  assert.match(mail.html, /No calendar booking is confirmed\./);
  assert.doesNotMatch(mail.subject, /confirmed/i);
  assert.match(mail.text, /client or matter information/);
  assert.equal(await count(`select count(*) n from platform_messages where idempotency_key = $1`, ['demo:' + proposed.demoId]), 1);
});

test('lead retention removes branded HTML and links while preserving delivery audit identity', async () => {
  const email = 'retained-brand@sample-firm.example';
  await WL.requestDemo(w.db, demo(email, 'Retention Sample Contact'), PUBLIC);
  const lead = await leadFor(email), [mail] = await inbox(email), rawToken = tokenOf(mail.text);
  const [before] = await rows(`select id,idempotency_key,mode,status,created_at from platform_messages where idempotency_key = $1`, ['demo-review:' + lead.id]);
  await rows(`update waitlist_registrations set created_at = now() - interval '40 days' where id = $1`, [lead.id]);
  await rows(`select waitlist_purge()`);
  const [after] = await rows(`select id,idempotency_key,mode,status,created_at from platform_messages where idempotency_key = $1`, ['demo-review:' + lead.id]);
  assert.deepEqual(after, before);
  const bodies = await rows(`select s.data from mock_provider_state s join platform_messages p on p.idempotency_key = s.idempotency_key
    where p.idempotency_key = $1`, ['demo-review:' + lead.id]);
  assert.ok(bodies.every(r => r.data.redacted === true));
  assert.doesNotMatch(JSON.stringify(bodies), /Retention Sample Contact|retained-brand|https?:|<html|<table/);
  assert.equal(await WL.verify(w.db, rawToken), false);
  assert.notEqual(await retryFailed(w.db, 'demo-review:' + lead.id), 'sent');
});

test('retention winning during a pending retry cannot recreate a mock body or falsely report sent', async () => {
  const email = 'pending-retention@sample-firm.example';
  await WL.requestDemo(reviewFailure(), demo(email, 'Pending Retention Contact'), PUBLIC);
  const lead = await leadFor(email), key = 'demo-review:' + lead.id;
  let entered!: () => void, resume!: () => void;
  const atEffect = new Promise<void>(resolve => { entered = resolve; });
  const released = new Promise<void>(resolve => { resume = resolve; });
  const paused = { ...w.db, admin: { query: async (sql: string, params?: unknown[]) => {
    if (/insert into mock_provider_state/i.test(sql) && typeof params?.[1] === 'string' && JSON.parse(params[1]).kind === 'demo_review') {
      entered(); await released;
    }
    return w.db.admin.query(sql, params);
  } } } as Db;
  const sending = retryFailed(paused, key);
  await atEffect;
  try {
    await rows(`update waitlist_registrations set created_at = now() - interval '40 days' where id = $1`, [lead.id]);
    await rows(`select waitlist_purge()`);
  } finally { resume(); }
  const outcome = await sending;
  const [ledger] = await rows(`select status,recipient,payload_enc from platform_messages where idempotency_key = $1`, [key]);
  assert.equal(ledger.recipient, '');
  assert.equal(ledger.payload_enc, null);
  const bodies = await rows(`select data from mock_provider_state where provider='email' and idempotency_key=$1`, [key]);
  assert.ok(bodies.every(r => r.data.redacted === true), 'an in-flight retry must not recreate purged lead content');
  assert.doesNotMatch(JSON.stringify(bodies), /Pending Retention Contact|pending-retention|https?:|<html|<table/);
  assert.notEqual(outcome, 'sent');
});

test('unconfigured internal recipient leaves a durable staff queue without an invented address', async () => {
  delete process.env.FIDO_DEMO_REVIEW_EMAIL;
  try {
    const email = 'no-review-address@sample-firm.example';
    await WL.requestDemo(w.db, demo(email), PUBLIC);
    const lead = await leadFor(email);
    assert.ok((await admin(q => WL.queue(q))).some((r: any) => r.id === lead.id));
    assert.equal(await count(`select count(*) n from platform_messages where idempotency_key = $1`, ['demo-review:' + lead.id]), 0);
  } finally { process.env.FIDO_DEMO_REVIEW_EMAIL = REVIEW; }
});

test('an unapproved preview origin never becomes a customer email link or logo host', async () => {
  delete process.env.FIDO_EMAIL_PUBLIC_ORIGIN;
  try {
    const email = 'no-public-origin@sample-firm.example';
    await WL.requestDemo(w.db, demo(email), 'https://private-fido-preview.vercel.app');
    const [mail] = await inbox(email);
    assert.doesNotMatch(mail.text + mail.html, /private-fido-preview|vercel\.app|\/early-access\/verify\?token=|<img/);
    assert.match(mail.html, /aria-disabled="true"/);
    assert.ok((await leadFor(email)).id);
  } finally { process.env.FIDO_EMAIL_PUBLIC_ORIGIN = PUBLIC; }
});
