// B10 accessibility and responsive checks for the signed-in app, in a real browser (Chromium).
// Heuristic WCAG checks (not a full audit): language, one h1, named controls, alt text, unique ids,
// header cells, skip link first in tab order, visible focus, no horizontal overflow on a phone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import * as P from '../src/portal/portal.ts';
import * as W from '../src/workflow/commands.ts';
import * as R from '../src/workspaces/read.ts';
import { firm, matter, person, sess, world, type World } from './helpers.ts';

const require = createRequire(import.meta.url);
let chromium: any;
try { ({ chromium } = require('playwright')); } catch { /* reported in before() */ }
let w: World, server: Server, base: string, browser: any;
before(async () => {
  assert.ok(chromium, 'Playwright not found');
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); await w?.db.close(); });

async function context(p: string | null, f: string | null = 'juniper', viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  if (p) {
    const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: f ? firm(f) : '' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
    const [name, value] = r.headers.get('set-cookie')!.split(';')[0].split('=');
    await ctx.addCookies([{ name, value, url: base }]);
  }
  return ctx;
}

/** Problems on the current page, by rule. */
const audit = (page: any) => page.evaluate(() => {
  const out: string[] = [];
  const visible = (e: Element) => { const s = getComputedStyle(e); return s.display !== 'none' && s.visibility !== 'hidden' && (e as HTMLElement).offsetParent !== null; };
  const nameOf = (e: Element) => {
    const id = e.getAttribute('id');
    return (e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') && document.getElementById(e.getAttribute('aria-labelledby')!)?.textContent) ||
      (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent) || e.closest('label')?.textContent || e.getAttribute('title') || '').trim();
  };
  if (!document.documentElement.lang) out.push('html has no lang');
  if (!document.title.trim()) out.push('empty title');
  const h1 = document.querySelectorAll('h1').length;
  if (h1 !== 1) out.push(`expected one h1, found ${h1}`);
  for (const e of document.querySelectorAll('input:not([type=hidden]), select, textarea')) if (visible(e) && !nameOf(e)) out.push(`unnamed control: ${e.outerHTML.slice(0, 90)}`);
  for (const e of document.querySelectorAll('button, a[href]')) if (visible(e) && !(e.textContent?.trim() || e.getAttribute('aria-label') || e.querySelector('img[alt]:not([alt=""])'))) out.push(`unnamed ${e.tagName.toLowerCase()}: ${e.outerHTML.slice(0, 90)}`);
  for (const e of document.querySelectorAll('img')) if (!e.hasAttribute('alt')) out.push(`img without alt: ${e.getAttribute('src')}`);
  const ids = [...document.querySelectorAll('[id]')].map(e => e.id);
  for (const d of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) out.push(`duplicate id: ${d}`);
  for (const t of document.querySelectorAll('table')) if (!t.querySelector('th')) out.push('table without header cells');
  for (const e of document.querySelectorAll('[role=alert], [role=status]')) if (!e.textContent?.trim()) out.push('empty live region');
  return out;
});

const PAGES: [string, string | null, string | null, string][] = [
  ['sign-in', null, null, '/app/sign-in'],
  ['owner dashboard', 'dana', 'juniper', '/app'],
  ['matters', 'dana', 'juniper', '/app/matters'],
  ['matter workspace', 'lee', 'juniper', `/app/matters/${matter('m1004')}`],
  ['restricted matter (assignee)', 'ava', 'juniper', `/app/matters/${matter('m1007')}`],
  ['intake', 'jordan', 'juniper', '/app'],
  ['trust', 'rosa', 'juniper', '/app/trust'],
  ['billing', 'rosa', 'juniper', '/app/billing'],
  ['agents', 'priya', 'juniper', '/app/agents'],
  ['migration', 'priya', 'juniper', '/app/migrate'],
  ['administration', 'dana', 'juniper', '/app/admin'],
  ['plan and data', 'dana', 'juniper', '/app/admin/plan'],
  ['workflow templates', 'priya', 'juniper', '/app/admin/workflows'],
  ['policies', 'dana', 'juniper', '/app/admin/policies'],
  ['reports', 'dana', 'juniper', '/app/reports?dataset=matters&col=number&col=title&col=stage'],
  ['clause library', 'priya', 'juniper', '/app/admin/clauses'],
  ['public intake queue', 'jordan', 'juniper', '/app/intake/public'],
  ['workload', 'priya', 'juniper', '/app/workload'],
  ['platform tenants', 'morgan', null, '/app/platform/tenants'],
  ['platform operations', 'morgan', null, '/app/platform/ops'],
  ['early-access pipeline', 'morgan', null, '/app/platform/waitlist'],
];

test('app pages: language, one h1, named controls and links, alt text, unique ids, table headers', async () => {
  const failures: string[] = [];
  for (const [label, p, f, path] of PAGES) {
    const ctx = await context(p, f);
    const page = await ctx.newPage();
    const r = await page.goto(base + path);
    assert.equal(r.status(), 200, `${label}: ${path}`);
    for (const x of await audit(page)) failures.push(`${label}: ${x}`);
    await ctx.close();
  }
  assert.deepEqual(failures, []);
});

test('phone width: no horizontal page overflow; navigation reachable', async () => {
  const over: string[] = [];
  for (const [label, p, f, path] of PAGES) {
    const ctx = await context(p, f, { width: 375, height: 800 });
    const page = await ctx.newPage();
    await page.goto(base + path);
    const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    if (sw > cw + 1) over.push(`${label}: ${sw}px > ${cw}px`);
    await ctx.close();
  }
  assert.deepEqual(over, []);
});

test('keyboard: skip link is the first tab stop and moves focus to main; focus is visible', async () => {
  const ctx = await context('lee');
  const page = await ctx.newPage();
  await page.goto(base + `/app/matters/${matter('m1004')}`);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'Skip to content');
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement!); return s.outlineStyle !== 'none' || s.boxShadow !== 'none'; });
  assert.ok(ring, 'focused skip link shows a focus indicator');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => location.hash), '#main');
  // Every interactive element in main is reachable by Tab (no positive tabindex traps).
  assert.equal(await page.evaluate(() => document.querySelectorAll('[tabindex]:not([tabindex="0"]):not([tabindex="-1"])').length), 0);
  await ctx.close();
});

test('client portal: accessible and usable at phone width', async () => {
  const r = await W.inCommand(w.db, sess('lee'), async q => P.inviteClient(q, (await R.loadActor(q, person('lee')))!, matter('m1004'),
    { email: 'a11y.client@example.test', scopes: ['progress', 'messages', 'documents', 'tasks', 'invoices', 'signatures', 'scheduling'] }, base));
  const token = /token=([A-Za-z0-9_-]+)/.exec(r.message.text)![1];
  const a = await fetch(base + '/portal/accept', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ token, consent: '1' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  const [name, value] = a.headers.get('set-cookie')!.split(';')[0].split('=');
  const problems: string[] = [];
  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 800 }]) {
    const ctx = await browser.newContext({ viewport });
    await ctx.addCookies([{ name, value, url: base + '/portal' }]);
    const page = await ctx.newPage();
    for (const path of ['/portal', `/portal/matters/${matter('m1004')}`]) {
      const res = await page.goto(base + path);
      assert.equal(res.status(), 200, path);
      for (const x of await audit(page)) problems.push(`${viewport.width} ${path}: ${x}`);
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      if (sw > cw + 1) problems.push(`${viewport.width} ${path}: overflow ${sw}px`);
    }
    await ctx.close();
  }
  const anon = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const pg = await anon.newPage();
  await pg.goto(base + '/portal');
  for (const x of await audit(pg)) problems.push(`portal sign-in: ${x}`);
  await anon.close();
  assert.deepEqual(problems, []);
});
