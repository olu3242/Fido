// Shared synthetic practice certification helpers. These exercise the normal command
// boundaries; privileged access below is limited to fixture setup and observations.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { migrate, type Db, type Q } from '../src/db/client.ts';
import { canonical, sha256 } from '../src/core/ids.ts';
import { seed } from '../src/seed/seed.ts';
import { localEncryptedStore, type BlobStore } from '../src/storage/blob.ts';
import * as W from '../src/workflow/commands.ts';
import * as R from '../src/workspaces/read.ts';
import { freshDb, firm, matter, person, sess, type World } from './helpers.ts';

export const runAs = <T>(w: Pick<World, 'db'>, p: string, fn: (q: Q, a: R.Actor) => Promise<T>, f = 'juniper') =>
  W.inCommand(w.db, sess(p, f), async q => {
    const actor = await R.loadActor(q, person(p));
    assert.ok(actor, 'the synthetic actor has an active firm membership');
    return fn(q, actor);
  });

export const one = async (db: Db, sql: string, args: unknown[] = []) => (await db.admin.query(sql, args))[0];

export function removeTemporaryDirectory(path: string) {
  const root = resolve(tmpdir()) + sep;
  assert.ok(resolve(path).startsWith(root), 'cleanup stays within the generated temporary directory');
  rmSync(path, { recursive: true, force: true });
}

/** The historical schema is copied, never rewritten or downgraded in place. */
export async function legacyWorldAt034(): Promise<World & { migrationDir: string; templateId: string }> {
  const db = await freshDb();
  const migrationDir = mkdtempSync(join(tmpdir(), 'fido-practice-034-'));
  const migrationSource = join(import.meta.dirname, '../db/migrations');
  const baseline = readdirSync(migrationSource).filter(f => /^\d{3}.*[.]sql$/.test(f) && Number(f.slice(0, 3)) <= 34).sort();
  assert.equal(baseline.length, 34);
  for (const file of baseline) cpSync(join(migrationSource, file), join(migrationDir, file));
  await migrate(db, migrationDir);
  const storageDir = mkdtempSync(join(tmpdir(), 'fido-practice-legacy-docs-'));
  const blobs = localEncryptedStore(storageDir);
  await seed(db, blobs);

  // A real historical binding/stage run must survive, in addition to unbound seed matters.
  // Use the 034 publication protocol: a different owner publishes the author's draft.
  const templateId = randomUUID();
  const definition = {
    timezone: 'America/Chicago', stages: [{ stage: 'active', tasks: [{ key: 'legacy_review', title: 'Review the legacy file (sample)', role: 'responsible_lawyer' }] }],
    billing: { type: 'flat', flat_cents: 150000 }, ai_agents: [],
    jurisdiction_policy: { legal_review: 'not_reviewed', note: 'Synthetic historical configuration; no legal advice or reviewed court rules.' },
  };
  await db.admin.query(`insert into workflow_templates(id,firm_id,key,version,name,practice_area,jurisdiction,definition,definition_hash,created_by)
    values ($1,$2,'legacy_upgrade',1,'Legacy upgrade fixture (sample)','estate_flat_fee','US',$3,$4,$5)`,
    [templateId, firm('juniper'), JSON.stringify(definition), sha256(canonical(definition)), person('priya')]);
  await db.tx(sess('dana'), q => q.query(`update workflow_templates set status='published',published_by=$2,published_at=now() where id=$1`, [templateId, person('dana')]));
  await db.admin.query(`update matters set workflow_template_id=$2 where id=$1`, [matter('m1004'), templateId]);
  await db.tx(sess('lee'), q => q.query(`select workflow_apply_stage($1,'active')`, [matter('m1004')]));
  return { db, blobs, storageDir, migrationDir, templateId };
}

const LEGACY_TABLES = ['practice_templates', 'matters', 'workflow_templates', 'workflow_stage_runs', 'tasks', 'documents', 'document_revisions', 'audit_events'] as const;
type TableSnapshot = { columns: string[]; keys: string[]; rows: Record<string, unknown>[] };
export type LegacySnapshot = { tables: Record<string, TableSnapshot>; documents: { firmId: string; storageKey: string; digest: string }[] };
const quoted = (name: string) => '"' + name.replaceAll('"', '""') + '"';
const rowKey = (row: Record<string, unknown>, keys: string[]) => JSON.stringify(keys.map(k => row[k]));

export async function snapshotLegacy(db: Db, blobs: BlobStore, tableNames: readonly string[] = LEGACY_TABLES): Promise<LegacySnapshot> {
  const tables: Record<string, TableSnapshot> = {};
  for (const table of tableNames) {
    const columns = (await db.admin.query(`select column_name from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`, [table])).map(r => String(r.column_name));
    const keys = (await db.admin.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey)
      where i.indrelid=$1::regclass and i.indisprimary order by a.attnum`, [table])).map(r => String(r.attname));
    assert.ok(columns.length && keys.length, `${table} has columns and a primary key`);
    const rows = await db.admin.query(`select ${columns.map(quoted).join(',')} from ${quoted(table)}`);
    tables[table] = { columns, keys, rows };
  }
  const documents = [];
  for (const r of await db.admin.query(`select firm_id,storage_key,sha256 from document_revisions order by document_id,revision`)) {
    const digest = sha256(await blobs.get(r.firm_id, r.storage_key));
    assert.equal(digest, r.sha256, 'the baseline encrypted document decrypts to its recorded digest');
    documents.push({ firmId: String(r.firm_id), storageKey: String(r.storage_key), digest });
  }
  return { tables, documents };
}

export async function assertLegacyPreserved(db: Db, blobs: BlobStore, before: LegacySnapshot) {
  for (const [table, original] of Object.entries(before.tables)) {
    const after = await db.admin.query(`select ${original.columns.map(quoted).join(',')} from ${quoted(table)}`);
    const rows = new Map(after.map(row => [rowKey(row, original.keys), row]));
    for (const row of original.rows) assert.deepEqual(rows.get(rowKey(row, original.keys)), row, `${table}: historical row values and identity survive`);
  }
  for (const document of before.documents)
    assert.equal(sha256(await blobs.get(document.firmId, document.storageKey)), document.digest, 'historical document bytes survive');
}

/** Complete real required/dependent tasks through commands, in dependency order. */
export async function completeAvailableTasks(w: World, matterId: string, p = 'ortega') {
  for (let n = 0; n < 100; n++) {
    const open = await w.db.admin.query(`select id from tasks where matter_id=$1 and status='open' and not is_next`, [matterId]);
    if (!open.length) return;
    const ready = await w.db.admin.query(`select t.id from tasks t where t.matter_id=$1 and t.status='open' and not t.is_next
      and not exists (select 1 from task_dependencies d join tasks prerequisite on prerequisite.id=d.depends_on where d.task_id=t.id and prerequisite.status='open') order by t.id`, [matterId]);
    assert.ok(ready.length, 'generated dependencies have an executable order');
    for (const task of ready) await runAs(w, p, (q, a) => W.completeTask(q, a, task.id));
  }
  assert.fail('the generated task count exceeded the bounded synthetic lifecycle');
}

export function writePracticeEvidence(name: string, value: unknown) {
  const dir = join(import.meta.dirname, '../dist/b23-b24/test-evidence');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name + '.json'), JSON.stringify(value, null, 2) + '\n');
}
