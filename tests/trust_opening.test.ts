import { legacyPractice } from './helpers.ts';
let practiceChoice: {workflowTemplateId:string;expectedTemplateHash:string};
// Opening trust balances (MIG19, migration 025), on synthetic funds. A firm moving from another system carries
// each client's trust balance over as one approved entry per client ledger, dated the cutover day. The same rules
// hold in the service and, at posting, in the database: independent approval always, no agents, a cited source,
// one live opening per ledger, nothing dated before the openings, nothing after a closed period. Reconciliation
// treats openings as already in the bank. Migration only prefills proposals; people approve and post.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, as, firm, matter, type World } from './helpers.ts';
import * as T from '../src/trust/ledger.ts';
import * as M from '../src/migrate/service.ts';
import { Forbidden } from '../src/workspaces/read.ts';
import type { Q } from '../src/db/client.ts';

let n = 0;
const key = () => `op-${++n}`;
const code = (c: string) => (e: unknown) => { assert.equal((e as T.TrustError).code, c, (e as Error).message); return true; };
const forbidden = (e: unknown) => { assert.ok(e instanceof Forbidden, (e as Error).message); return true; };

async function trustWorld() {
  const w = await world(); practiceChoice = await legacyPractice(w);
  const bank = await as(w, 'dana', async (q, a) => {
    await T.configureTrust(q, a, { jurisdiction: 'US-IL (sample policy, not legal advice)' });
    return T.openBankAccount(q, a, { name: 'Sample IOLTA (synthetic)', institutionRef: 'SAMPLE-****-0001', authority: 'native' });
  });
  return { ...w, bank };
}
type TW = World & { bank: string };
const opening = (w: TW, m: string, amountCents: number, effectiveOn = '2026-10-31', by = 'dana', reference = 'Prior system client ledger report, 2026-10-31 (sample)') =>
  as(w, by, (q, a) => T.propose(q, { person: a }, { bankAccountId: w.bank, kind: 'opening_balance', matterId: matter(m), amountCents, effectiveOn, memo: 'Opening balance (sample)', reference, idempotencyKey: key() }));
const approveAndPost = async (w: TW, p: { id: string; txHash: string }) => {
  await as(w, 'rosa', (q, a) => T.decide(q, a, p.id, { decision: 'approve', expectedHash: p.txHash }));
  return as(w, 'rosa', (q, a) => T.post(q, a, p.id));
};
const deposit = async (w: TW, m: string, amountCents: number, effectiveOn: string, reference?: string) => {
  const { id } = await as(w, 'rosa', (q, a) => T.propose(q, { person: a }, { bankAccountId: w.bank, kind: 'deposit', matterId: matter(m), amountCents, effectiveOn, memo: 'Retainer (sample)', reference, idempotencyKey: key() }));
  return as(w, 'rosa', (q, a) => T.post(q, a, id));
};
const balance = async (w: TW, number: string) => (await as(w, 'rosa', (q, a) => T.ledgerReport(q, a, w.bank))).clients.find(c => c.number === number)?.balanceCents ?? 0;

test('opening balance: cited source, always an independent approver, never an agent, one per client ledger', async () => {
  const w = await trustWorld();
  await assert.rejects(opening(w, 'm1004', 1000_00, '2026-10-31', 'dana', ''), code('opening_source'), 'a source is required');
  await assert.rejects(opening(w, 'm1004', 1000_00, '2026-10-31', 'sam'), forbidden, 'a lawyer without a trust role cannot propose one');
  const sys = <X>(fn: (q: Q) => Promise<X>) => w.db.tx({ firmId: firm('juniper'), system: true }, fn);
  await assert.rejects(sys(q => T.propose(q, { agent: 'trust-agent (mock)' }, { bankAccountId: w.bank, kind: 'opening_balance', matterId: matter('m1004'), amountCents: 1, effectiveOn: '2026-10-31', memo: 'x', reference: 'agent guess', idempotencyKey: key() })), forbidden, 'agents never propose openings');

  // Deposits need no independent approval under the default policy; openings always do.
  const p = await opening(w, 'm1004', 1000_00);
  await assert.rejects(as(w, 'dana', (q, a) => T.decide(q, a, p.id, { decision: 'approve', expectedHash: p.txHash })), forbidden, 'the proposer cannot approve');
  await assert.rejects(as(w, 'dana', (q, a) => T.post(q, a, p.id)), code('approval_required'));
  await assert.rejects(opening(w, 'm1004', 5_00), code('opening_balance'), 'a second live opening for the same ledger is refused');
  await approveAndPost(w, p);
  assert.equal(await balance(w, 'M-1004'), 1000_00);
  await assert.rejects(opening(w, 'm1004', 5_00), code('opening_balance'), 'still one per ledger once posted');
  const [e] = await w.db.admin.query(`select kind, approved_by is not null approved, provenance->>'reference' ref from trust_journal_entries where transaction_id = $1`, [p.id]);
  assert.deepEqual(e, { kind: 'opening_balance', approved: true, ref: 'Prior system client ledger report, 2026-10-31 (sample)' });

  // A wrong opening is reversed, after which the ledger can take a corrected one.
  const [{ entry_id }] = await w.db.admin.query(`select entry_id from trust_transactions where id = $1`, [p.id]);
  const rev = await as(w, 'dana', (q, a) => T.proposeReversal(q, { person: a }, entry_id, 'Wrong figure carried over (sample)', key()));
  await approveAndPost(w, rev);
  assert.equal(await balance(w, 'M-1004'), 0);
  await approveAndPost(w, await opening(w, 'm1004', 900_00));
  assert.equal(await balance(w, 'M-1004'), 900_00);
});

test('cutover date: openings come first; no entry is dated before them, and the database re-checks at posting', async () => {
  const w = await trustWorld();
  await approveAndPost(w, await opening(w, 'm1004', 1000_00, '2026-10-31'));
  await assert.rejects(deposit(w, 'm1005', 10_00, '2026-10-30'), code('opening_balance'), 'nothing is dated before the openings');
  await deposit(w, 'm1005', 50_00, '2026-11-03', 'DEP-1');
  await assert.rejects(opening(w, 'm1006', 200_00, '2026-11-10'), code('opening_balance'), 'an opening after the first activity is refused');
  await approveAndPost(w, await opening(w, 'm1006', 200_00, '2026-11-03'));  // on the day of the first activity: allowed

  // Proposed while the account was empty, then activity was posted earlier than it: refused at posting by the database.
  const w2 = await trustWorld();
  const p = await opening(w2, 'm1004', 1000_00, '2026-11-01');
  await deposit(w2, 'm1005', 10_00, '2026-10-25');
  await as(w2, 'rosa', (q, a) => T.decide(q, a, p.id, { decision: 'approve', expectedHash: p.txHash }));
  await assert.rejects(as(w2, 'rosa', (q, a) => T.post(q, a, p.id)), code('opening_balance'));
  assert.equal(await balance(w2, 'M-1004'), 0);
});

test('reconciliation treats openings as already in the bank; a closed period ends opening balances', async () => {
  const w = await trustWorld();
  await approveAndPost(w, await opening(w, 'm1004', 1000_00, '2026-10-31'));
  await approveAndPost(w, await opening(w, 'm1005', 250_00, '2026-10-31'));
  await deposit(w, 'm1004', 100_00, '2026-11-03', 'DEP-1');
  const period = await as(w, 'rosa', (q, a) => T.openPeriod(q, a, { bankAccountId: w.bank, startsOn: '2026-11-01', endsOn: '2026-11-30' }));
  // The bank held 1,250.00 at cutover; November's statement shows only November's lines.
  const stmt = await as(w, 'rosa', (q, a) => T.importStatement(q, a, { bankAccountId: w.bank, periodEnd: '2026-11-30', closingBalanceCents: 1350_00,
    lines: [{ postedOn: '2026-11-03', amountCents: 100_00, description: 'Deposit (sample)', externalRef: 'DEP-1' }] }));
  const r = await as(w, 'rosa', (q, a) => T.reconcile(q, a, stmt));
  assert.equal(r.status, 'balanced', JSON.stringify(r.exceptions));
  assert.equal(r.outstandingNetCents, 0, 'openings are never outstanding items');
  assert.equal(r.controlCents, 1350_00);
  const d = await as(w, 'rosa', (q, a) => T.reconciliationDetail(q, a, r.id));
  assert.deepEqual(d.outstanding, []);
  // Openings that do not add up to the bank show as a difference, not as silent outstanding items.
  const w2 = await trustWorld();
  await approveAndPost(w2, await opening(w2, 'm1004', 1000_00, '2026-10-31'));
  const s2 = await as(w2, 'rosa', (q, a) => T.importStatement(q, a, { bankAccountId: w2.bank, periodEnd: '2026-11-30', closingBalanceCents: 1250_00,
    lines: [{ postedOn: '2026-11-03', amountCents: 1_00, description: 'Interest (sample)' }] }));
  const r2 = await as(w2, 'rosa', (q, a) => T.reconcile(q, a, s2));
  assert.equal(r2.status, 'exceptions');
  assert.ok(r2.exceptions.some(x => x.kind === 'difference' && x.amountCents === 250_00), JSON.stringify(r2.exceptions));

  await as(w, 'rosa', (q, a) => T.closePeriod(q, a, period, r.id));
  await assert.rejects(opening(w, 'm1006', 10_00, '2026-10-31'), code('opening_balance'), 'no openings after a closed period');
  const st = await as(w, 'dana', (q, a) => T.openingState(q, a));
  assert.deepEqual(st.posted, [{ account: w.bank, count: 2, totalCents: 1250_00, cutover: '2026-10-31' }]);
  assert.deepEqual(st.closedAccounts, [w.bank]);
});

test('migration prefills one proposal per source balance; people still approve; reruns add nothing; access is limited', async () => {
  const w = await trustWorld();
  const id = await as(w, 'priya', (q, a) => M.createProject(q, a, 'Cutover (sample)', 'universal_csv', practiceChoice));
  await as(w, 'priya', (q, a) => M.stage(q, a, id, 'client', 'source_id,name,email\nC-1,Iris Import (sample),iris@client.example\nC-2,Kofi Import (sample),kofi@client.example\n'));
  await as(w, 'priya', (q, a) => M.stage(q, a, id, 'matter', 'source_id,client_source_id,number,title,status\nM-1,C-1,OLD-17,Estate plan (sample),open\nM-2,C-2,OLD-18,Lease (sample),open\nM-3,C-2,OLD-19,Closed file (sample),open\n'));
  await as(w, 'priya', (q, a) => M.stage(q, a, id, 'trust_balance', 'source_id,matter_source_id,balance,as_of\nT-1,M-1,"1,250.00",2026-10-31\nT-2,M-2,0.00,2026-10-31\nT-3,M-3,-5.00,2026-10-31\n'));
  const dry = await as(w, 'priya', (q, a) => M.dryRun(q, a, id));
  await as(w, 'dana', (q, a) => M.approve(q, a, id, dry.plan_hash));
  await as(w, 'priya', (q, a) => M.runImport(q, a, id));
  assert.equal(Number((await w.db.admin.query(`select count(*) n from trust_transactions`))[0].n), 0, 'the import itself never touches trust');

  await assert.rejects(as(w, 'priya', (q, a) => T.proposeOpeningsFromMigration(q, a, { projectId: id, bankAccountId: w.bank })), forbidden, 'a manager without a trust role');
  await assert.rejects(as(w, 'rosa', (q, a) => T.proposeOpeningsFromMigration(q, a, { projectId: id, bankAccountId: w.bank })), forbidden, 'finance cannot read migration data');
  const st = await as(w, 'dana', (q, a) => T.openingState(q, a));
  assert.deepEqual(st.projects.map(p => [p.name, p.rows, p.totalCents]), [['Cutover (sample)', 3, 1245_00]]);
  const r = await as(w, 'dana', (q, a) => T.proposeOpeningsFromMigration(q, a, { projectId: id, bankAccountId: w.bank }));
  assert.equal(r.proposed, 1);
  assert.deepEqual(r.skipped.map(s => [s.sourceId, s.reason.split(':')[0]]), [['T-2', 'zero balance'], ['T-3', 'negative or invalid balance in the source']]);
  assert.equal((await as(w, 'dana', (q, a) => T.proposeOpeningsFromMigration(q, a, { projectId: id, bankAccountId: w.bank }))).proposed, 0, 'a rerun adds nothing');

  const [t] = await w.db.admin.query(`select id, tx_hash, reference, status, proposed_by_agent from trust_transactions where kind = 'opening_balance'`);
  assert.match(t.reference, /Migration "Cutover \(sample\)" \(universal_csv\) source T-1, as of 2026-10-31/);
  assert.equal(t.status, 'proposed'); assert.equal(t.proposed_by_agent, null);
  await assert.rejects(as(w, 'dana', (q, a) => T.decide(q, a, t.id, { decision: 'approve', expectedHash: t.tx_hash })), forbidden, 'the owner who prefilled it does not approve it');
  await approveAndPost(w, { id: t.id, txHash: t.tx_hash });
  const [{ n: num }] = await w.db.admin.query(`select m.number n from trust_transactions t join matters m on m.id = t.matter_id where t.id = $1`, [t.id]);
  assert.equal(await balance(w, num), 1250_00, num);
});
