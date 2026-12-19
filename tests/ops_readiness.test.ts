// B10 operational readiness: readiness probes, metrics, security events, production preflight,
// integrity verification, and (on real PostgreSQL) backup → restore → verify with the shipped scripts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/http/server.ts';
import { openPg } from '../src/db/client.ts';
import { localEncryptedStore } from '../src/storage/blob.ts';
import * as OPS from '../src/ops/health.ts';
import { firm, matter, person, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const json = async (path: string, init: RequestInit = {}) => { const r = await fetch(base + path, init); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() }; };
async function signIn(p: string, f: string | null = 'juniper') {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: f ? firm(f) : '' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  return r.headers.get('set-cookie')!.split(';')[0];
}
async function eventually(fn: () => Promise<boolean>) { for (let i = 0; i < 50; i++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 20)); } return false; }

test('liveness and readiness: migrations applied; a worker that stops beating fails readiness', async () => {
  assert.equal((await json('/healthz')).status, 200);
  const r = await json('/readyz');
  assert.equal(r.status, 200);
  assert.equal(r.body.checks.migrations.ok, true);
  assert.equal(r.body.integrations.payments, 'mock');
  process.env.FIDO_WORKER_EXPECTED = '1';
  try {
    await w.db.admin.query(`delete from worker_heartbeats`);
    assert.equal((await json('/readyz')).status, 503, 'no heartbeat yet');
    await w.db.admin.query(`insert into worker_heartbeats(worker, beat_at) values ('w1', now())`);
    assert.equal((await json('/readyz')).status, 200);
    await w.db.admin.query(`update worker_heartbeats set beat_at = now() - interval '10 minutes'`);
    const stale = await json('/readyz');
    assert.equal(stale.status, 503);
    assert.match(stale.body.checks.worker.detail, /last beat \d+s ago/);
  } finally { delete process.env.FIDO_WORKER_EXPECTED; }
  await w.db.admin.query(`delete from schema_migrations where name = '013_ops.sql'`);
  const pending = await json('/readyz');
  assert.equal(pending.status, 503);
  assert.match(pending.body.checks.migrations.detail, /013_ops\.sql/);
  await w.db.admin.query(`insert into schema_migrations(name) values ('013_ops.sql')`);
});

test('metrics: off without a token, bearer-protected with one, aggregate counts only', async () => {
  assert.equal((await json('/metrics')).status, 404);
  process.env.FIDO_METRICS_TOKEN = 'metrics-token-for-tests-0123456789';
  try {
    assert.equal((await json('/metrics', { headers: { authorization: 'Bearer wrong' } })).status, 401);
    const m = await json('/metrics', { headers: { authorization: 'Bearer metrics-token-for-tests-0123456789' } });
    assert.equal(m.status, 200);
    assert.match(m.body, /fido_http_requests_total\{class="2xx"\} \d+/);
    assert.match(m.body, /fido_http_request_seconds_bucket\{le="\+Inf"\} \d+/);
    assert.match(m.body, /fido_jobs_dead \d+/);
    assert.doesNotMatch(m.body, /juniper|cedar|M-1\d{3}/i);
  } finally { delete process.env.FIDO_METRICS_TOKEN; }
});

test('security events: refusals are recorded without bodies or identifiers; tenants cannot read them; platform sees counts', async () => {
  await w.db.admin.query(`delete from security_events`);
  await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: 'person=x', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' } });
  const lee = await signIn('lee');
  assert.equal((await fetch(base + '/app/admin', { headers: { cookie: lee }, redirect: 'manual' })).status, 403);
  await OPS.recordSecurity(w.db, 'forbidden', 403, 'GET', `/app/matters/${matter('m1007')}/documents`, 'client');
  assert.equal((await fetch(base + '/webhooks/payments/mock', { method: 'POST', body: '{"id":"x"}', headers: { 'fido-signature': 't=1,v1=bad' } })).status, 400);
  assert.ok(await eventually(async () => (await w.db.admin.query(`select count(*)::int n from security_events`))[0].n >= 4));
  const ev = await w.db.admin.query(`select kind, status, path, client_hash from security_events order by id`);
  assert.deepEqual(ev.map(e => e.kind).sort(), ['forbidden', 'forbidden', 'forbidden', 'webhook_rejected']);
  assert.ok(ev.every(e => !e.path.includes(matter('m1007'))), 'record ids are masked in paths');
  assert.ok(ev.some(e => e.path === '/app/matters/:id/documents'));
  assert.ok(ev.every(e => /^[0-9a-f]{16}$/.test(e.client_hash)), 'client address is hashed');
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), personId: person('dana') }, q => q.query(`select * from security_events`)), /permission denied/);
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), personId: person('dana') }, q => q.query(`select platform_ops_summary(24)`)), /not a platform administrator/);
  const page = await (await fetch(base + '/app/platform/ops', { headers: { cookie: await signIn('morgan', null) } })).text();
  assert.match(page, /Readiness: ready/);
  assert.match(page, /webhook_rejected/);
  assert.notEqual((await fetch(base + '/app/platform/ops', { headers: { cookie: await signIn('dana') }, redirect: 'manual' })).status, 200);
});

test('production preflight names every missing control and never prints values; the server refuses to start', () => {
  assert.deepEqual(OPS.preflight({ FIDO_ENV: 'development' } as any), []);
  const bad = OPS.preflight({ FIDO_ENV: 'production', FIDO_SESSION_SECRET: 'short', FIDO_PUBLIC_URL: 'http://x' } as any);
  for (const k of ['FIDO_SESSION_SECRET', 'FIDO_STORAGE_KEY', 'FIDO_MFA_KEY', 'FIDO_PAYMENT_WEBHOOK_SECRET', 'DATABASE_URL', 'FIDO_PUBLIC_URL', 'FIDO_SEED', 'FIDO_OIDC_ISSUER', 'FIDO_STORAGE_DIR', 'DATABASE_APP_URL'])
    assert.ok(bad.some(p => p.startsWith(k) || p.includes(k)), k);
  assert.ok(!bad.join().includes('short'));
  const key = Buffer.alloc(32, 7).toString('base64');
  assert.deepEqual(OPS.preflight({ FIDO_ENV: 'production', FIDO_SESSION_SECRET: 's'.repeat(40), FIDO_STORAGE_KEY: key, FIDO_MFA_KEY: key, FIDO_PAYMENT_WEBHOOK_SECRET: 'w'.repeat(40),
    DATABASE_URL: 'postgres://db', DATABASE_APP_URL: 'postgres://app@db', FIDO_PUBLIC_URL: 'https://fido.example', FIDO_SEED: 'off', FIDO_OIDC_ISSUER: 'https://idp.example', FIDO_OIDC_CLIENT_ID: 'c', FIDO_OIDC_CLIENT_SECRET: 's',
    FIDO_OIDC_REDIRECT_URI: 'https://fido.example/cb', FIDO_STORAGE_DIR: '/data' } as any), []);
  const r = spawnSync(process.execPath, ['src/main.ts'], { env: { PATH: process.env.PATH, FIDO_ENV: 'production', FIDO_SESSION_SECRET: 'do-not-print-me' }, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /production preflight failed/);
  assert.doesNotMatch(r.stderr + r.stdout, /do-not-print-me/);
});

test('integrity verification: seeded data passes; a missing document blob is named', async () => {
  const ok = await OPS.verifyIntegrity(w.db, w.blobs);
  assert.deepEqual(ok.failures, []);
  assert.ok(ok.documents_checked > 0 && ok.counts.matters > 0);
  const [rev] = await w.db.admin.query(`select firm_id, storage_key from document_revisions limit 1`);
  const store2 = mkdtempSync(join(tmpdir(), 'fido-verify-'));
  const bad = await OPS.verifyIntegrity(w.db, localEncryptedStore(store2));
  assert.equal(bad.ok, false);
  assert.ok(bad.failures.some(f => f.includes(rev.storage_key)));
  rmSync(store2, { recursive: true, force: true });
});

test('backup → restore into an empty database → verify (real PostgreSQL, shipped scripts)', async t => {
  const admin = process.env.FIDO_TEST_PG_ADMIN_URL;
  if (!admin || spawnSync('pg_dump', ['--version']).status !== 0) { t.skip('needs FIDO_TEST_PG_ADMIN_URL and pg_dump'); return; }
  const [{ db }] = await w.db.admin.query(`select current_database() db`);
  const url = (name: string) => { const u = new URL(admin); u.pathname = '/' + name; return u.toString(); };
  const dest = mkdtempSync(join(tmpdir(), 'fido-backup-'));
  const bash = process.platform === 'win32' ? join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/bin/bash.exe') : 'bash';
  if (spawnSync(bash, ['--version']).status !== 0) { t.skip('needs Bash for the shipped recovery scripts'); return; }
  const env = { ...process.env, FIDO_STORAGE: 'local', DATABASE_URL: url(db), FIDO_STORAGE_DIR: w.storageDir };
  const out = execFileSync(bash, ['scripts/backup.sh', dest], { env, encoding: 'utf8' }).trim();
  const second = execFileSync(bash, ['scripts/backup.sh', dest], { env, encoding: 'utf8' }).trim();
  assert.notEqual(out, second, 'separate backups never overwrite a recovery point');
  const failedBackup = spawnSync(bash, ['scripts/backup.sh', dest], { env: { ...env, FIDO_STORAGE_DIR: join(dest, 'missing-store') }, encoding: 'utf8' });
  assert.notEqual(failedBackup.status, 0, 'archive failure must fail the backup');
  assert.equal(failedBackup.stdout.trim(), '', 'an incomplete backup never reports a usable recovery point');
  if (process.platform !== 'win32') assert.equal(statSync(out).mode & 0o077, 0, 'backups are private to the operator');
  assert.deepEqual(readdirSync(out).sort(), ['SHA256SUMS', 'db.dump', 'storage.tgz']);
  assert.ok(statSync(join(out, 'db.dump')).size > 10_000);
  const target = db + '_restored';
  const restoredStore = mkdtempSync(join(tmpdir(), 'fido-restored-'));
  await w.db.admin.query(`create database ${target}`);
  const restoreEnv = { ...env, DATABASE_URL: url(target), FIDO_STORAGE_DIR: restoredStore };
  const restore = (overrides: NodeJS.ProcessEnv = {}) => spawnSync(bash, ['scripts/restore.sh', out], { env: { ...restoreEnv, ...overrides }, encoding: 'utf8' });
  const blank = await openPg(url(target));
  try {
    // An incomplete checksum list must not authorize an unchecked database restore.
    const manifestPath = join(out, 'SHA256SUMS');
    const manifest = readFileSync(manifestPath, 'utf8');
    const archiveLine = manifest.split(/\r?\n/).find(line => /[ *]storage[.]tgz$/.test(line))!;
    const dumpLine = manifest.split(/\r?\n/).find(line => /[ *]db[.]dump$/.test(line))!;
    assert.ok(archiveLine && dumpLine, 'backup manifest covers both generated artifacts');
    try {
      for (const invalid of [archiveLine + '\n', dumpLine + '\n', manifest + manifest]) {
        writeFileSync(manifestPath, invalid);
        const incomplete = restore();
        assert.notEqual(incomplete.status, 0);
        assert.match(incomplete.stderr, /manifest must cover each restored artifact exactly once/);
        assert.equal((await blank.admin.query(`select to_regclass('matters') m`))[0].m, null, 'no unchecked database restore');
        assert.deepEqual(readdirSync(restoredStore), [], 'no unchecked archive extraction');
      }
    } finally { writeFileSync(manifestPath, manifest); }
    // A storage mistake must be rejected before any database schema is restored.
    const sentinel = join(restoredStore, 'keep.txt');
    writeFileSync(sentinel, 'existing synthetic document');
    const occupiedStorage = restore();
    assert.notEqual(occupiedStorage.status, 0);
    assert.match(occupiedStorage.stderr, /Recovery storage directory must be empty/);
    assert.equal(readFileSync(sentinel, 'utf8'), 'existing synthetic document');
    assert.equal((await blank.admin.query(`select to_regclass('matters') m`))[0].m, null);
    rmSync(sentinel);
    const wrongMode = restore({ FIDO_STORAGE: 'pg' });
    assert.notEqual(wrongMode.status, 0);
    assert.match(wrongMode.stderr, /Local backup requires FIDO_STORAGE=local/);
    // A function-only target is not empty either; no partial restore may be attempted.
    await blank.admin.query(`create function recovery_sentinel() returns integer language sql as 'select 42'`);
    const occupiedDb = restore();
    assert.notEqual(occupiedDb.status, 0);
    assert.match(occupiedDb.stderr, /Recovery database must be empty/);
    assert.equal((await blank.admin.query(`select recovery_sentinel() n`))[0].n, 42);
    assert.equal((await blank.admin.query(`select to_regclass('matters') m`))[0].m, null);
    await blank.admin.query(`drop function recovery_sentinel()`);
  } finally { await blank.close(); }
  const restoreStarted = performance.now();
  const r = restore();
  const recoverySeconds = Number(((performance.now() - restoreStarted) / 1000).toFixed(3));
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  assert.equal(report.ok, true);
  assert.equal(report.storage_checked, true);
  t.diagnostic(JSON.stringify({ scope: 'local synthetic drill; hosted RTO/RPO not certified', storage: 'local', restore_and_verification_seconds: recoverySeconds, documents_checked: report.documents_checked }));
  const original = await OPS.verifyIntegrity(w.db);
  assert.deepEqual(report.counts, original.counts, 'restored row counts equal the source');
  // The restored database keeps its RLS: the app role still sees only one firm's rows.
  const rdb = await openPg(url(target));
  try {
    const seen = await rdb.tx({ firmId: firm('cedar'), personId: person('hank') }, q => q.query(`select distinct firm_id from matters`));
    assert.deepEqual(seen.map(x => x.firm_id), [firm('cedar')]);
  } finally { await rdb.close(); }
  // Tampered backup is refused before anything is restored.
  appendFileSync(join(out, 'storage.tgz'), 'x');
  const t2 = restore();
  assert.notEqual(t2.status, 0);
  rmSync(dest, { recursive: true, force: true }); rmSync(restoredStore, { recursive: true, force: true });
});

test('internal assets are never served: master images, the visual archive, source files', async () => {
  for (const p of ['/assets/fido/masters/fido-hero-team.png', '/assets/../var/Fido_Complete_Visual_Assets.zip', '/assets/../../package.json', '/assets/%2e%2e/%2e%2e/.env', '/app/static/../../src/main.ts'])
    assert.equal((await fetch(base + p)).status, 404, p);
  assert.equal((await fetch(base + '/assets/fido/images/fido-hero-team-640.webp')).status, 200);
});
