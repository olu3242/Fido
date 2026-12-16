// Landing page acceptance, served by the real app (so the production CSP applies):
// responsive nav, carousel, keyboard (CLAUDE.md), plus W03A brand, asset, link, overflow and claim checks.
// Uses the pre-installed Playwright (require resolution, not an npm dependency).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { world } from './helpers.ts';
import { createApp } from '../src/http/server.ts';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* reported below */ }
let browser, server, w, BASE;
const SLIDES = 6;

before(async () => {
  assert.ok(chromium, 'Playwright not found: install it (npx playwright install chromium) to run landing tests');
  w = await world();
  server = createApp(w.db, w.blobs).listen(0);
  await new Promise(r => server.once('listening', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); await w?.db.close(); });

async function open(viewport, opts = {}) {
  const page = await browser.newPage({ viewport, ...opts });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/fonts\.g/.test(m.text()) && errors.push(m.text()));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error('CSP violation: ' + e.violatedDirective + ' ' + e.blockedURI)));
  await page.goto(BASE + '/');
  return { page, errors };
}
const count = page => page.textContent('#count');
/** Scroll the whole page so lazy images load and reveals run. */
const scrollAll = page => page.evaluate(async () => {
  for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise(r => setTimeout(r, 30)); }
  scrollTo(0, 0);
});

test('desktop nav shows links, hides menu button; every image loads; no script or CSP errors', async () => {
  const { page, errors } = await open({ width: 1280, height: 800 });
  assert.equal(await page.isVisible('#links'), true);
  assert.equal(await page.isVisible('#menu'), false);
  await scrollAll(page);
  await page.$$eval('img:not(#track img), #track .slide.on img', imgs => Promise.all(imgs.map(i => { i.loading = 'eager'; return i.decode().catch(() => {}); })));
  const broken = await page.$$eval('img:not(#track img), #track .slide.on img', imgs => imgs.filter(i => !i.complete || i.naturalWidth === 0).map(i => i.currentSrc || i.src));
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
  await page.click('#links a[href="#resources"]');
  assert.equal(await page.isVisible('#links'), false);
  await page.close();
});

test('features cascade in four groups in lifecycle order, each card linking to its detail; photographs and screenshots only, no illustrations', async () => {
  const { page } = await open({ width: 1360, height: 900 }, { reducedMotion: 'reduce' });
  assert.deepEqual(await page.$$eval('.groups > .grp h3', h => h.map(x => x.textContent)), ['Take in work', 'Do the work', 'Handle money', 'Oversee and govern']);
  const hrefs = await page.$$eval('.groups .fc', a => a.map(x => x.getAttribute('href')));
  assert.equal(hrefs.length, 9);
  for (const h of hrefs) assert.ok(await page.$(h), `${h} exists`);
  assert.deepEqual(await page.$$eval('#features > .feat', a => a.map(x => x.id)), ['f-intake', 'f-matters', 'f-workflow', 'f-portal', 'f-billing', 'f-reporting']);
  const ids = await page.$$eval('main > section', s => s.map(x => x.id));
  const nav = await page.$$eval('#links a[href^="#"]:not(.mini)', a => a.map(x => x.hash.slice(1)));
  assert.deepEqual(nav, ids.filter(id => nav.includes(id)), 'top navigation follows the page order');
  assert.deepEqual(await page.$$eval('img', i => i.map(x => x.getAttribute('src')).filter(s => /\.svg$|scene-|hero-desk/.test(s ?? ''))), [], 'no illustration images');
  assert.equal(await page.$$eval('#out ~ *, .persona svg, #avatar', e => e.length), 0, 'no generated portraits');
  assert.deepEqual(await page.$$eval('main figure figcaption, main .ph-tag', f => [...new Set(f.map(x => x.textContent.trim()))].sort()), ['Demo build · fictional demo data', 'Illustrative photo']);
  await page.close();
});

test('no horizontal overflow at phone, tablet, laptop and wide widths', async () => {
  for (const width of [360, 390, 768, 1024, 1440]) {
    const { page } = await open({ width, height: 900 }, { reducedMotion: 'reduce' });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(over <= 1, `overflow ${over}px at ${width}px`);
    await page.close();
  }
});

test('landing lifecycle, role, agent and trust interactions remain accessible', async () => {
  const { page } = await open({ width: 1360, height: 900 }, { reducedMotion: 'reduce' });
  const duplicateIds = await page.$$eval('[id]', els => els.map(e => e.id).filter((id, i, ids) => ids.indexOf(id) !== i));
  assert.deepEqual(duplicateIds, [], 'interactive controls have unique ID references');
  assert.equal(await page.isVisible('#lc'), false, 'legacy lifecycle reference stays hidden');
  assert.equal(await page.$$eval('.outcome', e => e.length), 3);
  assert.equal(await page.$$eval('.life-tab', e => e.length), 6);
  await page.click('#life-tab-3');
  assert.equal(await page.textContent('#life-title'), 'Engagement');
  await page.click('#life-next');
  assert.equal(await page.textContent('#life-title'), 'Work & Time');
  await page.click('#revision-sim summary');
  await page.click('#revision-run');
  assert.match(await page.textContent('#revision-status'), /approval invalidated|Revision 2/i);
  await page.click('#revision-reset');
  assert.match(await page.textContent('#revision-status'), /Revision 1 is approved/);

  assert.equal(await page.$$eval('.role-tab', e => e.length), 7);
  await page.click('#role-finance');
  assert.equal(await page.textContent('#role-title'), 'Finance professionals');
  assert.match(await page.textContent('#role-cannot'), /matter documents or history/i);
  await page.click('#role-client');
  assert.equal(await page.textContent('#role-title'), 'Clients');

  assert.equal(await page.$$eval('#agent-list [data-agent]', e => e.length), 13);
  await page.focus('#agent-list [data-agent="conflict"]');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.agent), 'conflict', 'agent selection preserves keyboard focus');
  assert.equal(await page.textContent('#agent-spec h3'), 'Conflict agent');
  assert.equal(await page.getAttribute('#agent-list [data-agent="conflict"]', 'aria-current'), 'true');
  await page.fill('#agent-search', 'deadline');
  assert.equal(await page.$$eval('#agent-list [data-agent]', e => e.length), 1);
  assert.equal(await page.getAttribute('#agent-list [aria-current="true"]', 'data-agent'), 'deadline', 'search marks the selected visible agent');
  await page.click('#agent-list [data-agent]');
  assert.equal(await page.textContent('#agent-spec h3'), 'Deadline agent');
  await page.fill('#agent-search', '');
  await page.click('.agent-filter[data-filter="planned"]');
  assert.ok(await page.$$eval('#agent-list [data-agent]', e => e.length) >= 1);
  assert.equal(await page.$$eval('#agent-list [aria-current="true"]', e => e.length), 1, 'filter marks one selected agent');

  assert.equal(await page.$$eval('.sec-card', e => e.length), 7);
  const first = page.locator('.sec-card').first();
  await first.locator('summary').click();
  assert.equal(await first.getAttribute('open'), '');

  await page.selectOption('#role', 'manager');
  await page.selectOption('#tpl', 'imm');
  await page.selectOption('#note', 'instant');
  await page.reload({ waitUntil: 'load' });
  assert.equal(await page.inputValue('#role'), 'manager');
  assert.equal(await page.inputValue('#tpl'), 'imm');
  assert.equal(await page.inputValue('#note'), 'instant');

  assert.equal((await page.getAttribute('a[href="#pilot"]', 'href')), '#pilot');
  await page.close();
});

test('carousel: real screenshots, next/previous wrap, dots, pause, only the active slide is exposed', async () => {
  const { page } = await open({ width: 1280, height: 800 });
  assert.equal(await count(page), `1 of ${SLIDES}`);
  assert.equal(await page.textContent('#play'), 'Pause');
  const imgs = await page.$$eval('#track img', i => i.map(x => x.getAttribute('src')));
  assert.equal(imgs.length, SLIDES);
  assert.ok(imgs.every(s => /^assets\/fido\/screens\/screen-[a-z-]+-1024\.webp$/.test(s)), 'slides use captured app screenshots');
  assert.equal(await page.$$eval('#track figcaption', f => f.filter(x => /fictional demo data/i.test(x.textContent)).length), SLIDES);
  await page.click('#next');
  assert.equal(await count(page), `2 of ${SLIDES}`);
  assert.equal(await page.textContent('#play'), 'Play', 'manual navigation stops autoplay');
  await page.click('#prev'); await page.click('#prev');
  assert.equal(await count(page), `${SLIDES} of ${SLIDES}`, 'previous wraps to the last slide');
  await page.click('#dots button:nth-child(3)');
  assert.equal(await count(page), `3 of ${SLIDES}`);
  assert.equal(await page.getAttribute('#dots button:nth-child(3)', 'aria-current'), 'true');
  const exposed = await page.$$eval('#track .slide', s => s.map(e => [e.getAttribute('aria-hidden'), e.inert]));
  assert.deepEqual(exposed.map(([h]) => h), Array.from({ length: SLIDES }, (_, k) => String(k !== 2)));
  assert.deepEqual(exposed.map(([, i]) => i), Array.from({ length: SLIDES }, (_, k) => k !== 2));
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
  assert.equal(await count(page), `2 of ${SLIDES}`);
  await page.keyboard.press('End');
  assert.equal(await count(page), `${SLIDES} of ${SLIDES}`);
  await page.keyboard.press('ArrowRight');
  assert.equal(await count(page), `1 of ${SLIDES}`);
  await page.keyboard.press('Home');
  assert.equal(await count(page), `1 of ${SLIDES}`);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await count(page), `${SLIDES} of ${SLIDES}`);
  await page.focus('#role');
  await page.selectOption('#role', 'manager');
  assert.match(await page.textContent('#out'), /Practice manager dashboard/);
  assert.match(await page.textContent('#pname'), /practice manager/);
  await page.close();
});

test('reduced motion: no autoplay, no lifecycle cycling, all content visible without scrolling', async () => {
  const { page } = await open({ width: 1280, height: 800 }, { reducedMotion: 'reduce' });
  assert.equal(await page.textContent('#play'), 'Play');
  const hidden = await page.$$eval('.rv', els => els.filter(e => getComputedStyle(e).opacity !== '1').length);
  assert.equal(hidden, 0);
  assert.equal(await page.getAttribute('#headline', 'aria-label'), 'Every matter has a next step.');
  assert.equal(await page.$$eval('#lc li', l => l.length), 10);
  assert.equal(await page.$$eval('#lc li.on', l => l.length), 0);
  await page.close();
});

test('brand preserved: original mark file, tokens and typography', async () => {
  const mark = readFileSync(new URL('../landing/assets/fido-mark.png', import.meta.url));
  assert.equal(createHash('sha256').update(mark).digest('hex'), '94d0eadff4a7d86961b7fbb136aa7f2c826a1f9c7f46ceffd20f1d81ee91e45e');
  const { page } = await open({ width: 1280, height: 800 });
  const tokens = await page.evaluate(() => { const s = getComputedStyle(document.documentElement); return ['--navy', '--indigo', '--amber', '--paper', '--serif', '--sans'].map(k => s.getPropertyValue(k).trim()); });
  assert.deepEqual(tokens.slice(0, 4).map(t => t.toUpperCase()), ['#13233F', '#3447AA', '#E9AD49', '#F8F6F1']);
  assert.match(tokens[4], /DM Serif Text/); assert.match(tokens[5], /Inter/);
  assert.equal(await page.getAttribute('header .brand img', 'src'), 'assets/fido-mark.png');
  await page.close();
});

test('every image and variant is independently served; manifest variants exist', async () => {
  const { page } = await open({ width: 1280, height: 800 });
  const urls = await page.$$eval('img', imgs => [...new Set(imgs.flatMap(i => [i.getAttribute('src'), ...(i.getAttribute('srcset') ?? '').split(',').map(s => s.trim().split(' ')[0])]).filter(Boolean))]);
  const manifest = JSON.parse(readFileSync(new URL('../assets/fido/manifest.json', import.meta.url), 'utf8'));
  for (const a of [...manifest.images.filter(i => i.web), ...manifest.screens]) for (const v of a.web) urls.push(v.path.replace(/^landing\//, ''));
  for (const u of new Set(urls)) {
    const r = await page.request.get(new URL(u, BASE + '/').href);
    assert.equal(r.status(), 200, u);
    assert.match(r.headers()['content-type'], /^image\//, u);
  }
  await page.close();
});

test('images: alt text and page-level disclosures remain when repeated labels are removed', async () => {
  const { page } = await open({ width: 1280, height: 800 });
  const disclosures = await page.locator('footer .legal').innerText();
  assert.match(disclosures, /Photography is illustrative/i);
  assert.match(disclosures, /Screenshots show the demo build with fictional sample data/i);
  const rows = await page.$$eval('img', imgs => imgs.map(i => {
    const box = i.closest('figure, .photo, .band');
    return { src: i.getAttribute('src'), alt: i.getAttribute('alt'), label: box ? (box.querySelector('figcaption, .ph-tag')?.textContent ?? '') : null };
  }));
  for (const r of rows) {
    assert.notEqual(r.alt, null, `missing alt: ${r.src}`);
    if (r.src.includes('/fido/')) assert.ok(r.alt.length > 20, `content image needs a description: ${r.src}`);
    if (r.src.includes('/fido/images/')) {
      assert.match(r.alt, /illustrative photo/i, r.src);
      assert.match((r.label || r.alt), /illustrative photo/i, r.src);
    }
    if (r.src.includes('/fido/screens/')) assert.match(r.label ?? '', /fictional demo data/i, r.src);
  }
  await page.close();
});

test('every link resolves: in-page anchors exist, site links return 200', async () => {
  const { page } = await open({ width: 1280, height: 800 });
  const hrefs = await page.$$eval('a[href]', as => [...new Set(as.map(a => a.getAttribute('href')))]);
  for (const h of hrefs) {
    if (h.startsWith('#')) assert.ok(await page.$(h), `missing anchor ${h}`);
    else {
      assert.ok(!/^https?:/.test(h), `unexpected external link ${h}`);
      assert.equal((await page.request.get(new URL(h, BASE + '/').href)).status(), 200, h);
    }
  }
  await page.close();
});

test('no unsupported marketing claims; unreleased capabilities carry a status', async () => {
  const { page } = await open({ width: 1280, height: 800 });
  const text = await page.evaluate(() => document.body.innerText);
  for (const re of [/\bSOC ?2\b/i, /\bISO ?\d{4,5}\b/i, /HIPAA/i, /trusted by/i, /award/i, /guarantee/i, /\bGDPR[- ]compliant/i, /\bgenerally available\b(?! )/i, /\bbank-grade\b/i])
    assert.doesNotMatch(text, re);
  assert.match(await page.textContent('#trust'), /Not available for client funds/);
  assert.match(await page.textContent('#trust'), /live funds stay disabled until independent certification/);
  assert.match(await page.textContent('#security'), /not an independent audit/i);
  const unlabeled = await page.$$eval('.fc, .agent', cards => cards.filter(c => !c.querySelector('.st')).length);
  assert.equal(unlabeled, 0, 'every capability and agent card shows its status');
  await page.close();
});

test('waitlist form registers through a real browser, keyboard-reachable, on a phone', async () => {
  const { page, errors } = await open({ width: 390, height: 844 }, { hasTouch: true, isMobile: true });
  await page.locator('#pilot').scrollIntoViewIfNeeded();
  await page.fill('input[name=full_name]', 'Robin Browser');
  await page.fill('input[name=email]', 'robin@browser-test.example');
  await page.fill('input[name=firm_name]', 'Browser Test Law · Sample');
  await page.selectOption('select[name=firm_size]', 'solo');
  await page.selectOption('select[name=role]', 'owner');
  await page.selectOption('select[name=platform]', 'mycase');
  await page.check('input[name=interests][value=migration]');
  await page.check('input[name=consent]');
  await page.waitForTimeout(2100); // the anti-automation form token needs 2 s
  await page.focus('#pilot form button');
  await Promise.all([page.waitForNavigation(), page.keyboard.press('Enter')]);
  assert.match(await page.textContent('main'), /If this address can join/);
  const [r] = await w.db.admin.query(`select status, current_platform, interests from waitlist_registrations where email = 'robin@browser-test.example'`);
  assert.deepEqual([r.status, r.current_platform, r.interests], ['registered', 'mycase', ['migration']]);
  assert.deepEqual(errors, []);
  await page.close();
});
