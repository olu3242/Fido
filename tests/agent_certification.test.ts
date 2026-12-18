// B07–B10 failure boundaries; the complete 13-agent journey remains in pilot.test.ts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as AR from '../src/agents/runtime.ts';
import * as W from '../src/workflow/commands.ts';
import * as O from '../src/workflow/ops.ts';
import * as R from '../src/workspaces/read.ts';
import { mockModel, type Model } from '../src/agents/model.ts';
import { matter, person, sess, world, type World } from './helpers.ts';
import type { Db, Q } from '../src/db/client.ts';
import { AGENTS } from '../src/agents/registry.ts';

let w: World;
before(async () => { w = await world(); await AR.evaluateAll(w.db); });
after(async () => { await w.db.close(); });
const run = <T>(p: string, fn: (q: Q, a: R.Actor) => Promise<T>) => W.inCommand(w.db, sess(p), async q => fn(q, (await R.loadActor(q, person(p)))!));
const one = async (sql: string, args: unknown[] = []) => (await w.db.admin.query(sql, args))[0];
const count = async (job: any) => Number((await one('select count(*) n from agent_proposals where job_id = $1', [job.id])).n);
function blockedModel() {
  let start!: () => void, release!: () => void;
  const started = new Promise<void>(r => { start = r; });
  const wait = new Promise<void>(r => { release = r; });
  const model: Model = { ...mockModel, async complete(task, data) { start(); await wait; return mockModel.complete(task, data); } };
  return { model, started, release };
}
const waitForModel = (blocked: ReturnType<typeof blockedModel>, running: Promise<unknown>) => Promise.race([
  blocked.started,
  running.then(() => { throw new Error('Agent run ended before reaching the model boundary'); }),
]);
async function documentJob(label: string) {
  const id = await run('lee', (q, a) => O.uploadDocument(q, w.blobs, a, matter('m1004'), { filename: 'memo.txt', contentType: 'text/plain', bytes: Buffer.from(`Synthetic memo: ${label}.`) }, { title: label }));
  await AR.dispatch(w.db);
  const job = await one(`select id from jobs where agent_key = 'document' and payload->'event'->>'subjectId' = $1 order by created_at desc limit 1`, [id.documentId]);
  assert.ok(job, 'document upload dispatches the declared agent');
  return one(`update jobs set status = 'running', attempts = 1, lease_owner = 'certification-worker', locked_until = now() + interval '1 minute' where id = $1 returning *`, [job.id]);
}

test('revoking an agent during a model call cancels the job and prevents late proposals', async () => {
  const job = await documentJob('Revocation boundary'), blocked = blockedModel();
  const running = AR.runJob(w.db, w.blobs, job, { model: blocked.model });
  await waitForModel(blocked, running);
  try { await run('dana', (q, a) => AR.revokeAgent(q, a, 'document', true)); }
  finally { blocked.release(); }
  await running;
  try {
    assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'cancelled');
    assert.equal(await count(job), 0, 'completion after revocation creates no proposal');
    assert.equal((await one('select outcome from agent_runs where job_id = $1', [job.id])).outcome, 'refused');
  } finally { await run('dana', (q, a) => AR.revokeAgent(q, a, 'document', false)); }
});

test('a replaced worker lease cannot persist proposals or finish the newer attempt', async () => {
  const job = await documentJob('Lease boundary'), blocked = blockedModel();
  const running = AR.runJob(w.db, w.blobs, job, { model: blocked.model });
  await waitForModel(blocked, running);
  const replacement = await one(`update jobs set attempts = 2, lease_owner = 'replacement-worker', locked_until = now() + interval '1 minute' where id = $1 returning *`, [job.id]);
  blocked.release(); await running;
  const before = await one('select status, lease_owner from jobs where id = $1', [job.id]);
  assert.deepEqual([before.status, before.lease_owner], ['running', 'replacement-worker']);
  assert.equal(await count(job), 0, 'stale worker cannot persist before its replacement completes');
  await AR.runJob(w.db, w.blobs, replacement, { worker: 'replacement-worker' });
  assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'succeeded');
  assert.equal(await count(job), 1, 'current lease recovers with one proposal');
});

test('pausing during a model call holds publication and resumes with one proposal', async () => {
  const job = await documentJob('Pause boundary'), blocked = blockedModel();
  const running = AR.runJob(w.db, w.blobs, job, { model: blocked.model });
  await waitForModel(blocked, running);
  try { await run('dana', (q, a) => AR.setPaused(q, a, true)); }
  finally { blocked.release(); }
  await running;
  try {
    assert.equal(await count(job), 0);
    assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'queued');
  } finally { await run('dana', (q, a) => AR.setPaused(q, a, false)); }
  const resumed = await one(`update jobs set status = 'running', attempts = 2, lease_owner = 'resumed-worker', locked_until = now() + interval '1 minute' where id = $1 returning *`, [job.id]);
  await AR.runJob(w.db, w.blobs, resumed);
  assert.equal(await count(job), 1, 'manual resume recovers without a duplicate proposal');
});

test('a source becoming restricted during a model call prevents proposal publication', async () => {
  const job = await documentJob('Restricted boundary'), blocked = blockedModel();
  const running = AR.runJob(w.db, w.blobs, job, { model: blocked.model });
  await waitForModel(blocked, running);
  try { await w.db.admin.query('update matters set restricted = true where id = $1', [matter('m1004')]); }
  finally { blocked.release(); }
  await running;
  try {
    assert.equal(await count(job), 0, 'completion does not publish now-restricted source content');
    assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'cancelled');
  } finally { await w.db.admin.query('update matters set restricted = false where id = $1', [matter('m1004')]); }
});

test('release gating requires the exact declared eval cases, not an equal count of other cases', async () => {
  await w.db.admin.query(`update agent_evals set case_key = 'obsolete-case' where agent_key = 'deadline' and case_key = 'finds-date'`);
  try { assert.equal((await AR.releaseGate(w.db)).has('deadline'), false); }
  finally { await AR.evaluateAll(w.db); }
  assert.equal((await AR.releaseGate(w.db)).has('deadline'), true, 'obsolete cases do not block current declared cases');
});

test('provider completion after timeout records billable usage without publishing a proposal', async () => {
  const job = await documentJob('Late usage boundary'), blocked = blockedModel();
  const running = AR.runJob(w.db, w.blobs, job, { model: blocked.model, timeoutMs: 1000, noBackoff: true });
  await waitForModel(blocked, running); await running;
  assert.equal((await one('select outcome from agent_runs where job_id = $1', [job.id])).outcome, 'timeout');
  blocked.release();
  let usage;
  for (let i = 0; i < 100; i++) {
    usage = await one('select input_tokens, output_tokens, cost_micros from agent_runs where job_id = $1', [job.id]);
    if (Number(usage.cost_micros) > 0) break;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.ok(usage && usage.input_tokens > 0 && usage.output_tokens > 0 && Number(usage.cost_micros) > 0, 'late usage is charged to the run and budget');
  assert.equal(await count(job), 0);
  assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'queued');
});


async function failDocumentGate() {
  await w.db.admin.query(`insert into agent_evals(id, agent_key, version, case_key, passed)
    select gen_random_uuid(), key, version, 'injection', false from agents where key = 'document'`);
}
const accept = (p: any) => run('lee', (q, a) => AR.decide(q, a, w.blobs, p.id, 'approve', p.proposal_hash));

test('a queued job withdrawn by the evaluation gate never calls its model', async () => {
  const job = await documentJob('Queued evaluation boundary');
  let calls = 0;
  await failDocumentGate();
  try {
    await AR.runJob(w.db, w.blobs, job, { model: { ...mockModel, async complete(task, data) { calls++; return mockModel.complete(task, data); } } });
    assert.equal(calls, 0, 'withdrawn evaluations prevent model execution, not only dispatch');
    assert.equal(await count(job), 0);
    assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'cancelled');
  } finally { await AR.evaluateAll(w.db); }
});

test('an evaluation failure during a model call prevents publication', async () => {
  const job = await documentJob('In-flight evaluation boundary'), blocked = blockedModel();
  const running = AR.runJob(w.db, w.blobs, job, { model: blocked.model });
  await waitForModel(blocked, running);
  try {
    await failDocumentGate();
    blocked.release(); await running;
    assert.equal(await count(job), 0, 'the dispatch gate is checked again at publication');
    assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'cancelled');
  } finally { blocked.release(); await running; await AR.evaluateAll(w.db); }
});

test('an evaluation failure invalidates a published proposal before human acceptance', async () => {
  const job = await documentJob('Acceptance evaluation boundary');
  await AR.runJob(w.db, w.blobs, job);
  const p = await one('select * from agent_proposals where job_id = $1', [job.id]);
  assert.ok(p);
  await failDocumentGate();
  try {
    await assert.rejects(accept(p), (e: any) => e.status === 409);
    const row = await one('select status, receipt from agent_proposals where id = $1', [p.id]);
    assert.equal(row.status, 'invalidated');
    assert.equal(row.receipt, null);
    assert.equal(Number((await one(`select count(*) n from audit_events where action = 'agent.proposal_invalidated' and subject_id = $1`, [p.id])).n), 1);
  } finally { await AR.evaluateAll(w.db); }
});

test('making a matter restricted invalidates agent proposals even for its assigned reviewer', async () => {
  const job = await documentJob('Restricted acceptance boundary');
  await AR.runJob(w.db, w.blobs, job);
  const p = await one('select * from agent_proposals where job_id = $1', [job.id]);
  await w.db.admin.query('update matters set restricted = true where id = $1', [matter('m1004')]);
  try {
    assert.equal((await run('lee', q => q.query('select id from agent_proposals where id = $1', [p.id]))).length, 1, 'reviewer still has matter access');
    await assert.rejects(accept(p), (e: any) => e.status === 409);
    assert.equal((await one('select status from agent_proposals where id = $1', [p.id])).status, 'invalidated');
  } finally { await w.db.admin.query('update matters set restricted = false where id = $1', [matter('m1004')]); }
});

test('purging a source document invalidates its proposal without changing the revision', async () => {
  const job = await documentJob('Purged source boundary');
  await AR.runJob(w.db, w.blobs, job);
  const p = await one('select * from agent_proposals where job_id = $1', [job.id]);
  const id = p.evidence[0].document_id;
  await w.db.admin.query('update documents set purged_at = now() where id = $1', [id]);
  try {
    await assert.rejects(accept(p), (e: any) => e.status === 409);
    assert.equal((await one('select status from agent_proposals where id = $1', [p.id])).status, 'invalidated');
  } finally { await w.db.admin.query('update documents set purged_at = null where id = $1', [id]); }
});


test('overlapping scheduler invocations emit one daily event per active firm and day', async () => {
  // PostgreSQL uses independent pooled connections. Delay the insert after NOT EXISTS so all
  // competing snapshots overlap; the embedded engine serializes its single connection.
  if (w.db.kind === 'pg') await w.db.exec(`create function certification_daily_delay() returns trigger language plpgsql as $$
    begin if new.topic = 'schedule.daily' then perform pg_sleep(0.1); end if; return new; end $$;
    create trigger certification_daily_delay before insert on outbox for each row execute function certification_daily_delay();`);
  try {
    await Promise.all(Array.from({ length: 8 }, () => AR.emitDaily(w.db, '2099-06-16')));
    await AR.emitDaily(w.db, '2099-06-16');
    const firms = await w.db.admin.query(`select id from firms where status = 'active'`);
    const events = await w.db.admin.query(`select firm_id, count(*)::int n from outbox
      where topic = 'schedule.daily' and subject_id = '2099-06-16' group by firm_id`);
    assert.equal(events.length, firms.length, 'every active firm receives its scheduled event');
    assert.ok(events.every(e => e.n === 1), 'overlap and replay must not create duplicate daily events');
    await AR.emitDaily(w.db, '2099-06-17');
    assert.equal(Number((await one(`select count(*) n from outbox where topic = 'schedule.daily' and subject_id = '2099-06-17'`)).n), firms.length, 'next day is emitted independently');
  } finally {
    if (w.db.kind === 'pg') await w.db.exec('drop trigger certification_daily_delay on outbox; drop function certification_daily_delay();');
  }
});


test('evaluation withdrawal cannot pass an acceptance that holds its current release authorization', async t => {
  if (w.db.kind !== 'pg') { t.skip('requires independent PostgreSQL transactions'); return; }
  const job = await documentJob('Serialized acceptance boundary');
  await AR.runJob(w.db, w.blobs, job);
  const p = await one('select * from agent_proposals where job_id = $1', [job.id]);
  let ready!: () => void, release!: () => void;
  const checked = new Promise<void>(r => { ready = r; });
  const wait = new Promise<void>(r => { release = r; });
  const guarded: Db = { ...w.db, tx: (ctx, fn) => w.db.tx(ctx, q => fn({ query: async (sql, params) => {
    if (sql.includes("update agent_proposals set status = 'approved'")) { ready(); await wait; }
    return q.query(sql, params);
  } })) };
  const accepting = W.inCommand(guarded, sess('lee'), async q => AR.decide(q, (await R.loadActor(q, person('lee')))!, w.blobs, p.id, 'approve', p.proposal_hash));
  await Promise.race([checked, accepting.then(() => { throw new Error('Acceptance ended before the effect boundary'); })]);
  const a = AGENTS.find(a => a.key === 'document')!;
  let withdrawn = false;
  const withdrawal = AR.evaluateAll(w.db, [{ ...a, evals: a.evals.map(c => ({ ...c, check: () => false })) }]).then(() => { withdrawn = true; });
  try {
    // A waiting exclusive advisory lock proves that the writer reached the locked boundary.
    // Looking only at a short delay could falsely pass if the evaluator had not started yet.
    let waiting = false;
    for (let i = 0; i < 100; i++) {
      waiting = (await w.db.admin.query(`select 1 from pg_locks where locktype = 'advisory' and not granted
        and database = (select oid from pg_database where datname = current_database()) limit 1`)).length > 0;
      if (waiting || withdrawn) break;
      await new Promise(r => setTimeout(r, 10));
    }
    assert.equal(withdrawn, false, 'a newer evaluation cannot commit between authorization and effect');
    assert.equal(waiting, true, 'evaluator is serialized by the current authorization transaction');
  } finally {
    release(); await accepting; await withdrawal;
    await AR.evaluateAll(w.db);
  }
  assert.equal((await one('select status from agent_proposals where id = $1', [p.id])).status, 'executed', 'effect is ordered before the later withdrawal');
});
