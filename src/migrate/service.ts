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
import * as Practice from '../practice/data.ts';
import { validateValues, validateSharedMigrationValues } from '../practice/definition.ts';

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

export async function createProject(q: Q, a: Actor, name: string, source: string,
  configuration?: { workflowTemplateId: string; expectedTemplateHash: string; practiceValues?: Record<string, unknown> }) {
  admin(a);
  const [{ ok }] = await q.query(`select firm_entitled('migration') ok`);
  if (!ok) throw new Conflict('Your plan does not include migration, or the subscription is not in good standing.');
  if (!(source in PROFILES)) throw new Invalid('Unsupported source. Available: Universal CSV, Clio CSV (assumed columns).');
  const n = clean(name, 120);
  if (n.length < 2) throw new Invalid('Name the migration project.');
  const id = randomUUID();
  await q.query(`insert into migration_projects(id, firm_id, name, source, created_by) values ($1, app_firm(), $2, $3, $4)`, [id, n, source, a.id]);
  await audit(q, a, 'migration.created', 'migration_project', id, null, { source });
  if (configuration) await selectPractice(q, a, id, configuration.workflowTemplateId, configuration.expectedTemplateHash, configuration.practiceValues ?? {});
  return id;
}

/** An explicit practice version is part of the independently reviewed import plan. */
export async function selectPractice(q: Q, a: Actor, projectId: string, templateId: string, hash: string, values: Record<string, unknown> = {}) {
  admin(a);
  const p = await project(q, projectId, true);
  if (!['draft', 'staged', 'dry_run_ok', 'approved'].includes(p.status)) throw new Conflict('Practice selection is closed after import.');
  const selected = await Practice.selected(q, a, templateId, hash);
  const typed = selected.definition.practice ? validateSharedMigrationValues(selected.definition.practice.fields, values, a) : values;
  if (!selected.definition.practice && Object.keys(values).length) throw new Invalid('This legacy workflow has no configured practice fields.');
  await q.query(`update migration_projects set workflow_template_id = $2, configuration_hash = $3, practice_values = $4,
    status = case when status = 'draft' then 'draft' else 'staged' end, plan_hash = null, approved_hash = null, approved_by = null, approved_at = null where id = $1`,
    [projectId, selected.id, selected.hash, JSON.stringify(typed)]);
  await audit(q, a, 'migration.practice_selected', 'migration_project', projectId, null, { workflow_template_id: selected.id, configuration_hash: selected.hash });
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

// Fields an incremental import may update on a previously imported record.
const SYNCED: Record<'client' | 'matter', string[]> = { client: ['name', 'email'], matter: ['title'] };
const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

/** Cross-file checks and the exact plan. Reads only: no live table changes.
 *  Ops: create · link_existing (dedup by email) · update (source changed, Fido unchanged) · skip_existing ·
 *  report_only (trust) · quarantine (unresolved, project allows it) · error (blocks the dry run). */
async function plan(q: Q, p: any) {
  const rows = await q.query(`select entity, row_no, source_id, data, errors from migration_rows where project_id = $1 order by entity, source_id`, [p.id]);
  const links = new Map<string, { target_id: string; source_data: any }>();
  for (const l of await q.query(`select entity, source_id, target_id, source_data from migration_links where source = $1`, [p.source])) links.set(`${l.entity}:${l.source_id}`, l as any);
  const byEmail = new Map<string, string[]>();
  for (const c of await q.query(`select id, lower(email) email from clients where email is not null`)) byEmail.set(c.email, [...(byEmail.get(c.email) ?? []), c.id]);
  const linkedIds = [...links.values()].map(l => l.target_id);
  const current = new Map<string, any>();
  for (const c of await q.query(`select id, name, email from clients where id = any($1::uuid[])`, [linkedIds])) current.set(c.id, { name: c.name, email: c.email });
  for (const m of await q.query(`select id, title from matters where id = any($1::uuid[])`, [linkedIds])) current.set(m.id, { title: m.title });
  const ok = { client: new Set<string>(), matter: new Set<string>() };
  const items: { entity: Entity; source_id: string; row_no: number; op: string; errors: string[]; data: any; target?: string; before?: any; prev?: any }[] = [];
  for (const entity of ENTITIES) for (const r of rows.filter(x => x.entity === entity)) {
    const errors: string[] = [...r.errors];
    if (entity === 'matter' && !ok.client.has(r.data.client_source_id) && !links.has(`client:${r.data.client_source_id}`)) errors.push('client_source_id not found in clients file or earlier imports');
    if (entity === 'trust_balance' && !ok.matter.has(r.data.matter_source_id) && !links.has(`matter:${r.data.matter_source_id}`)) errors.push('matter_source_id not found');
    let op = 'create', target: string | undefined, before: any, prev: any;
    const link = links.get(`${entity}:${r.source_id}`);
    if (errors.length) op = 'error';
    else if (entity === 'trust_balance') op = 'report_only';
    else if (link) {
      target = link.target_id; prev = link.source_data;
      const changed = prev ? SYNCED[entity].filter(f => !same(prev[f], r.data[f])) : [];
      const now = current.get(link.target_id);
      if (!changed.length) op = 'skip_existing';
      else if (!now) { op = 'error'; errors.push('the linked Fido record no longer exists'); }
      else if (changed.some(f => !same(now[f], prev[f]))) { op = 'error'; errors.push(`changed in Fido since the last import (${changed.join(', ')}); resolve by hand`); }
      else { op = 'update'; before = now; }
    } else if (entity === 'client' && r.data.email) {
      const hits = byEmail.get(r.data.email) ?? [];
      if (hits.length === 1) { op = 'link_existing'; target = hits[0]; }
      else if (hits.length > 1) { op = 'error'; errors.push('email matches more than one existing client; resolve by hand'); }
    }
    if (op === 'error' && p.quarantine) op = 'quarantine';
    if (op !== 'error' && op !== 'quarantine' && entity !== 'trust_balance') ok[entity].add(r.source_id);
    items.push({ entity, source_id: r.source_id, row_no: r.row_no, op, errors, data: r.data, target, before, prev });
  }
  const hash = sha256(canonical([!!p.quarantine, p.workflow_template_id ?? null, p.configuration_hash ?? null, p.practice_values ?? {},
    items.map(i => [i.entity, i.source_id, i.op, i.data, i.target ?? null, i.before ?? null])]));
  const count = (e: string, op: string) => items.filter(i => i.entity === e && i.op === op).length;
  const ops = (e: string) => ({ create: count(e, 'create'), skip_existing: count(e, 'skip_existing'), errors: count(e, 'error'),
    update: count(e, 'update'), quarantine: count(e, 'quarantine'), ...(e === 'client' ? { link_existing: count(e, 'link_existing') } : {}) });
  const summary = {
    clients: ops('client'), matters: ops('matter'),
    trust_balances: { report_only: count('trust_balance', 'report_only'), errors: count('trust_balance', 'error'), quarantine: count('trust_balance', 'quarantine'),
      total_cents: items.filter(i => i.op === 'report_only').reduce((s, i) => s + (i.data.balance_cents as number), 0),
      note: 'Source trust balances are reported for reconciliation only. Fido does not post them and trust authority does not change.' },
  };
  const bad = (op: string) => items.filter(i => i.op === op).slice(0, 200).map(e => ({ entity: e.entity, row: e.row_no, source_id: e.source_id, errors: e.errors }));
  return { items, hash, summary, errors: items.filter(i => i.op === 'error'), error_rows: bad('error'), quarantine_rows: bad('quarantine') };
}

/** Quarantine mode: unresolved rows are set aside (kept and listed) instead of blocking the import. Resets the plan. */
export async function setQuarantine(q: Q, a: Actor, projectId: string, on: boolean) {
  admin(a);
  const p = await project(q, projectId, true);
  if (!['draft', 'staged', 'dry_run_ok', 'approved'].includes(p.status)) throw new Conflict(`Project is ${p.status}.`);
  await q.query(`update migration_projects set quarantine = $2, status = case when status = 'draft' then 'draft' else 'staged' end,
    plan_hash = null, approved_hash = null, approved_by = null, approved_at = null where id = $1`, [projectId, on]);
  await audit(q, a, 'migration.quarantine_mode', 'migration_project', projectId, null, { on });
}

/** Set a quarantined row aside for good, with a reason. */
export async function discardQuarantined(q: Q, a: Actor, id: string, reason: string) {
  admin(a);
  const why = clean(reason, 300);
  if (why.length < 5) throw new Invalid('Give the reason (at least 5 characters).');
  const [r] = await q.query(`update migration_quarantine set status = 'discarded', resolution = $2, resolved_by = $3, resolved_at = now()
    where id = $1 and status = 'open' returning project_id, entity, source_id`, [id, why, a.id]);
  if (!r) throw new Conflict('That quarantined row is not open.');
  await run(q, a, r.project_id, 'quarantine', null, { discarded: { entity: r.entity, source_id: r.source_id }, reason: why });
}

export async function dryRun(q: Q, a: Actor, projectId: string) {
  admin(a);
  const p = await project(q, projectId, true);
  if (!['staged', 'dry_run_ok'].includes(p.status)) throw new Conflict(`Project is ${p.status}.`);
  const pl = await plan(q, p);
  if (!pl.items.length) throw new Invalid('Stage at least one file first.');
  if (pl.items.some(i => i.entity === 'matter' && i.op === 'create')) {
    if (!p.workflow_template_id || !p.configuration_hash) throw new Invalid('Select an enabled published practice configuration before importing new matters.');
    const selected = await Practice.selected(q, a, p.workflow_template_id, p.configuration_hash);
    if (selected.definition.practice) validateValues(selected.definition.practice.fields, p.practice_values ?? {}, a);
  }
  await q.query(`update migration_projects set status = $2, plan_hash = $3 where id = $1`, [projectId, pl.errors.length ? 'staged' : 'dry_run_ok', pl.hash]);
  const result = { ...pl.summary, plan_hash: pl.hash, quarantine_mode: !!p.quarantine, error_rows: pl.error_rows, quarantine_rows: pl.quarantine_rows };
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
  const createsMatters = pl.items.some(i => i.entity === 'matter' && i.op === 'create');
  if (createsMatters && (!p.workflow_template_id || !p.configuration_hash)) throw new Conflict('The approved import needs an explicit practice configuration.');
  const configuration = createsMatters ? await Practice.selected(q, a, p.workflow_template_id, p.configuration_hash) : null;
  const clientIds = new Map<string, string>();
  for (const l of await q.query(`select source_id, target_id from migration_links where source = $1 and entity = 'client'`, [p.source])) clientIds.set(l.source_id, l.target_id);
  const link = (entity: string, i: any, id: string) => q.query(`insert into migration_links(firm_id, source, entity, source_id, target_id, project_id, source_data) values (app_firm(), $1, $2, $3, $4, $5, $6)`,
    [p.source, entity, i.source_id, id, projectId, JSON.stringify(i.data)]);
  let created = { clients: 0, matters: 0 }, linked = 0, updated = 0, quarantined = 0;
  for (const i of pl.items.filter(x => x.entity === 'client' && x.op === 'create')) {
    const id = randomUUID();
    await q.query(`insert into clients(id, firm_id, name, email, imported_by_project) values ($1, app_firm(), $2, $3, $4)`, [id, i.data.name, i.data.email, projectId]);
    await link('client', i, id);
    clientIds.set(i.source_id, id); created.clients++;
  }
  for (const i of pl.items.filter(x => x.op === 'link_existing')) { await link('client', i, i.target!); clientIds.set(i.source_id, i.target!); linked++; }
  for (const i of pl.items.filter(x => x.op === 'update')) {
    const after = Object.fromEntries(SYNCED[i.entity as 'client' | 'matter'].map(f => [f, i.data[f] ?? null]));
    const n = i.entity === 'client'
      ? await q.query(`update clients set name = $2, email = $3 where id = $1 and name = $4 and email is not distinct from $5 returning id`, [i.target, after.name, after.email, i.before.name, i.before.email])
      : await q.query(`update matters set title = $2 where id = $1 and title = $3 returning id`, [i.target, after.title, i.before.title]);
    if (!n.length) throw new Stale('A record changed in Fido since the dry run. Run it again.');
    await q.query(`insert into migration_changes(firm_id, project_id, entity, source_id, target_id, before, after, link_before) values (app_firm(), $1, $2, $3, $4, $5, $6, $7)`,
      [projectId, i.entity, i.source_id, i.target, JSON.stringify(i.before), JSON.stringify(after), JSON.stringify(i.prev)]);
    await q.query(`update migration_links set source_data = $4 where firm_id = app_firm() and source = $1 and entity = $2 and source_id = $3`, [p.source, i.entity, i.source_id, JSON.stringify(i.data)]);
    updated++;
  }
  for (const i of pl.items.filter(x => x.op === 'quarantine')) {
    await q.query(`insert into migration_quarantine(firm_id, project_id, entity, source_id, row_no, errors, data) values (app_firm(), $1, $2, $3, $4, $5, $6)`,
      [projectId, i.entity, i.source_id, i.row_no, i.errors, JSON.stringify(i.data)]);
    quarantined++;
  }
  // A row quarantined by an earlier project of the same source is resolved once a later one takes it.
  for (const i of pl.items.filter(x => !['quarantine', 'error'].includes(x.op)))
    await q.query(`update migration_quarantine mq set status = 'resolved', resolution = 'taken by a later import', resolved_by = $4, resolved_at = now(), resolved_by_project = $1
      from migration_projects o where o.id = mq.project_id and o.source = $5 and mq.status = 'open' and mq.entity = $2 and mq.source_id = $3`, [projectId, i.entity, i.source_id, a.id, p.source]);
  for (const i of pl.items.filter(x => x.entity === 'matter' && x.op === 'create')) {
    const id = randomUUID();
    const [{ n }] = await q.query(`select next_matter_number() n`);
    const d = i.data as any;
    const client = clientIds.get(d.client_source_id)!;
    const [c] = await q.query(`select name from clients where id = $1`, [client]);
    await q.query(`insert into matters(id, firm_id, number, client_id, title, template_key, template_version, parties, adverse_parties, stage, opened_at, closed_at, imported_by_project, source_ref, workflow_template_id, fee_type)
      values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [id, n, client, d.title, configuration!.legacyTemplateKey, configuration!.legacyTemplateVersion, d.parties.length ? d.parties : [c.name], d.adverse_parties, d.status === 'open' ? 'active' : 'closed',
       d.opened_on, d.status === 'closed' ? d.closed_on : null, projectId, `${p.source}:${i.source_id}${d.number ? ` (${d.number})` : ''}`, configuration!.id, configuration!.definition.billing.type]);
    await Practice.persistInitial(q, a, id, p.practice_values ?? {});
    const active = configuration!.definition.stages.find(s => s.stage === 'active');
    if (d.status === 'open' && (configuration!.definition.practice || active?.tasks?.length || active?.documents?.length || active?.deadlines?.length))
      await q.query(`select workflow_apply_stage($1, 'active')`, [id]);
    if (d.status === 'open') await q.query(`insert into tasks(id, firm_id, matter_id, title, assignee_id, due_on, is_next) values (gen_random_uuid(), app_firm(), $1, 'Imported: assign a responsible lawyer and run a conflict check', $2, current_date + 3, true)`, [id, a.id]);
    await link('matter', i, id);
    created.matters++;
  }
  await q.query(`update migration_projects set status = 'imported' where id = $1`, [projectId]);
  const result = { created, linked_existing: linked, updated, quarantined, skipped: { clients: pl.summary.clients.skip_existing, matters: pl.summary.matters.skip_existing }, trust_balances: pl.summary.trust_balances, plan_hash: pl.hash };
  await run(q, a, projectId, 'import', pl.hash, result);
  return { ...result, already: false };
}

/** Source vs Fido, record by record. */
export async function reconcile(q: Q, a: Actor, projectId: string) {
  admin(a);
  const p = await project(q, projectId);
  if (!['imported', 'cut_over'].includes(p.status)) throw new Conflict('Import first.');
  const rows = await q.query(`select r.entity, r.source_id, r.data, l.target_id, c.name client_name, c.imported_by_project client_project, m.title matter_title, m.stage,
        exists (select 1 from migration_changes ch where ch.project_id = $1 and ch.entity = r.entity and ch.source_id = r.source_id) changed
      from migration_rows r left join migration_links l on l.source = $2 and l.entity = r.entity and l.source_id = r.source_id
      left join clients c on r.entity = 'client' and c.id = l.target_id left join matters m on r.entity = 'matter' and m.id = l.target_id
      where r.project_id = $1 and r.entity in ('client','matter') and cardinality(r.errors) = 0
        and not exists (select 1 from migration_quarantine mq where mq.project_id = $1 and mq.entity = r.entity and mq.source_id = r.source_id)`, [projectId, p.source]);
  const mismatches: { entity: string; source_id: string; issue: string }[] = [];
  const linkedExisting: string[] = [];
  for (const r of rows) {
    if (!r.target_id) mismatches.push({ entity: r.entity, source_id: r.source_id, issue: 'no Fido record' });
    else if (r.entity === 'client' && r.client_project !== projectId && !r.changed && r.client_name !== r.data.name) linkedExisting.push(r.source_id);
    else if (r.entity === 'client' && r.client_name !== r.data.name) mismatches.push({ entity: r.entity, source_id: r.source_id, issue: 'name differs' });
    else if (r.entity === 'matter' && r.matter_title !== r.data.title) mismatches.push({ entity: r.entity, source_id: r.source_id, issue: 'title differs' });
    else if (r.entity === 'matter' && r.stage == null) mismatches.push({ entity: r.entity, source_id: r.source_id, issue: 'Fido record missing' });
  }
  const pl = await plan(q, p);
  const [{ open }] = await q.query(`select count(*)::int open from migration_quarantine where project_id = $1 and status = 'open'`, [projectId]);
  const result = { checked: rows.length, mismatches, linked_existing_name_differs: linkedExisting, quarantine_open: open, trust_balances: pl.summary.trust_balances };
  await run(q, a, projectId, 'reconcile', null, result);
  return result;
}

export async function rollback(q: Q, a: Actor, projectId: string) {
  admin(a);
  const initialized = await q.query(`select d.matter_id from matter_practice_data d join matters m on m.id=d.matter_id where m.imported_by_project=$1 limit 1`, [projectId]);
  if (initialized.length) throw new Conflict('Imported practice records and initialized legal work require checkpoint recovery; project rollback is refused.');
  try {
    const [{ r }] = await q.query(`select migration_rollback($1) r`, [projectId]);
    await run(q, a, projectId, 'rollback', null, r);
    return r as { matters_removed: number; clients_removed: number; updates_reverted: number };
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
  const [{ open }] = await q.query(`select count(*)::int open from migration_quarantine where project_id = $1 and status = 'open'`, [projectId]);
  if (open) throw new Conflict(`Resolve or discard the ${open} quarantined row(s) first.`);
  await q.query(`update migration_projects set status = 'cut_over', cut_over_by = $2, cut_over_at = now() where id = $1`, [projectId, a.id]);
  await run(q, a, projectId, 'cutover', p.approved_hash, { note: 'Trust accounting authority is unchanged by migration.' });
}

export async function overview(q: Q, a: Actor) {
  admin(a);
  const projects = await q.query(`select p.*, (select count(*)::int from migration_rows r where r.project_id = p.id) staged,
      (select result from migration_runs r where r.project_id = p.id order by run_at desc limit 1) last_result,
      (select kind from migration_runs r where r.project_id = p.id order by run_at desc limit 1) last_kind,
      (select coalesce(json_agg(json_build_object('id', mq.id, 'entity', mq.entity, 'source_id', mq.source_id, 'row', mq.row_no, 'errors', mq.errors) order by mq.entity, mq.source_id), '[]')
         from migration_quarantine mq where mq.project_id = p.id and mq.status = 'open') quarantine
      from migration_projects p order by created_at desc`);
  return { projects, profiles: Object.values(PROFILES).map(p => ({ key: p.key, label: p.label, verified: p.verified })) };
}
