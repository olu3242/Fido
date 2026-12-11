// The client portal uses the same display system as the firm pages. In a real browser (Chromium) at desktop
// and phone widths, the portal home and a matter shared with every scope must lay out with no overlapping
// text, no text squeezed to a sliver, no status pill without a label, and no page overflow.
// Synthetic demo firm data only; the long email address is deliberate, to stress wrapping.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as R from '../src/workspaces/read.ts';
import * as P from '../src/portal/portal.ts';
import { matter, person, sess, world, type World } from './helpers.ts';
import { audit } from './layout.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
let w: World, server: Server, base: string, browser: any, cookie: { name: string; value: string };
const run = <T>(p: string, fn: (q: any, a: any) => Promise<T>) => W.inCommand(w.db, sess(p, 'juniper'), async q => fn(q, (await R.loadActor(q, person(p)))!));
const ALL = ['progress', 'messages', 'documents', 'tasks', 'invoices', 'signatures', 'scheduling'];
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const inv: any = await run('lee', (q, a) => P.inviteClient(q, a, matter('m1004'), { email: 'nisha.long-address-for-layout@client.example', scopes: ALL }, base));
  const token = /token=([A-Za-z0-9_-]+)/.exec(inv.message.text)![1];
  const acc = await fetch(base + '/portal/accept', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ token, consent: '1' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  const [name, value] = acc.headers.get('set-cookie')!.split(';')[0].split('=');
  cookie = { name, value };
  await run('lee', (q, a) => P.messageClient(q, a, matter('m1004'), inv.accountId, 'Please review the shared letter when you have a moment (sample).'));
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); await w?.db.close(); });

for (const [label, viewport] of [['desktop', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`client portal pages lay out without overlap or squeezed text (${label})`, async () => {
    const ctx = await browser.newContext({ viewport });
    await ctx.addCookies([{ ...cookie, url: base }]);
    const page = await ctx.newPage();
    for (const path of ['/portal', '/portal/matters/' + matter('m1004')]) {
      const res = await page.goto(base + path);
      assert.equal(res.status(), 200, path);
      const l = await audit(page);
      assert.deepEqual(l.overlaps, [], `${path}: overlapping text`);
      assert.deepEqual(l.slivers, [], `${path}: text squeezed to a sliver`);
      assert.equal(l.states, 0, `${path}: a status pill without a text label`);
      assert.equal(l.overflow, false, `${path}: horizontal page overflow`);
    }
    assert.match(await page.content(), /Your firm/);
    await ctx.close();
  });
}
