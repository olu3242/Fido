// Trust accounting end to end over HTTP, on synthetic funds only, with distinct people at each step:
// configure → open period → deposit → earned fee from an invoice → disbursement approved by someone else →
// bank statement CSV (file upload, then the same text pasted = one statement) → reconcile with an exception →
// explain it → balanced → close the period → matter ledger → reversal proposed, approved, posted → export.
// Authorization: non-staff cannot import, reconcile or open a reconciliation; cross-firm is refused; a lawyer
// sees a matter's trust ledger only when they may bill that matter. Then a browser layout audit of the pages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as R from '../src/workspaces/read.ts';
import { firm, matter, person, sess, world, type World } from './helpers.ts';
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
const count = async (sql: string, p: unknown[] = []) => Number((await one(sql, p)).n);
const sid = (cookie: string) => cookie.split('=')[1].split('.')[0];
const msgOf = (r: Response) => { const u = new URL(r.headers.get('location') ?? '/', base); return u.searchParams.get('err') ?? u.searchParams.get('ok') ?? ''; };
const isErr = (r: Response) => new URL(r.headers.get('location') ?? '/', base).searchParams.has('err');
const get = (path: string, cookie: string) => fetch(base + path, { redirect: 'manual', headers: { cookie } });
let n = 0;
function post(path: string, fields: Record<string, string>, cookie: string, csrf = true) {
  const body = new URLSearchParams({ _idem: `e2e-${++n}`, ...fields });
  if (csrf) body.set('_csrf', csrfFor(sid(cookie)));
  return fetch(base + path, { method: 'POST', redirect: 'manual', body, headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie } });
}
function upload(path: string, fields: Record<string, string>, file: string, cookie: string, csrf = true) {
  const fd = new FormData();
  if (csrf) fd.set('_csrf', csrfFor(sid(cookie)));
  fd.set('_idem', `e2e-${++n}`);
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  fd.set('file', new Blob([file], { type: 'text/csv' }), 'statement-2026-11 (sample).csv');
  return fetch(base + path, { method: 'POST', redirect: 'manual', body: fd, headers: { origin: base, cookie } });
}
async function signIn(p: string, f = 'juniper') {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: firm(f) }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie')!.split(';')[0];
}
const hashOf = async (id: string) => (await one(`select tx_hash from trust_transactions where id = $1`, [id])).tx_hash as string;
const lastTx = async () => (await one(`select id from trust_transactions order by created_at desc limit 1`)).id as string;

const M = () => matter('m1005');  // Patel estate plan: ortega responsible, INV-0005 for 2,400.00 (sample)
const STATEMENT = [
  'Date,Description,Amount,Reference,Balance',
  '2026-11-03,Deposit (sample),"5,000.00",DEP-501,"5,000.00"',
  '11/10/2026,Transfer to operating (sample),"-1,500.00",EFT-1,"3,500.00"',
  '2026-11-24,Check 201 (sample),-300.00,CHK-201,"3,200.00"',
  '2026-11-30,Service fee (sample),(15.00),,"3,185.00"',
].join('\n') + '\n';

let reconId = '', periodId = '', bank = '';

test('trust cycle over HTTP: deposit, earned fee, disbursement, statement import, reconciliation, period close', async () => {
  const dana = await signIn('dana'), rosa = await signIn('rosa'), ortega = await signIn('ortega');

  // Owner configures; finance opens the period. Overlapping periods are refused.
  assert.match(msgOf(await post('/app/trust/configure', { jurisdiction: 'US-IL (sample policy)', name: 'Sample IOLTA (synthetic)', ref: 'SAMPLE-****-0005' }, dana)), /configured/);
  bank = (await one(`select id from trust_bank_accounts where authority = 'native'`)).id;
  const opened = await post('/app/trust/period/open', { account: bank, starts_on: '2026-11-01', ends_on: '2026-11-30' }, rosa);
  assert.match(msgOf(opened), /Period opened/);
  assert.match(opened.headers.get('location')!, /#periods$/, 'lands back on the periods card');
  assert.match(msgOf(await post('/app/trust/period/open', { account: bank, starts_on: '2026-11-15', ends_on: '2026-12-15' }, rosa)), /Overlaps/);
  periodId = (await one(`select id from trust_periods`)).id;

  // Deposit: finance proposes and posts (deposits need no independent approval under the default policy).
  const tx = (kind: string, amount: string, effective_on: string, extra: Record<string, string> = {}) =>
    ({ account: bank, kind, matter: M(), amount, effective_on, memo: `${kind} (sample)`, payee: '', invoice: '', reference: '', ...extra });
  assert.match(msgOf(await post('/app/trust/propose', tx('deposit', '5,000.00', '2026-11-03', { reference: 'DEP-501' }), rosa)), /Proposed/);
  assert.match(msgOf(await post('/app/trust/post', { tx: await lastTx() }, rosa)), /Posted one balanced entry/);

  // Earned fee against the matter's own invoice: owner proposes, finance approves, finance posts.
  const inv = (await one(`select id from invoices where number = 'INV-0005'`)).id;
  assert.match(msgOf(await post('/app/trust/propose', tx('earned_fee_transfer', '1,500.00', '2026-11-10', { invoice: inv, reference: 'EFT-1' }), dana)), /Proposed/);
  const fee = await lastTx();
  assert.ok(isErr(await post('/app/trust/post', { tx: fee }, rosa)), 'an earned-fee transfer cannot post unapproved');
  assert.match(msgOf(await post('/app/trust/decide', { tx: fee, decision: 'approve', hash: await hashOf(fee) }, rosa)), /Decision recorded/);
  assert.match(msgOf(await post('/app/trust/post', { tx: fee }, rosa)), /Posted/);

  // Disbursement: the proposer cannot approve their own; a different trust approver does.
  assert.match(msgOf(await post('/app/trust/propose', tx('disbursement', '300.00', '2026-11-20', { payee: 'County recorder (sample)', reference: 'CHK-201' }), dana)), /Proposed/);
  const chk = await lastTx();
  assert.ok(isErr(await post('/app/trust/decide', { tx: chk, decision: 'approve', hash: await hashOf(chk) }, dana)), 'self-approval refused');
  assert.ok(isErr(await post('/app/trust/decide', { tx: chk, decision: 'approve', hash: 'stale' }, rosa)), 'approval binds to the exact proposal');
  await post('/app/trust/decide', { tx: chk, decision: 'approve', hash: await hashOf(chk) }, rosa);
  assert.match(msgOf(await post('/app/trust/post', { tx: chk }, rosa)), /Posted/);

  // A late deposit the bank has not cleared yet (deposit in transit).
  await post('/app/trust/propose', tx('deposit', '200.00', '2026-11-29', { reference: 'DEP-502' }), rosa);
  await post('/app/trust/post', { tx: await lastTx() }, rosa);

  // Statement import: non-staff refused; CSRF; closing balance must match the file; one bad row refuses the file.
  const stmtFields = { account: bank, period_end: '2026-11-30', closing: '3,185.00' };
  assert.ok(isErr(await upload('/app/trust/statement', stmtFields, STATEMENT, ortega)), 'a lawyer without a trust role cannot import');
  assert.equal((await upload('/app/trust/statement', stmtFields, STATEMENT, rosa, false)).status, 403, 'CSRF');
  assert.match(msgOf(await upload('/app/trust/statement', { ...stmtFields, closing: '3,200.00' }, STATEMENT, rosa)), /differs from the closing balance entered/);
  assert.match(msgOf(await upload('/app/trust/statement', stmtFields, STATEMENT.replace('(15.00)', '(15.5)'), rosa)), /row 5: amount is not exact to the cent/);
  assert.match(msgOf(await upload('/app/trust/statement', { ...stmtFields, period_end: '2026-11-25' }, STATEMENT, rosa)), /falls after the period end/);
  assert.equal(await count(`select count(*) n from trust_bank_statements`), 0, 'refused imports leave nothing behind');
  const imp = await upload('/app/trust/statement', stmtFields, STATEMENT, rosa);
  assert.match(msgOf(imp), /Statement imported/);
  assert.match(imp.headers.get('location')!, /#statements$/);
  // The same statement pasted instead of uploaded (new submission) is the same statement; different content is refused.
  assert.match(msgOf(await post('/app/trust/statement', { ...stmtFields, csv: STATEMENT }, rosa)), /Statement imported/);
  assert.equal(await count(`select count(*) n from trust_bank_statements`), 1, 're-import of identical content = one statement');
  assert.match(msgOf(await post('/app/trust/statement', { ...stmtFields, csv: STATEMENT.replace('Service fee', 'Wire fee') }, rosa)), /already imported/);
  const stmt = (await one(`select id from trust_bank_statements`)).id;
  assert.equal(await count(`select count(*) n from trust_statement_lines where statement_id = $1`, [stmt]), 4);

  // Reconcile: non-staff refused; finance lands on the reconciliation page with the exception.
  assert.ok(isErr(await post('/app/trust/reconcile', { statement: stmt }, ortega)));
  assert.equal(await count(`select count(*) n from trust_reconciliations`), 0);
  const rec = await post('/app/trust/reconcile', { statement: stmt }, rosa);
  const loc = rec.headers.get('location')!;
  assert.match(loc, /^\/app\/trust\/recon\/[0-9a-f-]{36}\?ok=Reconciled/);
  reconId = loc.split('/')[4].split('?')[0];
  const page = await (await get(`/app/trust/recon/${reconId}`, rosa)).text();
  assert.match(page, /Service fee \(sample\)/);
  assert.match(page, /synthetic funds only/);
  assert.match(page, /\$3,400\.00/, 'control ledger');
  assert.match(page, /\$200\.00/, 'deposit in transit carried as outstanding');
  assert.equal((await one(`select status from trust_reconciliations where id = $1`, [reconId])).status, 'exceptions');
  assert.ok(isErr(await post('/app/trust/period/close', { period: periodId, recon: reconId }, rosa)), 'no close on an unbalanced reconciliation');
  assert.equal((await get(`/app/trust/recon/${reconId}`, ortega)).status, 403, 'reconciliations are trust staff only');

  // Explain the fee as a bank error; the reconciliation balances and the period closes.
  const ex = (await one(`select id from trust_recon_exceptions where reconciliation_id = $1 and kind = 'unrecorded_bank_item'`, [reconId])).id;
  assert.ok(isErr(await post('/app/trust/exception', { exception: ex, recon: reconId, note: 'x' }, ortega)));
  const res = await post('/app/trust/exception', { exception: ex, recon: reconId, note: 'Bank charged a fee to trust in error; correction requested (sample)' }, rosa);
  assert.match(msgOf(res), /Explained as a bank error/);
  assert.equal(new URL(res.headers.get('location')!, base).pathname, `/app/trust/recon/${reconId}`);
  assert.equal((await one(`select status from trust_reconciliations where id = $1`, [reconId])).status, 'balanced');
  assert.match(msgOf(await post('/app/trust/period/close', { period: periodId, recon: reconId }, rosa)), /Period closed/);
  assert.ok(isErr(await post('/app/trust/propose', tx('deposit', '1.00', '2026-11-15'), rosa)) || isErr(await post('/app/trust/post', { tx: await lastTx() }, rosa)), 'the closed period takes no postings');

  const ws = await (await get('/app/trust', rosa)).text();
  assert.match(ws, /Control ledger equals the sum of client ledgers/);
  assert.match(ws, new RegExp(`href="/app/trust/matter/${M()}"`), 'client ledgers link to the matter ledger');
  assert.match(ws, new RegExp(`href="/app/trust/recon/${reconId}"`));
});

test('matter ledger: running balance, who may see it, reversal proposed by the lawyer and posted by finance', async () => {
  const rosa = await signIn('rosa'), ortega = await signIn('ortega'), sam = await signIn('sam'), hank = await signIn('hank', 'cedar');
  const ml = await get(`/app/trust/matter/${M()}`, ortega);
  assert.equal(ml.status, 200, 'the responsible lawyer may bill this matter');
  const html = await ml.text();
  assert.match(html, /\$3,400\.00/);
  assert.match(html, /synthetic funds only/);
  assert.doesNotMatch(html, /href="\/app\/trust"/, 'no link to the firm trust page for a non-trust role');
  assert.equal((await get(`/app/trust/matter/${M()}`, sam)).status, 403, 'a lawyer not on the matter');
  assert.equal((await get(`/app/trust/matter/${M()}`, hank)).status, 403, 'cross-firm');
  assert.equal((await get(`/app/trust/recon/${reconId}`, hank)).status, 403, 'cross-firm reconciliation');
  assert.equal((await get('/app/trust', hank)).status, 200, 'hank sees his own firm');
  assert.match(await (await get('/app/trust', hank)).text(), /Not configured/, 'the other firm\'s trust setup is not visible');

  // The matter page shows the native balance and links to the matter ledger, never the firm trust page.
  const mp = await (await get(`/app/matters/${M()}`, ortega)).text();
  assert.match(mp, /Trust ledger \(Fido, synthetic funds\)/);
  assert.match(mp, new RegExp(`href="/app/trust/matter/${M()}"`));
  assert.doesNotMatch(mp, /href="\/app\/trust"/);
  const blockers = await W.inCommand(w.db, sess('ortega'), q => W.closeoutBlockers(q, M()));
  assert.ok(blockers.includes('native trust ledger balance is not zero'), 'closing is blocked while trust funds remain');

  // Reversal of the late deposit: memo required; the same submission twice is one proposal; amount comes from the entry.
  const entry = (await one(`select e.id from trust_journal_entries e where e.matter_id = $1 and e.provenance->>'reference' = 'DEP-502'`, [M()])).id;
  assert.match(msgOf(await post('/app/trust/reverse', { entry, matter: M(), memo: ' ' }, ortega)), /Say why/);
  const body = { entry, matter: M(), memo: 'Deposited to the wrong matter (sample)', _idem: 'rev-1', amount: '9,999.00' };
  const rv = await post('/app/trust/reverse', body, ortega);
  assert.match(msgOf(rv), /Reversal proposed/);
  assert.equal(new URL(rv.headers.get('location')!, base).pathname, `/app/trust/matter/${M()}`);
  await post('/app/trust/reverse', body, ortega);
  const revs = await w.db.admin.query(`select id, amount_cents::int amount, status from trust_transactions where kind = 'reversal'`);
  assert.equal(revs.length, 1, 'one proposal per submission');
  assert.equal(revs[0].amount, 200_00, 'amount comes from the entry, not the form');
  assert.match(await (await get(`/app/trust/matter/${M()}`, ortega)).text(), /Reversal pending/);
  assert.ok(isErr(await post('/app/trust/decide', { tx: revs[0].id, decision: 'approve', hash: await hashOf(revs[0].id) }, ortega)), 'the lawyer cannot approve trust movements');
  await post('/app/trust/decide', { tx: revs[0].id, decision: 'approve', hash: await hashOf(revs[0].id) }, rosa);
  assert.match(msgOf(await post('/app/trust/post', { tx: revs[0].id }, rosa)), /Posted/);
  const after = await (await get(`/app/trust/matter/${M()}`, rosa)).text();
  assert.match(after, /\$3,200\.00/);
  assert.match(after, /Reversed/);
  assert.match(msgOf(await post('/app/trust/reverse', { ...body, _idem: 'rev-2' }, ortega)), /already reversed/);
  assert.equal(await count(`select count(*) n from trust_transactions where kind = 'reversal' and status <> 'rejected'`), 1, 'a reversed entry cannot be reversed twice');

  const csv = await (await get(`/app/trust/export.csv?account=${bank}`, rosa)).text();
  assert.match(csv, /M-1005,deposit,deposit \(sample\),500000/);
  assert.match(csv, /M-1005,reversal,/);
});

test('deposit hold over HTTP: owner sets it, held funds cannot be paid out, an OFX statement match clears them', async () => {
  const dana = await signIn('dana'), rosa = await signIn('rosa');
  const today = new Date().toISOString().slice(0, 10), ymd = today.replace(/-/g, '');
  const plus3 = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  assert.ok(isErr(await post('/app/trust/hold', { days: '3' }, rosa)), 'only an owner sets the hold');
  assert.match(msgOf(await post('/app/trust/hold', { days: '31' }, dana)), /0 to 30/);
  assert.match(msgOf(await post('/app/trust/hold', { days: '3' }, dana)), /Deposit hold updated/);
  assert.match(await (await get('/app/trust', rosa)).text(), /Deposit hold: 3 days/);

  const base = { account: bank, matter: M(), effective_on: today, payee: '', invoice: '', clears_on: '' };
  await post('/app/trust/propose', { ...base, kind: 'deposit', amount: '100.00', memo: 'Check deposit (sample)', reference: 'DEP-601' }, rosa);
  const dep = await lastTx();
  assert.equal((await one(`select clears_on::text c from trust_transactions where id = $1`, [dep])).c, plus3, 'the policy hold applies');
  await post('/app/trust/post', { tx: dep }, rosa);
  const ml = await (await get(`/app/trust/matter/${M()}`, rosa)).text();
  assert.match(ml, new RegExp(`Clears ${plus3}`));
  assert.match(ml, /\$100\.00 still clearing/);
  assert.match(await (await get('/app/trust', rosa)).text(), /\$100\.00 clearing/);

  await post('/app/trust/propose', { ...base, kind: 'disbursement', amount: '3,300.00', memo: 'Distribution to client (sample)', payee: 'Patel (sample)', reference: 'CHK-301' }, dana);
  const out = await lastTx();
  await post('/app/trust/decide', { tx: out, decision: 'approve', hash: await hashOf(out) }, rosa);
  assert.match(msgOf(await post('/app/trust/post', { tx: out }, rosa)), /uncleared funds/, 'the held 100.00 cannot leave yet');

  // The December statement arrives as OFX; reconciling it matches DEP-601, so those funds have cleared.
  const ofx = `OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD
<BANKTRANLIST><DTSTART>20261201<DTEND>${ymd}
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>${ymd}<TRNAMT>100.00<FITID>OFX-601<REFNUM>DEP-601<NAME>Deposit (sample)</STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>3285.00<DTASOF>${ymd}</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>\n`;
  const fields = { account: bank, period_end: today, closing: '3,285.00' };
  assert.match(msgOf(await upload('/app/trust/statement', { ...fields, closing: '3,000.00' }, ofx, rosa)), /differs from the closing balance entered/);
  assert.match(msgOf(await upload('/app/trust/statement', fields, ofx, rosa)), /Statement imported/);
  const stmt = (await one(`select id from trust_bank_statements where period_end = $1`, [today])).id;
  assert.equal((await one(`select external_ref from trust_statement_lines where statement_id = $1`, [stmt])).external_ref, 'DEP-601');
  await post('/app/trust/reconcile', { statement: stmt }, rosa);
  assert.match(msgOf(await post('/app/trust/post', { tx: out }, rosa)), /Posted/);
  assert.match(await (await get(`/app/trust/matter/${M()}`, rosa)).text(), /all funds cleared/);
});

test('trust pages lay out without overlap, slivers or overflow (desktop and phone)', async () => {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  try {
    for (const viewport of [{ width: 1360, height: 900 }, { width: 390, height: 844 }]) {
      for (const [who, paths] of [['rosa', ['/app/trust', `/app/trust/recon/${reconId}`, `/app/trust/matter/${M()}`]], ['ortega', [`/app/trust/matter/${M()}`, `/app/matters/${M()}`]]] as const) {
        const [name, value] = (await signIn(who)).split('=');
        const ctx = await browser.newContext({ viewport });
        await ctx.addCookies([{ name, value, url: base }]);
        const page = await ctx.newPage();
        for (const path of paths) {
          assert.equal((await page.goto(base + path)).status(), 200, `${who} ${path}`);
          const l = await audit(page);
          const at = `${who} ${path} @${viewport.width}`;
          assert.deepEqual(l.overlaps, [], `${at}: overlapping text`);
          assert.deepEqual(l.slivers, [], `${at}: squeezed text`);
          assert.equal(l.states, 0, `${at}: status pill without a label`);
          const wide = l.overflow ? await page.evaluate(() => [...document.querySelectorAll('main *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1)
            .filter(e => e.tagName === "TABLE" || e.tagName === "TD").slice(0, 3).map(e => `${e.tagName} in ${e.closest("section")?.id || e.closest("section")?.querySelector("h2")?.textContent} (${(e.textContent || "").trim().slice(0, 40)}) → ${Math.round(e.getBoundingClientRect().right)}px`).join('; ')) : '';
          assert.equal(l.overflow, false, `${at}: horizontal overflow ${wide}`);
        }
        await ctx.close();
      }
    }
  } finally { await browser.close(); }
});
