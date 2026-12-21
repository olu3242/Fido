// Task overview (/app/tasks): who may open it, what scope each role gets, restricted and cross-firm
// matters, due-date buckets, the 30-day on-time rate, filter validation, and the page in a real browser
// (desktop and phone, keyboard reachable). Synthetic demo firm data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import { taskOverview } from '../src/workspaces/tasks.ts';
import { Forbidden } from '../src/workspaces/read.ts';
import * as R from '../src/workspaces/read.ts';
import * as W from '../src/workflow/commands.ts';
import * as O from '../src/workflow/ops.ts';
import * as A from '../src/admin/firm.ts';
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
const post = (path: string, cookie: string, fields: Record<string, string>) => fetch(base + path, {
  method: 'POST', redirect: 'manual', headers: { cookie, origin: base, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ _csrf: csrfFor(cookie.split('=')[1].split('.')[0]), ...fields }),
});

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

test('restricted task assignment cannot bypass the wall; revocation hides rows and completion metrics immediately', async () => {
  const restricted = matter('m1007'), open = randomUUID(), done = randomUUID();
  const before = await ov('ortega');
  // Legacy or imported task ownership is deliberately insufficient for restricted access.
  await w.db.tx({ firmId: firm('juniper'), system: true }, async q => {
    await q.query(`insert into tasks(id,firm_id,matter_id,title,assignee_id,due_on) values ($1,app_firm(),$2,'Restricted task sentinel',$3,current_date)`, [open, restricted, person('ortega')]);
    await q.query(`insert into tasks(id,firm_id,matter_id,title,assignee_id,due_on,status,completed_at,completed_by)
      values ($1,app_firm(),$2,'Restricted completed sentinel',$3,current_date,'done',now(),$3)`, [done, restricted, person('ortega')]);
  });
  const hidden = await ov('ortega');
  assert.equal(hidden.totals.open, before.totals.open);
  assert.equal(hidden.totals.doneWeek, before.totals.doneWeek);
  assert.equal(hidden.totals.onTimeOf, before.totals.onTimeOf);
  assert.deepEqual(await as(w, 'ortega', q => q.query(`select title from tasks where id = any($1::uuid[])`, [[open, done]])), []);
  await assert.rejects(as(w, 'ortega', (q, a) => W.completeTask(q, a, open)), W.Conflict);
  await assert.rejects(as(w, 'sam', (q, a) => W.createTask(q, a, restricted, 'Do not bypass the wall', person('ortega'), null, false)), /needs current access/);
  await assert.rejects(as(w, 'ortega', q => q.query(`insert into tasks(id,firm_id,matter_id,title,assignee_id) values (gen_random_uuid(),app_firm(),$1,'Denied raw insert',$2)`, [restricted, person('ortega')])), /row-level security/);
  const movable = await as(w, 'ortega', (q, a) => W.createTask(q, a, matter('m1002'), 'Keep the authorized matter', a.id, null, false));
  await assert.rejects(as(w, 'ortega', q => q.query(`update tasks set matter_id = $2 where id = $1`, [movable, restricted])), /row-level security/);

  await as(w, 'sam', (q, a) => A.grantAccess(q, a, restricted, person('ortega'), 'Synthetic task coverage'));
  assert.ok(titles(await ov('ortega')).includes('Restricted task sentinel'));
  await as(w, 'sam', (q, a) => A.revokeAccess(q, a, restricted, person('ortega')));
  await assert.rejects(as(w, 'ortega', (q, a) => W.completeTask(q, a, open)), W.Conflict, 'effect checks the current grant');
  assert.equal((await ov('ortega')).totals.doneWeek, before.totals.doneWeek);
  assert.deepEqual(await as(w, 'ortega', q => q.query(`select title from tasks where id = $1`, [open])), []);
  // Recovery requires a new explicit grant; completing the same task then succeeds once.
  await as(w, 'sam', (q, a) => A.grantAccess(q, a, restricted, person('ortega'), 'Synthetic recovery grant'));
  await as(w, 'ortega', (q, a) => W.completeTask(q, a, open));
  assert.equal((await ov('ortega')).totals.doneWeek, before.totals.doneWeek + 2);
  await as(w, 'sam', (q, a) => A.revokeAccess(q, a, restricted, person('ortega')));
  assert.equal((await ov('ortega')).totals.doneWeek, before.totals.doneWeek);
  assert.equal((await get('/app/tasks', await signIn('ortega'))).body.includes('Restricted task sentinel'), false);
});

test('task dates and assignees fail before changing the next action, and corrected requests recover', async () => {
  const m = matter('m1004');
  const next = await w.db.admin.query(`select id from tasks where matter_id = $1 and status = 'open' and is_next`, [m]);
  for (const due of ['2027-02-29', '2026-02-31', '0000-01-01', '2026-13-01', 'not-a-date']) {
    await assert.rejects(as(w, 'dana', (q, a) => W.createTask(q, a, m, 'Rejected date task', a.id, due, true)), W.Invalid, due);
  }
  for (const assignee of ['not-a-uuid', person('hank')]) {
    await assert.rejects(as(w, 'dana', (q, a) => W.createTask(q, a, m, 'Rejected assignee task', assignee, null, true)), W.Invalid, assignee);
  }
  assert.deepEqual(await w.db.admin.query(`select id from tasks where matter_id = $1 and status = 'open' and is_next`, [m]), next);
  const cookie = await signIn('dana'), key = randomUUID();
  const path = `/app/matters/${m}/task`, fields = { _idem: key, title: 'Corrected leap-day task', assignee: person('dana'), due: '2027-02-29' };
  const failed = await post(path, cookie, fields);
  assert.equal(failed.status, 303); assert.match(failed.headers.get('location')!, /err=/);
  const corrected = await post(path, cookie, { ...fields, due: '2028-02-29' });
  assert.equal(corrected.status, 303); assert.match(corrected.headers.get('location')!, /ok=/);
  await post(path, cookie, { ...fields, due: '2028-02-29' });
  const rows = await w.db.admin.query(`select due_on::text from tasks where matter_id = $1 and title = $2`, [m, fields.title]);
  assert.deepEqual(rows, [{ due_on: '2028-02-29' }], 'retry after validation failure creates exactly one corrected task');
});

test('failed completion, dependency recovery and HTTP replay synchronize matter tasks and overview once', async () => {
  const m = matter('m1004'), before = await ov('dana');
  const first = await as(w, 'dana', (q, a) => W.createTask(q, a, m, 'Task synchronization prerequisite', person('ava'), before.today, false));
  const second = await as(w, 'dana', (q, a) => W.createTask(q, a, m, 'Task synchronization dependent', person('ava'), before.today, true));
  await as(w, 'ava', (q, a) => O.addDependency(q, a, second, first));
  const cookie = await signIn('ava'), key = randomUUID(), path = `/app/matters/${m}/task/complete`;
  const failed = await post(path, cookie, { task: second, _idem: key });
  assert.match(failed.headers.get('location')!, /err=/);
  assert.equal((await ov('dana')).totals.open, before.totals.open + 2);
  assert.equal((await ov('dana')).totals.doneWeek, before.totals.doneWeek);
  await post(path, cookie, { task: first, _idem: randomUUID() });
  const success = await post(path, cookie, { task: second, _idem: key });
  assert.match(success.headers.get('location')!, /ok=/);
  await post(path, cookie, { task: second, _idem: key });
  const overview = await ov('dana'), ws = await as(w, 'dana', q => R.matterWorkspace(q, m));
  assert.equal(overview.totals.open, before.totals.open);
  assert.equal(overview.totals.doneWeek, before.totals.doneWeek + 2);
  assert.equal(overview.series.at(-1)!.n, before.series.at(-1)!.n + 2);
  for (const id of [first, second]) {
    assert.equal(ws!.tasks.find(t => t.id === id)!.status, 'done');
    assert.ok(!overview.table.rows.some(t => t.id === id));
    assert.equal(Number((await w.db.admin.query(`select count(*) n from audit_events where action = 'task.completed' and subject_id = $1`, [id]))[0].n), 1);
  }
  assert.equal(ws!.tasks.filter(t => t.status === 'open' && t.is_next).length, 1, 'BR1 survives the completion and retry');
});

test('finance completes its own nonrestricted next action without seeing confidential tasks or losing the responsible next step', async () => {
  const m = matter('m1005');
  const [t] = await w.db.admin.query(`select id from tasks where matter_id = $1 and assignee_id = $2 and is_next`, [m, person('rosa')]);
  const [access] = await as(w, 'rosa', q => q.query(`select can_see_matter($1) full, can_bill_matter($1) billing`, [m]));
  assert.deepEqual(access, { full: false, billing: true });
  await as(w, 'rosa', (q, a) => W.completeTask(q, a, t.id));
  const next = await w.db.admin.query(`select assignee_id from tasks where matter_id = $1 and status = 'open' and is_next`, [m]);
  assert.deepEqual(next, [{ assignee_id: person('ortega') }]);
  assert.deepEqual(await as(w, 'rosa', q => q.query(`select title from tasks where matter_id = $1 and status = 'open'`, [m])), [], 'finance does not read the responsible lawyer task');
  await assert.rejects(as(w, 'rosa', q => q.query(`select task_advance_next($1)`, [t.id])), /authorized task completion/, 'a historical completion cannot be replayed as a new repair');
  const own = await as(w, 'ortega', (q, a) => W.createTask(q, a, m, 'Standalone finance task', person('rosa'), null, false));
  await as(w, 'rosa', (q, a) => W.completeTask(q, a, own));
  assert.equal((await w.db.admin.query(`select status from tasks where id = $1`, [own]))[0].status, 'done');
});

test('an active paralegal completes a delegated nonrestricted task without gaining matter access', async () => {
  const m = matter('m1002');
  const [access] = await as(w, 'ava', q => q.query(`select can_see_matter($1) full, can_bill_matter($1) billing`, [m]));
  assert.deepEqual(access, { full: false, billing: false }, 'task delegation does not confer either matter permission');
  const task = await as(w, 'ortega', (q, a) => W.createTask(q, a, m, 'Delegated paralegal handoff', person('ava'), null, true));
  assert.deepEqual(await as(w, 'ava', q => q.query(`select title from tasks where id = $1`, [task])), [{ title: 'Delegated paralegal handoff' }]);
  assert.deepEqual(await as(w, 'ava', q => q.query(`select title from matters where id = $1`, [m])), [], 'matter RLS remains unchanged');
  assert.deepEqual(await as(w, 'ava', q => q.query(`select id from documents where matter_id = $1`, [m])), [], 'legal documents remain unavailable');
  assert.deepEqual(await as(w, 'hank', q => q.query(`select id from tasks where id = $1`, [task]), 'cedar'), []);
  assert.deepEqual(await as(w, 'hank', q => q.query(`select task_lock_matter($1) id`, [task]), 'cedar'), [{ id: null }]);
  await as(w, 'ava', async q => {
    await q.query(`create temporary table tasks(id uuid, firm_id uuid, matter_id uuid, assignee_id uuid) on commit drop`);
    assert.deepEqual(await q.query(`select task_lock_matter($1) id`, [task]), [{ id: m }], 'temporary tables cannot shadow the privileged task lookup');
  });
  await w.db.admin.query(`update memberships set status = 'deactivated' where firm_id = $1 and person_id = $2`, [firm('juniper'), person('ava')]);
  try {
    assert.deepEqual(await w.db.tx({ firmId: firm('juniper'), personId: person('ava') }, q => q.query(`select id from tasks where id = $1`, [task])), [], 'inactive members cannot use task ownership');
    assert.deepEqual(await w.db.tx({ firmId: firm('juniper'), personId: person('ava') }, q => q.query(`select task_lock_matter($1) id`, [task])), [{ id: null }]);
  } finally { await w.db.admin.query(`update memberships set status = 'active' where firm_id = $1 and person_id = $2`, [firm('juniper'), person('ava')]); }
  await as(w, 'ava', (q, a) => W.completeTask(q, a, task));
  assert.equal((await w.db.admin.query(`select status from tasks where id = $1`, [task]))[0].status, 'done');
  assert.equal((await w.db.admin.query(`select count(*)::int n from tasks where matter_id = $1 and status = 'open' and is_next`, [m]))[0].n, 1, 'delegated next-action completion preserves BR1');
  assert.deepEqual(await as(w, 'ava', q => q.query(`select id from tasks where matter_id = $1 and status = 'open'`, [m])), [], 'repair reveals no other tasks');
  await assert.rejects(as(w, 'ava', (q, a) => W.completeTask(q, a, task)), W.Conflict);
});

test('concurrent next-action creation and finance completion use the same matter-before-task lock order', { skip: !process.env.FIDO_TEST_PG_ADMIN_URL }, async () => {
  const m = matter('m1005');
  const task = await as(w, 'ortega', (q, a) => W.createTask(q, a, m, 'Concurrent finance next action', person('rosa'), null, true));
  let unlock!: () => void, locked!: () => void, identify!: (pid: number) => void;
  const release = new Promise<void>(r => { unlock = r; });
  const holding = new Promise<void>(r => { locked = r; });
  const backend = new Promise<number>(r => { identify = r; });
  const creator = as(w, 'ortega', async (q, a) => {
    await q.query(`select id from matters where id = $1 for update`, [m]);
    locked();
    await release;
    return W.createTask(q, a, m, 'Concurrent responsible next action', a.id, null, true);
  });
  await holding;
  const completion = as(w, 'rosa', async (q, a) => {
    identify((await q.query<{ pid: number }>('select pg_backend_pid() pid'))[0].pid);
    return W.completeTask(q, a, task);
  });
  try {
    const pid = await backend;
    let waiting = false;
    for (let i = 0; i < 100; i++) {
      waiting = (await w.db.admin.query<{ waiting: boolean }>(`select exists(select 1 from pg_stat_activity where pid = $1 and wait_event_type = 'Lock') waiting`, [pid]))[0].waiting;
      if (waiting) break;
      await new Promise(r => setTimeout(r, 10));
    }
    assert.equal(waiting, true, 'completion is waiting for the held matter lock');
  } finally { unlock(); }
  const results = await Promise.allSettled([creator, completion]);
  assert.deepEqual(results.filter(r => r.status === 'rejected').map(r => String(r.reason)), [], 'both transactions commit without deadlock or lost next action');
  assert.equal((await w.db.admin.query(`select status from tasks where id = $1`, [task]))[0].status, 'done');
  const next = await w.db.admin.query(`select title from tasks where matter_id = $1 and status = 'open' and is_next`, [m]);
  assert.deepEqual(next, [{ title: 'Concurrent responsible next action' }]);
});

for (const [label, viewport] of [
  ['desktop', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844 }], ['narrow phone', { width: 320, height: 640 }],
] as const) {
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
      // Tab from an adjacent day, then repeat by mouse so hover alone cannot mask a keyboard defect.
      const bars = page.locator('.tk-col');
      await page.locator('.tk-chart').evaluate((e: Element) => e.scrollIntoView({ block: 'center' }));
      for (const input of ['keyboard', 'click']) for (const i of [0, 7, 13]) {
        const bar = bars.nth(i), context = `${input}, day ${i + 1}`;
        if (input === 'keyboard') await bars.nth(i ? i - 1 : 1).press(i ? 'Tab' : 'Shift+Tab');
        else await bar.click();
        assert.ok(await bar.evaluate((e: Element) => e === document.activeElement), `${context}: focused`);
        const tip = bar.locator('.tk-tip');
        assert.ok(await tip.locator('small').isVisible(), `${context}: tooltip date visible`);
        const { clear, readable } = await tip.evaluate((e: Element) => {
          const r = e.getBoundingClientRect(), header = e.closest('.card')!.querySelector('.ch')!.getBoundingClientRect();
          return {
            clear: r.top >= Math.max(0, header.bottom) && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
            readable: getComputedStyle(e.querySelector('small')!).color === getComputedStyle(e).color,
          };
        });
        assert.ok(clear, `${context}: tooltip clears the heading and fits the viewport`);
        assert.ok(readable, `${context}: date uses the tooltip foreground`);
      }
      if (viewport.width <= 390) {
        const cards = await page.locator('#tasks .tw').evaluate((wrap: Element) => {
          const rows = [...wrap.querySelectorAll('.tk-t tbody tr')];
          const table = wrap.querySelector('.tk-t')!;
          return rows.length > 0 && wrap.scrollWidth <= wrap.clientWidth && table.scrollWidth <= table.clientWidth && rows.every(row => {
            const [task, matter] = row.querySelectorAll('td');
            return matter.getBoundingClientRect().top >= task.getBoundingClientRect().bottom;
          });
        });
        assert.ok(cards, 'task cards stack fields without sideways scrolling');
      }
      await ctx.close();
    } finally { await browser.close(); }
  });
}
