import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { demoVerificationEmail, demoReviewEmail, proposedDemoEmail, confirmedDemoEmail, earlyAccessVerificationEmail,
  EMAIL_COLORS, type EmailBrand, type VerifiedSchedulingEvent } from '../src/platform/email_templates.ts';

const publicOrigin = 'https://public.example', adminOrigin = 'https://admin.example';
const brand: EmailBrand = { publicOrigin, adminOrigin, privacyUrl: publicOrigin + '/privacy', legalUrl: publicOrigin + '/legal',
  contactEmail: 'contact@synthetic.example', replyTo: 'reply@synthetic.example', simulated: true };
const token = 'synthetic_verification_token_1234567890';
const verifyUrl = publicOrigin + '/early-access/verify?token=' + token;
const unsubscribeUrl = publicOrigin + '/early-access/unsubscribe?token=synthetic_withdrawal_token_1234567890';
const reviewUrl = adminOrigin + '/app/platform/waitlist/751924ec-7617-44cc-a3fc-3f04219009b2';
const appointment = { startsAt: '2027-01-20T18:30:00.000Z', timeZone: 'UTC', durationMin: 45, channel: 'video' };
const event: VerifiedSchedulingEvent = { ...appointment, verified: true, status: 'confirmed', source: 'provider_webhook',
  provider: 'synthetic-calendar-fixture', eventId: 'synthetic-event-001', verifiedAt: '2027-01-01T00:00:00.000Z',
  joiningDetails: 'Use the separately approved joining details.', reschedulingInstructions: 'Reply to coordinate a different time.' };
const review = { contactName: 'Avery Sample', contactEmail: 'avery@synthetic.example', firmSize: '2–5 people', persona: 'Firm owner',
  bottleneck: 'Intake handoffs', status: 'Awaiting email verification', reviewUrl };

test('five fixtures retain canonical brand, original logo bytes, inline layout, preheader and plaintext', () => {
  const fixtures = {
    'demo-verification': demoVerificationEmail(brand, { name: 'Avery', verifyUrl, unsubscribeUrl }),
    'internal-review': demoReviewEmail(brand, review),
    'proposed-time': proposedDemoEmail(brand, appointment),
    'confirmed-example': confirmedDemoEmail(brand, { event }),
    'early-access': earlyAccessVerificationEmail(brand, { name: 'Avery', verifyUrl, unsubscribeUrl }),
  };
  assert.equal(fixtures['demo-verification'].subject, 'Confirm your Fido demo request');
  assert.equal(fixtures['internal-review'].subject, 'New Fido demo request — review required');
  assert.equal(fixtures['proposed-time'].subject, 'Proposed time for your Fido demonstration');
  assert.equal(fixtures['early-access'].subject, 'Confirm your Fido early-access request');
  const expectedHash = '94d0eadff4a7d86961b7fbb136aa7f2c826a1f9c7f46ceffd20f1d81ee91e45e';
  for (const path of ['../landing/assets/fido-mark.png', '../assets/fido/brand/fido-mark.png'])
    assert.equal(createHash('sha256').update(readFileSync(new URL(path, import.meta.url))).digest('hex'), expectedHash);
  const output = new URL('../dist/email-template-fixtures/', import.meta.url); mkdirSync(output, { recursive: true });
  for (const [name, rendered] of Object.entries(fixtures)) {
    assert.match(rendered.html, /width="600"/); assert.match(rendered.html, /max-width:600px/);
    assert.match(rendered.html, /<!--\[if mso\]><table[^>]*width="600"/);
    assert.match(rendered.html, /<!--\[if mso\]><\/td><\/tr><\/table><!\[endif\]-->/);
    assert.match(rendered.html, /name="viewport"/); assert.match(rendered.html, /@media\(max-width:620px\)/);
    assert.match(rendered.html, /font:600 26px\/1\.2 Inter, Arial, Helvetica, sans-serif/);
    assert.match(rendered.html, /'DM Serif Text', Georgia, 'Times New Roman', serif/);
    for (const color of Object.values(EMAIL_COLORS)) assert.ok(rendered.html.includes(color), color);
    assert.ok(rendered.html.includes(publicOrigin + '/assets/fido-mark.png'));
    assert.match(rendered.html, /width="30" height="30" alt=""/);
    assert.match(rendered.html, />Fido<\/span>/, 'text wordmark remains when the decorative image is blocked');
    assert.ok(rendered.preheader.startsWith('SIMULATED DELIVERY'));
    assert.match(rendered.html, /mso-hide:all/); assert.match(rendered.text, /^SIMULATED DELIVERY/);
    assert.ok(rendered.text.length > 150); assert.doesNotMatch(rendered.html, /fonts\.googleapis|<script|<iframe|<svg|<form/i);
    writeFileSync(new URL(name + '.html', output), rendered.html);
    writeFileSync(new URL(name + '.txt', output), rendered.text);
    writeFileSync(new URL(name + '.json', output), JSON.stringify({ subject: rendered.subject, preheader: rendered.preheader }, null, 2) + '\n');
  }
});

test('demo verification states 24-hour single use, review, unexpected-request handling and no meeting yet', () => {
  const m = demoVerificationEmail(brand, { name: 'Avery', verifyUrl, unsubscribeUrl });
  assert.match(m.text, /We received your Fido demo request/);
  assert.match(m.text, /expires in 24 hours and works once/);
  assert.match(m.text, /team reviews demo requests/); assert.match(m.text, /No meeting is scheduled yet\./);
  assert.match(m.text, /If you did not request this, ignore this message/);
  assert.ok(m.text.includes(verifyUrl)); assert.ok(m.text.includes(unsubscribeUrl));
  assert.ok(m.html.includes(`href="${verifyUrl}"`)); assert.ok(m.html.includes(`href="${unsubscribeUrl}"`));
  assert.match(m.html, /background:#E9AD49;color:#13233F/);
});

test('early-access renderer preserves optional opt-out and the original verification destination', () => {
  const initial = earlyAccessVerificationEmail(brand, { name: 'Avery', verifyUrl, unsubscribeUrl });
  const resend = earlyAccessVerificationEmail(brand, { name: 'Avery', verifyUrl });
  assert.ok(initial.text.includes('Hello Avery,')); assert.ok(initial.text.includes(verifyUrl));
  assert.ok(initial.text.includes('Withdraw contact consent: ' + unsubscribeUrl));
  assert.match(initial.text, /expires in 24 hours and works once/);
  assert.doesNotMatch(resend.html + resend.text, /early-access\/unsubscribe|Withdraw contact consent/);
  assert.match(resend.text, /does not activate a workspace/);
});

test('internal review escapes every business field and uses only a protected admin-scoped URL', () => {
  const attack = '<img src=x onerror="alert(1)">&\'"';
  const m = demoReviewEmail(brand, { ...review, contactName: attack, contactEmail: attack, firmSize: attack,
    persona: attack, bottleneck: attack, status: attack, nextAction: attack });
  assert.doesNotMatch(m.html, /<img src=x|onerror="alert/);
  assert.match(m.html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;&amp;&#39;&quot;/);
  assert.ok(m.text.includes(attack), 'plain text keeps literal text without executing markup');
  assert.ok(m.html.includes(`href="${reviewUrl}"`));
  for (const label of ['Contact name', 'Contact email', 'Firm size', 'Selected persona', 'Primary bottleneck', 'Request status', 'Next action']) assert.ok(m.html.includes(label));
  assert.match(m.text, /requires Platform Admin access/);
  assert.throws(() => demoReviewEmail(brand, { ...review, reviewUrl: publicOrigin + new URL(reviewUrl).pathname }));
  assert.throws(() => demoReviewEmail(brand, { ...review, reviewUrl: adminOrigin + '/app/platform/waitlist' }));
  assert.throws(() => demoReviewEmail(brand, { ...review, reviewUrl: reviewUrl + '?next=https://attacker.example' }));
});

test('proposed time keeps date, time, IANA timezone, duration and explicit unconfirmed status', () => {
  const m = proposedDemoEmail(brand, { ...appointment, coordinationDetails: 'Reply to coordinate the proposed time and video details.' });
  assert.match(m.text, /team proposes/); assert.match(m.text, /January 20, 2027/); assert.match(m.text, /6:30 PM UTC/);
  assert.match(m.text, /Timezone: UTC/); assert.match(m.text, /Duration: 45 minutes/);
  assert.match(m.text, /No calendar booking is confirmed\./);
  assert.match(m.text, /do not send client or matter information/);
  assert.throws(() => proposedDemoEmail(brand, { ...appointment, timeZone: 'Invalid/Timezone' }));
  assert.throws(() => proposedDemoEmail(brand, { ...appointment, startsAt: 'not-a-date' }));
  assert.throws(() => proposedDemoEmail(brand, { ...appointment, durationMin: 121 }));
});

test('confirmed appointment is a mock-only rendering and caller flags never enable live confirmation', () => {
  const m = confirmedDemoEmail(brand, { event });
  assert.match(m.text, /SIMULATED CONFIRMATION EXAMPLE/);
  assert.match(m.text, /does not establish a real appointment or send a calendar invitation/);
  assert.match(m.text, /Joining details: Use the separately approved/); assert.match(m.text, /Rescheduling:/);
  assert.throws(() => confirmedDemoEmail({ ...brand, simulated: false }, { event }), /independent scheduling-provider evidence/);
  for (const changes of [{ verified: false }, { status: 'proposed' }, { source: 'user_metadata' }, { provider: '' }, { eventId: '' }, { verifiedAt: 'not-a-date' }])
    assert.throws(() => confirmedDemoEmail(brand, { event: { ...event, ...changes } as VerifiedSchedulingEvent }));
});

test('customer links reject unsafe schemes, cross-origin targets, extra parameters and preview origins', () => {
  for (const unsafe of ['javascript:alert(1)', 'data:text/html,test', '//attacker.example/verify',
    'http://public.example/early-access/verify?token=' + token, 'https://user:pass@public.example/early-access/verify?token=' + token,
    'https://attacker.example/early-access/verify?token=' + token, verifyUrl + '&next=https://attacker.example', verifyUrl + '#fragment',
    publicOrigin + '/early-access/verify?token=short', publicOrigin + '/app/auth/supabase/callback?token=' + token])
    assert.throws(() => demoVerificationEmail(brand, { verifyUrl: unsafe }));
  assert.throws(() => demoVerificationEmail({ ...brand, publicOrigin: 'https://private-preview.vercel.app' }, {}));
  assert.throws(() => demoVerificationEmail({ ...brand, privacyUrl: 'https://attacker.example/privacy' }, { verifyUrl }));
  assert.throws(() => demoVerificationEmail({ ...brand, legalUrl: 'javascript:alert(1)' }, { verifyUrl }));
  assert.throws(() => demoVerificationEmail({ ...brand, replyTo: 'reply@synthetic.example\r\nBcc:other@synthetic.example' }, { verifyUrl }));
  assert.throws(() => demoVerificationEmail(brand, { verifyUrl, unsubscribeUrl: 'https://attacker.example/unsubscribe?token=' + token }));
});

test('missing public origin produces an honest disabled review fixture without preview links or invented contact', () => {
  const preview = 'https://private-preview.vercel.app';
  const m = demoVerificationEmail({ simulated: true }, { verifyUrl: preview + '/early-access/verify?token=' + token,
    unsubscribeUrl: preview + '/early-access/unsubscribe?token=' + token });
  assert.match(m.html, /aria-disabled="true"/); assert.match(m.text, /SIMULATED REVIEW FIXTURE/);
  assert.match(m.html, />Fido<\/span>/); assert.doesNotMatch(m.html, /<img|href=/);
  assert.doesNotMatch(m.html + m.text + m.preheader, /vercel\.app|mailto:|@synthetic\.example/);
  assert.throws(() => demoVerificationEmail({ simulated: false }, {}));
  assert.throws(() => demoVerificationEmail({ ...brand, simulated: false }, {}));
});

test('loopback HTTP is limited to simulated fixtures and configured HTTPS works without mock claims', () => {
  const local = 'http://127.0.0.1:4173';
  const fixture = demoVerificationEmail({ publicOrigin: local, simulated: true }, { verifyUrl: local + '/early-access/verify?token=' + token });
  assert.ok(fixture.html.includes(local + '/assets/fido-mark.png'));
  assert.throws(() => demoVerificationEmail({ publicOrigin: local, simulated: false }, {}));
  assert.throws(() => demoVerificationEmail({ publicOrigin: 'https://localhost', simulated: false }, {}));
  assert.throws(() => demoVerificationEmail({ publicOrigin: 'http://public.example', simulated: true }, {}));
  const rendered = demoVerificationEmail({ ...brand, simulated: false }, { verifyUrl });
  assert.doesNotMatch(rendered.html + rendered.text + rendered.preheader, /SIMULATED/);
  assert.ok(rendered.html.includes(`href="${verifyUrl}"`));
});
