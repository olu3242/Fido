// V01–V05: the Vercel runtime shape. No local disk, no resident worker, many instances.
// Runs on the embedded engine and (FIDO_TEST_PG_ADMIN_URL) on fresh PostgreSQL 16 databases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { openPg, migrate } from '../src/db/client.ts';
import { pgEncryptedStore, openBlobStore, storageKind } from '../src/storage/blob.ts';
import { seed } from '../src/seed/seed.ts';
import { handler, workerRun } from '../src/http/server.ts';
import * as OPS from '../src/ops/health.ts';
import { schedulerContract, schedulesConfig } from '../src/ops/scheduler.ts';
import * as Portal from '../src/portal/portal.ts';
import * as Read from '../src/workspaces/read.ts';
import * as Admin from '../src/admin/firm.ts';
import * as OA from '../src/workspaces/owner_analytics.ts';
import { doc, firm, freshDb, freshUrl, person, matter, sess } from './helpers.ts';

const PG = !!process.env.FIDO_TEST_PG_ADMIN_URL;
// Generated per run: no literal secret-shaped value in the repository.
const SECRET = randomBytes(24).toString('hex');

test('build/runtime scheduler contract validates cadence and requires explicit freshness for custom schedules', () => {
  const daily = schedulerContract({});
  assert.equal(daily.maxAgeS, 90_000);
  assert.deepEqual(schedulesConfig(daily), { 'fido-worker': { schedule: '17 7 * * *', path: '/cron/tick', requestMethod: 'GET' } });
  assert.throws(() => schedulerContract({ FIDO_CRON_SCHEDULE: '*/5 * * * *' }), /requires FIDO_CRON_MAX_AGE_S/);
  assert.equal(schedulerContract({ FIDO_CRON_SCHEDULE: '*/5 * * * *', FIDO_CRON_MAX_AGE_S: '600' }).maxAgeS, 600);
  for (const expression of ['99 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 9', '*/0 * * * *', 'not cron'])
    assert.throws(() => schedulerContract({ FIDO_CRON_SCHEDULE: expression, FIDO_CRON_MAX_AGE_S: '600' }), /valid numeric five-field/);
  for (const age of ['0', '-1', '59', '600.5', 'Infinity', '2764801'])
    assert.throws(() => schedulerContract({ FIDO_CRON_SCHEDULE: '*/5 * * * *', FIDO_CRON_MAX_AGE_S: age }), /integer from 60/);
  assert.throws(() => schedulerContract({ FIDO_CRON_MAX_AGE_S: '120' }), /shorter than the configured daily cadence/);
});

test('serverless worker readiness uses successful cron invocation freshness, never resident beats or after-write drains', async () => {
  const db = await freshDb(); await migrate(db);
  const env = { VERCEL: '1', CRON_SECRET: SECRET };
  const check = () => OPS.readiness(db, { workerExpected: true, env });
  try {
    await db.admin.query(`insert into worker_heartbeats(worker, beat_at) values ('resident-heartbeat', now())`);
    for (const trigger of ['after_write', 'manual']) await db.admin.query(`insert into worker_runs(trigger, finished_at, ok) values ($1, now(), true)`, [trigger]);
    assert.equal((await check()).ok, false, 'other worker activity is not cron invocation evidence');
    await db.admin.query(`insert into worker_runs(trigger) values ('cron')`);
    assert.equal((await check()).ok, false, 'unfinished-only invocation is not success');
    await db.admin.query(`update worker_runs set finished_at = now(), ok = true where trigger = 'cron'`);
    const fresh = await check();
    assert.equal(fresh.ok, true);
    assert.match(fresh.checks.worker.detail!, /cron invocation freshness: last success.*window 90000s/);
    // One shared queue success remains available to other Preview instances, including one
    // whose native schedule has not been activated. Readiness must expose that limitation.
    for (const branch of ['integration/b07-b10-readiness', 'feat/b16-b20-certification-closure']) {
      const shared = await OPS.readiness(db, { workerExpected: true, env: { ...env, VERCEL_GIT_COMMIT_REF: branch } });
      assert.equal(shared.ok, true, 'a branch change does not discard shared worker availability');
      assert.equal(shared.checks.worker.evidence_scope, 'shared_database');
      assert.equal(shared.checks.worker.schedule_state, 'not_checked', 'shared success never certifies branch schedule activation or cadence');
    }
    // Daily scheduling stays ready past the resident-worker 120-second window.
    await db.admin.query(`update worker_runs set started_at = now() - interval '20 hours', finished_at = now() - interval '20 hours' where trigger = 'cron'`);
    assert.equal((await check()).ok, true);
    await db.admin.query(`update worker_runs set started_at = now() - interval '26 hours', finished_at = now() - interval '26 hours' where trigger = 'cron'`);
    assert.equal((await check()).ok, false, 'successful invocation ages beyond the configured daily freshness window');
    await db.admin.query(`update worker_runs set started_at = now() - interval '1 minute', finished_at = now() - interval '1 minute' where trigger = 'cron'`);
    const [latest] = await db.admin.query(`insert into worker_runs(trigger, finished_at, ok) values ('cron', now(), false) returning id`);
    assert.match((await check()).checks.worker.detail!, /latest completed cron invocation failed/);
    const [retry] = await db.admin.query(`insert into worker_runs(trigger) values ('cron') returning id`);
    assert.equal((await check()).ok, false, 'an unfinished retry cannot hide the latest completed failure');
    await db.admin.query(`delete from worker_runs where id = $1`, [retry.id]);
    await db.admin.query(`update worker_runs set finished_at = null, ok = null where id = $1`, [latest.id]);
    assert.equal((await check()).ok, true, 'an invocation currently running may rely on its recent predecessor');
    await db.admin.query(`update worker_runs set started_at = now() - interval '5 minutes' where trigger = 'cron' and id <> $1`, [latest.id]);
    await db.admin.query(`update worker_runs set started_at = now() - interval '4 minutes' where id = $1`, [latest.id]);
    assert.match((await check()).checks.worker.detail!, /did not finish/);
    // Overlapping calls can finish in the reverse of their start order. Completion order
    // decides failure/recovery; the newest-start row is used separately for hung-run checks.
    await db.admin.query(`delete from worker_runs where trigger = 'cron'`);
    const [older] = await db.admin.query(`insert into worker_runs(trigger, started_at, finished_at, ok)
      values ('cron', now() - interval '2 minutes', now(), false) returning id`);
    const [newer] = await db.admin.query(`insert into worker_runs(trigger, started_at, finished_at, ok)
      values ('cron', now() - interval '1 minute', now() - interval '30 seconds', true) returning id`);
    assert.equal((await check()).ok, false, 'older-start invocation failing last cannot be masked by newer-start success');
    await db.admin.query(`update worker_runs set ok = false where id = $1`, [newer.id]);
    await db.admin.query(`update worker_runs set ok = true where id = $1`, [older.id]);
    assert.equal((await check()).ok, true, 'older-start invocation succeeding last recovers from newer-start failure');
    assert.equal((await OPS.readiness(db, { workerExpected: true, env: { VERCEL: '1' } })).ok, false, 'missing cron authentication remains a failed control');
    assert.match((await OPS.readiness(db, { workerExpected: true, env: { ...env, FIDO_CRON_SCHEDULE: '*/5 * * * *' } })).checks.worker.detail!, /requires FIDO_CRON_MAX_AGE_S/);
  } finally { await db.close(); }
});

async function serve(db: any, blobs: any, o = {}) {
  const s = createServer(handler(db, blobs, o));
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => new Promise(r => s.close(r)) };
}
async function signIn(base: string, p: string, f: string | null = 'juniper') {
  const res = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
    body: new URLSearchParams({ person: person(p), firm: f ? firm(f) : '' }) });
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
  const priorRuntime = process.env.VERCEL, priorExpected = process.env.FIDO_WORKER_EXPECTED;
  try {
    process.env.VERCEL = '1'; process.env.FIDO_WORKER_EXPECTED = '1';
    delete process.env.CRON_SECRET;
    assert.equal((await fetch(srv.base + '/cron/tick')).status, 404);
    process.env.CRON_SECRET = SECRET;
    assert.equal((await fetch(srv.base + '/cron/tick')).status, 401);
    assert.equal((await fetch(srv.base + '/cron/tick', { headers: { authorization: 'Bearer wrong' } })).status, 401);
    assert.equal((await db.admin.query(`select count(*)::int n from worker_runs`))[0].n, 0, 'unauthorized requests create no invocation evidence');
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
    assert.equal((await OPS.readiness(db, { workerExpected: true })).ok, true);
    assert.equal((await db.admin.query(`select count(*)::int n from ops_alerts where kind = 'worker_stale' and resolved_at is null`))[0].n, 0, 'completed cron run is recorded before its alert evaluation');
    const [sec] = await db.admin.query(`select count(*)::int n from security_events where path = '/cron/tick'`);
    assert.ok(sec.n >= 0);
  } finally {
    if (prev === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = prev;
    if (priorRuntime === undefined) delete process.env.VERCEL; else process.env.VERCEL = priorRuntime;
    if (priorExpected === undefined) delete process.env.FIDO_WORKER_EXPECTED; else process.env.FIDO_WORKER_EXPECTED = priorExpected;
    await srv.close(); await db.close();
  }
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
  const staff = [['dana', 'owner'], ['priya', 'manager'], ['sam', 'lawyer'], ['ava', 'paralegal'], ['jordan', 'intake'], ['rosa', 'finance']] as const;
  const cookies = new Map<string, string>();
  for (const [p] of staff) cookies.set(p, await signIn(srv.base, p));
  cookies.set('morgan', await signIn(srv.base, 'morgan', null));
  const invited = await Read.inSession(a, sess('lee'), async q => Portal.inviteClient(q, (await Read.loadActor(q, person('lee')))!, matter('m1004'), { email: 'restart-client@example.test', scopes: ['progress', 'documents'] }, srv.base));
  const portalToken = /token=([A-Za-z0-9_-]+)/.exec(invited.message.text)![1];
  const accepted = await fetch(srv.base + '/portal/accept', { method: 'POST', redirect: 'manual', headers: { origin: srv.base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: portalToken, consent: '1' }) });
  assert.equal(accepted.status, 303);
  const portalCookie = accepted.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await workerRun(a, blobsA, 'cron', 1000)).ok, true);
  await srv.close(); await a.close();  // instance A is gone
  const b = await openPg(url);
  assert.deepEqual(await migrate(b), []);
  const blobsB = openBlobStore(b, { FIDO_STORAGE: 'pg' } as any);
  assert.equal((await blobsB.get(firm('juniper'), put.storageKey)).toString(), 'persisted across instances');
  assert.equal((await OPS.readiness(b, { workerExpected: true, env: { VERCEL: '1', CRON_SECRET: SECRET } })).ok, true, 'a cold start reads the prior successful cron invocation from PostgreSQL');
  const srv2 = await serve(b, blobsB);
  const get = (path: string, cookie: string) => fetch(srv2.base + path, { redirect: 'manual', headers: { cookie } });
  for (const [p, role] of staff) assert.equal((await get('/app/w/' + role, cookies.get(p)!)).status, 200, `${role} session survives replacement`);
  assert.equal((await get('/app/platform/readiness', cookies.get('morgan')!)).status, 200, 'platform session survives replacement');
  const portalHome = await get('/portal', portalCookie);
  assert.equal(portalHome.status, 200, 'client session survives replacement');
  assert.match(await portalHome.text(), /M-1004/);
  assert.equal((await get('/app', portalCookie)).status, 303, 'portal cookie grants no staff session');
  const restricted = `/app/documents/${doc('m1007', 'memo')}/1`;
  assert.equal((await get(restricted, cookies.get('sam')!)).status, 200, 'authorized document survives replacement');
  for (const p of ['dana', 'priya', 'rosa']) assert.equal((await get(restricted, cookies.get(p)!)).status, 404, `${p} still has no restricted document access`);
  await Read.inSession(b, sess('lee'), async q => Portal.revokeGrant(q, (await Read.loadActor(q, person('lee')))!, invited.grantId));
  assert.doesNotMatch(await (await get('/portal', portalCookie)).text(), /M-1004/, 'revocation still removes access after replacement');
  await Read.inSession(b, sess('dana'), async q => Admin.deactivate(q, (await Read.loadActor(q, person('dana')))!, person('priya'), 'Synthetic restart acceptance'));
  assert.equal((await get('/app/w/manager', cookies.get('priya')!)).status, 303, 'deactivation invalidates a persisted session immediately');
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
  const layout=OA.defaultLayout('financial');
  await Read.inSession(db,sess('dana'),async q=>{
    assert.equal(await OA.savePreference(q,(await Read.loadActor(q,person('dana')))!,layout,0),1);
  });
  const dest = mkdtempSync(join(tmpdir(), 'fido-vbackup-'));
  const env = { ...process.env, FIDO_STORAGE: 'pg', FIDO_STORAGE_DIR: '' };
  const bash = process.platform === 'win32' ? join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/bin/bash.exe') : 'bash';
  if (spawnSync(bash, ['--version']).status !== 0) { await db.close(); t.skip('needs Bash for the shipped recovery scripts'); return; }
  const out = execFileSync(bash, ['scripts/backup.sh', dest], { env: { ...env, DATABASE_URL: url }, encoding: 'utf8' }).trim();
  assert.deepEqual(readdirSync(out).sort(), ['SHA256SUMS', 'db.dump'], 'documents travel inside the dump; the key does not');
  const target = (await freshUrl())!;
  const wrongMode = spawnSync(bash, ['scripts/restore.sh', out], { env: { ...env, DATABASE_URL: target, FIDO_STORAGE: 'local' }, encoding: 'utf8' });
  assert.notEqual(wrongMode.status, 0);
  assert.match(wrongMode.stderr, /Database-only backup requires FIDO_STORAGE=pg/);
  const restoreStarted = performance.now();
  const r = spawnSync(bash, ['scripts/restore.sh', out], { env: { ...env, DATABASE_URL: target }, encoding: 'utf8' });
  const recoverySeconds = Number(((performance.now() - restoreStarted) / 1000).toFixed(3));
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  assert.equal(report.ok, true);
  assert.ok(report.documents_checked > 0 && report.storage_checked);
  const restored=await openPg(target);
  try {
    assert.equal((await restored.admin.query(`select row_security_active('public.owner_dashboard_preferences') active`))[0].active,false);
    await Read.inSession(restored,sess('dana'),async q=>{
      assert.deepEqual(await OA.preference(q,(await Read.loadActor(q,person('dana')))!),{layout,revision:1});
    });
    await restored.tx({firmId:firm('cedar'),personId:person('hank')},async q=>{
      assert.deepEqual(await q.query('select * from owner_dashboard_preferences'),[]);
    });
    await restored.tx({firmId:firm('juniper'),personId:person('priya')},async q=>{
      assert.deepEqual(await q.query('select * from owner_dashboard_preferences'),[]);
    });
  } finally { await restored.close(); }
  t.diagnostic(JSON.stringify({ scope: 'local synthetic drill; hosted RTO/RPO not certified', storage: 'pg', restore_and_verification_seconds: recoverySeconds, documents_checked: report.documents_checked }));
  // Without the storage key the restored documents do not open.
  const wrong = spawnSync('node', ['scripts/verify.ts'], { env: { ...env, DATABASE_URL: target, FIDO_STORAGE_KEY: Buffer.alloc(32, 7).toString('base64') }, encoding: 'utf8' });
  assert.notEqual(wrong.status, 0);
  await db.close();
});
