// Delivery regressions use a fresh isolated database and injected in-memory transports.
// No external provider, real recipient, credential or hosted configuration is involved.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { migrate, type Db } from '../src/db/client.ts';
import { freshDb } from './helpers.ts';
import { deliver, retryFailed, type EmailProvider, type Message } from '../src/platform/email.ts';
import { emailAddress, emailBrand, emailOrigin, requireEmailSender } from '../src/platform/email_config.ts';
import { resendEmail } from '../src/providers/adapters.ts';
import { ProviderError } from '../src/providers/http.ts';
import { preflight } from '../src/ops/health.ts';
import { hashToken, unseal } from '../src/core/secrets.ts';

let db: Db;
before(async () => { db = await freshDb(); await migrate(db); });
after(async () => { await db?.close(); });
const row = async (key: string) => (await db.admin.query(`select * from platform_messages where idempotency_key=$1`, [key]))[0];
const message = (over: Partial<Message> = {}): Message => ({ kind: 'waitlist_verify', to: 'recipient@synthetic.example',
  subject: 'Synthetic transactional message', text: 'Synthetic plain-text message.', html: '<p>Synthetic HTML message.</p>',
  preheader: 'Synthetic preview only', replyTo: 'reply@synthetic.example', idempotencyKey: 'email-test:' + randomUUID(), ...over });
const failedProvider = (over: Partial<EmailProvider> = {}): EmailProvider => ({ mode: 'mock', identity: 'synthetic-transport',
  async send() { throw new Error('Synthetic transport is unavailable.'); }, ...over });
const liveEnv = (over: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ FIDO_ENV: 'test', FIDO_LIVE_PROVIDERS: 'resend',
  RESEND_API_KEY: 'synthetic_' + randomBytes(18).toString('hex'), FIDO_EMAIL_FROM: 'Fido <sender@synthetic.example>',
  FIDO_EMAIL_VERIFIED_DOMAIN: 'synthetic.example', FIDO_EMAIL_PUBLIC_ORIGIN: 'https://public.synthetic.example',
  FIDO_EMAIL_REPLY_TO: 'coordination@synthetic.example', RESEND_BASE_URL: 'http://127.0.0.1:9911', ...over });
function latch() {
  let open!: () => void;
  const promise = new Promise<void>(resolve => { open = resolve; });
  return { promise, open };
}

test('customer origin never falls back to request hosts or private previews; safe mock fixtures remain usable', () => {
  for (const host of ['https://attacker.com', 'https://preview-branch.vercel.app', 'https://app.customer.com']) {
    const b = emailBrand(host, { FIDO_EMAIL_MODE: 'mock', FIDO_PUBLIC_URL: 'https://private-admin.vercel.app' });
    assert.equal(b.publicOrigin, undefined); assert.equal(b.adminOrigin, 'https://private-admin.vercel.app'); assert.equal(b.simulated, true);
  }
  for (const fixture of ['http://127.0.0.1:4173', 'http://localhost:4173', 'http://[::1]:4173',
    'https://sample.example', 'https://sample.test', 'https://sample.invalid'])
    assert.equal(emailBrand(fixture, { FIDO_EMAIL_MODE: 'mock' }).publicOrigin, fixture);
  const explicit = emailBrand('https://host-header.attacker.com', { FIDO_EMAIL_MODE: 'mock',
    FIDO_EMAIL_PUBLIC_ORIGIN: 'https://public.synthetic.example', FIDO_EMAIL_ADMIN_ORIGIN: 'https://protected-admin.vercel.app' });
  assert.equal(explicit.publicOrigin, 'https://public.synthetic.example'); assert.equal(explicit.adminOrigin, 'https://protected-admin.vercel.app');
  assert.throws(() => emailBrand('https://sample.test', { FIDO_EMAIL_MODE: 'live' }), /FIDO_EMAIL_PUBLIC_ORIGIN/);
  assert.throws(() => emailOrigin('http://localhost:4173', false));
});

test('configured origins, legal links, sender and reply-to reject unsafe URI or header input', () => {
  for (const unsafe of ['javascript:alert(1)', 'data:text/plain,test', '//public.example', 'https://user:pass@public.example',
    'https://public.example/path', 'https://public.example/?next=x', 'https://public.example/#fragment',
    'https://private-preview.vercel.app', 'https://private-preview.vercel.app.', 'https://publi\nc.example.com', 'https://publi\tc.example.com'])
    assert.throws(() => emailOrigin(unsafe, true), 'unsafe configured origin accepted');
  for (const unsafe of ['https://public.example\r\n', 'https://publi\nc.example.com'])
    assert.throws(() => emailBrand('', { FIDO_EMAIL_MODE: 'mock', FIDO_EMAIL_PUBLIC_ORIGIN: unsafe }));
  for (const value of ['recipient@synthetic.example\r\nBcc:other@synthetic.example', 'recipient@synthetic.example\r\n',
    'recipient@synthetic.example, other@synthetic.example', 'recipient@synthetic.example\u0000'])
    assert.throws(() => emailAddress(value));
  assert.throws(() => requireEmailSender(liveEnv({ FIDO_EMAIL_FROM: 'Fido\u0000 <sender@synthetic.example>' }), true));
  assert.throws(() => emailBrand('', { FIDO_EMAIL_MODE: 'mock', FIDO_EMAIL_PUBLIC_ORIGIN: 'https://public.example',
    FIDO_EMAIL_REPLY_TO: 'reply@synthetic.example\r\nBcc:other@synthetic.example' }));
  for (const value of ['https://attacker.example/privacy', 'javascript:alert(1)', 'https://public.example/privacy?token=secret'])
    assert.throws(() => emailBrand('', { FIDO_EMAIL_MODE: 'mock', FIDO_EMAIL_PUBLIC_ORIGIN: 'https://public.example', FIDO_EMAIL_PRIVACY_URL: value }));
});

test('live sender approval is separate from provider selection and the configured verified domain must match exactly', () => {
  const env = liveEnv();
  assert.equal(requireEmailSender(env, true).from, env.FIDO_EMAIL_FROM);
  assert.throws(() => resendEmail({ ...env, FIDO_LIVE_PROVIDERS: '' }), /needs approval/);
  assert.throws(() => resendEmail({ ...env, FIDO_EMAIL_VERIFIED_DOMAIN: '' }), /VERIFIED_DOMAIN/);
  assert.throws(() => resendEmail({ ...env, FIDO_EMAIL_VERIFIED_DOMAIN: 'different.example' }), /matching/);
  assert.throws(() => resendEmail({ ...env, FIDO_EMAIL_FROM: 'Fido <sender@sub.synthetic.example>' }), /matching/);
  assert.throws(() => resendEmail({ ...env, FIDO_EMAIL_PUBLIC_ORIGIN: '' }), /PUBLIC_ORIGIN/);
  const issues = preflight({ FIDO_ENV: 'production', FIDO_EMAIL_MODE: 'live' });
  assert.ok(issues.some(v => /FIDO_EMAIL_MODE=live needs "resend"/.test(v)));
  const domainIssues = preflight({ FIDO_ENV: 'production', FIDO_EMAIL_MODE: 'live', FIDO_EMAIL_FROM: 'Fido <sender@example.com>' });
  assert.ok(domainIssues.some(v => /FIDO_EMAIL_VERIFIED_DOMAIN/.test(v)));
  const originIssues = preflight({ FIDO_ENV: 'production', FIDO_EMAIL_MODE: 'live', FIDO_EMAIL_FROM: 'Fido <sender@example.com>',
    FIDO_EMAIL_VERIFIED_DOMAIN: 'example.com' });
  assert.ok(originIssues.some(v => /FIDO_EMAIL_PUBLIC_ORIGIN/.test(v)));
  const approved = preflight({ FIDO_ENV: 'production', FIDO_EMAIL_MODE: 'live', FIDO_LIVE_PROVIDERS: 'resend', RESEND_API_KEY: 'synthetic-key',
    RESEND_WEBHOOK_SECRETS: 'synthetic-webhook', FIDO_EMAIL_FROM: 'Fido <sender@example.com>', FIDO_EMAIL_VERIFIED_DOMAIN: 'example.com',
    FIDO_EMAIL_PUBLIC_ORIGIN: 'https://public.example.com' });
  assert.equal(approved.filter(v => /FIDO_EMAIL|RESEND|resend|Customer email/.test(v)).length, 0, 'unrelated production gates remain separate');
});

test('injected Resend transport receives html, text, reply_to and stable idempotency; receipt is retained without retry payload', async () => {
  const seen: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const transport: typeof fetch = async (input, init) => {
    seen.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    return Response.json({ id: 'synthetic-receipt-001' }, { status: 201 });
  };
  const env = liveEnv(), provider = resendEmail(env, transport), m = message();
  assert.equal(await deliver(db, m, provider), 'sent');
  assert.equal(await deliver(db, { ...m, text: 'Changed duplicate content' }, provider), 'duplicate');
  assert.equal(seen.length, 1); assert.equal(seen[0].url, 'http://127.0.0.1:9911/emails');
  assert.equal(seen[0].headers.get('authorization'), 'Bearer ' + env.RESEND_API_KEY);
  assert.equal(seen[0].headers.get('idempotency-key'), m.idempotencyKey);
  assert.deepEqual(seen[0].body, { from: env.FIDO_EMAIL_FROM, to: [m.to], subject: m.subject, text: m.text, html: m.html, reply_to: m.replyTo });
  const saved = await row(m.idempotencyKey);
  assert.equal(saved.provider_message_id, 'synthetic-receipt-001'); assert.equal(saved.mode, 'live');
  assert.equal(saved.status, 'sent'); assert.equal(saved.attempts, 1); assert.equal(saved.payload_enc, null);
  assert.equal(saved.lease_token, null); assert.equal(saved.lease_until, null);
  assert.equal(provider.identity, resendEmail(env, transport).identity);
  assert.notEqual(provider.identity, resendEmail({ ...env, RESEND_API_KEY: 'rotated-synthetic-key' }, transport).identity);
  assert.notEqual(provider.identity, resendEmail({ ...env, FIDO_EMAIL_REPLY_TO: 'other@example.test' }, transport).identity);
  assert.notEqual(provider.identity, resendEmail({ ...env, FIDO_EMAIL_PUBLIC_ORIGIN: 'https://other.example.test' }, transport).identity);
});

test('provider success without a receipt is uncertain and never recorded as accepted delivery', async () => {
  let calls = 0;
  const provider = resendEmail(liveEnv(), async () => { calls++; return Response.json({ accepted: true }); });
  const m = message();
  assert.equal(await deliver(db, m, provider), 'failed');
  assert.equal(calls, 1);
  const saved = await row(m.idempotencyKey);
  assert.equal(saved.status, 'failed'); assert.equal(saved.provider_message_id, null);
  assert.match(saved.error, /uncertain=true/); assert.ok(saved.payload_enc);
});

test('failed messages retain only encrypted original payload and retries cannot replace content or retain provider diagnostics', async () => {
  const verificationToken = randomBytes(24).toString('base64url'), diagnosticSecret = randomBytes(30).toString('base64url');
  const m = message({ text: 'Secure synthetic link: https://public.example/verify?token=' + verificationToken });
  const failure = failedProvider({ async send() { throw new ProviderError('password=' + diagnosticSecret + '; token=' + verificationToken, 401, false, true); } });
  assert.equal(await deliver(db, m, failure), 'failed');
  const before = await row(m.idempotencyKey), serialized = JSON.stringify(before);
  assert.ok(before.payload_enc); assert.equal(serialized.includes(verificationToken), false);
  assert.equal(serialized.includes(diagnosticSecret), false); assert.match(before.error, /HTTP 401; retryable=false; uncertain=true/);
  assert.deepEqual(JSON.parse(unseal(before.payload_enc, 'email:' + m.idempotencyKey)), m);
  const received: Message[] = [];
  const retry = failedProvider({ async send(_db, original) { received.push(original); return { id: 'synthetic-retry-receipt' }; } });
  assert.equal(await deliver(db, { ...m, to: 'changed@synthetic.example', text: 'Replacement', html: '<p>Replacement</p>' }, retry), 'duplicate');
  assert.equal(await retryFailed(db, m.idempotencyKey, retry), 'sent');
  assert.deepEqual(received, [m]); assert.equal((await row(m.idempotencyKey)).payload_enc, null);
  assert.equal(await retryFailed(db, m.idempotencyKey, retry), 'duplicate'); assert.equal(received.length, 1);
});

test('concurrent first delivery and retry contenders cause one transport effect under an active lease', async () => {
  const m = message(), entered = latch(), release = latch(); let calls = 0;
  const provider = failedProvider({ async send() { calls++; entered.open(); await release.promise; return { id: 'synthetic-concurrent-receipt' }; } });
  const first = deliver(db, m, provider); await entered.promise;
  try {
    const contenders = await Promise.all(Array.from({ length: 8 }, (_, i) => i % 2 ? retryFailed(db, m.idempotencyKey, provider) : deliver(db, m, provider)));
    assert.ok(contenders.every(v => v === 'duplicate')); assert.equal(calls, 1);
  } finally { release.open(); }
  assert.equal(await first, 'sent'); assert.equal((await row(m.idempotencyKey)).attempts, 1);
});

test('concurrent explicit retries after a failure replay the immutable message exactly once', async () => {
  const m = message(); assert.equal(await deliver(db, m, failedProvider()), 'failed');
  const entered = latch(), release = latch(), sent: Message[] = [];
  const provider = failedProvider({ async send(_db, original) { sent.push(original); entered.open(); await release.promise; return { id: 'synthetic-retry-once' }; } });
  const first = retryFailed(db, m.idempotencyKey, provider); await entered.promise;
  try {
    const duplicates = await Promise.all(Array.from({ length: 8 }, () => retryFailed(db, m.idempotencyKey, provider)));
    assert.ok(duplicates.every(v => v === 'duplicate')); assert.deepEqual(sent, [m]);
  } finally { release.open(); }
  assert.equal(await first, 'sent'); assert.equal((await row(m.idempotencyKey)).attempts, 2);
});

test('bounded retry refuses a fifth attempt, expired messages, changed mode and changed provider identity', async () => {
  let calls = 0;
  const failure = failedProvider({ async send() { calls++; throw new Error('Synthetic failure'); } }), m = message();
  assert.equal(await deliver(db, m, failure), 'failed');
  for (let i = 0; i < 3; i++) assert.equal(await retryFailed(db, m.idempotencyKey, failure), 'failed');
  assert.equal(await retryFailed(db, m.idempotencyKey, failure), 'duplicate'); assert.equal(calls, 4);
  assert.equal((await row(m.idempotencyKey)).attempts, 4); assert.equal((await row(m.idempotencyKey)).payload_enc, null);
  const expired = message(); await deliver(db, expired, failure);
  await db.admin.query(`update platform_messages set created_at=now()-interval '24 hours' where idempotency_key=$1`, [expired.idempotencyKey]);
  const guarded = message(); await deliver(db, guarded, failure); const before = calls;
  assert.equal(await retryFailed(db, expired.idempotencyKey, failure), 'duplicate');
  assert.equal(await retryFailed(db, guarded.idempotencyKey, { ...failure, mode: 'live' }), 'duplicate');
  assert.equal(await retryFailed(db, guarded.idempotencyKey, { ...failure, identity: 'different-synthetic-transport' }), 'duplicate');
  assert.equal(calls, before); assert.equal((await row(guarded.idempotencyKey)).attempts, 1);
  await db.admin.query('select waitlist_purge()'); assert.equal((await row(expired.idempotencyKey)).payload_enc, null);
});

test('withdrawn consent, purged profiles and a changed internal destination block queued retries', async () => {
  const priorReview = process.env.FIDO_DEMO_REVIEW_EMAIL;
  try {
    for (const reason of ['withdrawn', 'purged', 'review_destination']) {
      const leadId = randomUUID(), email = reason + '@synthetic.example';
      await db.admin.query(`insert into waitlist_registrations(id,email,email_norm,full_name,firm_name,firm_size,role,current_platform,privacy_version,contact_consent_at)
        values($1,$2,$2,'Synthetic Contact','Synthetic Firm','solo','owner','none','synthetic',now())`, [leadId, email]);
      const verificationHash = hashToken(randomBytes(24).toString('base64url'));
      await db.admin.query(`insert into waitlist_tokens(id,registration_id,purpose,token_hash,expires_at)
        values($1,$2,'verify',$3,now()+interval '1 hour')`, [randomUUID(), leadId, verificationHash]);
      process.env.FIDO_DEMO_REVIEW_EMAIL = 'review@synthetic.example';
      const m = message({ leadId, kind: reason === 'review_destination' ? 'demo_review' : 'waitlist_verify',
        idempotencyKey: reason === 'review_destination' ? 'demo-review:' + leadId : 'wl-verify:' + verificationHash,
        to: reason === 'review_destination' ? 'review@synthetic.example' : email });
      assert.equal(await deliver(db, m, failedProvider()), 'failed');
      if (reason === 'withdrawn') await db.admin.query('update waitlist_registrations set contact_consent_at=null where id=$1', [leadId]);
      else if (reason === 'purged') await db.admin.query('update waitlist_registrations set purged_at=now() where id=$1', [leadId]);
      else process.env.FIDO_DEMO_REVIEW_EMAIL = 'different-review@synthetic.example';
      let calls = 0;
      assert.equal(await retryFailed(db, m.idempotencyKey, failedProvider({ async send() { calls++; } })), 'failed');
      assert.equal(calls, 0); assert.equal((await row(m.idempotencyKey)).payload_enc, null);
    }
  } finally { if (priorReview === undefined) delete process.env.FIDO_DEMO_REVIEW_EMAIL; else process.env.FIDO_DEMO_REVIEW_EMAIL = priorReview; }
});

test('invalid message headers never reach the ledger or transport; request-role sessions cannot read or reset delivery state', async () => {
  let calls = 0;
  const provider = failedProvider({ async send() { calls++; } });
  for (const change of [{ subject: 'Subject\r\nBcc:other@synthetic.example' }, { to: 'recipient@synthetic.example,other@synthetic.example' },
    { replyTo: 'reply@synthetic.example\r\nBcc:other@synthetic.example' }]) {
    const m = message(change);
    await assert.rejects(deliver(db, m, provider)); assert.equal(await row(m.idempotencyKey), undefined);
  }
  assert.equal(calls, 0);
  const m = message(); await deliver(db, m, failedProvider());
  const hidden = await db.tx({ firmId: null }, q => q.query('select payload_enc from platform_messages where idempotency_key=$1', [m.idempotencyKey]));
  assert.equal(hidden.length, 0);
  await assert.rejects(db.tx({ firmId: null }, q => q.query('update platform_messages set attempts=0 where idempotency_key=$1', [m.idempotencyKey])));
});
