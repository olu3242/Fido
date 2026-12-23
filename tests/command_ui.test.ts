import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { as, firm, legacyPractice, matter, person, world, type World } from './helpers.ts';
import { audit } from './layout.ts';
import { createApp } from '../src/http/server.ts';
import { safeDestination } from '../src/auth/continuation.ts';
import { commandView, commandError } from '../src/http/views_command.ts';
import { createTask } from '../src/workflow/commands.ts';
import { uploadDocument } from '../src/workflow/ops.ts';
import { evaluateAll, runOnce } from '../src/agents/runtime.ts';
import { mockModel } from '../src/agents/model.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const output = join(import.meta.dirname, '../dist/b27');
let w: World, server: Server, base: string;
before(async () => {
  mkdirSync(output, { recursive: true });
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});
after(async () => { server?.close(); await w?.db.close(); });
async function login(key: string, tenant = 'juniper') {
  const res = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual',
    headers: { origin: base }, body: new URLSearchParams({ person: person(key), firm: tenant ? firm(tenant) : '' }) });
  assert.equal(res.status, 303);
  return res.headers.get('set-cookie')!.split(';')[0];
}

test('staff home, continuation allowlist, specialty links, restricted matters and analytics visibility', async () => {
  assert.equal(safeDestination('/app/command?view=activity&days=14'), '/app/command?view=activity&days=14');
  for (const target of ['/app/command/action', '/app/command?days=00', '/app/command?view=finance', '/app/command?days=7&days=30'])
    assert.equal(safeDestination(target), null);
  const guest = await fetch(base + '/app/command?days=30', { redirect: 'manual' });
  assert.match(guest.headers.get('location')!, /^\/app\/sign-in\?continue=/);
  const platform = await fetch(base + '/app/command', { headers: { cookie: await login('morgan', '') } });
  assert.equal(platform.status, 404);
  assert.doesNotMatch(await platform.text(), /cc-item|href="\/app\/command"|M-100/);
  for (const key of ['dana', 'priya', 'sam', 'lee', 'ortega', 'ava', 'rosa', 'jordan', 'hank']) {
    const headers = { cookie: await login(key, key === 'hank' ? 'cedar' : 'juniper') };
    const home = await fetch(base + '/app', { headers, redirect: 'manual' });
    assert.equal(home.headers.get('location'), '/app/command', key);
    const result = await fetch(base + '/app/command?view=activity&days=30', { headers });
    assert.equal(result.status, 200, key);
    const body = await result.text();
    assert.match(body, /href="\/app\/command" aria-current="page"/);
    assert.equal(body.includes('id="analytics"'), !['ava','jordan','rosa'].includes(key));
    if (!['sam','ava'].includes(key)) assert.doesNotMatch(body, /M-1007|Whitaker|Draft trust provisions/);
    assert.equal(body.includes('Draft pour-over will'), key === 'hank');
    if (key === 'rosa') assert.doesNotMatch(body, /Draft trust|M-100[1-9]|href="\/app\/tasks/);
  }
});

test('empty, error and AI-off states keep recovery controls and escape messages', () => {
  const empty = commandView({
    work: { today: '2026-12-22', days: 7, scope: 'mine', priorities: [], upcoming: [] },
    options: new Map(), analytics: null, ai: { mode: 'off', recommendations: [] }, csrf: 'test',
    feed: { alerts: [], activity: [], unread: 0 }, params: new URLSearchParams({ err: '<fake>' })
  }).__html;
  assert.match(empty, /No open priorities/);
  assert.match(empty, /No dated work/);
  assert.match(empty, /No unread/);
  assert.match(empty, /AI is off/);
  assert.match(empty, /&lt;fake&gt;/);
  assert.doesNotMatch(empty, /<form|<fake>|Inspect proposal/);
  assert.match(commandError().__html, /role="alert"[\s\S]*Try again/);
});

test('Chromium desktop, mobile, browser zoom, keyboard controls, loading, chart parity and accessibility', async () => {
  const cookie = await login('dana');
  const extension = join(output, 'zoom');
  mkdirSync(extension, { recursive: true });
  writeFileSync(join(extension, 'manifest.json'), JSON.stringify({ name: 'B27 zoom fixture', version: '1',
    manifest_version: 3, background: { service_worker: 'zoom.js' }, permissions: ['tabs'] }));
  writeFileSync(join(extension, 'zoom.js'), 'chrome.runtime.onInstalled.addListener(()=>{});');
  const ctx = await chromium.launchPersistentContext('', { channel: 'chromium', reducedMotion: 'reduce',
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension] });
  const page = ctx.pages()[0], layouts = [];
  try {
    const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker');
    const split = cookie.indexOf('=');
    await ctx.addCookies([{ name: cookie.slice(0, split), value: cookie.slice(split + 1), url: base }]);
    await page.route('https://**/*', (r: any) => r.abort());
    await page.goto(base + '/app/tasks');
    const chart = await page.locator('.tk-chart').innerHTML();
    const id = await as(w, 'dana', (q, a) => createTask(q, a, matter('m1004'), 'Prepare client meeting outline', a.id, null, false));
    await page.goto(base + '/app/command');
    assert.equal(await page.locator('.tk-chart').innerHTML(), chart);
    await page.evaluate(require('axe-core').source);
    async function setZoom(zoom: number) {
      await worker.evaluate(async (z: number) => {
        const browser = (globalThis as any).chrome;
        const [tab] = await browser.tabs.query({ active: true });
        await browser.tabs.setZoom(tab.id, z);
      }, zoom);
      await page.waitForFunction((z: number) => devicePixelRatio === z, zoom);
    }
    for (const zoom of [1, 2]) {
      await setZoom(zoom);
      for (const width of [1440, 1024, 768, 375, 320]) {
        await page.setViewportSize({ width, height: 960 });
        await page.evaluate(() => {
          document.querySelectorAll('details').forEach(d => d.open = false);
          window.scrollTo(0, 0);
        });
        await page.waitForFunction((z: number) => devicePixelRatio === z, zoom);
        await page.screenshot({ path: join(output, `command-${width}-${zoom}.png`) });
        const normal = await audit(page);
        await page.evaluate(() => { document.querySelectorAll('details').forEach(d => d.open = true); });
        const expanded = await audit(page);
        const violations = await page.evaluate(async () => {
          const axe = (window as any).axe;
          const result = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa'] } });
          return result.violations.map((x: any) => [x.id, x.nodes.slice(0,3).map((n: any) => n.target)]);
        });
        const geometry = await page.evaluate(() => {
          const box = (q: string) => document.querySelector(q)!.getBoundingClientRect();
          const [p, u, a, t] = ['#priorities', '#upcoming', '#activity', '#analytics'].map(box);
          return { width: innerWidth, ordered: p.top < u.top && (innerWidth > 860 ? a.left >= p.right : u.bottom <= a.top) && a.bottom <= t.top };
        });
        layouts.push({ width, zoom, normal, expanded, violations, geometry });
        await page.locator('.tk-col').nth(0).focus();
        for (let i = 0; i < 14; i++) {
          if (i) await page.keyboard.press('Tab');
          assert.ok(await page.locator('.tk-col').nth(i).locator('.tk-tip').isVisible(), `${width}/${zoom} day ${i}`);
        }
      }
    }
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto(base + '/app/command');
    await page.locator('.cc-menu').focus();
    await page.keyboard.press('Enter');
    assert.ok(await page.locator('#workspace-nav').isVisible());
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#workspace-nav').isHidden());
    await page.goto(base + '/app/command?days=7');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'skip');
    await page.keyboard.press('Enter');
    for (let n = 0; n < 8 && !await page.locator('a[href="#upcoming"]:focus').count(); n++) await page.keyboard.press('Tab');
    assert.equal(await page.locator('a[href="#upcoming"]:focus').count(), 1);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus').textContent(), '14 days');
    // Capture the transient busy state before Chromium commits the next document.
    await page.evaluate(() => document.addEventListener('click', () => {
      const visible = !!document.querySelector('#cc-loading:not([hidden])')?.getClientRects().length;
      sessionStorage.setItem('loading-test', String(visible && !!document.querySelector('.cc-grid[aria-busy=true]')));
    }, { once: true }));
    await page.keyboard.press('Enter');
    await page.waitForURL(/days=14/);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('loading-test')), 'true');
    await page.getByRole('link', { name: '14 days' }).click();
    assert.ok(await page.locator('#cc-loading').isHidden(), 'a local fragment leaves the current page usable');
    await page.getByRole('link', { name: 'Firm Activity' }).click();
    assert.match(page.url(), /days=14&view=activity/);
    // Chromium's screenshot clipping uses device coordinates for a scrolled, zoomed tab.
    // Keep all zoomed viewport images above, then restore 1:1 for element captures.
    await setZoom(1);
    for (const id of ['activity', 'upcoming']) {
      await page.locator('#' + id).screenshot({ path: join(output, id + '.png') });
    }
    await page.goto(base + '/app/command#work-task-' + id);
    const complete = page.locator(`#work-task-${id}`).getByRole('button', { name: /Complete task/ });
    await complete.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/app\/command\?ok=/);
    assert.equal(await page.locator('#work-task-' + id).count(), 0);
    assert.equal(await page.locator('.okmsg').count(), 1);
    await legacyPractice(w);
    await evaluateAll(w.db);
    await as(w, 'lee', (q, a) => uploadDocument(q, w.blobs, a, matter('m1004'), {
      filename: 'Synthetic notice.txt', contentType: 'text/plain', bytes: Buffer.from('Sample notice. Respond by 2027-02-16.')
    }, {}));
    await runOnce(w.db, w.blobs, { model: mockModel, noBackoff: true });
    await page.goto(base + '/app/command');
    assert.ok(await page.locator('.cc-agent a[href*="#proposal-"]').count());
    await page.locator('.cc-agent').screenshot({ path: join(output, 'proposals.png') });
    for (const row of layouts) {
      const clean = { overlaps: [], slivers: [], states: 0, overflow: false };
      assert.deepEqual(row.normal, clean, JSON.stringify(row));
      assert.deepEqual(row.expanded, clean, JSON.stringify(row));
      assert.deepEqual(row.violations, [], JSON.stringify(row));
      assert.ok(row.geometry.ordered, JSON.stringify(row));
    }
  } finally {
    writeFileSync(join(output, 'layout.json'), JSON.stringify(layouts, null, 2));
    await ctx.close();
  }
});
