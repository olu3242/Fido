import { legacyPractice } from './helpers.ts';
let practiceChoice: {workflowTemplateId:string;expectedTemplateHash:string};
// B09 migration operations: dedup against existing clients, quarantine of unresolved rows,
// incremental updates with conflict detection, stale-plan protection, and reversible updates.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/migrate/service.ts';
import * as W from '../src/workflow/commands.ts';
import * as R from '../src/workspaces/read.ts';
import type { Q } from '../src/db/client.ts';
import { firm, person, sess, world, type World } from './helpers.ts';

let w: World;
before(async () => { w = await world(); practiceChoice = await legacyPractice(w); });
after(async () => { await w.db.close(); });

const run = <T>(p: string, fn: (q: Q, a: any) => Promise<T>) => W.inCommand(w.db, sess(p), async q => fn(q, (await R.loadActor(q, person(p)))!));
const one = async (sql: string, p: unknown[] = []) => (await w.db.admin.query(sql, p))[0];
const status = (s: number) => (e: any) => e?.status === s;
const H = { client: 'source_id,name,email\n', matter: 'source_id,client_source_id,title,status\n' };

/** priya (manager) creates and stages; dana (owner, not the creator) approves. */
async function project(name: string, files: Partial<Record<'client' | 'matter', string>>, quarantine = false) {
  const id = await run('priya', (q, a) => M.createProject(q, a, name, 'universal_csv', practiceChoice));
  if (quarantine) await run('priya', (q, a) => M.setQuarantine(q, a, id, true));
  for (const [e, rows] of Object.entries(files)) await run('priya', (q, a) => M.stage(q, a, id, e as any, H[e as 'client' | 'matter'] + rows));
  return id;
}
async function importIt(id: string) {
  const d = await run('priya', (q, a) => M.dryRun(q, a, id));
  await run('dana', (q, a) => M.approve(q, a, id, d.plan_hash));
  return { dry: d, imp: await run('priya', (q, a) => M.runImport(q, a, id)) };
}

test('dedup: a source client whose email matches one existing client is linked, not duplicated', async () => {
  const existing = await one(`select id, name, email from clients where firm_id = $1 and email is not null order by name limit 1`, [firm('juniper')]);
  const count0 = Number((await one(`select count(*) n from clients`)).n);
  const id = await project('Dedup (sample)', { client: `D-1,Another Spelling (sample),${existing.email.toUpperCase()}\n`, matter: 'DM-1,D-1,Dedup matter (sample),open\n' });
  const { dry, imp } = await importIt(id);
  assert.equal(dry.clients.link_existing, 1);
  assert.equal(imp.linked_existing, 1);
  assert.equal(Number((await one(`select count(*) n from clients`)).n), count0, 'no duplicate client');
  assert.equal((await one(`select client_id from matters where imported_by_project = $1`, [id])).client_id, existing.id);
  const rec = await run('priya', (q, a) => M.reconcile(q, a, id));
  assert.deepEqual(rec.mismatches, []);
  assert.deepEqual(rec.linked_existing_name_differs, ['D-1']);
  const rb = await run('priya', (q, a) => M.rollback(q, a, id));
  assert.equal(rb.clients_removed, 0, 'an existing client is never removed by rollback');
  assert.ok(await one(`select 1 from clients where id = $1`, [existing.id]));
});

test('quarantine: unresolved rows are set aside, listed, block cutover until resolved by a later import or discarded', async () => {
  const files = { client: 'Q-1,Quinn Good (sample),quinn@client.example\nQ-2,Bad Email (sample),not-an-email\n', matter: 'QM-1,Q-1,Good matter (sample),open\nQM-2,Q-2,Depends on bad client (sample),open\nQM-3,Q-1,Bad status (sample),archived\n' };
  const strict = await project('Strict (sample)', files);
  const sd = await run('priya', (q, a) => M.dryRun(q, a, strict));
  assert.equal(sd.clients.errors + sd.matters.errors, 3);
  await assert.rejects(run('dana', (q, a) => M.approve(q, a, strict, sd.plan_hash)), /clean dry run/, 'errors block without quarantine mode');
  await run('priya', (q, a) => M.setQuarantine(q, a, strict, true));
  await assert.rejects(run('dana', (q, a) => M.approve(q, a, strict, sd.plan_hash)), status(409), 'changing the mode resets the plan');
  const { dry, imp } = await importIt(strict);
  assert.equal(dry.quarantine_mode, true);
  assert.deepEqual([dry.clients.quarantine, dry.matters.quarantine], [1, 2]);
  assert.deepEqual(imp.created, { clients: 1, matters: 1 });
  assert.equal(imp.quarantined, 3);
  const qrows = await w.db.admin.query(`select entity, source_id, errors from migration_quarantine where project_id = $1 order by source_id`, [strict]);
  assert.deepEqual(qrows.map(r => r.source_id), ['Q-2', 'QM-2', 'QM-3']);
  assert.match(qrows[1].errors.join(), /client_source_id not found/);
  const rec = await run('priya', (q, a) => M.reconcile(q, a, strict));
  assert.deepEqual(rec.mismatches, [], 'quarantined rows are not reported as missing');
  assert.equal(rec.quarantine_open, 3);
  await assert.rejects(run('dana', (q, a) => M.cutover(q, a, strict)), /quarantined/);
  // A later project of the same source fixes Q-2 and QM-2; QM-3 is discarded with a reason.
  const fix = await project('Fix (sample)', { client: 'Q-2,Bad Email Fixed (sample),fixed@client.example\n', matter: 'QM-2,Q-2,Depends on bad client (sample),open\n' });
  await importIt(fix);
  const qm3 = await one(`select id from migration_quarantine where project_id = $1 and source_id = 'QM-3'`, [strict]);
  await assert.rejects(run('priya', (q, a) => M.discardQuarantined(q, a, qm3.id, 'no')), status(400));
  await run('priya', (q, a) => M.discardQuarantined(q, a, qm3.id, 'Matter was never opened; confirmed with the firm (sample)'));
  assert.deepEqual((await w.db.admin.query(`select source_id, status, resolved_by_project from migration_quarantine where project_id = $1 order by source_id`, [strict]))
    .map(r => [r.source_id, r.status, r.resolved_by_project]), [['Q-2', 'resolved', fix], ['QM-2', 'resolved', fix], ['QM-3', 'discarded', null]]);
  await run('priya', (q, a) => M.reconcile(q, a, strict));
  await run('dana', (q, a) => M.cutover(q, a, strict));
  // Rolling back the fixing project reopens what it resolved.
  await run('priya', (q, a) => M.rollback(q, a, fix));
  assert.equal(Number((await one(`select count(*) n from migration_quarantine where project_id = $1 and status = 'open'`, [strict])).n), 2);
});

test('incremental sync: changed source fields update unchanged Fido records; Fido-side edits are conflicts; updates roll back', async () => {
  const base = await project('Initial (sample)', { client: 'I-1,Ines Initial (sample),ines@client.example\n', matter: 'IM-1,I-1,Original title (sample),open\n' });
  await importIt(base);
  await run('priya', (q, a) => M.reconcile(q, a, base));
  await run('dana', (q, a) => M.cutover(q, a, base));
  const cid = (await one(`select target_id from migration_links where entity = 'client' and source_id = 'I-1'`)).target_id;
  const mid = (await one(`select target_id from migration_links where entity = 'matter' and source_id = 'IM-1'`)).target_id;
  // Delta: client name and matter title changed at the source.
  const delta = await project('Delta 1 (sample)', { client: 'I-1,Ines Updated (sample),ines@client.example\n', matter: 'IM-1,I-1,Updated title (sample),open\n' });
  const { dry, imp } = await importIt(delta);
  assert.deepEqual([dry.clients.update, dry.matters.update, dry.clients.create], [1, 1, 0]);
  assert.equal(imp.updated, 2);
  assert.equal((await one(`select name from clients where id = $1`, [cid])).name, 'Ines Updated (sample)');
  assert.equal((await one(`select title from matters where id = $1`, [mid])).title, 'Updated title (sample)');
  assert.equal(Number((await one(`select count(*) n from migration_changes where project_id = $1`, [delta])).n), 2);
  assert.deepEqual((await run('priya', (q, a) => M.reconcile(q, a, delta))).mismatches, []);
  // Re-running the same delta is a no-op (skip_existing), not a second update.
  const same = await project('Delta repeat (sample)', { client: 'I-1,Ines Updated (sample),ines@client.example\n' });
  assert.equal((await run('priya', (q, a) => M.dryRun(q, a, same))).clients.skip_existing, 1);
  // Rollback reverses the updates and the link's remembered source data.
  await w.db.admin.query(`update clients set name = 'Edited after delta (sample)' where id = $1`, [cid]);
  await assert.rejects(run('priya', (q, a) => M.rollback(q, a, delta)), /changed since; rollback refused/, 'never overwrite a later Fido edit');
  await w.db.admin.query(`update clients set name = 'Ines Updated (sample)' where id = $1`, [cid]);
  const rb = await run('priya', (q, a) => M.rollback(q, a, delta));
  assert.equal(rb.updates_reverted, 2);
  assert.equal((await one(`select name from clients where id = $1`, [cid])).name, 'Ines Initial (sample)');
  assert.equal((await one(`select title from matters where id = $1`, [mid])).title, 'Original title (sample)');
  assert.equal((await one(`select source_data->>'name' n from migration_links where entity = 'client' and source_id = 'I-1'`)).n, 'Ines Initial (sample)');
  // A Fido user renames the client; the next delta touching that field is a conflict, never an overwrite.
  await w.db.admin.query(`update clients set name = 'Ines Edited In Fido (sample)' where id = $1`, [cid]);
  const conflict = await project('Delta 2 (sample)', { client: 'I-1,Ines Source Again (sample),ines@client.example\n' });
  const cd = await run('priya', (q, a) => M.dryRun(q, a, conflict));
  assert.equal(cd.clients.errors, 1);
  assert.match(JSON.stringify(cd.error_rows), /changed in Fido since the last import/);
  await run('priya', (q, a) => M.setQuarantine(q, a, conflict, true));
  const { imp: ci } = await importIt(conflict);
  assert.equal(ci.quarantined, 1);
  assert.equal((await one(`select name from clients where id = $1`, [cid])).name, 'Ines Edited In Fido (sample)', 'Fido edit kept');
});

test('stale plans: a Fido record changed after the dry run voids the approval; rollback order is enforced', async () => {
  const a1 = await project('Stale base (sample)', { client: 'S-1,Sam Stale (sample),\n' });
  await importIt(a1);
  const cid = (await one(`select target_id from migration_links where entity = 'client' and source_id = 'S-1'`)).target_id;
  const a2 = await project('Stale delta (sample)', { client: 'S-1,Sam Source Change (sample),\n' });
  const d = await run('priya', (q, a) => M.dryRun(q, a, a2));
  assert.equal(d.clients.update, 1);
  await w.db.admin.query(`update clients set email = 'sam.new@client.example' where id = $1`, [cid]);
  await assert.rejects(run('dana', (q, a) => M.approve(q, a, a2, d.plan_hash)), status(409), 'plan hash covers the Fido values it would overwrite');
  await w.db.admin.query(`update clients set email = null where id = $1`, [cid]);
  await importIt(a2);
  await assert.rejects(run('priya', (q, a) => M.rollback(q, a, a1)), /later import updated/, 'roll back the later project first');
  await run('priya', (q, a) => M.rollback(q, a, a2));
  await run('priya', (q, a) => M.rollback(q, a, a1));
  assert.equal(await one(`select 1 from clients where id = $1`, [cid]), undefined);
});
