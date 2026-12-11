// Firm role pages share the platform admin display system. In a real browser (Chromium) at desktop and
// phone widths, every page in each demo persona's navigation, plus a matter workspace, must lay out with no
// overlapping text, no text squeezed to a sliver, no status pill without a label, and no page overflow.
// Synthetic demo firm data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import { firm, person, world, type World } from './helpers.ts';
import { audit } from './layout.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
let w: World, server: Server, base: string, browser: any;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); await w?.db.close(); });

// One persona per role: owner + lawyer, manager, lawyer, intake, paralegal, finance.
const PERSONAS = ['dana', 'priya', 'ortega', 'jordan', 'ava', 'rosa'];
for (const [label, viewport] of [['desktop', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`firm role pages lay out without overlap or squeezed text (${label})`, async () => {
    for (const who of PERSONAS) {
      const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(who), firm: firm('juniper') }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
      const [name, value] = r.headers.get('set-cookie')!.split(';')[0].split('=');
      const ctx = await browser.newContext({ viewport });
      await ctx.addCookies([{ name, value, url: base }]);
      const page = await ctx.newPage();
      await page.goto(base + '/app');
      const links: string[] = await page.evaluate(() => [...new Set([...document.querySelectorAll('nav a[href^="/app"]')].map(a => a.getAttribute('href')!))]);
      const matter: string | null = await page.evaluate(() => document.querySelector('main a[href^="/app/matters/"]')?.getAttribute('href') ?? null);
      const paths = [...new Set([new URL(page.url()).pathname, ...links, ...(matter ? [matter.split('#')[0]] : [])])];
      assert.ok(paths.length >= 4, `${who}: navigation found`);
      for (const path of paths) {
        const res = await page.goto(base + path);
        assert.equal(res.status(), 200, `${who} ${path}`);
        const l = await audit(page);
        assert.deepEqual(l.overlaps, [], `${who} ${path}: overlapping text`);
        assert.deepEqual(l.slivers, [], `${who} ${path}: text squeezed to a sliver`);
        assert.equal(l.states, 0, `${who} ${path}: a status pill without a text label`);
        assert.equal(l.overflow, false, `${who} ${path}: horizontal page overflow`);
      }
      await ctx.close();
    }
  });
}
