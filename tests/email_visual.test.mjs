// Review actual rendered templates without invoking an email provider or external identity.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SECURITY_HEADERS } from '../src/http/server.ts';
import { html } from '../src/http/html.ts';
import { confirmationPage, demoThankYou } from '../src/http/views_public_confirmation.ts';
import { demoVerificationEmail, demoReviewEmail } from '../src/platform/email_templates.ts';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* asserted in setup */ }
const root = join(import.meta.dirname, '..'), evidence = join(root, 'dist/email-brand');
const brand = { publicOrigin: 'https://origin.test', adminOrigin: 'https://origin.test', privacyUrl: 'https://origin.test/privacy', legalUrl: 'https://origin.test/legal', simulated: true };
const verification = () => demoVerificationEmail(brand, { name: 'Avery Sample', verifyUrl: 'https://origin.test/early-access/verify?token=verify_visual_fixture_token_1234567890', unsubscribeUrl: 'https://origin.test/early-access/unsubscribe?token=unsubscribe_visual_fixture_token_123456' });
const review = () => demoReviewEmail(brand, { contactName: 'Avery Sample', contactEmail: 'avery.long.operator@sample-law-firm.example', firmSize: '2–5 people', persona: 'Managing Partner', bottleneck: 'Coordinating review and keeping the next action clear', status: 'Email verified · awaiting staff review', reviewUrl: 'https://origin.test/app/platform/waitlist/53cc282e-f2e0-4df6-8843-637ec718df02', nextAction: 'Review the request and qualify the workflow before proposing a demonstration.' });
const mark = readFileSync(join(root, 'landing/assets/fido-mark.png'));
let server, browser, base;
before(async () => {
  assert.ok(chromium, 'Playwright is required for branded email and confirmation visual checks');
  server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/assets/fido-mark.png') { res.writeHead(200, { 'content-type': 'image/png' }); res.end(mark); return; }
    if (path === '/assets/request-demo.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end(readFileSync(join(root, 'landing/assets/request-demo.css'))); return; }
    const email = path.startsWith('/mail/');
    const body = path === '/mail/verification' ? verification().html : path === '/mail/review' ? review().html :
      path === '/request-demo/thank-you' ? demoThankYou({ mockEmail: true }).__html :
      path === '/confirmation/verify' ? confirmationPage({ title: 'Confirm your email.', message: 'Confirm that you requested early access to Fido.', status: 'pending', body: html`<form method="post" action="/early-access/verify"><input type="hidden" name="token" value="synthetic-fixture"><button>Confirm email</button></form>` }).__html :
      path === '/confirmation/expired' ? confirmationPage({ title: 'Link not valid.', message: 'This link is invalid, expired or already used. Submit the form again to get a new one.', status: 'error', action: { label: 'Request another demo', href: '/request-demo' } }).__html :
      path === '/confirmation/verified' ? confirmationPage({ title: 'Email confirmed.', message: 'Thank you. The Fido team will review your request before proposing a demonstration.', status: 'success' }).__html :
      path === '/confirmation/unsubscribe' ? confirmationPage({ title: 'You have left the list.', message: 'Your consent is withdrawn and we will not contact you about early access.', status: 'neutral' }).__html :
      path === '/confirmation/escaped' ? confirmationPage({ title: '<script>window.injected=true</script>', message: '<img src=x onerror="window.injected=true">', action: { label: 'Return to Fido', href: 'https://untrusted.example' } }).__html :
      '<!doctype html><html lang="en"><title>Fido home</title><h1>Fido home</h1></html>';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...SECURITY_HEADERS,
      ...(email ? { 'content-security-policy': "default-src 'none'; img-src 'self' https://origin.test; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } : {}) });
    res.end(body);
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`; browser = await chromium.launch(); mkdirSync(evidence, { recursive: true });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });
async function pageAt(path, width, blocked = false) {
  const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error('CSP violation: ' + e.violatedDirective)));
  page.on('console', message => { if (message.type() === 'error' && /CSP violation/.test(message.text())) errors.push(message.text()); });
  await page.route('https://origin.test/**', route => blocked ? route.abort() : route.request().url() === 'https://origin.test/assets/fido-mark.png'
    ? route.fulfill({ status: 200, contentType: 'image/png', body: mark }) : route.abort());
  await page.goto(base + path); return { page, errors };
}
async function assertLayout(page, width) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth <= 1), `${width}px does not overflow`);
  const text = await page.locator('body').innerText();
  assert.match(text, /Fido/); assert.doesNotMatch(text, /SOC\s?2[- ](?:certified|compliant)|meeting (?:is|has been) confirmed/i);
}
function contrast([first, second]) {
  const lum = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const a = lum(first), b = lum(second); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

test('customer and staff emails render on phone and desktop with original mark, brand colors and readable CTA', async () => {
  const results = [];
  for (const [key, path, template] of [['verification', '/mail/verification', verification], ['review', '/mail/review', review]]) {
    const rendered = template();
    assert.ok(rendered.subject); assert.ok(rendered.preheader); assert.ok(rendered.text);
    assert.match(rendered.html, /https:\/\/origin\.test\/assets\/fido-mark\.png/);
    for (const token of ['#13233F', '#E9AD49', '#F8F6F1']) assert.ok(rendered.html.toUpperCase().includes(token));
    for (const width of [390, 1360]) {
      const { page, errors } = await pageAt(path, width);
      await page.locator('img').evaluateAll(images => Promise.all(images.map(img => img.decode())));
      await assertLayout(page, width);
      assert.equal(await page.locator('img').evaluateAll(images => images.every(img => img.naturalWidth > 0)), true);
      const cta = page.locator('a').filter({ hasText: key === 'verification' ? /confirm|verify/i : /review/i }).first();
      assert.equal(await cta.isVisible(), true);
      const colors = await cta.evaluate(el => { const styles = getComputedStyle(el); return [styles.color, styles.backgroundColor]; });
      assert.ok(contrast(colors) >= 4.5, 'email CTA has AA text contrast');
      assert.deepEqual(errors, []);
      await page.screenshot({ path: join(evidence, `email-${key}-${width}.png`), fullPage: true });
      results.push({ template: key, width, blockedImages: false, overflow: await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), errors });
      await page.close();
    }
  }
  writeFileSync(join(evidence, 'email-layout.json'), JSON.stringify(results, null, 2));
});

test('email identity, instructions, plain text and actions remain readable with remote images blocked', async () => {
  const results = [];
  for (const [key, path, template] of [['verification', '/mail/verification', verification], ['review', '/mail/review', review]]) {
    const { page, errors } = await pageAt(path, 390, true), rendered = template();
    await assertLayout(page, 390);
    assert.equal(await page.getByText('Fido', { exact: true }).first().isVisible(), true, 'wordmark is text, independent of logo download');
    assert.match(await page.locator('body').innerText(), /simulat/i);
    assert.match(rendered.text, /https:\/\/origin\.test\//);
    assert.equal(await page.locator('img').evaluateAll(images => images.every(img => !img.naturalWidth)), true);
    assert.ok(await page.locator('a[href^="https://origin.test/"]').count());
    assert.deepEqual(errors, []);
    await page.screenshot({ path: join(evidence, `email-${key}-images-blocked-390.png`), fullPage: true });
    results.push({ template: key, width: 390, blockedImages: true, wordmarkReadable: true, actionsRemain: true, errors });
    await page.close();
  }
  writeFileSync(join(evidence, 'email-image-fallback.json'), JSON.stringify(results, null, 2));
});

test('standalone thank-you page preserves brand, generic copy and home navigation across phone and desktop', async () => {
  const layouts = [];
  for (const width of [390, 1360]) {
    const { page, errors } = await pageAt('/request-demo/thank-you?email=private%40fixture.example&status=approved', width);
    await assertLayout(page, width);
    assert.equal(await page.locator('h1').innerText(), 'Request received.');
    assert.match(await page.locator('main').innerText(), /Check your email[\s\S]*24 hours[\s\S]*reviews[\s\S]*No meeting has been scheduled/);
    assert.match(await page.locator('.provider-note').innerText(), /Email delivery is simulated/);
    assert.doesNotMatch(await page.locator('body').innerText(), /private@fixture\.example|status=approved/);
    assert.deepEqual(await page.locator(':root').evaluate(el => ['--navy', '--indigo', '--amber', '--paper'].map(k => getComputedStyle(el).getPropertyValue(k).trim().toUpperCase())), ['#13233F', '#3447AA', '#E9AD49', '#F8F6F1']);
    assert.match(await page.locator('h1').evaluate(el => getComputedStyle(el).fontFamily), /DM Serif Text/);
    assert.match(await page.locator('body').evaluate(el => getComputedStyle(el).fontFamily), /Inter/);
    const cta = page.getByRole('link', { name: 'Return to Fido', exact: true });
    assert.ok(contrast(await cta.evaluate(el => { const s = getComputedStyle(el); return [s.color, s.backgroundColor]; })) >= 4.5);
    await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
    await cta.focus();
    assert.equal(await cta.evaluate(el => getComputedStyle(el).outlineWidth), '3px');
    assert.equal(await cta.evaluate(el => getComputedStyle(el).transitionDuration), '0s');
    await page.locator('h1').click();
    await page.screenshot({ path: join(evidence, `thank-you-${width}.png`), fullPage: true });
    for (const region of ['header', 'footer']) {
      const brandLink = page.locator(`${region} a.brand`);
      assert.equal(await brandLink.getAttribute('href'), '/'); assert.equal(await brandLink.getAttribute('aria-label'), 'Fido home');
      assert.equal(await brandLink.locator('span').innerText(), 'Fido'); assert.ok(await brandLink.locator('img').count());
      await Promise.all([page.waitForNavigation(), brandLink.locator(region === 'header' ? 'img' : 'span').click()]);
      assert.equal(new URL(page.url()).pathname, '/'); await page.goto(base + '/request-demo/thank-you');
    }
    await cta.focus(); await Promise.all([page.waitForNavigation(), page.keyboard.press('Enter')]);
    assert.equal(new URL(page.url()).pathname, '/'); assert.deepEqual(errors, []);
    layouts.push({ width, homeBrandAnchors: true, keyboardCTA: true, noQueryReflection: true, errors });
    await page.close();
  }
  writeFileSync(join(evidence, 'thank-you-layout.json'), JSON.stringify(layouts, null, 2));
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const expected = '94d0eadff4a7d86961b7fbb136aa7f2c826a1f9c7f46ceffd20f1d81ee91e45e';
  assert.equal(hash(mark), expected);
  const master = readFileSync(join(root, 'assets/fido/brand/fido-mark.png'));
  assert.equal(hash(master), expected);
  writeFileSync(join(evidence, 'brand-integrity.json'), JSON.stringify({ webAsset: 'landing/assets/fido-mark.png', masterAsset: 'assets/fido/brand/fido-mark.png', sha256: expected, emailAssetUrl: 'https://origin.test/assets/fido-mark.png', unchanged: true }, null, 2));
});

test('verification, expired, confirmed and opt-out states share the public shell and escape values', async () => {
  for (const path of ['/confirmation/verify', '/confirmation/expired', '/confirmation/verified', '/confirmation/unsubscribe', '/confirmation/escaped']) {
    const { page, errors } = await pageAt(path, 390);
    await assertLayout(page, 390);
    assert.equal(await page.locator('header a.brand, footer a.brand').count(), 2);
    assert.equal(await page.locator('h1').count(), 1);
    if (path === '/confirmation/verify') assert.equal(await page.getByRole('button', { name: 'Confirm email' }).isVisible(), true);
    if (path === '/confirmation/escaped') {
      assert.equal(await page.evaluate(() => window.injected), undefined);
      assert.equal(await page.getByRole('link', { name: 'Return to Fido', exact: true }).getAttribute('href'), '/');
    }
    assert.deepEqual(errors, []); await page.close();
  }
});
