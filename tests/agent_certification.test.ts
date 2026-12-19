// B07–B10 failure boundaries; the complete 13-agent journey remains in pilot.test.ts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as AR from '../src/agents/runtime.ts';
import * as W from '../src/workflow/commands.ts';
import * as O from '../src/workflow/ops.ts';
import * as R from '../src/workspaces/read.ts';
import { mockModel, type Model } from '../src/agents/model.ts';
import { anthropicModel } from '../src/agents/anthropic.ts';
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

test('AI off returns an already-held lease to the queue without executing or falling back', async () => {
  const job = await documentJob('Disabled model lease boundary');
  const injected = await documentJob('Disabled injected model boundary');
  let calls = 0;
  const previous = process.env.FIDO_AI_MODE;
  try {
    process.env.FIDO_AI_MODE = 'off';
    const outcome = await Promise.allSettled([AR.runJob(w.db, w.blobs, job)]);
    const row = await one('select status, locked_until, last_error from jobs where id = $1', [job.id]);
    assert.equal(row.status, 'queued', 'disabled model initialization must not orphan a running lease');
    assert.equal(row.locked_until, null);
    assert.match(row.last_error, /disabled/i);
    assert.equal(outcome[0].status, 'fulfilled');
    assert.equal(await count(job), 0);
    assert.equal(Number((await one('select count(*) n from agent_runs where job_id = $1', [job.id])).n), 0);
    await AR.runJob(w.db, w.blobs, injected, { model: { ...mockModel, async complete(task, data) { calls++; return mockModel.complete(task, data); } } });
    assert.equal(calls, 0, 'an injected model cannot bypass the explicit hold');
    assert.equal((await one('select status from jobs where id = $1', [injected.id])).status, 'queued');
    await w.db.admin.query(`update jobs set status = 'running', attempts = 2, lease_owner = 'replacement-worker', locked_until = now() + interval '1 minute' where id = $1`, [job.id]);
    await AR.runJob(w.db, w.blobs, job);
    const newer = await one('select status, attempts, lease_owner from jobs where id = $1', [job.id]);
    assert.deepEqual([newer.status, newer.attempts, newer.lease_owner], ['running', 2, 'replacement-worker'], 'disabled stale cleanup cannot replace a newer lease or rewind its generation');
    assert.equal(process.env.FIDO_AI_MODE, 'off', 'runtime must preserve the operator-selected mode');
  } finally {
    if (previous === undefined) delete process.env.FIDO_AI_MODE; else process.env.FIDO_AI_MODE = previous;
  }
});

test('AI off holds queued jobs and outbox events unchanged while recording worker liveness', async () => {
  const job = await documentJob('Disabled queue boundary');
  await w.db.admin.query(`update jobs set status = 'queued', attempts = 0, locked_until = null, lease_owner = null where id = $1`, [job.id]);
  const uploaded = await run('lee', (q, a) => O.uploadDocument(q, w.blobs, a, matter('m1004'),
    { filename: 'held.txt', contentType: 'text/plain', bytes: Buffer.from('Synthetic held event.') }, { title: 'Held event (sample)' }));
  const before = await one(`select (select count(*) from jobs) jobs, (select count(*) from agent_runs) runs,
    (select count(*) from agent_proposals) proposals, (select count(*) from agent_tool_calls) tools`);
  const previous = process.env.FIDO_AI_MODE;
  let calls = 0;
  try {
    process.env.FIDO_AI_MODE = 'off';
    for (let i = 0; i < 2; i++) assert.deepEqual(await AR.runOnce(w.db, w.blobs, {
      worker: 'disabled-certification-worker', model: { ...mockModel, async complete(task, data) { calls++; return mockModel.complete(task, data); } },
    }), { events: 0, jobs: 0, ran: 0 });
    const after = await one(`select (select count(*) from jobs) jobs, (select count(*) from agent_runs) runs,
      (select count(*) from agent_proposals) proposals, (select count(*) from agent_tool_calls) tools`);
    assert.deepEqual(after, before); assert.equal(calls, 0);
    const held = await one('select status, attempts, locked_until from jobs where id = $1', [job.id]);
    assert.deepEqual([held.status, held.attempts, held.locked_until], ['queued', 0, null]);
    assert.equal((await one(`select dispatched_at from outbox where subject_id = $1 and topic = 'document.uploaded'`, [uploaded.documentId])).dispatched_at, null);
    const heartbeat = await one(`select detail from worker_heartbeats where worker = 'disabled-certification-worker'`);
    assert.deepEqual(heartbeat.detail, { dispatched: { events: 0, jobs: 0 }, ran: 0, ai: 'off' });
  } finally {
    if (previous === undefined) delete process.env.FIDO_AI_MODE; else process.env.FIDO_AI_MODE = previous;
  }
});

test('AI off keeps deterministic fixture evaluations independent of provider configuration', async () => {
  const previous = process.env.FIDO_AI_MODE, savedFetch = globalThis.fetch;
  let calls = 0;
  try {
    process.env.FIDO_AI_MODE = 'off';
    globalThis.fetch = async () => { calls++; throw new Error('No provider request is permitted in fixture evaluation.'); };
    const results = await AR.evaluateAll(w.db);
    assert.ok(results.length > 0 && results.every(r => r.passed));
    assert.equal((await AR.releaseGate(w.db)).has('document'), true);
    assert.equal(calls, 0); assert.equal(process.env.FIDO_AI_MODE, 'off');
  } finally {
    globalThis.fetch = savedFetch;
    if (previous === undefined) delete process.env.FIDO_AI_MODE; else process.env.FIDO_AI_MODE = previous;
  }
});

test('AI off during a model call retains billable usage but refuses late proposal publication', async () => {
  const job = await documentJob('Disabled during model boundary'), blocked = blockedModel();
  const previous = process.env.FIDO_AI_MODE;
  const running = AR.runJob(w.db, w.blobs, job, { model: blocked.model });
  await waitForModel(blocked, running);
  try {
    process.env.FIDO_AI_MODE = 'off'; blocked.release(); await running;
    assert.equal(await count(job), 0);
    const row = await one('select status, locked_until from jobs where id = $1', [job.id]);
    assert.deepEqual([row.status, row.locked_until], ['queued', null]);
    assert.ok(Number((await one('select cost_micros from agent_runs where job_id = $1', [job.id])).cost_micros) > 0);
  } finally {
    blocked.release(); await running;
    if (previous === undefined) delete process.env.FIDO_AI_MODE; else process.env.FIDO_AI_MODE = previous;
  }
});

test('invalid model configuration is sanitized before leasing and fences cleanup of a pre-existing lease', async () => {
  const leased = await documentJob('Invalid model configuration boundary');
  const queued = await documentJob('Unclaimed configuration boundary');
  await w.db.admin.query(`update jobs set status = 'queued', attempts = 0, locked_until = null, lease_owner = null where id = $1`, [queued.id]);
  const previous = process.env.FIDO_AI_MODE;
  try {
    process.env.FIDO_AI_MODE = 'unrecognized-private-configuration';
    await assert.rejects(AR.runOnce(w.db, w.blobs), (e: any) => e.status === 409 && e.message === 'AI model configuration is unavailable. Operator review is required.');
    const held = await one('select status, attempts, locked_until from jobs where id = $1', [queued.id]);
    assert.deepEqual([held.status, held.attempts, held.locked_until], ['queued', 0, null]);
    await AR.runJob(w.db, w.blobs, leased);
    const refused = await one('select status, dead_reason, locked_until, last_error from jobs where id = $1', [leased.id]);
    assert.deepEqual([refused.status, refused.dead_reason, refused.locked_until], ['dead', 'model_configuration', null]);
    assert.equal(refused.last_error, 'AI model configuration is unavailable. Operator review is required.');
    assert.equal(await count(leased), 0);
    assert.equal(Number((await one('select count(*) n from agent_runs where job_id = $1', [leased.id])).n), 0);
  } finally {
    if (previous === undefined) delete process.env.FIDO_AI_MODE; else process.env.FIDO_AI_MODE = previous;
  }
});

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


test('a source revised during a model call prevents stale proposal publication and fresh work recovers', async () => {
  const job = await documentJob('Revision publication boundary'), blocked = blockedModel();
  const docId = job.payload.event.subjectId;
  const running = AR.runJob(w.db, w.blobs, job, { model: blocked.model });
  await waitForModel(blocked, running);
  try {
    await run('lee', (q, a) => O.uploadDocument(q, w.blobs, a, matter('m1004'), {
      filename: 'memo.txt', contentType: 'text/plain', bytes: Buffer.from('Synthetic current memo revision two.'),
    }, { documentId: docId }));
  } finally { blocked.release(); }
  await running;
  assert.equal(await count(job), 0, 'old source text must not enter the review queue');
  assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'cancelled');
  await AR.dispatch(w.db);
  const fresh = await one(`update jobs set status = 'running', attempts = 1, lease_owner = 'revision-worker',
    locked_until = now() + interval '1 minute' where id = (select id from jobs where agent_key = 'document'
    and payload->'event'->>'subjectId' = $1 and payload->'event'->'data'->>'revision' = '2'
    order by created_at desc limit 1) returning *`, [docId]);
  assert.ok(fresh, 'the new revision has its own queued event');
  await AR.runJob(w.db, w.blobs, fresh);
  const p = await one('select * from agent_proposals where job_id = $1', [fresh.id]);
  assert.deepEqual(p.evidence, [{ document_id: docId, revision: 2 }]);
  assert.match(p.payload.summary, /current memo revision two/);
  assert.equal((await one('select status from jobs where id = $1', [fresh.id])).status, 'succeeded');
});

test('a source purged during a model call never publishes its removed text', async () => {
  const job = await documentJob('Purge publication boundary'), blocked = blockedModel();
  const docId = job.payload.event.subjectId;
  const running = AR.runJob(w.db, w.blobs, job, { model: blocked.model });
  await waitForModel(blocked, running);
  try { await w.db.admin.query('update documents set purged_at = now() where id = $1', [docId]); }
  finally { blocked.release(); }
  await running;
  try {
    assert.equal(await count(job), 0, 'purged source text must not enter the review queue');
    assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'cancelled');
    assert.ok(Number((await one('select cost_micros from agent_runs where job_id = $1', [job.id])).cost_micros) > 0,
      'completion usage is retained even when publication is refused');
  } finally { await w.db.admin.query('update documents set purged_at = null where id = $1', [docId]); }
});


for (const stop of ['refusal', 'end_turn']) test(`billable ${stop === 'refusal' ? 'refusal' : 'empty output'} records usage and stops automatic retries`, async () => {
  const job = await documentJob(`Reported usage boundary ${stop}`);
  let calls = 0;
  const client = { beta: { messages: { async create() {
    calls++;
    return { model: 'claude-opus-5-5', content: [], stop_reason: stop, stop_details: null,
      usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 7, cache_creation_input_tokens: 3 } };
  } } } };
  // The provider client is a local stub: no API key or actual model is used.
  const adapter = anthropicModel({ FIDO_LIVE_PROVIDERS: 'anthropic', ANTHROPIC_API_KEY: 'synthetic-local-client' }, client as any);
  await AR.runJob(w.db, w.blobs, job, { model: adapter, noBackoff: true });
  const usage = await one('select input_tokens, output_tokens, cost_micros from agent_runs where job_id = $1', [job.id]);
  assert.deepEqual([usage.input_tokens, usage.output_tokens, Number(usage.cost_micros)], [110, 20, 840], 'billable failure usage reaches the original run');
  assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'dead', 'manual-review outcome is not automatically billed again');
  assert.equal(calls, 1);
  assert.equal(await count(job), 0);
});

test('billable refusal after timeout records usage without reviving or publishing the run', async () => {
  const job = await documentJob('Late refusal usage boundary');
  let started!: () => void, release!: () => void;
  const entered = new Promise<void>(r => { started = r; });
  const wait = new Promise<void>(r => { release = r; });
  const client = { beta: { messages: { async create() {
    started(); await wait;
    return { model: 'claude-opus-5-5', content: [], stop_reason: 'refusal', stop_details: null,
      usage: { input_tokens: 100, output_tokens: 20 } };
  } } } };
  const adapter = anthropicModel({ FIDO_LIVE_PROVIDERS: 'anthropic', ANTHROPIC_API_KEY: 'synthetic-local-client' }, client as any);
  const running = AR.runJob(w.db, w.blobs, job, { model: adapter, timeoutMs: 1000, noBackoff: true });
  await Promise.race([entered, running.then(() => { throw new Error('Run ended before the provider boundary'); })]);
  await running; release();
  let usage;
  for (let i = 0; i < 100; i++) {
    usage = await one('select outcome, cost_micros from agent_runs where job_id = $1', [job.id]);
    if (Number(usage.cost_micros) > 0) break;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.ok(usage, 'the original run retains its late completion usage record');
  assert.equal(Number(usage.cost_micros), 800);
  assert.equal(usage.outcome, 'timeout', 'late failure cannot overwrite the recorded run outcome');
  assert.equal((await one('select status from jobs where id = $1', [job.id])).status, 'queued');
  assert.equal(await count(job), 0);
});
