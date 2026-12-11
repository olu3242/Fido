// Platform admin layout, in a real browser (Chromium) at desktop and phone widths: no two text boxes
// overlap, no text is squeezed to a sliver (the old letter-per-line tenants table), no horizontal page
// overflow, and states carry a text label beside any colour. Synthetic leads only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import { formToken } from '../src/core/secrets.ts';
import { mockInbox } from '../src/platform/email.ts';
import * as WL from '../src/platform/waitlist.ts';
import { person, world, type World } from './helpers.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
let w: World, server: Server, base: string, browser: any, lead: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [email, name] of [['ui-a@sample-estate.example', 'Sample Estate Planning & Probate Partners of North Central Texas · Test'], ['a.very-long-contact-address-for-layout@sample-family-law.example', 'Sample Family Law · Test']]) {
    const f = new URLSearchParams();
    for (const [k, v] of Object.entries({ full_name: 'Quinn Sample', email, firm_name: name, firm_size: 'solo', role: 'owner', platform: 'clio', jurisdiction: 'US-TX', practice_area: 'estate', consent: 'yes', ft: formToken(Date.now() - 5000) })) f.append(k, v);
    for (const i of ['early_access', 'migration', 'trust']) f.append('interests', i);
    const v: any = WL.validate(f); assert.ok(v.ok);
    await WL.register(w.db, v.value, base);
    const [m] = await mockInbox(w.db, email);
    assert.ok(await WL.verify(w.db, m.data.text.match(/verify\?token=([\w-]+)/)![1]));
  }
  [{ id: lead }] = await w.db.admin.query(`select id from waitlist_registrations where email = 'ui-a@sample-estate.example'`);
  await w.db.tx({ firmId: null, personId: person('morgan') }, q => WL.transition(q, lead, 'qualified', 'Synthetic note'));
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); await w?.db.close(); });

const layout = (page: any) => page.evaluate(() => {
  const vis = (e: Element) => { const s = getComputedStyle(e); return s.display !== 'none' && s.visibility !== 'hidden'; };
  const leaves = [...document.querySelectorAll('main *')].filter(e => vis(e) && ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()) || ['INPUT', 'SELECT', 'BUTTON'].includes(e.tagName)));
  const boxes = leaves.map(e => ({ e, r: e.getBoundingClientRect() })).filter(b => b.r.width > 0 && b.r.height > 0);
  const overlaps: string[] = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (x > 2 && y > 2) overlaps.push(`${(a.e.textContent || a.e.tagName).trim().slice(0, 24)} × ${(b.e.textContent || b.e.tagName).trim().slice(0, 24)}`);
  }
  // A text box narrower than 3 characters that is taller than 3 lines is the letter-per-line failure.
  const slivers = boxes.filter(b => b.e.tagName !== 'I' && b.r.width < 30 && b.r.height > 60 && (b.e.textContent || '').trim().length > 6).map(b => (b.e.textContent || '').trim().slice(0, 24));
  const states = [...document.querySelectorAll('.tg')].filter(t => !(t.textContent || '').replace(/[✓!✕•–]/g, '').trim()).length;
  return { overlaps, slivers, states, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
});

for (const [label, viewport] of [['desktop', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`platform admin pages lay out without overlap or squeezed text (${label})`, async () => {
    const ctx = await browser.newContext({ viewport });
    const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person('morgan'), firm: '' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
    const [name, value] = r.headers.get('set-cookie')!.split(';')[0].split('=');
    await ctx.addCookies([{ name, value, url: base }]);
    const page = await ctx.newPage();
    for (const path of ['/app/platform/waitlist', `/app/platform/waitlist/${lead}`, '/app/platform/tenants', '/app/platform/ops']) {
      const res = await page.goto(base + path);
      assert.equal(res.status(), 200, path);
      const l = await layout(page);
      assert.deepEqual(l.overlaps, [], `${path}: overlapping text`);
      assert.deepEqual(l.slivers, [], `${path}: text squeezed to a sliver`);
      assert.equal(l.states, 0, `${path}: a status pill without a text label`);
      assert.equal(l.overflow, false, `${path}: horizontal page overflow`);
    }
    await ctx.close();
  });
}
