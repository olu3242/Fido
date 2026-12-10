// Landing page acceptance: responsive nav, carousel, keyboard (CLAUDE.md required tests).
// Uses the pre-installed Playwright (require resolution, not an npm dependency).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* reported below */ }
const URL_ = pathToFileURL(resolve('landing/index.html')).href;
let browser;

before(async () => {
  assert.ok(chromium, 'Playwright not found: install it (npx playwright install chromium) to run landing tests');
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); });

async function open(viewport, opts = {}) {
  const page = await browser.newPage({ viewport, ...opts });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/fonts\.g/.test(m.text()) && errors.push(m.text()));
  await page.goto(URL_);
  return { page, errors };
}
const count = page => page.textContent('#count');

test('desktop nav shows links, hides menu button; no script errors; illustrations load', async () => {
  const { page, errors } = await open({ width: 1280, height: 800 });
  assert.equal(await page.isVisible('#links'), true);
  assert.equal(await page.isVisible('#menu'), false);
  const broken = await page.$$eval('img:not([loading=lazy])', imgs => imgs.filter(i => !i.complete || i.naturalWidth === 0).map(i => i.src));
  assert.deepEqual(broken, []);
  assert.deepEqual(errors, []);
  await page.close();
});

test('mobile nav: menu toggles, Escape closes and returns focus, link click closes', async () => {
  const { page } = await open({ width: 390, height: 844 });
  assert.equal(await page.isVisible('#links'), false);
  await page.click('#menu');
  assert.equal(await page.getAttribute('#menu', 'aria-expanded'), 'true');
  assert.equal(await page.isVisible('#links'), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.getAttribute('#menu', 'aria-expanded'), 'false');
  assert.equal(await page.isVisible('#links'), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'menu');
  await page.click('#menu');
  await page.click('#links a[href="#faq"]');
  assert.equal(await page.isVisible('#links'), false);
  // no horizontal overflow on a phone
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.close();
});

test('carousel: next/previous wrap, dots, pause, only the active slide is exposed', async () => {
  const { page } = await open({ width: 1280, height: 800 });
  assert.equal(await count(page), '1 of 5');
  assert.equal(await page.textContent('#play'), 'Pause');
  await page.click('#next');
  assert.equal(await count(page), '2 of 5');
  assert.equal(await page.textContent('#play'), 'Play', 'manual navigation stops autoplay');
  await page.click('#prev'); await page.click('#prev');
  assert.equal(await count(page), '5 of 5', 'previous wraps to the last slide');
  await page.click('#dots button:nth-child(3)');
  assert.equal(await count(page), '3 of 5');
  assert.equal(await page.getAttribute('#dots button:nth-child(3)', 'aria-current'), 'true');
  const exposed = await page.$$eval('#track .slide', s => s.map(e => [e.getAttribute('aria-hidden'), e.inert]));
  assert.deepEqual(exposed.map(([h]) => h), ['true', 'true', 'false', 'true', 'true']);
  assert.deepEqual(exposed.map(([, i]) => i), [true, true, false, true, true]);
  assert.match(await page.textContent('#track .slide.on h3'), /Engagement/);
  await page.click('#play');
  assert.equal(await page.textContent('#play'), 'Pause');
  assert.equal(await page.getAttribute('#track', 'aria-live'), 'off', 'no live announcements while rotating');
  await page.close();
});

test('keyboard: skip link first, carousel arrows/Home/End, configurator by keyboard', async () => {
  const { page } = await open({ width: 1280, height: 800 });
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
  await page.focus('#car');
  assert.equal(await page.textContent('#play'), 'Play', 'focus stops autoplay');
  await page.keyboard.press('ArrowRight');
  assert.equal(await count(page), '2 of 5');
  await page.keyboard.press('End');
  assert.equal(await count(page), '5 of 5');
  await page.keyboard.press('ArrowRight');
  assert.equal(await count(page), '1 of 5');
  await page.keyboard.press('Home');
  assert.equal(await count(page), '1 of 5');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await count(page), '5 of 5');
  await page.focus('#role');
  await page.selectOption('#role', 'manager');
  assert.match(await page.textContent('#out'), /Practice manager dashboard/);
  assert.match(await page.textContent('#pname'), /practice manager/);
  await page.close();
});

test('reduced motion: no autoplay and all content visible without scrolling', async () => {
  const { page } = await open({ width: 1280, height: 800 }, { reducedMotion: 'reduce' });
  assert.equal(await page.textContent('#play'), 'Play');
  const hidden = await page.$$eval('.rv', els => els.filter(e => getComputedStyle(e).opacity !== '1').length);
  assert.equal(hidden, 0);
  assert.equal(await page.getAttribute('#headline', 'aria-label'), 'Every matter has a next step.');
  await page.close();
});
