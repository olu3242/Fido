// Fido Migrate (MIG01–MIG25 foundation): stage → dry run → independent approval of the exact plan →
// idempotent import → reconciliation → rollback or cutover. Runs in the caller's RLS transaction.
// Imported text is data only. Trust balances are reported, never posted; authority never changes.
import { randomUUID } from 'node:crypto';
import type { Q } from '../db/client.ts';
import { canonical, sha256 } from '../core/ids.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { Conflict, Invalid, Stale, audit } from '../workflow/commands.ts';
import { clean, parseCsv } from './csv.ts';
import { PROFILES, mapHeaders, type Entity } from './profiles.ts';

const ENTITIES: Entity[] = ['client', 'matter', 'trust_balance'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const admin = (a: Actor) => { if (!a.roles.some(r => r === 'owner' || r === 'manager')) throw new Forbidden('Migration is for firm owners and practice managers.'); };
const owner = (a: Actor) => { if (!a.roles.includes('owner')) throw new Forbidden('Only a firm owner does this.'); };
const list = (s: string) => [...new Set(s.split(/[;|]/).map(x => clean(x, 120)).filter(x => x.length >= 2))].slice(0, 30);

async function project(q: Q, id: string, lock = false) {
  const [p] = await q.query(`select * from migration_projects where id = $1 ${lock ? 'for update' : ''}`, [id]);
  if (!p) throw new Forbidden('Migration project not available.');
  return p;
}
async function run(q: Q, a: Actor, projectId: string, kind: string, planHash: string | null, result: object) {
  await q.query(`insert into migration_runs(id, firm_id, project_id, kind, plan_hash, result, run_by) values ($1, app_firm(), $2, $3, $4, $5, $6)`,
    [randomUUID(), projectId, kind, planHash, JSON.stringify(result), a.id]);
  await audit(q, a, `migration.${kind}`, 'migration_project', projectId, null, result);
}

export async function createProject(q: Q, a: Actor, name: string, source: string) {
  admin(a);
  const [{ ok }] = await q.query(`select firm_entitled('migration') ok`);
  if (!ok) throw new Conflict('Your plan does not include migration, or the subscription is not in good standing.');
  if (!(source in PROFILES)) throw new Invalid('Unsupported source. Available: Universal CSV, Clio CSV (assumed columns).');
  const n = clean(name, 120);
  if (n.length < 2) throw new Invalid('Name the migration project.');
  const id = randomUUID();
  await q.query(`insert into migration_projects(id, firm_id, name, source, created_by) values ($1, app_firm(), $2, $3, $4)`, [id, n, source, a.id]);
  await audit(q, a, 'migration.created', 'migration_project', id, null, { source });
  return id;
}

/** Parse and validate one file. Replaces the entity's staged rows; resets any dry run or approval. */
export async function stage(q: Q, a: Actor, projectId: string, entity: Entity, csv: string) {
  admin(a);
  if (!ENTITIES.includes(entity)) throw new Invalid('Unknown file type.');
  const p = await project(q, projectId, true);
  if (!['draft', 'staged', 'dry_run_ok', 'approved'].includes(p.status)) throw new Conflict(`Project is ${p.status}; staging is closed.`);
  const t = parseCsv(csv);
  const prof = PROFILES[p.source as keyof typeof PROFILES];
  const { idx, missing } = mapHeaders(prof, entity, t.headers);
  if (missing.length) throw new Invalid(`Missing required column(s) for ${entity}: ${missing.join(', ')}.`);
  await q.query(`delete from migration_rows where project_id = $1 and entity = $2`, [projectId, entity]);
  const seen = new Set<string>();
  let errors = 0;
  for (const [i, r] of t.rows.entries()) {
    const get = (f: string) => clean(idx[f] != null ? r[idx[f]] : '', f === 'title' || f === 'name' ? 160 : 500);
    const sid = get('source_id').slice(0, 120);
    const data: Record<string, unknown> = {};
    const err: string[] = [];
    if (!sid) err.push('source_id is required');
    if (seen.has(sid)) err.push('duplicate source_id in this file');
    seen.add(sid);
    if (entity === 'client') {
      data.name = get('name'); data.email = get('email').toLowerCase() || null;
      if ((data.name as string).length < 2) err.push('name is required');
      if (data.email && !EMAIL.test(data.email as string)) err.push('email is not valid');
    } else if (entity === 'matter') {
      const status = get('status').toLowerCase();
      data.client_source_id = get('client_source_id'); data.number = get('number').slice(0, 40); data.title = get('title');
      data.status = ['open', 'active', 'pending'].includes(status) ? 'open' : status === 'closed' ? 'closed' : null;
      data.parties = list(get('parties')); data.adverse_parties = list(get('adverse_parties'));
      data.opened_on = get('opened_on') || null; data.closed_on = get('closed_on') || null;
      if ((data.title as string).length < 2) err.push('title is required');
      if (!data.status) err.push(`status "${status}" is not open or closed`);
      for (const d of ['opened_on', 'closed_on']) if (data[d] && !DATE.test(data[d] as string)) err.push(`${d} must be YYYY-MM-DD`);
      if (data.status === 'closed' && !data.closed_on) err.push('closed matters need closed_on');
    } else {
      const bal = get('balance').replace(/[$,]/g, '');
      data.matter_source_id = get('matter_source_id'); data.as_of = get('as_of');
      if (!/^-?\d{1,9}(\.\d{2})?$/.test(bal)) err.push('balance must be an amount like 1234.56'); else data.balance_cents = Math.round(Number(bal) * 100);
      if (!DATE.test(data.as_of as string)) err.push('as_of must be YYYY-MM-DD');
    }
    if (err.length) errors++;
    await q.query(`insert into migration_rows(id, firm_id, project_id, entity, row_no, source_id, data, errors) values ($1, app_firm(), $2, $3, $4, $5, $6, $7)
                   on conflict (project_id, entity, source_id) do update set errors = array_append(migration_rows.errors, 'duplicate source_id in this file')`,
      [randomUUID(), projectId, entity, i + 2, sid || `row-${i + 2}`, JSON.stringify(data), err]);
  }
  await q.query(`update migration_projects set status = 'staged', plan_hash = null, approved_hash = null, approved_by = null, approved_at = null where id = $1`, [projectId]);
  await audit(q, a, 'migration.staged', 'migration_project', projectId, null, { entity, rows: t.rows.length, errors, profile: prof.key, profile_verified: prof.verified });
  return { rows: t.rows.length, errors };
}

/** Cross-file checks and the exact plan. Reads only: no live table changes. */
async function plan(q: Q, p: any) {
  const rows = await q.query(`select entity, row_no, source_id, data, errors from migration_rows where project_id = $1 order by entity, source_id`, [p.id]);
  const links = new Map<string, string>();
  for (const l of await q.query(`select entity, source_id, target_id from migration_links where source = $1`, [p.source])) links.set(`${l.entity}:${l.source_id}`, l.target_id);
  const clients = new Set(rows.filter(r => r.entity === 'client').map(r => r.source_id));
  const matters = new Set(rows.filter(r => r.entity === 'matter').map(r => r.source_id));
  const items = rows.map(r => {
    const errors = [...r.errors];
    if (r.entity === 'matter' && !clients.has(r.data.client_source_id) && !links.has(`client:${r.data.client_source_id}`)) errors.push('client_source_id not found in clients file or earlier imports');
    if (r.entity === 'trust_balance' && !matters.has(r.data.matter_source_id) && !links.has(`matter:${r.data.matter_source_id}`)) errors.push('matter_source_id not found');
    const op = errors.length ? 'error' : r.entity === 'trust_balance' ? 'report_only' : links.has(`${r.entity}:${r.source_id}`) ? 'skip_existing' : 'create';
    return { entity: r.entity as Entity, source_id: r.source_id as string, row_no: r.row_no as number, op, errors, data: r.data };
  });
  const hash = sha256(canonical(items.map(i => [i.entity, i.source_id, i.op, i.data])));
  const count = (e: string, op: string) => items.filter(i => i.entity === e && i.op === op).length;
  const summary = {
    clients: { create: count('client', 'create'), skip_existing: count('client', 'skip_existing'), errors: count('client', 'error') },
    matters: { create: count('matter', 'create'), skip_existing: count('matter', 'skip_existing'), errors: count('matter', 'error') },
    trust_balances: { report_only: count('trust_balance', 'report_only'), errors: count('trust_balance', 'error'),
      total_cents: items.filter(i => i.op === 'report_only').reduce((s, i) => s + (i.data.balance_cents as number), 0),
      note: 'Source trust balances are reported for reconciliation only. Fido does not post them and trust authority does not change.' },
  };
  return { items, hash, summary, errors: items.filter(i => i.op === 'error') };
}

export async function dryRun(q: Q, a: Actor, projectId: string) {
  admin(a);
  const p = await project(q, projectId, true);
  if (!['staged', 'dry_run_ok'].includes(p.status)) throw new Conflict(`Project is ${p.status}.`);
  const pl = await plan(q, p);
  if (!pl.items.length) throw new Invalid('Stage at least one file first.');
  await q.query(`update migration_projects set status = $2, plan_hash = $3 where id = $1`, [projectId, pl.errors.length ? 'staged' : 'dry_run_ok', pl.hash]);
  const result = { ...pl.summary, plan_hash: pl.hash, error_rows: pl.errors.slice(0, 200).map(e => ({ entity: e.entity, row: e.row_no, source_id: e.source_id, errors: e.errors })) };
  await run(q, a, projectId, 'dry_run', pl.hash, result);
  return result;
}

/** A firm owner other than the creator approves the exact dry-run plan. */
export async function approve(q: Q, a: Actor, projectId: string, expectedHash: string) {
  owner(a);
  const p = await project(q, projectId, true);
  if (p.created_by === a.id) throw new Forbidden('The project creator cannot approve their own migration plan.');
  if (p.status !== 'dry_run_ok') throw new Conflict('Run a clean dry run first.');
  if (expectedHash !== p.plan_hash || (await plan(q, p)).hash !== p.plan_hash) throw new Stale('The staged data changed since the dry run. Run it again.');
  await q.query(`update migration_projects set status = 'approved', approved_hash = $2, approved_by = $3, approved_at = now() where id = $1`, [projectId, p.plan_hash, a.id]);
  await audit(q, a, 'migration.approved', 'migration_project', projectId, null, { plan_hash: p.plan_hash });
}

/** Idempotent: one live record per source record; a second run returns the first result. */
export async function runImport(q: Q, a: Actor, projectId: string) {
  admin(a);
  const p = await project(q, projectId, true);
  if (p.status === 'imported' || p.status === 'cut_over') {
    const [r] = await q.query(`select result from migration_runs where project_id = $1 and kind = 'import' order by run_at desc limit 1`, [projectId]);
    return { ...r.result, already: true };
  }
  if (p.status !== 'approved') throw new Conflict('The migration plan needs owner approval first.');
  const pl = await plan(q, p);
  if (pl.hash !== p.approved_hash) throw new Stale('The plan differs from the approved plan. Run a dry run and approve again.');
  const [tpl] = await q.query(`select key, version from practice_templates where status = 'pilot' order by key, version desc limit 1`);
  if (!tpl) throw new Conflict('Enable a practice area with a pilot template first.');
  const clientIds = new Map<string, string>();
  for (const l of await q.query(`select source_id, target_id from migration_links where source = $1 and entity = 'client'`, [p.source])) clientIds.set(l.source_id, l.target_id);
  let created = { clients: 0, matters: 0 };
  for (const i of pl.items.filter(x => x.entity === 'client' && x.op === 'create')) {
    const id = randomUUID();
    await q.query(`insert into clients(id, firm_id, name, email, imported_by_project) values ($1, app_firm(), $2, $3, $4)`, [id, i.data.name, i.data.email, projectId]);
    await q.query(`insert into migration_links(firm_id, source, entity, source_id, target_id, project_id) values (app_firm(), $1, 'client', $2, $3, $4)`, [p.source, i.source_id, id, projectId]);
    clientIds.set(i.source_id, id); created.clients++;
  }
  for (const i of pl.items.filter(x => x.entity === 'matter' && x.op === 'create')) {
    const id = randomUUID();
    const [{ n }] = await q.query(`select next_matter_number() n`);
    const d = i.data as any;
    const client = clientIds.get(d.client_source_id)!;
    const [c] = await q.query(`select name from clients where id = $1`, [client]);
    await q.query(`insert into matters(id, firm_id, number, client_id, title, template_key, template_version, parties, adverse_parties, stage, opened_at, closed_at, imported_by_project, source_ref)
      values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [id, n, client, d.title, tpl.key, tpl.version, d.parties.length ? d.parties : [c.name], d.adverse_parties, d.status === 'open' ? 'active' : 'closed',
       d.opened_on, d.status === 'closed' ? d.closed_on : null, projectId, `${p.source}:${i.source_id}${d.number ? ` (${d.number})` : ''}`]);
    if (d.status === 'open') await q.query(`insert into tasks(id, firm_id, matter_id, title, assignee_id, due_on, is_next) values (gen_random_uuid(), app_firm(), $1, 'Imported: assign a responsible lawyer and run a conflict check', $2, current_date + 3, true)`, [id, a.id]);
    await q.query(`insert into migration_links(firm_id, source, entity, source_id, target_id, project_id) values (app_firm(), $1, 'matter', $2, $3, $4)`, [p.source, i.source_id, id, projectId]);
    created.matters++;
  }
  await q.query(`update migration_projects set status = 'imported' where id = $1`, [projectId]);
  const result = { created, skipped: { clients: pl.summary.clients.skip_existing, matters: pl.summary.matters.skip_existing }, trust_balances: pl.summary.trust_balances, plan_hash: pl.hash };
  await run(q, a, projectId, 'import', pl.hash, result);
  return { ...result, already: false };
}

/** Source vs Fido, record by record. */
export async function reconcile(q: Q, a: Actor, projectId: string) {
  admin(a);
  const p = await project(q, projectId);
  if (!['imported', 'cut_over'].includes(p.status)) throw new Conflict('Import first.');
  const rows = await q.query(`select r.entity, r.source_id, r.data, l.target_id, c.name client_name, m.title matter_title, m.stage
      from migration_rows r left join migration_links l on l.source = $2 and l.entity = r.entity and l.source_id = r.source_id
      left join clients c on r.entity = 'client' and c.id = l.target_id left join matters m on r.entity = 'matter' and m.id = l.target_id
      where r.project_id = $1 and r.entity in ('client','matter') and cardinality(r.errors) = 0`, [projectId, p.source]);
  const mismatches: { entity: string; source_id: string; issue: string }[] = [];
  for (const r of rows) {
    if (!r.target_id) mismatches.push({ entity: r.entity, source_id: r.source_id, issue: 'no Fido record' });
    else if (r.entity === 'client' && r.client_name !== r.data.name) mismatches.push({ entity: r.entity, source_id: r.source_id, issue: 'name differs' });
    else if (r.entity === 'matter' && r.matter_title !== r.data.title) mismatches.push({ entity: r.entity, source_id: r.source_id, issue: 'title differs' });
    else if (r.entity === 'matter' && r.stage == null) mismatches.push({ entity: r.entity, source_id: r.source_id, issue: 'Fido record missing' });
  }
  const pl = await plan(q, p);
  const result = { checked: rows.length, mismatches, trust_balances: pl.summary.trust_balances };
  await run(q, a, projectId, 'reconcile', null, result);
  return result;
}

export async function rollback(q: Q, a: Actor, projectId: string) {
  admin(a);
  try {
    const [{ r }] = await q.query(`select migration_rollback($1) r`, [projectId]);
    await run(q, a, projectId, 'rollback', null, r);
    return r as { matters_removed: number; clients_removed: number };
  } catch (e) {
    const m = /migration: (.*)/.exec((e as Error).message);
    if (m) throw new Conflict(m[1]);
    throw e;
  }
}

/** Cutover: an owner confirms Fido is now the system of record for these records. Ends rollback. */
export async function cutover(q: Q, a: Actor, projectId: string) {
  owner(a);
  const p = await project(q, projectId, true);
  if (p.status !== 'imported') throw new Conflict('Only an imported project cuts over.');
  const [r] = await q.query(`select result from migration_runs where project_id = $1 and kind = 'reconcile' order by run_at desc limit 1`, [projectId]);
  if (!r || r.result.mismatches.length) throw new Conflict('Cutover needs a clean reconciliation.');
  await q.query(`update migration_projects set status = 'cut_over', cut_over_by = $2, cut_over_at = now() where id = $1`, [projectId, a.id]);
  await run(q, a, projectId, 'cutover', p.approved_hash, { note: 'Trust accounting authority is unchanged by migration.' });
}

export async function overview(q: Q, a: Actor) {
  admin(a);
  const projects = await q.query(`select p.*, (select count(*)::int from migration_rows r where r.project_id = p.id) staged,
      (select result from migration_runs r where r.project_id = p.id order by run_at desc limit 1) last_result,
      (select kind from migration_runs r where r.project_id = p.id order by run_at desc limit 1) last_kind
      from migration_projects p order by created_at desc`);
  return { projects, profiles: Object.values(PROFILES).map(p => ({ key: p.key, label: p.label, verified: p.verified })) };
}
