// B07–B10 failure boundaries; the complete 13-agent journey remains in pilot.test.ts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as AR from '../src/agents/runtime.ts';
import * as W from '../src/workflow/commands.ts';
import * as O from '../src/workflow/ops.ts';
import * as R from '../src/workspaces/read.ts';
import { mockModel, type Model } from '../src/agents/model.ts';
import { matter, person, sess, world, type World } from './helpers.ts';
import type { Q } from '../src/db/client.ts';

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
