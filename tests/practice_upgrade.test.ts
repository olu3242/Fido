// Additive practice upgrade and isolated checkpoint recovery. No down migration,
// hosted restore, old-runtime compatibility or RTO/RPO certification is implied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { migrate, openPg } from '../src/db/client.ts';
import { localEncryptedStore } from '../src/storage/blob.ts';
import { createApp } from '../src/http/server.ts';
import * as R from '../src/workspaces/read.ts';
import * as O from '../src/workflow/ops.ts';
import { doc, firm, freshUrl, matter, person, sess } from './helpers.ts';
import { assertLegacyPreserved, legacyWorldAt034, one, removeTemporaryDirectory, snapshotLegacy, writePracticeEvidence } from './practice_test_helpers.ts';

test('practice upgrade: 001–034 records, versions, stage runs, audit and document bytes survive additive migration and replay', async () => {
  const w = await legacyWorldAt034();
  try {
    await w.db.admin.query("insert into document_clauses(firm_id,key,version,title,body,status,created_by) values($1,'legacy_clause',1,'Legacy sample','Historical text (sample).','active',$2)",[firm('juniper'),person('priya')]);
    const oldClause=await one(w.db,"select * from document_clauses where key='legacy_clause'");
    const before = await snapshotLegacy(w.db, w.blobs);
    assert.ok(before.tables.workflow_stage_runs.rows.length, 'the baseline contains a real historical stage run');
    assert.ok(before.documents.length, 'the baseline contains encrypted historical documents');
    const applied = await migrate(w.db);
    assert.ok(applied.some(name => name.startsWith('035_')), 'the practice migration was exercised from the actual old schema');
    assert.ok(applied.some(name=>name.startsWith('037_')), 'the expanded practice catalog migrates from the historic schema');
    assert.ok(applied.some(name=>name.startsWith('041_')));
    const migratedClause=await one(w.db,"select * from document_clauses where key='legacy_clause'");
    for(const k of Object.keys(oldClause))assert.deepEqual(migratedClause[k],oldClause[k],'legacy clause body/version/status preserved');
    assert.match(migratedClause.content_hash,/^[a-f0-9]{64}$/);
    assert.equal(migratedClause.reviewed_by,null);
    const allowed=await w.db.tx(sess('lee'),async q=>O.applicableClauses(q,(await R.loadActor(q,person('lee')))! ,matter('m1004')));
    assert.ok(!allowed.rows.some(c=>c.key==='legacy_clause'),'no implicit legal review on upgrade');
    assert.equal(Number((await one(w.db,'select count(distinct area_key) n from practice_catalog')).n),8);

    await assertLegacyPreserved(w.db, w.blobs, before);
    assert.deepEqual(await migrate(w.db), [], 'restarting the upgraded application is deterministic');
    await assertLegacyPreserved(w.db, w.blobs, before);

    const legacy = await w.db.tx(sess('lee'), q => R.matterWorkspace(q, matter('m1004')));
    assert.ok(legacy, 'the existing authorized matter read model still works');
    assert.equal((await one(w.db, 'select workflow_template_id from matters where id=$1', [matter('m1004')])).workflow_template_id, w.templateId);
    const download = await w.db.tx(sess('lee'), async q => R.documentRevisionForDownload(q, (await R.loadActor(q, person('lee')))!, doc('m1004', 'letter'), 1));
    assert.ok(download, 'the historical revision remains available to its authorized lawyer');
    assert.equal(await w.db.tx(sess('hank', 'cedar'), q => R.matterWorkspace(q, matter('m1004'))), null);
    assert.equal(await w.db.tx(sess('dana'), q => R.matterWorkspace(q, matter('m1007'))), null, 'upgrade does not turn an owner into a restricted-matter assignee');

    // Render an actual old bound matter through the new server, without requiring
    // callers to fabricate practice values or change the historical binding.
    const server = createApp(w.db, w.blobs);
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const signedIn = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual',
        headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ person: person('lee'), firm: firm('juniper') }) });
      const cookie = signedIn.headers.get('set-cookie')?.split(';')[0];
      assert.ok(cookie);
      const page = await fetch(base + '/app/matters/' + matter('m1004'), { headers: { cookie } });
      assert.equal(page.status, 200);
      assert.match(await page.text(), /M-1004/);
    } finally { await new Promise<void>(r => server.close(() => r())); }

    writePracticeEvidence('upgrade-' + w.db.kind, {
      scope: 'local synthetic additive upgrade; no hosted or previous-runtime certification',
      engine: w.db.kind, baselineMigrations: 34, applied,
      preservedRows: Object.fromEntries(Object.entries(before.tables).map(([name, table]) => [name, table.rows.length])),
      historicalDocumentRevisionsChecked: before.documents.length,
      migrationReplayApplied: 0, legacyWorkspaceRendered: true, crossTenantDenied: true, restrictedOwnerDenied: true,
    });
  } finally {
    await w.db.close();
    removeTemporaryDirectory(w.storageDir);
    removeTemporaryDirectory(w.migrationDir);
  }
});

const pgEnvironment = (url: string): NodeJS.ProcessEnv => {
  const parsed = new URL(url);
  return { ...process.env, PGHOST: parsed.hostname, PGPORT: parsed.port || '5432', PGUSER: decodeURIComponent(parsed.username),
    PGPASSWORD: decodeURIComponent(parsed.password), PGDATABASE: parsed.pathname.slice(1) };
};

test('practice rollback checkpoint: restore the pre-upgrade dump and encrypted files only into a new local database, then upgrade again', async t => {
  if (!process.env.FIDO_TEST_PG_ADMIN_URL || spawnSync('pg_dump', ['--version']).status !== 0) {
    t.skip('requires the isolated real PostgreSQL harness and client tools'); return;
  }
  const w = await legacyWorldAt034();
  const checkpoint = mkdtempSync(join(tmpdir(), 'fido-practice-checkpoint-'));
  const checkpointStorage = join(checkpoint, 'encrypted-documents');
  let restored: Awaited<ReturnType<typeof openPg>> | undefined;
  try {
    const before = await snapshotLegacy(w.db, w.blobs);
    const sourceName = String((await one(w.db, 'select current_database() name')).name);
    const sourceUrl = new URL(process.env.FIDO_TEST_PG_ADMIN_URL!);
    sourceUrl.pathname = '/' + sourceName;
    const dumpPath = join(checkpoint, 'pre-035.dump');
    const dumped = spawnSync('pg_dump', ['--no-owner', '--format=custom', '--file', dumpPath], { env: pgEnvironment(sourceUrl.toString()), encoding: 'utf8' });
    assert.equal(dumped.status, 0, 'the isolated baseline checkpoint dump completed');
    cpSync(w.storageDir, checkpointStorage, { recursive: true });

    assert.ok((await migrate(w.db)).some(name => name.startsWith('035_')));
    await assertLegacyPreserved(w.db, w.blobs, before);

    const targetUrl = await freshUrl();
    assert.ok(targetUrl, 'recovery always receives a newly created isolated database');
    restored = await openPg(targetUrl);
    assert.equal(Number((await one(restored, `select count(*) n from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'`)).n), 0);
    const started = performance.now();
    const result = spawnSync('pg_restore', ['--no-owner', '--exit-on-error', '--single-transaction', '--dbname', new URL(targetUrl).pathname.slice(1), dumpPath],
      { env: pgEnvironment(targetUrl), encoding: 'utf8' });
    assert.equal(result.status, 0, 'the pre-upgrade checkpoint restored atomically to the empty target');
    const restoredBlobs = localEncryptedStore(checkpointStorage);
    assert.equal(Number((await one(restored, 'select count(*) n from schema_migrations')).n), 34);
    await assertLegacyPreserved(restored, restoredBlobs, before);
    const elapsed = Number(((performance.now() - started) / 1000).toFixed(3));

    // A restored old checkpoint needs the forward migration before current code serves it.
    assert.ok((await migrate(restored)).some(name => name.startsWith('035_')));
    await assertLegacyPreserved(restored, restoredBlobs, before);
    writePracticeEvidence('checkpoint-recovery-pg', {
      scope: 'local synthetic checkpoint recovery; not a down migration, hosted rollback, RTO or RPO certification',
      baselineMigrationsRestored: 34, restoredToNewEmptyDatabase: true,
      historicalDocumentRevisionsChecked: before.documents.length, historicalRowsPreserved: true,
      restoreAndComparisonSeconds: elapsed, forwardUpgradeAfterRecovery: true,
    });
    t.diagnostic('Local synthetic pre-035 checkpoint recovered into a new database and upgraded again; no hosted RTO/RPO claim.');
  } finally {
    await restored?.close();
    await w.db.close();
    removeTemporaryDirectory(w.storageDir);
    removeTemporaryDirectory(w.migrationDir);
    removeTemporaryDirectory(checkpoint);
  }
});
