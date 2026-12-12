// Bank feeds (G15, migration 026), mock provider only. Feed lines are evidence, never a ledger: syncing posts
// nothing and clears nothing. A sync applies all of its pages or none, retries a bounded number of times, is
// recorded once per idempotency key, and validates the provider's data as untrusted input. Owners connect and
// pause; trust approvers sync and read; nobody else, and never across firms. Live mode stays refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, as, firm, matter } from './helpers.ts';
import * as T from '../src/trust/ledger.ts';
import * as TF from '../src/trust/feeds.ts';
import { preflight } from '../src/ops/health.ts';
import { Forbidden } from '../src/workspaces/read.ts';

let n = 0;
const key = () => `fd-${++n}`;
const forbidden = (e: unknown) => { assert.ok(e instanceof Forbidden, (e as Error).message); return true; };
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d: string, k: number) => new Date(Date.parse(d + 'T00:00:00Z') + k * 86400000).toISOString().slice(0, 10);

async function feedWorld() {
  const w = await world();
  const bank = await as(w, 'dana', async (q, a) => {
    await T.configureTrust(q, a, { jurisdiction: 'US-IL (sample policy, not legal advice)' });
    return T.openBankAccount(q, a, { name: 'Sample IOLTA (synthetic)', institutionRef: 'SAMPLE-****-0001', authority: 'native' });
  });
  const external = await as(w, 'dana', (q, a) => T.openBankAccount(q, a, { name: 'Sample external trust (mock)', institutionRef: 'SAMPLE-****-0002', authority: 'external' }));
  return { ...w, bank, external };
}
const totals = async (w: any) => w.db.admin.query(`select (select count(*) from trust_journal_entries)::int entries, (select count(*) from trust_transactions)::int txs, (select count(*) from trust_recon_matches)::int matches`);

test('connect: owner only, native accounts only, once per account; live mode is refused here and by preflight', async () => {
  const w = await feedWorld();
  await assert.rejects(as(w, 'rosa', (q, a) => TF.connectFeed(q, a, w.bank)), forbidden, 'finance does not connect feeds');
  await assert.rejects(as(w, 'dana', (q, a) => TF.connectFeed(q, a, w.external)), (e: any) => e.code === 'authority');
  await assert.rejects(as(w, 'dana', (q, a) => TF.connectFeed(q, a, w.bank, { FIDO_BANK_FEED_MODE: 'live' } as any)), (e: any) => e.status === 409 && /No bank-feed provider is selected/.test(e.message));
  const c1 = await as(w, 'dana', (q, a) => TF.connectFeed(q, a, w.bank));
  const c2 = await as(w, 'dana', (q, a) => TF.connectFeed(q, a, w.bank));
  assert.equal(c2.id, c1.id); assert.equal(c2.duplicate, true);
  assert.ok(preflight({ FIDO_ENV: 'production', FIDO_BANK_FEED_MODE: 'live' } as any).some(p => /FIDO_BANK_FEED_MODE must stay mock/.test(p)));
  assert.ok(!preflight({ FIDO_ENV: 'production' } as any).some(p => /FIDO_BANK_FEED_MODE/.test(p)));
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), system: true }, q => q.query(`update trust_bank_feeds set mode = 'live'`)), /check constraint|permission denied|fixed/);
});

test('sync: pages applied together, replays are no-ops, removed lines hidden; the ledger is untouched', async () => {
  const w = await feedWorld();
  const { id: feed } = await as(w, 'dana', (q, a) => TF.connectFeed(q, a, w.bank));
  // A deposit already on the ledger: the feed's incoming wire of the same amount three days before connection.
  const dep = await as(w, 'rosa', (q, a) => T.propose(q, { person: a }, { bankAccountId: w.bank, kind: 'deposit', matterId: matter('m1004'), amountCents: 2500_00, effectiveOn: addDays(today(), -3), memo: 'Retainer (sample)', clearsOn: addDays(today(), 10), idempotencyKey: key() }));
  await as(w, 'rosa', (q, a) => T.post(q, a, dep.id));
  const before = await totals(w);
  const unclearedBefore = (await as(w, 'rosa', (q, a) => T.ledgerReport(q, a, w.bank))).clients[0]!.unclearedCents;

  const k = key();
  const r = await as(w, 'rosa', (q, a) => TF.syncFeed(q, a, feed, k));
  assert.deepEqual({ ...r, error: r.error ?? null }, { status: 'ok', added: 4, modified: 1, removed: 1, error: null, duplicate: false });
  const again = await as(w, 'rosa', (q, a) => TF.syncFeed(q, a, feed, k));
  assert.equal(again.duplicate, true);
  const next = await as(w, 'rosa', (q, a) => TF.syncFeed(q, a, feed, key()));
  assert.deepEqual([next.added, next.modified, next.removed], [0, 0, 0], 'a later sync from the stored cursor adds nothing new');

  const [st] = await as(w, 'rosa', (q, a) => TF.feedState(q, a));
  assert.equal(st!.mode, 'mock');
  assert.equal(st!.lines.length, 3, 'the withdrawn duplicate is hidden');
  const by = (d: string) => st!.lines.find(l => l.description.startsWith(d))!;
  assert.equal(by('Incoming wire').recorded, true); assert.equal(by('Incoming wire').matter, 'M-1004');
  assert.equal(by('Bank service charge').recorded, false);
  assert.equal(by('Mobile deposit').pending, false, 'the pending line posted on the second page');
  assert.equal(st!.unrecorded, 2);
  assert.ok(st!.lines.every(l => l.mode === 'mock' && /synthetic mock line/.test(l.description)));

  assert.deepEqual(await totals(w), before, 'a feed posts nothing and matches nothing');
  assert.equal((await as(w, 'rosa', (q, a) => T.ledgerReport(q, a, w.bank))).clients[0]!.unclearedCents, unclearedBefore, 'a feed line never clears held funds');
  const syncs = await w.db.admin.query(`select status, added, cursor_before, cursor_after from trust_feed_syncs order by run_at`);
  assert.deepEqual(syncs.map(s => [s.status, s.cursor_before, s.cursor_after]), [['ok', null, 'mock:2'], ['ok', 'mock:2', 'mock:2']]);
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), system: true }, q => q.query(`delete from trust_feed_lines`)), /never deleted|permission denied/);
});

test('failures: bounded retries, nothing applied on any failure, bad provider data refused, failures recorded', async () => {
  const w = await feedWorld();
  const { id: feed } = await as(w, 'dana', (q, a) => TF.connectFeed(q, a, w.bank));
  const flaky = (failures: number): TF.BankFeedProvider & { calls: number } => {
    const p = { name: 'mock' as const, mode: 'mock' as const, calls: 0,
      async page(f: any, c: string | null) { p.calls++; if (p.calls <= failures) throw new TF.FeedError('503 from provider (simulated)', true); return TF.mockFeed.page(f, c); } };
    return p;
  };
  const twice = flaky(2);
  assert.equal((await as(w, 'rosa', (q, a) => TF.syncFeed(q, a, feed, key(), { provider: twice }))).status, 'ok');
  assert.equal(twice.calls, 4, 'two retries then two pages');

  const w2 = await feedWorld();
  const { id: f2 } = await as(w2, 'dana', (q, a) => TF.connectFeed(q, a, w2.bank));
  const down = flaky(99);
  const r = await as(w2, 'rosa', (q, a) => TF.syncFeed(q, a, f2, key(), { provider: down }));
  assert.equal(r.status, 'failed'); assert.equal(down.calls, 3, 'bounded at three attempts');
  // Second page fails after the first succeeded: nothing from the first page is kept, the cursor stays.
  const secondFails: TF.BankFeedProvider = { name: 'mock', mode: 'mock', async page(f, c) { if (c) throw new TF.FeedError('connection reset (simulated)'); return TF.mockFeed.page(f, c); } };
  assert.equal((await as(w2, 'rosa', (q, a) => TF.syncFeed(q, a, f2, key(), { provider: secondFails }))).status, 'failed');
  const bad: TF.BankFeedProvider = { name: 'mock', mode: 'mock', async page() { return { added: [{ id: 'x', postedOn: '2026-11-01', amountCents: 12.5, description: 'Odd', pending: false }], modified: [], removed: [], nextCursor: 'c', hasMore: false }; } };
  const rb = await as(w2, 'rosa', (q, a) => TF.syncFeed(q, a, f2, key(), { provider: bad }));
  assert.equal(rb.status, 'failed'); assert.match(rb.error!, /whole, non-zero number of cents/);
  assert.equal(Number((await w2.db.admin.query(`select count(*) n from trust_feed_lines`))[0].n), 0);
  const [fd] = await w2.db.admin.query(`select cursor, last_status, last_error from trust_bank_feeds where id = $1`, [f2]);
  assert.equal(fd.cursor, null); assert.equal(fd.last_status, 'failed');
  assert.deepEqual((await w2.db.admin.query(`select status from trust_feed_syncs order by run_at`)).map(s => s.status), ['failed', 'failed', 'failed']);
  const [st] = await as(w2, 'dana', (q, a) => TF.feedState(q, a));
  assert.equal(st!.lastStatus, 'failed');
});

test('access: owners pause, approvers sync, lawyers and other firms see nothing; a paused feed does not sync', async () => {
  const w = await feedWorld();
  const { id: feed } = await as(w, 'dana', (q, a) => TF.connectFeed(q, a, w.bank));
  await as(w, 'rosa', (q, a) => TF.syncFeed(q, a, feed, key()));
  await assert.rejects(as(w, 'sam', (q, a) => TF.feedState(q, a)), forbidden);
  await assert.rejects(as(w, 'sam', (q, a) => TF.syncFeed(q, a, feed, key())), forbidden);
  await assert.rejects(as(w, 'rosa', (q, a) => TF.setFeedPaused(q, a, feed, true)), forbidden);
  const cross = await w.db.tx({ firmId: firm('cedar'), system: true }, async q => [
    ...(await q.query(`select id from trust_bank_feeds`)), ...(await q.query(`select id from trust_feed_lines`)), ...(await q.query(`select id from trust_feed_syncs`))]);
  assert.deepEqual(cross, [], 'nothing crosses firms');
  await as(w, 'dana', (q, a) => TF.setFeedPaused(q, a, feed, true));
  await assert.rejects(as(w, 'rosa', (q, a) => TF.syncFeed(q, a, feed, key())), (e: any) => e.code === 'feed_paused');
  await as(w, 'dana', (q, a) => TF.setFeedPaused(q, a, feed, false));
  assert.equal((await as(w, 'rosa', (q, a) => TF.syncFeed(q, a, feed, key()))).status, 'ok');
});
