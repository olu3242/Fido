// A firm's move to Fido, end to end over HTTP on synthetic funds, with different people at each step:
// owner configures trust → owner proposes an opening balance carried over from the previous system → finance
// approves and posts it → finance records November's deposit → owner connects a mock bank feed → finance syncs it
// (synthetic lines, labelled, ledger untouched) → finance imports November's statement as a BAI2 file →
// reconciliation balances with the opening treated as already in the bank. Then the platform's go-live readiness
// page lists what is still blocked, by setting name only, and the pages lay out on desktop and phone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import { firm, matter, person, world, type World } from './helpers.ts';
import { audit } from './layout.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const one = async (sql: string, p: unknown[] = []) => (await w.db.admin.query(sql, p))[0];
const sid = (cookie: string) => cookie.split('=')[1].split('.')[0];
const msgOf = (r: Response) => { const u = new URL(r.headers.get('location') ?? '/', base); return u.searchParams.get('err') ?? u.searchParams.get('ok') ?? ''; };
const isErr = (r: Response) => new URL(r.headers.get('location') ?? '/', base).searchParams.has('err');
const get = (path: string, cookie: string) => fetch(base + path, { redirect: 'manual', headers: { cookie } });
let n = 0;
function post(path: string, fields: Record<string, string>, cookie: string) {
  const body = new URLSearchParams({ _idem: `cut-${++n}`, ...fields, _csrf: csrfFor(sid(cookie)) });
  return fetch(base + path, { method: 'POST', redirect: 'manual', body, headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie } });
}
function upload(path: string, fields: Record<string, string>, file: string, cookie: string) {
  const fd = new FormData();
  fd.set('_csrf', csrfFor(sid(cookie))); fd.set('_idem', `cut-${++n}`);
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  fd.set('file', new Blob([file], { type: 'text/plain' }), 'prior-day-2026-11 (sample).bai');
  return fetch(base + path, { method: 'POST', redirect: 'manual', body: fd, headers: { origin: base, cookie } });
}
async function signIn(p: string, f: string | null = 'juniper') {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: f ? firm(f) : '' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie')!.split(';')[0];
}
const ok = (r: Response, what: string) => { assert.equal(r.status, 303, what); assert.ok(!isErr(r), `${what}: ${msgOf(r)}`); };
const M = () => matter('m1005');
const BAI2 = [
  '01,SYNTHBANK,FIDOFIRM,261201,0100,1,,,2/',
  '02,FIDOFIRM,SYNTHBANK,1,261130,2359,USD,2/',
  '03,XXXX0001,USD,010,100000,,,015,150000,,/',
  '16,301,50000,,B-1,DEP-9,Deposit synthetic retainer/',
  '49,300000,3/',
  '98,300000,1,5/',
  '99,300000,1,7/',
].join('\n');
let reconId = '';

test('cutover: opening balance → independent approval → feed (mock) → BAI2 statement → balanced reconciliation', async () => {
  const dana = await signIn('dana'), rosa = await signIn('rosa');
  ok(await post('/app/trust/configure', { jurisdiction: 'US-IL (sample policy, not legal advice)', name: 'Sample IOLTA (synthetic)', ref: 'SAMPLE-****-0001' }, dana), 'configure');
  const bank = (await one(`select id from trust_bank_accounts`)).id as string;

  // Opening balance: the owner proposes it with its source; the owner cannot approve it; finance approves and posts.
  const noSource = await post('/app/trust/opening', { account: bank, matter: M(), amount: '1,000.00', effective_on: '2026-10-31', reference: '' }, dana);
  assert.ok(isErr(noSource)); assert.match(msgOf(noSource), /cites its source/);
  ok(await post('/app/trust/opening', { account: bank, matter: M(), amount: '1,000.00', effective_on: '2026-10-31', reference: 'Prior system client ledger report, 2026-10-31 (sample)' }, dana), 'propose opening');
  const tx = await one(`select id, tx_hash, status from trust_transactions where kind = 'opening_balance'`);
  assert.equal(tx.status, 'proposed');
  const self = await post('/app/trust/decide', { tx: tx.id, hash: tx.tx_hash, decision: 'approve' }, dana);
  assert.ok(isErr(self), 'the proposer cannot approve');
  ok(await post('/app/trust/decide', { tx: tx.id, hash: tx.tx_hash, decision: 'approve' }, rosa), 'approve');
  ok(await post('/app/trust/post', { tx: tx.id }, rosa), 'post opening');
  const page1 = await (await get('/app/trust', rosa)).text();
  assert.match(page1, /Opening balances/); assert.match(page1, /\$1,000\.00/); assert.match(page1, /2026-10-31/);

  // November activity, then the feed in mock mode: synthetic lines shown, the ledger untouched.
  ok(await post('/app/trust/propose', { account: bank, kind: 'deposit', matter: M(), amount: '500.00', effective_on: '2026-11-03', memo: 'Retainer (sample)', reference: 'DEP-9' }, rosa), 'deposit');
  ok(await post('/app/trust/post', { tx: (await one(`select id from trust_transactions where kind = 'deposit'`)).id }, rosa), 'post deposit');
  const early = await post('/app/trust/opening', { account: bank, matter: matter('m1004'), amount: '10.00', effective_on: '2026-11-20', reference: 'Prior system report (sample)' }, dana);
  assert.match(msgOf(early), /on or before the account's first activity \(2026-11-03\)/);

  assert.ok(isErr(await post('/app/trust/feed/connect', { account: bank }, rosa)), 'finance does not connect feeds');
  ok(await post('/app/trust/feed/connect', { account: bank }, dana), 'connect feed');
  const entriesBefore = Number((await one(`select count(*) n from trust_journal_entries`)).n);
  const feed = (await one(`select id from trust_bank_feeds`)).id as string;
  ok(await post('/app/trust/feed/sync', { feed }, rosa), 'sync');
  const page2 = await (await get('/app/trust', rosa)).text();
  assert.match(page2, /Mock mode: synthetic lines/);
  assert.match(page2, /Bank service charge \(synthetic mock line\)/);
  assert.match(page2, /Not in the ledger/);
  assert.equal(Number((await one(`select count(*) n from trust_journal_entries`)).n), entriesBefore, 'a feed posts nothing');
  assert.equal(Number((await one(`select count(*) n from trust_feed_syncs where status = 'ok'`)).n), 1);

  // November's statement as BAI2; the opening was in the bank before November, so it is not outstanding.
  const bad = await upload('/app/trust/statement', { account: bank, period_end: '2026-11-30', closing: '1,500.00' }, BAI2.replace('49,300000', '49,300001'), rosa);
  assert.match(msgOf(bad), /account control total/);
  ok(await upload('/app/trust/statement', { account: bank, period_end: '2026-11-30', closing: '1,500.00' }, BAI2, rosa), 'import BAI2');
  const stmt = (await one(`select id from trust_bank_statements`)).id as string;
  const rec = await post('/app/trust/reconcile', { statement: stmt }, rosa);
  assert.equal(rec.status, 303);
  reconId = new URL(rec.headers.get('location')!, base).pathname.split('/').pop()!;
  const r = await one(`select status, outstanding_net_cents::int o, control_balance_cents::int c from trust_reconciliations where id = $1`, [reconId]);
  assert.deepEqual(r, { status: 'balanced', o: 0, c: 1500_00 });

  // The client sees the carried-over balance in plain words when a trust-scoped grant exists (labels only checked here).
  const ledger = await (await get(`/app/trust/matter/${M()}`, rosa)).text();
  assert.match(ledger, /Opening balance/);
});

test('go-live readiness: platform administrators only; setting names and presence, never values', async () => {
  const morgan = await signIn('morgan', null), dana = await signIn('dana');
  const prev = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 're_SYNTHETIC_DO_NOT_SHOW_123456';
  try {
    const res = await get('/app/platform/readiness', morgan);
    assert.equal(res.status, 200);
    const page = await res.text();
    for (const s of ['Go-live readiness', 'Trust bank feeds', 'Client payments (LawPay proposed)', 'Production sign-in', 'Live client funds and production approval', 'RESEND_API_KEY', 'FIDO_PRODUCTION_APPROVED', 'Decision needed', 'Certification required'])
      assert.ok(page.includes(s), s);
    assert.ok(!page.includes('re_SYNTHETIC_DO_NOT_SHOW_123456'), 'a value never reaches the page');
    assert.match(page, /RESEND_API_KEY<\/code> <span class="tg tg-ok"><i aria-hidden="true">[^<]*<\/i>set<\/span>/);
  } finally { if (prev === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = prev; }
  assert.notEqual((await get('/app/platform/readiness', dana)).status, 200, 'firm owners do not see platform configuration');
});

test('cutover pages lay out without overlap, slivers or overflow (desktop and phone)', async () => {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  try {
    for (const viewport of [{ width: 1360, height: 900 }, { width: 390, height: 844 }]) {
      for (const [who, f, paths] of [['rosa', 'juniper', ['/app/trust', `/app/trust/recon/${reconId}`]], ['dana', 'juniper', ['/app/trust']], ['morgan', null, ['/app/platform/readiness']]] as const) {
        const [name, value] = (await signIn(who, f)).split('=');
        const ctx = await browser.newContext({ viewport });
        await ctx.addCookies([{ name, value, url: base }]);
        const page = await ctx.newPage();
        for (const path of paths) {
          assert.equal((await page.goto(base + path)).status(), 200, `${who} ${path}`);
          await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
          const l = await audit(page);
          const at = `${who} ${path} @${viewport.width}`;
          assert.deepEqual(l.overlaps, [], `${at}: overlapping text`);
          assert.deepEqual(l.slivers, [], `${at}: squeezed text`);
          assert.equal(l.states, 0, `${at}: status pill without a label`);
          const wide = l.overflow ? await page.evaluate(() => [...document.querySelectorAll('main *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1)
            .slice(0, 4).map(e => `${e.tagName}.${e.className} (${(e.textContent || '').trim().slice(0, 40)}) → ${Math.round(e.getBoundingClientRect().right)}px`).join('; ')) : '';
          assert.equal(l.overflow, false, `${at}: horizontal overflow ${wide}`);
        }
        await ctx.close();
      }
    }
  } finally { await browser.close(); }
});
