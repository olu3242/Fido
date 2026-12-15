// Task overview (/app/tasks): who may open it, what scope each role gets, restricted and cross-firm
// matters, due-date buckets, the 30-day on-time rate, filter validation, and the page in a real browser
// (desktop and phone, keyboard reachable). Synthetic demo firm data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import { taskOverview } from '../src/workspaces/tasks.ts';
import { Forbidden } from '../src/workspaces/read.ts';
import { as, firm, matter, person, world, type World } from './helpers.ts';
import { audit } from './layout.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server?.close(); await w?.db.close(); });

async function signIn(p: string, f = 'juniper') {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base }, body: new URLSearchParams({ person: person(p), firm: firm(f) }) });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie')!.split(';')[0];
}
const get = async (path: string, cookie: string) => { const r = await fetch(base + path, { redirect: 'manual', headers: { cookie } }); return { status: r.status, body: await r.text() }; };
const titles = (d: Awaited<ReturnType<typeof taskOverview>>) => d.table.rows.map(r => r.title);
const ov = (p: string, f: Record<string, string> = {}, fm = 'juniper') => as(w, p, (q, a) => taskOverview(q, a, f), fm);

test('owner sees the whole firm; restricted and other-firm tasks are excluded and only counted', async () => {
  const d = await ov('dana');
  assert.equal(d.scope, 'firm'); assert.equal(d.canFirm, true);
  assert.ok(d.totals.open > 0);
  assert.ok(!titles(d).includes('Draft trust provisions'), 'restricted M-1007 task is hidden from the owner');
  assert.ok(!titles(d).includes('Draft pour-over will'), 'Cedar Point task never appears');
  assert.ok(d.restrictedHidden >= 1, 'restricted matter is counted');
  assert.ok(d.table.rows.every(r => r.number.startsWith('M-')));
  const sum = d.buckets.reduce((s, b) => s + b.n, 0), aged = d.aging.reduce((s, b) => s + b.n, 0);
  assert.equal(sum, d.totals.open); assert.equal(aged, d.totals.open);
  assert.equal(d.workload.reduce((s, p) => s + p.open, 0), d.totals.open);
});

test('lawyer is held to their own matters, even when asking for the firm', async () => {
  const sam = await ov('sam', { scope: 'firm' });
  assert.equal(sam.scope, 'mine'); assert.equal(sam.canFirm, false); assert.equal(sam.restrictedHidden, 0);
  assert.ok(titles(sam).includes('Draft trust provisions'), 'assigned lawyer sees the restricted matter task');
  const owner = await ov('dana');
  const ortega = await ov('ortega');
  assert.ok(ortega.totals.open < owner.totals.open, 'a lawyer sees less than the firm');
  assert.ok(!titles(ortega).includes('Draft trust provisions'));
  // Owner choosing "My matters" narrows to their own assignments.
  const mine = await ov('dana', { scope: 'mine' });
  assert.equal(mine.scope, 'mine'); assert.ok(mine.totals.open <= owner.totals.open);
  const hank = await ov('hank', {}, 'cedar');
  assert.deepEqual(titles(hank), ['Draft pour-over will']);
});

test('roles without task oversight are refused, in the service and over HTTP', async () => {
  for (const p of ['ava', 'rosa', 'jordan']) await assert.rejects(ov(p), Forbidden, p);
  for (const p of ['ava', 'rosa', 'jordan']) {
    const r = await get('/app/tasks', await signIn(p));
    assert.equal(r.status, 403, p); assert.ok(!r.body.includes('Draft trust provisions'));
    assert.ok(!r.body.includes('href="/app/tasks"'), `${p}: no nav link`);
  }
  for (const [p, f] of [['dana', 'juniper'], ['priya', 'juniper'], ['ortega', 'juniper'], ['hank', 'cedar']]) {
    const r = await get('/app/tasks', await signIn(p, f));
    assert.equal(r.status, 200, p); assert.ok(r.body.includes('href="/app/tasks"'), `${p}: nav link`);
    assert.ok(r.body.includes('Task overview'));
  }
});

test('due-date buckets, unassigned work and the on-time rate follow the dates', async () => {
  const before = await ov('dana');
  const m = matter('m1001');
  await w.db.tx({ firmId: firm('juniper'), system: true }, async q => {
    const add = (title: string, due: string | null, assignee: string | null, extra = '') =>
      q.query(`insert into tasks(id,firm_id,matter_id,title,assignee_id,due_on,status,is_next,created_at${extra ? ',completed_at,completed_by' : ''})
               values (gen_random_uuid(),$1,$2,$3,$4,${due ?? 'null'},${extra ? `'done'` : `'open'`},false,now()${extra})`, [firm('juniper'), m, title, assignee]);
    await add('TK overdue', 'current_date - 1', person('ortega'));
    await add('TK today', 'current_date', person('ortega'));
    await add('TK week', 'current_date + 3', null);
    await add('TK later', 'current_date + 30', person('ortega'));
    await add('TK none', null, person('ortega'));
    await add('TK done on time', 'current_date + 1', person('ortega'), `,now(),'${person('ortega')}'`);
    await add('TK done late', 'current_date - 2', person('ortega'), `,now(),'${person('ortega')}'`);
  });
  const d = await ov('dana');
  const delta = (k: string) => d.buckets.find(b => b.key === k)!.n - before.buckets.find(b => b.key === k)!.n;
  for (const k of ['overdue', 'today', 'week', 'later', 'none']) assert.equal(delta(k), 1, k);
  assert.equal(d.totals.open - before.totals.open, 5);
  assert.equal(d.totals.unassigned - before.totals.unassigned, 1);
  assert.equal(d.totals.doneWeek - before.totals.doneWeek, 2);
  assert.equal(d.series.length, 14); assert.equal(d.series.at(-1)!.day, d.today);
  assert.equal(d.series.at(-1)!.n - before.series.at(-1)!.n, 2);
  assert.equal(d.totals.onTimeOf - before.totals.onTimeOf, 2);
  assert.ok(d.workload.some(p => p.id === 'none' && p.name === 'Unassigned' && p.open >= 1));

  // Filters narrow the table only and are validated against closed sets.
  const overdue = await ov('dana', { bucket: 'overdue' });
  assert.equal(overdue.table.bucket, 'overdue'); assert.ok(overdue.table.rows.every(r => r.bucket === 'overdue'));
  assert.equal(overdue.totals.open, d.totals.open, 'KPIs ignore table filters');
  const un = await ov('dana', { assignee: 'none' });
  assert.ok(un.table.rows.length >= 1 && un.table.rows.every(r => r.assignee_id === null));
  const ort = await ov('dana', { assignee: person('ortega') });
  assert.ok(ort.table.rows.every(r => r.assignee_id === person('ortega')));
  for (const bad of [{ bucket: 'soon' }, { assignee: 'not-a-uuid' }, { assignee: person('hank') }, { assignee: "' or 1=1 --" }] as Record<string, string>[]) {
    const x = await ov('dana', bad);
    assert.equal(x.table.bucket, null); assert.equal(x.table.assignee, null); assert.equal(x.table.total, d.totals.open, JSON.stringify(bad));
  }
  const page = await get('/app/tasks?bucket=overdue&assignee=%3Cscript%3E', await signIn('dana'));
  assert.equal(page.status, 200); assert.ok(page.body.includes('TK overdue')); assert.ok(!page.body.includes('TK later'));
  assert.ok(!page.body.includes('<script>'));
});

for (const [label, viewport] of [['desktop', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`task overview lays out and is keyboard reachable (${label})`, async () => {
    const browser = await chromium.launch();
    try {
      const [name, value] = (await signIn('dana')).split('=');
      const ctx = await browser.newContext({ viewport });
      await ctx.addCookies([{ name, value, url: base }]);
      const page = await ctx.newPage();
      for (const path of ['/app/tasks', '/app/tasks?scope=mine', '/app/tasks?bucket=overdue']) {
        assert.equal((await page.goto(base + path)).status(), 200, path);
        const l = await audit(page);
        assert.deepEqual(l.overlaps, [], `${path}: overlapping text`);
        assert.deepEqual(l.slivers, [], `${path}: text squeezed`);
        assert.equal(l.states, 0, `${path}: status pill without a label`);
        assert.equal(l.overflow, false, `${path}: horizontal overflow`);
      }
      await page.goto(base + '/app/tasks');
      // Every chart column is focusable and names its value; the table view carries the same numbers.
      const cols: [string, string][] = await page.$$eval('.tk-col', (els: Element[]) => els.map(e => [e.getAttribute('tabindex'), e.getAttribute('aria-label')]));
      assert.equal(cols.length, 14); assert.ok(cols.every(([t, a]) => t === '0' && /: \d+ completed$/.test(a)));
      assert.equal(await page.$$eval('.tk-tv tbody tr', (r: Element[]) => r.length), 14);
      // Tab reaches the scope switch, a bucket filter and the assignee select.
      const seen = new Set<string>();
      for (let i = 0; i < 120 && seen.size < 3; i++) {
        await page.keyboard.press('Tab');
        const k = await page.evaluate(() => { const e = document.activeElement as HTMLElement; return e.matches('.tk-seg') ? 'scope' : e.matches('.tk-chip') ? 'chip' : e.id === 'tk-a' ? 'select' : ''; });
        if (k) seen.add(k);
      }
      assert.deepEqual([...seen].sort(), ['chip', 'scope', 'select']);
      await ctx.close();
    } finally { await browser.close(); }
  });
}
