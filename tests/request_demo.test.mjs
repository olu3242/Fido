// B11: the conversion experience through the real HTTP handler and production CSP.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { world } from './helpers.ts';
import { createApp } from '../src/http/server.ts';
import { AGENTS } from '../src/agents/registry.ts';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* asserted in setup */ }
let w, server, browser, base;
const root = join(import.meta.dirname, '..');
const evidence = join(root, 'dist/b11-b12-demo');
const accessEvidence = join(root, 'dist/access-ui');
const personas = [['owner', 'Managing Partner'], ['lawyer', 'Associate'], ['paralegal', 'Paralegal'], ['finance', 'Finance & Admin']];
before(async () => {
  assert.ok(chromium, 'Playwright is required for Request a Demo browser acceptance');
  w = await world();
  server = createApp(w.db, w.blobs).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await w?.db.close();
});
async function open(viewport = { width: 1360, height: 1000 }, extra = {}) {
  const page = await browser.newPage({ viewport, ...extra });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error('CSP violation: ' + e.violatedDirective)));
  page.on('console', m => m.type() === 'error' && /CSP violation/.test(m.text()) && errors.push(m.text()));
  await page.goto(base + '/request-demo');
  await page.waitForSelector('[data-persona][role=tab]');
  return { page, errors };
}

test('four persona cascades use the canonical workspace colors and expose four stages each', async () => {
  const { page, errors } = await open();
  const css = readFileSync(join(root, 'app/app.css'), 'utf8');
  assert.deepEqual(await page.locator('.persona-tab').allTextContents(), personas.map(([, label]) => label));
  for (const [key, label] of personas) {
    await page.getByRole('tab', { name: label, exact: true }).click();
    const panel = page.locator(`#persona-${key}`);
    assert.equal(await panel.isVisible(), true);
    assert.equal(await page.locator('.persona-panel[hidden]').count(), 3);
    assert.equal(await page.locator('input[name=role]').inputValue(), key);
    const actual = await page.locator(`[data-persona=${key}]`).evaluate(el => getComputedStyle(el).getPropertyValue('--rc').trim());
    const expected = new RegExp(`\\.r-${key}\\{--rc:([^;]+);`).exec(css)[1];
    assert.equal(actual.toUpperCase(), expected.toUpperCase());
    assert.equal(await page.locator('body').getAttribute('data-active-persona'), key);
    const theme = await page.locator('#demo-form button[type=submit]').evaluate(el => {
      const styles = getComputedStyle(el);
      const luminance = rgb => {
        const channels = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => {
          const s = v / 255;
          return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
        });
        return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
      };
      const a = luminance(styles.color), b = luminance(styles.backgroundColor);
      return { button: styles.backgroundColor, form: getComputedStyle(document.querySelector('.conversion')).borderTopColor, contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
    });
    assert.equal(theme.button, theme.form, 'form and submit action follow the selected persona');
    assert.ok(theme.contrast >= 4.5, `${key} submit text contrast: ${theme.contrast.toFixed(2)}`);
    assert.equal(await page.locator('#form-title').textContent(), await panel.getAttribute('data-form-title'));
    assert.equal(await page.locator('[data-persona-summary]').textContent(), await panel.getAttribute('data-form-summary'));
    assert.equal(await panel.locator('.workspace-link').getAttribute('href'), '/app/sign-in?persona=' + key);
    assert.equal(await panel.locator('.workflow-stage').count(), 4);
    for (let i = 0; i < 4; i++) {
      const stage = panel.locator('.workflow-stage').nth(i);
      if (!(await stage.evaluate(el => el.open))) await stage.locator('summary').click();
      await page.waitForFunction(({ key, i }) => document.querySelector(`#persona-${key} [data-stage="${i}"] summary`).getAttribute('aria-expanded') === 'true', { key, i });
      assert.equal(await panel.locator('.workflow-stage[open]').count(), 1);
      assert.equal(await panel.locator('[data-stage-count]').textContent(), `Step ${i + 1} of 4`);
      assert.ok(await stage.locator('.human-boundary').textContent());
      const agentKey = await stage.locator('[data-agent]').getAttribute('data-agent');
      assert.ok(AGENTS.some(a => a.key === agentKey), 'stage names an implemented agent');
    }
  }
  assert.deepEqual(errors, []);
  await page.close();
});

test('persona workspace links reach sign-in without creating a session or granting access', async () => {
  const { page, errors } = await open();
  for (const [key, label] of personas) {
    await page.getByRole('tab', { name: label, exact: true }).click();
    await page.locator(`#persona-${key} .workspace-link`).click();
    const destination = new URL(page.url());
    assert.equal(destination.pathname, '/app/sign-in');
    assert.equal(destination.searchParams.get('persona'), key);
    assert.equal(await page.locator('h1').textContent(), 'Sign in to Fido');
    assert.equal((await page.context().cookies()).some(cookie => cookie.name === 'fido_session'), false);
    await page.goto(base + '/request-demo');
  }
  assert.deepEqual(errors, []);
  await page.close();
});

test('persona and stage controls support roving keyboard navigation and retain the selected workflow', async () => {
  const { page } = await open({ width: 390, height: 844 });
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
  await page.getByRole('tab', { name: 'Managing Partner', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: 'Associate', exact: true }).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('End');
  assert.equal(await page.getByRole('tab', { name: 'Finance & Admin', exact: true }).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: 'Managing Partner', exact: true }).getAttribute('aria-selected'), 'true');
  const panel = page.locator('#persona-owner');
  await panel.getByRole('button', { name: 'Next stage for Managing Partner', exact: true }).click();
  assert.equal(await panel.locator('[data-stage-count]').textContent(), 'Step 2 of 4');
  assert.equal(await panel.locator('summary[aria-expanded=true]').count(), 1);
  await page.getByRole('tab', { name: 'Associate', exact: true }).click();
  await page.getByRole('tab', { name: 'Managing Partner', exact: true }).click();
  assert.equal(await panel.locator('[data-stage-count]').textContent(), 'Step 2 of 4');
  await panel.getByRole('button', { name: 'Previous stage for Managing Partner', exact: true }).click();
  assert.equal(await panel.locator('[data-stage-count]').textContent(), 'Step 1 of 4');
  assert.equal(await panel.getByRole('button', { name: 'Previous stage for Managing Partner', exact: true }).isDisabled(), true);
  await page.close();
});

test('activity is visibly synthetic and every example names an implemented agent and human review', async () => {
  const { page } = await open();
  for (const [key, label] of personas) {
    await page.getByRole('tab', { name: label, exact: true }).click();
    const activity = page.locator(`#persona-${key} .activity`);
    assert.equal(await activity.getByRole('heading', { name: 'Agent Activity Preview', exact: true }).isVisible(), true);
    assert.match(await activity.locator('.activity-title').textContent(), /Sample events/);
    assert.match(await page.locator('.demo-disclosure').textContent(), /without changing a matter or gaining workspace access.*records are simulated/i);
    assert.equal(await activity.locator('[data-agent]').count(), 3, 'the preview shows three labeled sample proposals');
    for (const agent of await activity.locator('[data-agent]').evaluateAll(nodes => nodes.map(el => el.dataset.agent))) assert.ok(AGENTS.some(a => a.key === agent));
    assert.equal(await activity.locator('small').allTextContents().then(rows => rows.every(s => s === 'Proposed · human review required')), true);
    assert.doesNotMatch(await activity.textContent(), /\blive\b/i);
  }
  assert.equal(await page.locator('.demo-disclosure').isVisible(), true, 'the simulated-record disclosure remains visible');
  assert.match(await page.locator('body').textContent(), /email delivery is simulated/i);
  assert.match(await page.locator('#persona-finance').textContent(), /No real funds move/);
  assert.match(await page.locator('#persona-lawyer').textContent(), /Only a lawyer|A lawyer verifies/);
  await page.close();
});

test('form validates required details and consent before submitting, then creates one real reviewable lead', async () => {
  const { page } = await open();
  const email = 'demo-browser@example.test';
  const beforeCount = Number((await w.db.admin.query(`select count(*) n from waitlist_registrations where email_norm = $1`, [email]))[0].n);
  await page.locator('#demo-form button[type=submit]').click();
  assert.equal(await page.locator('#demo-email').evaluate(el => el.validity.valueMissing), true);
  await page.locator('#demo-email').fill(email);
  await page.locator('#demo-size').selectOption('2-5');
  await page.locator('#demo-bottleneck').selectOption('coordination');
  await page.locator('#demo-name').fill('Demo Browser');
  await page.locator('#demo-form button[type=submit]').click();
  assert.equal(await page.locator('#demo-privacy').evaluate(el => el.validity.valueMissing), true);
  assert.equal(Number((await w.db.admin.query(`select count(*) n from waitlist_registrations where email_norm = $1`, [email]))[0].n), beforeCount);
  await page.locator('#demo-privacy').check();
  await page.waitForTimeout(2100); // genuine anti-automation minimum age
  const submitted = page.waitForResponse(response => response.url() === base + '/request-demo' && response.request().method() === 'POST');
  await page.locator('#demo-form button[type=submit]').click();
  assert.equal((await submitted).status(), 303);
  assert.equal((await submitted).headers().location, '/request-demo/thank-you');
  await page.waitForURL(base + '/request-demo/thank-you');
  await page.getByRole('heading', { name: 'Request received.' }).waitFor();
  assert.equal(new URL(page.url()).search, '', 'confirmation URL contains no personal data or registration status');
  assert.match(await page.locator('.confirmation').textContent(), /No meeting has been scheduled/);
  assert.match(await page.locator('.confirmation').textContent(), /24 hours/);
  assert.match(await page.locator('.confirmation').textContent(), /Email delivery is simulated/);
  const [lead] = await w.db.admin.query(`select id, contact_consent_at, marketing_consent from waitlist_registrations where email_norm = $1`, [email]);
  assert.ok(lead?.id);
  assert.ok(lead.contact_consent_at);
  assert.equal(lead.marketing_consent, false);
  assert.ok(Number((await w.db.admin.query(`select count(*) n from waitlist_events where registration_id = $1`, [lead.id]))[0].n) > 0);
  assert.ok(Number((await w.db.admin.query(`select count(*) n from platform_messages where lower(recipient) = $1 and mode = 'mock'`, [email]))[0].n) > 0, 'configured mock provider records its notification');
  await page.reload();
  assert.equal(Number((await w.db.admin.query(`select count(*) n from waitlist_registrations where email_norm = $1`, [email]))[0].n), beforeCount + 1, 'GET refresh cannot repeat the submission');
  // Repeating the same request cannot create a second lead or claim a meeting exists.
  await page.goto(base + '/request-demo');
  await page.locator('#demo-email').fill(email);
  await page.locator('#demo-size').selectOption('2-5');
  await page.locator('#demo-bottleneck').selectOption('coordination');
  await page.locator('#demo-privacy').check();
  await page.waitForTimeout(2100);
  await page.locator('#demo-form button[type=submit]').click();
  await page.waitForURL(base + '/request-demo/thank-you');
  await page.getByRole('heading', { name: 'Request received.' }).waitFor();
  assert.equal(Number((await w.db.admin.query(`select count(*) n from waitlist_registrations where email_norm = $1`, [email]))[0].n), beforeCount + 1);
  await page.close();
});

test('demo layout preserves 60/40 columns on desktop and is usable without overflow on phone and tablet', async () => {
  mkdirSync(evidence, { recursive: true });
  mkdirSync(accessEvidence, { recursive: true });
  const results = [];
  for (const width of [360, 390, 768, 1360]) {
    const { page, errors } = await open({ width, height: 1000 }, { reducedMotion: 'reduce' });
    for (const [key, label] of personas) {
      await page.getByRole('tab', { name: label, exact: true }).click();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, `${label}: ${overflow}px overflow at ${width}px`);
      if (width === 1360 || (width <= 390 && key === 'finance') || (width === 768 && key === 'paralegal')) {
        await page.locator(`#persona-${key} details[open] img`).evaluate(el => el.decode());
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({ path: join(accessEvidence, `request-demo-${key}-${width}.png`), fullPage: true });
      }
    }
    await page.getByRole('tab', { name: 'Managing Partner', exact: true }).click();
    const columns = await page.locator('.demo-layout').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').map(Number.parseFloat));
    if (width === 1360) assert.ok(Math.abs(columns[0] / columns[1] - 1.5) < .02, '60/40 desktop columns');
    else assert.equal(columns.length, 1);
    const img = page.locator('#persona-owner details[open] img');
    await img.scrollIntoViewIfNeeded();
    await img.evaluate(el => el.decode());
    assert.equal(await img.evaluate(el => el.naturalWidth > 0), true);
    await page.evaluate(() => scrollTo(0, 0));
    if (width !== 360) await page.screenshot({ path: join(evidence, `request-demo-${width}.png`), fullPage: true });
    results.push({ width, overflow: await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), errors });
    assert.deepEqual(errors, []);
    await page.close();
  }
  writeFileSync(join(evidence, 'layout.json'), JSON.stringify(results, null, 2));
  writeFileSync(join(accessEvidence, 'layout.json'), JSON.stringify(results, null, 2));
});

test('server validation retains the selected persona and safe values, focuses errors, and never interprets input as markup', async () => {
  const { page, errors } = await open();
  await page.getByRole('tab', { name: 'Finance & Admin', exact: true }).click();
  await page.locator('#demo-email').fill('not-an-email');
  await page.locator('#demo-size').selectOption('2-5');
  await page.locator('#demo-bottleneck').selectOption('governance');
  const contact = '<img src=x onerror="window.demoInjected=true">';
  await page.locator('#demo-name').fill(contact);
  await page.locator('#demo-privacy').check();
  await page.locator('#demo-form').evaluate(form => { form.noValidate = true; });
  await page.waitForTimeout(2100);
  const response = page.waitForResponse(r => r.url() === base + '/request-demo' && r.request().method() === 'POST');
  await page.locator('#demo-form button[type=submit]').click();
  assert.equal((await response).status(), 400);
  await page.locator('#form-errors').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'form-errors');
  assert.equal(await page.locator('#demo-name').inputValue(), contact);
  assert.equal(await page.locator('#demo-email').getAttribute('aria-invalid'), 'true');
  assert.equal(await page.getByRole('tab', { name: 'Finance & Admin', exact: true }).getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('input[name=role]').inputValue(), 'finance');
  assert.equal(await page.evaluate(() => window.demoInjected), undefined);
  assert.deepEqual(errors, []);
  await page.close();
});

test('reduced motion disables transitions and the demo works without JavaScript', async () => {
  const { page } = await open({ width: 768, height: 1000 }, { reducedMotion: 'reduce' });
  assert.equal(await page.locator('.persona-tab').first().evaluate(el => getComputedStyle(el).transitionDuration), '0s');
  assert.equal(await page.locator('.persona-panel:not([hidden])').evaluate(el => getComputedStyle(el).animationName), 'none');
  await page.close();
  const plain = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  await plain.goto(base + '/request-demo');
  for (const [key] of personas) {
    assert.equal(await plain.locator(`#persona-${key}`).isVisible(), true);
    await plain.locator(`#persona-${key} summary`).last().click();
    assert.equal(await plain.locator(`#persona-${key} details`).last().evaluate(el => el.open), true);
  }
  assert.equal(await plain.locator('#demo-form').isVisible(), true);
  await plain.close();
});

test('canonical marks and reused workspace screenshot bytes remain identical to PR23', async () => {
  const { page } = await open();
  const paths = [...new Set(await page.locator('img').evaluateAll(imgs => imgs.map(img => img.getAttribute('src'))))];
  const hashes = [];
  for (const src of paths) {
    assert.ok(src.startsWith('/assets/'));
    const path = 'landing' + src;
    const current = readFileSync(join(root, path));
    const original = execFileSync('git', ['show', '47a69f45575a09eed4a82a59e4da0d3a28469570:' + path], { cwd: root, maxBuffer: 8_000_000 });
    if (path.endsWith('.svg')) {
      // Windows checkout converts text line endings; compare its clean Git object, without editing the asset.
      const expected = execFileSync('git', ['rev-parse', '47a69f45575a09eed4a82a59e4da0d3a28469570:' + path], { cwd: root, encoding: 'utf8' }).trim();
      assert.equal(execFileSync('git', ['hash-object', path], { cwd: root, encoding: 'utf8' }).trim(), expected, path);
    } else assert.equal(createHash('sha256').update(current).digest('hex'), createHash('sha256').update(original).digest('hex'), path);
    hashes.push({ path, sha256: createHash('sha256').update(current).digest('hex') });
  }
  const css = readFileSync(join(root, 'landing/assets/request-demo.css'), 'utf8');
  assert.match(css, /--navy:#13233F/);
  assert.match(css, /--indigo:#3447AA/);
  assert.match(css, /--amber:#E9AD49/);
  assert.match(css, /--paper:#F8F6F1/);
  assert.match(css, /DM Serif Text/);
  assert.match(css, /Inter/);
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, 'preserved-assets.json'), JSON.stringify(hashes, null, 2));
  await page.close();
});
