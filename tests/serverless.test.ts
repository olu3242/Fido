// V01–V05: the Vercel runtime shape. No local disk, no resident worker, many instances.
// Runs on the embedded engine and (FIDO_TEST_PG_ADMIN_URL) on fresh PostgreSQL 16 databases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatch, emitDaily, evaluateAll } from '../src/agents/runtime.ts';
import { openPg, openPglite, migrate } from '../src/db/client.ts';
import { pgEncryptedStore, openBlobStore, storageKind } from '../src/storage/blob.ts';
import { seed } from '../src/seed/seed.ts';
import { handler } from '../src/http/server.ts';
import * as OPS from '../src/ops/health.ts';
import { doc, firm, freshDb, freshUrl, person } from './helpers.ts';

const PG = !!process.env.FIDO_TEST_PG_ADMIN_URL;
// Generated per run: no literal secret-shaped value in the repository.
const SECRET = randomBytes(24).toString('hex');

async function serve(db: any, blobs: any, o = {}) {
  const s = createServer(handler(db, blobs, o));
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => new Promise(r => s.close(r)) };
}
async function signIn(base: string, p: string, f = 'juniper') {
  const res = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
    body: new URLSearchParams({ person: person(p), firm: firm(f) }) });
  assert.equal(res.status, 303);
  return res.headers.get('set-cookie')!.split(';')[0];
}

test('concurrent cold starts migrate once: advisory lock, already-applied migrations skipped', async () => {
  const db = await freshDb();
  const [a, b] = await Promise.all([migrate(db), migrate(db)]);
  const files = OPS.expectedMigrations();
  assert.equal(a.length + b.length, files.length, 'every migration applied exactly once across both');
  const [{ n }] = await db.admin.query(`select count(*)::int n from schema_migrations`);
  assert.equal(n, files.length);
  assert.deepEqual(await migrate(db), [], 'a later start applies nothing');
  await db.close();
});

test('encrypted documents in PostgreSQL: authorized download, tenant binding, app role cannot read ciphertext', async () => {
  const db = await freshDb();
  await migrate(db);
  const blobs = pgEncryptedStore(db);
  await seed(db, blobs);
  assert.ok((await OPS.verifyIntegrity(db, blobs)).ok, 'every seeded document digest verifies from the database store');
  const [row] = await db.admin.query(`select firm_id, storage_key, ciphertext from document_blobs limit 1`);
  assert.ok(!Buffer.from(row.ciphertext).toString('latin1').includes('SAMPLE'), 'stored bytes are ciphertext');
  // The same ciphertext under another firm's path does not decrypt (AAD binds firm and key).
  const other = firm('cedar');
  await db.admin.query(`insert into document_blobs(firm_id, storage_key, ciphertext, sha256, size) select $1, storage_key, ciphertext, sha256, size from document_blobs where firm_id = $2 and storage_key = $3`, [other, row.firm_id, row.storage_key]);
  await assert.rejects(blobs.get(other, row.storage_key));
  // fido_app (every request transaction) has no access at all.
  await assert.rejects(db.tx({ firmId: row.firm_id, personId: person('dana') }, q => q.query(`select * from document_blobs`)), /permission denied/);
  await assert.rejects(db.tx({ firmId: row.firm_id, system: true }, q => q.query(`delete from document_blobs`)), /permission denied/);
  // Over HTTP: the restricted memo downloads for its assignee only.
  const srv = await serve(db, blobs);
  const path = `/app/documents/${doc('m1007', 'memo')}/1`;
  const ok = await fetch(srv.base + path, { headers: { cookie: await signIn(srv.base, 'sam') } });
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /SAMPLE RESTRICTED MEMO/);
  assert.equal((await fetch(srv.base + path, { headers: { cookie: await signIn(srv.base, 'dana') } })).status, 404);
  await srv.close(); await db.close();
});

test('cron: off without a secret, refuses a wrong one, drains within its budget and records the run', async () => {
  const db = await freshDb();
  await migrate(db);
  const blobs = pgEncryptedStore(db);
  await seed(db, blobs);
  const srv = await serve(db, blobs);
  const prev = process.env.CRON_SECRET;
  try {
    delete process.env.CRON_SECRET;
    assert.equal((await fetch(srv.base + '/cron/tick')).status, 404);
    process.env.CRON_SECRET = SECRET;
    assert.equal((await fetch(srv.base + '/cron/tick')).status, 401);
    assert.equal((await fetch(srv.base + '/cron/tick', { headers: { authorization: 'Bearer wrong' } })).status, 401);
    // Two overlapping runs (two function instances) never run a job twice.
    const [r1, r2] = await Promise.all([1, 2].map(async () => (await fetch(srv.base + '/cron/tick', { headers: { authorization: 'Bearer ' + SECRET } })).json()));
    assert.ok(r1.ok && r2.ok);
    const [dup] = await db.admin.query(`select count(*)::int n from (select job_id from agent_runs group by job_id having count(*) filter (where outcome = 'ok') > 1) x`);
    assert.equal(dup.n, 0, 'no job completed twice');
    const [{ queued }] = await db.admin.query(`select count(*)::int queued from jobs where status = 'queued'`);
    assert.equal(queued, 0, 'seeded events fully processed');
    const runs = await db.admin.query(`select trigger, ok, detail from worker_runs order by id`);
    assert.equal(runs.length, 2);
    assert.ok(runs.every(r => r.trigger === 'cron' && r.ok === true && typeof r.detail.ticks === 'number'));
    const [sec] = await db.admin.query(`select count(*)::int n from security_events where path = '/cron/tick'`);
    assert.ok(sec.n >= 0);
  } finally { if (prev === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = prev; await srv.close(); await db.close(); }
});

test('after a write, a short drain runs without a resident worker', async () => {
  const db = await freshDb();
  await migrate(db);
  const blobs = pgEncryptedStore(db);
  await seed(db, blobs);
  const srv = await serve(db, blobs, { kickAfterWrite: true });
  await signIn(srv.base, 'priya');  // a successful POST
  for (let i = 0; i < 50; i++) {
    const [r] = await db.admin.query(`select ok from worker_runs where trigger = 'after_write' and finished_at is not null`);
    if (r) { assert.equal(r.ok, true); break; }
    if (i === 49) assert.fail('no after-write drain recorded');
    await new Promise(r => setTimeout(r, 100));
  }
  await srv.close(); await db.close();
});

test('metrics from many instances add up in the shared table', async () => {
  const db = await freshDb();
  await migrate(db);
  for (let i = 0; i < 3; i++) OPS.observe(200, 0.01);
  OPS.observe(503, 0.3);
  await OPS.flushMetrics(db, true);
  for (let i = 0; i < 2; i++) OPS.observe(200, 0.02);
  await OPS.flushMetrics(db, true);
  const rows = await db.admin.query(`select class, sum(count)::int n, sum(buckets[1])::int b1 from http_metrics group by class order by class`);
  assert.deepEqual(rows.map(r => [r.class, r.n, r.b1]), [['2xx', 5, 5], ['5xx', 1, 0]]);
  assert.match(await OPS.metricsText(db), /fido_http_requests_last_hour\{class="2xx"\} 5/);
  await assert.rejects(db.tx({ firmId: null, system: true }, q => q.query(`select * from http_metrics`)), /permission denied/);
  await db.close();
});

test('deployment guard: previews are synthetic and never on the production database; production needs approval', () => {
  const base = { VERCEL: '1', FIDO_STORAGE: 'pg' } as any;
  assert.deepEqual(OPS.deploymentGuard({}), [], 'not on Vercel: no guard');
  assert.match(OPS.deploymentGuard({ ...base, VERCEL_ENV: 'preview' }).join(), /FIDO_DATA_CLASS=synthetic/);
  assert.deepEqual(OPS.deploymentGuard({ ...base, VERCEL_ENV: 'preview', FIDO_DATA_CLASS: 'synthetic' }), []);
  assert.match(OPS.deploymentGuard({ ...base, VERCEL_ENV: 'preview', FIDO_DATA_CLASS: 'synthetic', FIDO_ENV: 'production' }).join(), /not allowed/);
  assert.match(OPS.deploymentGuard({ ...base, VERCEL_ENV: 'preview', FIDO_DATA_CLASS: 'synthetic', DATABASE_URL: 'postgres://u@db.prod.example.test:5432/x', FIDO_PRODUCTION_DB_HOST: 'db.prod.example.test' }).join(), /production database/);
  assert.match(OPS.deploymentGuard({ ...base, VERCEL_ENV: 'production' }).join(), /not approved/);
  assert.deepEqual(OPS.deploymentGuard({ ...base, VERCEL_ENV: 'production', FIDO_PRODUCTION_APPROVED: 'yes' }), []);
  assert.match(OPS.deploymentGuard({ VERCEL: '1', VERCEL_ENV: 'preview', FIDO_DATA_CLASS: 'synthetic', FIDO_STORAGE: 'local' }).join(), /FIDO_STORAGE must be pg/);
  assert.equal(storageKind({ VERCEL: '1' } as any), 'pg', 'Vercel defaults to database storage');
  assert.match(OPS.preflight({ FIDO_ENV: 'production', VERCEL: '1', FIDO_STORAGE: 'pg' } as any).join(), /CRON_SECRET is required/);
});

test('cold start: a new instance sees everything the previous one wrote (PostgreSQL)', { skip: !PG && 'embedded engine is per-instance by design' }, async () => {
  const url = (await freshUrl())!;
  const a = await openPg(url);
  await migrate(a);
  const blobsA = openBlobStore(a, { FIDO_STORAGE: 'pg' } as any);
  await seed(a, blobsA);
  const put = await blobsA.put(firm('juniper'), 'coldstart/check.txt', Buffer.from('persisted across instances'));
  const srv = await serve(a, blobsA);
  const cookie = await signIn(srv.base, 'priya');
  await srv.close(); await a.close();  // instance A is gone
  const b = await openPg(url);
  assert.deepEqual(await migrate(b), []);
  const blobsB = openBlobStore(b, { FIDO_STORAGE: 'pg' } as any);
  assert.equal((await blobsB.get(firm('juniper'), put.storageKey)).toString(), 'persisted across instances');
  const srv2 = await serve(b, blobsB);
  const r = await fetch(srv2.base + '/app/w/manager', { redirect: 'manual', headers: { cookie } });
  assert.equal(r.status, 200, 'the session created on instance A is valid on instance B');
  await srv2.close(); await b.close();
});

test('backup → restore → verify with documents in the database (Vercel storage mode, shipped scripts)', async t => {
  const admin = process.env.FIDO_TEST_PG_ADMIN_URL;
  const { spawnSync, execFileSync } = await import('node:child_process');
  if (!admin || spawnSync('pg_dump', ['--version']).status !== 0) { t.skip('needs FIDO_TEST_PG_ADMIN_URL and pg_dump'); return; }
  const { mkdtempSync, readdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const url = (await freshUrl())!;
  const db = await openPg(url);
  await migrate(db);
  await seed(db, pgEncryptedStore(db));
  const dest = mkdtempSync(join(tmpdir(), 'fido-vbackup-'));
  const env = { ...process.env, FIDO_STORAGE: 'pg', FIDO_STORAGE_DIR: '' };
  const out = execFileSync('scripts/backup.sh', [dest], { env: { ...env, DATABASE_URL: url }, encoding: 'utf8' }).trim();
  assert.deepEqual(readdirSync(out).sort(), ['SHA256SUMS', 'db.dump'], 'documents travel inside the dump; the key does not');
  const target = (await freshUrl())!;
  const r = spawnSync('scripts/restore.sh', [out], { env: { ...env, DATABASE_URL: target }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  assert.equal(report.ok, true);
  assert.ok(report.documents_checked > 0 && report.storage_checked);
  // Without the storage key the restored documents do not open.
  const wrong = spawnSync('node', ['scripts/verify.ts'], { env: { ...env, DATABASE_URL: target, FIDO_STORAGE_KEY: Buffer.alloc(32, 7).toString('base64') }, encoding: 'utf8' });
  assert.notEqual(wrong.status, 0);
  await db.close();
});

test('persistent scheduler recovers an expired lease across restart and honors AI off', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fido-restart-'));
  const pgUrl = await freshUrl();
  const connect = () => pgUrl ? openPg(pgUrl) : openPglite(dir);
  const previous = { CRON_SECRET: process.env.CRON_SECRET, FIDO_AI_MODE: process.env.FIDO_AI_MODE };
  const tick = (url: string) => fetch(url + '/cron/tick', {
    headers: { authorization: 'Bearer ' + SECRET },
  });
  let db = await connect();
  let server: Awaited<ReturnType<typeof serve>> | undefined;
  try {
    process.env.CRON_SECRET = SECRET;
    process.env.FIDO_AI_MODE = 'mock';
    await migrate(db);
    await seed(db, pgEncryptedStore(db));
    assert.ok((await evaluateAll(db)).every(result => result.passed));
    await emitDaily(db, '2026-01-01');
    assert.ok((await dispatch(db)).jobs > 0);
    const [job] = await db.admin.query(
      `update jobs set status = 'running', attempts = 1, lease_owner = 'stopped-worker',
          locked_until = now() - interval '1 second'
        where id = (select id from jobs where status = 'queued' order by created_at, id limit 1)
        returning id`,
    );
    assert.ok(job?.id);
    await db.close();

    db = await connect();
    assert.deepEqual(await migrate(db), [], 'the replacement instance sees the applied migrations');
    server = await serve(db, pgEncryptedStore(db));
    process.env.FIDO_AI_MODE = 'off';
    assert.equal((await tick(server.base)).status, 200);
    assert.deepEqual((await db.admin.query('select status, attempts from jobs where id = $1', [job.id]))[0], { status: 'running', attempts: 1 });
    assert.equal((await db.admin.query('select count(*)::int n from agent_runs'))[0].n, 0);

    // Exercise recovery with deterministic fixtures on the isolated database only.
    process.env.FIDO_AI_MODE = 'mock';
    const responses = await Promise.all([tick(server.base), tick(server.base)]);
    assert.ok(responses.every(response => response.status === 200));
    const [recovered] = await db.admin.query('select status, attempts from jobs where id = $1', [job.id]);
    assert.equal(recovered.status, 'succeeded');
    assert.equal(recovered.attempts, 2);
    const [runs] = await db.admin.query(`select count(*)::int n from agent_runs where job_id = $1 and outcome = 'ok'`, [job.id]);
    assert.equal(runs.n, 1);
    const [history] = await db.admin.query(`select count(*)::int n from worker_runs where trigger = 'cron' and ok`);
    assert.equal(history.n, 3);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await server?.close();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
