// B11: concise public conversion surface. The original product tour has its own unchanged
// interaction suite in landing.test.mjs; these checks exercise the new path into that tour.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world } from './helpers.ts';
import { createApp } from '../src/http/server.ts';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* clear assertion in setup */ }
let browser, server, w, base;
before(async () => {
  assert.ok(chromium, 'Playwright required: install Chromium to verify the public conversion surface');
  w = await world(); server = createApp(w.db, w.blobs).listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); await w?.db.close(); });

async function open(width = 1360, options = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, ...options });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/fonts\.g/.test(m.text()) && errors.push(m.text()));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error('CSP violation: ' + e.violatedDirective)));
  await page.goto(base + '/');
  return { page, errors };
}

test('public home presents exact conversion copy and direct demo/tour routes without duplicating the tour', async () => {
  const { page, errors } = await open();
  assert.equal((await page.locator('h1').innerText()).replace(/\s+/g, ' ').trim(), 'Your AI-native legal workspace. Every matter moving forward.');
  assert.equal(await page.locator('.intro').innerText(), 'Fido brings intake, matter management, timekeeping and billing together with governed AI agents that prepare work, surface next steps and keep attorneys in control.');
  assert.deepEqual(await page.locator('#links a').allTextContents(), ['Why Fido', 'Security', 'FAQ', 'Log In', 'Request a Demo']);
  assert.deepEqual(await page.locator('.hero .actions a').evaluateAll(as => as.map(a => a.getAttribute('href'))), ['/request-demo', '/tour']);
  assert.equal(await page.locator('.outcome').count(), 3);
  assert.equal(await page.locator('.life-tab, .role-tab, #car, #agent-list').count(), 0, 'deep demonstrations remain on the tour');
  await page.getByRole('link', { name: 'View Tour', exact: true }).click();
  assert.match(page.url(), /\/tour$/);
  assert.equal(await page.locator('.life-tab').count(), 6);
  assert.equal(await page.locator('.role-tab').count(), 7, 'the application role showcase remains complete');
  assert.deepEqual(errors, []);
  await page.close();
});

test('home navigation, footer destinations and unavailable legal labels are truthful', async () => {
  const { page } = await open();
  for (const href of await page.locator('a[href]').evaluateAll(as => [...new Set(as.map(a => a.getAttribute('href')))])) {
    if (href.startsWith('#')) assert.equal(await page.locator(href).count(), 1, href);
    else assert.equal((await page.request.get(new URL(href, base).href)).status(), 200, href);
  }
  assert.equal(await page.locator('footer [data-state="unavailable"]').count(), 0);
  for (const legal of ['privacy', 'terms']) {
    assert.equal(await page.locator('footer a[href="/' + legal + '"]').count(), 1);
    const response = await page.request.get(base + '/' + legal);
    assert.equal(response.status(), 200);
    const text = await response.text();
    assert.match(text, /not yet legally approved or effective/i);
    assert.match(text, /noindex,nofollow/i);
  }
  assert.match(await page.locator('footer .footer-intro').innerText(), /pilot stage/i, 'pilot availability is disclosed without opening a FAQ');
  for (const summary of await page.locator('#faq summary').all()) await summary.click();
  const text = await page.locator('main').innerText();
  assert.match(text, /pilot stage/i);
  assert.match(text, /not generally available/i);
  assert.match(text, /does not activate an account or authorize production use/i);
  assert.match(text, /payment and trust providers remain simulated/i);
  assert.doesNotMatch(text, /SOC\s?2[- ](?:certified|compliant)|trusted by|bank-grade|guaranteed/i);
  await page.close();
});

test('header and footer marks and wordmarks share one home link on every public page', async () => {
  for (const width of [390, 1360]) {
    const { page, errors } = await open(width, { reducedMotion: 'reduce' });
    for (const route of ['/', '/tour', '/request-demo']) {
      await page.goto(base + route);
      for (const region of ['header', 'footer']) {
        const brand = page.locator(`${region} a.brand`);
        assert.equal(await brand.count(), 1, `${route} ${region}`);
        assert.equal(await brand.getAttribute('href'), '/');
        assert.equal(await brand.getAttribute('aria-label'), 'Fido home');
        assert.equal(await brand.locator('img').count(), 1);
        assert.equal(await brand.locator('span').textContent(), 'Fido');
        assert.ok((await brand.boundingBox()).height >= 44, 'brand has a touch-sized target');
      }
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.locator('header a.brand img').click()]);
      assert.equal(new URL(page.url()).pathname, '/');
      await page.goto(base + route);
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.locator('footer a.brand span').click()]);
      assert.equal(new URL(page.url()).pathname, '/');
      await page.goto(base + route);
      await page.locator('footer a.brand').focus();
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.keyboard.press('Enter')]);
      assert.equal(new URL(page.url()).pathname, '/');
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('tour role choices retain permission boundaries and pass persona intent into sign-in', async () => {
  const { page, errors } = await open(390, { reducedMotion: 'reduce' });
  await page.goto(base + '/tour');
  const roles = ['owner', 'manager', 'attorney', 'intake', 'paralegal', 'finance', 'client'];
  for (const role of roles) {
    await page.locator(`#role-${role}`).click();
    assert.equal(await page.locator('#role-panel').getAttribute('data-role'), role);
    assert.equal(await page.locator('#role-panel').getAttribute('aria-labelledby'), 'role-' + role);
    assert.equal(await page.locator('#role-sign-in').getAttribute('href'), '/app/sign-in?persona=' + (role === 'attorney' ? 'lawyer' : role));
    assert.ok((await page.locator('#role-cannot').textContent()).length > 30);
    const colors = await page.locator('#role-panel').evaluate(el => {
      const styles = getComputedStyle(el);
      return { accent: styles.getPropertyValue('--rc').trim(), border: styles.borderLeftColor };
    });
    assert.match(colors.accent, /^#[\da-f]{6}$/i);
    assert.notEqual(colors.border, 'rgba(0, 0, 0, 0)');
  }
  await page.locator('#role-owner').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#role-manager').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#role-sign-in').getAttribute('href'), '/app/sign-in?persona=manager');
  assert.deepEqual(errors, []);
  await page.close();
});

test('home is responsive, loads original photography/screenshots, and retains Fido tokens', async () => {
  const evidence = join(import.meta.dirname, '../dist/b11-b12-public');
  mkdirSync(evidence, { recursive: true });
  const layouts = [];
  for (const width of [360, 390, 768, 1360]) {
    const { page, errors } = await open(width, { reducedMotion: 'reduce' });
    await page.locator('.product-shot').scrollIntoViewIfNeeded();
    await page.locator('img').evaluateAll(imgs => Promise.all(imgs.map(i => { i.loading = 'eager'; return i.decode().catch(() => {}); })));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth <= 1), `${width}px does not overflow`);
    assert.deepEqual(await page.locator('img').evaluateAll(imgs => imgs.filter(i => !i.complete || !i.naturalWidth).map(i => i.src)), []);
    assert.deepEqual(await page.locator(':root').evaluate(e => ['--navy', '--indigo', '--amber', '--paper'].map(k => getComputedStyle(e).getPropertyValue(k).trim().toUpperCase())), ['#13233F', '#3447AA', '#E9AD49', '#F8F6F1']);
    assert.match(await page.locator('h1').evaluate(e => getComputedStyle(e).fontFamily), /DM Serif Text/);
    assert.match(await page.locator('body').evaluate(e => getComputedStyle(e).fontFamily), /Inter/);
    assert.match(await page.locator('.product-shot figcaption').innerText(), /Fido workspace preview/i);
    assert.match(await page.locator('.product-shot img').getAttribute('alt'), /screenshot of the sample owner workspace/i);
    assert.match(await page.locator('footer .legal').innerText(), /tour examples use sample data/i);
    assert.match(await page.locator('footer .legal').innerText(), /not depictions of Fido customers or staff/i);
    assert.match(await page.locator('.hero-photo img').getAttribute('alt'), /illustrative photo/i);
    assert.deepEqual(errors, []);
    layouts.push({ width, overflow: await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), errors });
    if (width !== 360) { await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: join(evidence, `home-${width}.png`), fullPage: true }); }
    await page.close();
  }
  writeFileSync(join(evidence, 'layout.json'), JSON.stringify(layouts, null, 2));
  const mark = readFileSync(new URL('../landing/assets/fido-mark.png', import.meta.url));
  assert.equal(createHash('sha256').update(mark).digest('hex'), '94d0eadff4a7d86961b7fbb136aa7f2c826a1f9c7f46ceffd20f1d81ee91e45e');
});

test('mobile navigation supports keyboard, Escape and closed state after selecting a section', async () => {
  const { page } = await open(390);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
  assert.equal(await page.locator('#links').isVisible(), false);
  await page.locator('#menu').focus(); await page.keyboard.press('Enter');
  assert.equal(await page.locator('#links').isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#menu').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'menu');
  await page.locator('#menu').click(); await page.locator('#links a[href="#faq"]').click();
  assert.equal(await page.locator('#links').isVisible(), false);
  await page.close();
});

test('FAQ remains keyboard-accessible and motion respects the reduced-motion preference', async () => {
  const { page } = await open(768, { reducedMotion: 'reduce' });
  const summary = page.locator('#faq summary').first();
  await summary.focus(); await page.keyboard.press('Enter');
  assert.equal(await page.locator('#faq details').first().getAttribute('open'), '');
  assert.equal(await page.locator('#faq details').first().locator('p').isVisible(), true);
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#faq details').first().getAttribute('open'), null);
  assert.equal(await page.locator('html').evaluate(e => getComputedStyle(e).scrollBehavior), 'auto');
  assert.equal(await page.locator('.btn').first().evaluate(e => getComputedStyle(e).transitionDuration), '0s');
  await page.close();
});

test('without JavaScript, mobile conversion navigation and native FAQ remain available', async () => {
  const { page } = await open(390, { javaScriptEnabled: false });
  assert.equal(await page.locator('#links').isVisible(), true);
  assert.equal(await page.locator('#menu').isVisible(), false);
  await page.locator('#faq summary').first().click();
  assert.equal(await page.locator('#faq details').first().getAttribute('open'), '');
  assert.equal(await page.getByRole('link', { name: 'View Tour', exact: true }).getAttribute('href'), '/tour');
  await page.close();
});

test('privacy and terms remain explicitly unapproved, non-indexed and linked from public conversion', async () => {
  const { page, errors } = await open();
  for (const pathname of ['/privacy', '/terms']) {
    const response = await page.goto(base + pathname);
    assert.equal(response.status(), 200);
    assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex,nofollow');
    assert.match(await page.locator('.status').innerText(), /not yet legally approved or effective/i);
    assert.ok(await page.locator('a[href="/request-demo"]').count() >= 1);
    assert.equal((await page.request.post(base + pathname, { data: 'x=1' })).status(), 405);
  }
  await page.goto(base + '/request-demo');
  assert.ok(await page.locator('a[href="/privacy"]').count() > 0);
  assert.ok(await page.locator('a[href="/terms"]').count() > 0);
  assert.match(await page.locator('.privacy-note').innerText(), /not approved legal terms/i);
  assert.match(await page.locator('.privacy-note').innerText(), /confidential case details/i);
  assert.deepEqual(errors, []);
  await page.close();
});
