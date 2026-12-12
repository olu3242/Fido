// Client trust statement in the portal (synthetic funds). Trust appears only under the explicit 'trust' scope on
// one matter: posted entries of that matter's native client ledger, with clearing status; never proposals, staff
// names, other matters or firm totals. Revocation is immediate. Staff sessions cannot use the portal projection.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as P from '../src/portal/portal.ts';
import * as R from '../src/workspaces/read.ts';
import * as T from '../src/trust/ledger.ts';
import type { Q } from '../src/db/client.ts';
import { firm, matter, person, sess, world, as, type World } from './helpers.ts';
import { audit } from './layout.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const run = <X>(p: string, fn: (q: Q, a: any) => Promise<X>) => W.inCommand(w.db, sess(p), async q => fn(q, (await R.loadActor(q, person(p)))!));
const tokenOf = (text: string) => /token=([A-Za-z0-9_-]+)/.exec(text)![1];
const get = (path: string, cookie: string) => fetch(base + path, { headers: { cookie }, redirect: 'manual' });
async function invite(m: string, email: string, scopes: string[]) {
  const r = await run('lee', (q, a) => P.inviteClient(q, a, matter(m), { email, scopes }, base));
  const acc = await fetch(base + '/portal/accept', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ token: tokenOf(r.message.text), consent: '1' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  assert.equal(acc.status, 303);
  return { ...r, cookie: acc.headers.get('set-cookie')!.split(';')[0] };
}
const portalRows = (accountId: string, m: string) => w.db.tx({ firmId: firm('juniper'), portal: accountId }, q => q.query(`select * from portal_trust_ledger($1)`, [matter(m)]));

test('portal trust statement: explicit scope, own matter only, posted entries with clearing status, immediate revocation', async () => {
  const today = new Date().toISOString().slice(0, 10), later = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
  const bank = await as(w, 'dana', async (q, a) => {
    await T.configureTrust(q, a, { jurisdiction: 'US-IL (sample policy)' });
    return T.openBankAccount(q, a, { name: 'Sample IOLTA (synthetic)', institutionRef: 'SAMPLE-****-0009', authority: 'native' });
  });
  let n = 0;
  const propose = (m: string, kind: T.TxKind, amountCents: number, memo: string, extra: Partial<T.ProposeInput> = {}) =>
    as(w, kind === 'deposit' ? 'rosa' : 'dana', (q, a) => T.propose(q, { person: a }, { bankAccountId: bank, kind, matterId: matter(m), amountCents, effectiveOn: today, memo, idempotencyKey: `pt-${++n}`, ...extra }));
  const postIt = async (p: { id: string; txHash: string }, approve = false) => {
    if (approve) await as(w, 'rosa', (q, a) => T.decide(q, a, p.id, { decision: 'approve', expectedHash: p.txHash }));
    return as(w, 'rosa', (q, a) => T.post(q, a, p.id));
  };
  await postIt(await propose('m1004', 'deposit', 1000_00, 'Retainer deposit (sample)', { clearsOn: today }));
  await postIt(await propose('m1004', 'disbursement', 250_00, 'Recording fee (sample)', { payee: 'County recorder (sample)' }), true);
  await postIt(await propose('m1004', 'deposit', 400_00, 'Check from client (sample)', { clearsOn: later }));
  await propose('m1004', 'disbursement', 100_00, 'Proposed, not posted (sample)', { payee: 'Courier (sample)' });
  await postIt(await propose('m1005', 'deposit', 777_00, 'Other matter (sample)'));

  const plain = await invite('m1004', 'okoro.plain@client.example', ['progress', 'invoices']);
  const withTrust = await invite('m1004', 'okoro.trust@client.example', ['progress', 'trust']);

  const page = await (await get(`/portal/matters/${matter('m1004')}`, withTrust.cookie)).text();
  assert.match(page, /Trust account statement/);
  assert.match(page, /Held in trust/);
  assert.match(page, /\$1,150\.00/, 'balance: 1,000 − 250 + 400');
  assert.match(page, /−\$250\.00/);
  assert.match(page, /Payment made for you/);
  assert.match(page, /to County recorder \(sample\)/);
  assert.match(page, new RegExp(`Clears ${later}`));
  assert.match(page, /\$400\.00 still clearing at the bank/);
  assert.match(page, /Synthetic funds only/);
  assert.doesNotMatch(page, /Proposed, not posted/, 'proposals never reach the portal');
  assert.doesNotMatch(page, /Other matter|777\.00/, 'other matters never reach the portal');
  assert.doesNotMatch(page, /Rosa|Dana|approv/i, 'no staff names or approval detail');

  const plainPage = await (await get(`/portal/matters/${matter('m1004')}`, plain.cookie)).text();
  assert.doesNotMatch(plainPage, /Trust account statement|Held in trust/);
  assert.equal((await portalRows(plain.accountId, 'm1004')).length, 0, 'without the trust scope the projection returns nothing');
  assert.equal((await portalRows(withTrust.accountId, 'm1004')).length, 3, 'three posted entries');
  assert.equal((await portalRows(withTrust.accountId, 'm1005')).length, 0, 'no grant on the other matter');
  const staff = await as(w, 'rosa', q => q.query(`select * from portal_trust_ledger($1)`, [matter('m1004')]));
  assert.equal(staff.length, 0, 'a staff session cannot use the portal projection');
  const cross = await w.db.tx({ firmId: firm('cedar'), portal: withTrust.accountId }, q => q.query(`select * from portal_trust_ledger($1)`, [matter('m1004')]));
  assert.equal(cross.length, 0, 'another firm context sees nothing');

  // Layout: the statement lays out on desktop and phone.
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  try {
    for (const viewport of [{ width: 1360, height: 900 }, { width: 390, height: 844 }]) {
      const [name, value] = withTrust.cookie.split('=');
      const ctx = await browser.newContext({ viewport });
      await ctx.addCookies([{ name, value, url: base }]);
      const pg = await ctx.newPage();
      assert.equal((await pg.goto(`${base}/portal/matters/${matter('m1004')}`)).status(), 200);
      const l = await audit(pg);
      assert.deepEqual([l.overlaps, l.slivers, l.states, l.overflow], [[], [], 0, false], `portal trust @${viewport.width}`);
      await ctx.close();
    }
  } finally { await browser.close(); }

  // Revocation is immediate.
  await run('lee', (q, a) => P.revokeGrant(q, a, withTrust.grantId));
  assert.equal((await portalRows(withTrust.accountId, 'm1004')).length, 0);
  assert.doesNotMatch(await (await get(`/portal/matters/${matter('m1004')}`, withTrust.cookie)).text(), /Trust account statement/);
});
