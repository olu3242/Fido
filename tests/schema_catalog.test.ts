// Schema catalogue invariants, read from the live PostgreSQL catalogue after all migrations.
// Every table must be classified; tenant tables are RLS-bound; global tables have a declared access
// class; the request role (fido_app) owns nothing and holds no DDL-adjacent rights; every foreign
// key has a covering index. A new table or key that breaks a rule fails here, not in production.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate, type Db } from '../src/db/client.ts';
import { freshDb } from './helpers.ts';

/** Tables without firm_id. none: request role has no rights. read: select only. platform: RLS with
 *  policies decides (platform staff or the waitlist flow). Anything else needs a reason here. */
const GLOBAL: Record<string, 'none' | 'read' | 'platform'> = {
  agents: 'read', agent_evals: 'read', plans: 'read',
  identities: 'none', mfa_factors: 'none', mfa_recovery_codes: 'none', mock_provider_state: 'none',
  http_metrics: 'none', security_events: 'none', rate_limits: 'none', waitlist_tokens: 'none',
  worker_runs: 'none', worker_heartbeats: 'none', schema_migrations: 'none',
  persona_lab_sessions: 'none', platform_access_approvals: 'none', auth_continuations: 'none',
  firms: 'platform', persons: 'platform', consent_events: 'platform', ops_alerts: 'platform',
  platform_messages: 'platform', platform_staff: 'platform', provider_webhook_events: 'platform',
  waitlist_demos: 'platform', waitlist_events: 'platform', waitlist_migration_interest: 'platform', waitlist_notes: 'platform',
};

type T = { t: string; rls: boolean; pol: number; firm: boolean; pk: boolean; owner: string; sel: boolean; ins: boolean; upd: boolean; del: boolean; ddl: boolean };
let db: Db; let tables: T[];
before(async () => {
  db = await freshDb(); await migrate(db);
  tables = await db.admin.query<T>(`select c.relname t, c.relrowsecurity rls, pg_get_userbyid(c.relowner) owner,
    (select count(*) from pg_policy p where p.polrelid = c.oid)::int pol,
    exists(select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'firm_id' and not a.attisdropped) firm,
    exists(select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'p') pk,
    has_table_privilege('fido_app', c.oid, 'SELECT') sel, has_table_privilege('fido_app', c.oid, 'INSERT') ins,
    has_table_privilege('fido_app', c.oid, 'UPDATE') upd, has_table_privilege('fido_app', c.oid, 'DELETE') del,
    has_table_privilege('fido_app', c.oid, 'TRUNCATE') or has_table_privilege('fido_app', c.oid, 'TRIGGER') or has_table_privilege('fido_app', c.oid, 'REFERENCES') ddl
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1`);
});
after(async () => { await db.close(); });
const any = (t: T) => t.sel || t.ins || t.upd || t.del;

test('every table is classified: tenant (firm_id) or a declared global class', () => {
  assert.ok(tables.length > 100);
  const unknown = tables.filter(t => !t.firm && !(t.t in GLOBAL)).map(t => t.t);
  assert.deepEqual(unknown, [], 'new global table: add it to GLOBAL with its access class');
  const stale = Object.keys(GLOBAL).filter(n => !tables.some(t => t.t === n && !t.firm));
  assert.deepEqual(stale, [], 'GLOBAL lists a table that is gone or now has firm_id');
});

test('tenant tables: RLS on, and a policy decides rows or the request role has no rights at all', () => {
  const bad = tables.filter(t => t.firm && !(t.rls && (t.pol > 0 || !any(t)))).map(t => t.t);
  assert.deepEqual(bad, []);
});

test('global tables keep their declared access class', () => {
  const bad: string[] = [];
  for (const t of tables.filter(t => !t.firm)) {
    const cls = GLOBAL[t.t];
    if (cls === 'none' && any(t)) bad.push(`${t.t}: request role has rights`);
    if (cls === 'read' && (!t.sel || t.ins || t.upd || t.del)) bad.push(`${t.t}: must be select-only`);
    if (cls === 'platform' && any(t) && !(t.rls && t.pol > 0)) bad.push(`${t.t}: reachable without an RLS policy`);
  }
  assert.deepEqual(bad, []);
});

test('request role owns nothing, has no TRUNCATE/TRIGGER/REFERENCES, and every table has a primary key', () => {
  assert.deepEqual(tables.filter(t => t.owner === 'fido_app').map(t => t.t), []);
  assert.deepEqual(tables.filter(t => t.ddl).map(t => t.t), []);
  assert.deepEqual(tables.filter(t => !t.pk).map(t => t.t), []);
});

test('every foreign key has an index whose leading columns are the key', async () => {
  const uncovered = await db.admin.query<{ k: string }>(`select c.conrelid::regclass::text || '(' || c.conname || ')' k
    from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace
    and not exists (select 1 from pg_index i where i.indrelid = c.conrelid
      and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] = c.conkey) order by 1`);
  assert.deepEqual(uncovered.map(r => r.k), [], 'add an index for the new foreign key');
});

test('every Fido application function uses fixed trusted name resolution', async () => {
  const rows = await db.admin.query<{ signature: string; config: string[] | null }>(`select p.oid::regprocedure::text signature, p.proconfig config
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prokind='f'
      and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')`);
  assert.ok(rows.length >= 113, 'the application function inventory must be exercised');
  assert.deepEqual(rows.filter(r => !r.config?.includes('search_path=pg_catalog, public, pg_temp')).map(r => r.signature), []);
});


test('042 preserves functions and 043–044 restore only the schema-owner recovery boundary on upgrade', async () => {
  const old = await freshDb();
  const dir = mkdtempSync(join(tmpdir(), 'fido-041-catalog-'));
  const migrations = join(import.meta.dirname, '../db/migrations');
  try {
    for (const file of readdirSync(migrations).filter(f => /^0(?:[0-3][0-9]|4[01])_.*[.]sql$/.test(f))) {
      copyFileSync(join(migrations, file), join(dir, file));
    }
    assert.equal((await migrate(old, dir)).length, 41);
    const inventory = () => old.admin.query(`select p.oid, p.oid::regprocedure::text signature, p.prosrc body,
      pg_get_userbyid(p.proowner) owner, p.proacl::text grants, p.prosecdef definer, p.provolatile volatility
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.prokind='f'
        and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
      order by p.oid`);
    const baseline = await inventory();
    assert.ok(baseline.length >= 113);
    const clausePolicy = () => old.admin.query(`select polname, polcmd, polroles::text roles,
      polpermissive, pg_get_expr(polqual,polrelid) qualification, pg_get_expr(polwithcheck,polrelid) checks
      from pg_policy where polrelid='public.document_clauses'::regclass order by polname`);
    const clauseTable = () => old.admin.query(`select relowner owner, relacl::text grants, relrowsecurity rls,
      relforcerowsecurity forced from pg_class where oid='public.document_clauses'::regclass`);
    const clauseTrigger = () => old.admin.query(`select tgname, tgenabled, pg_get_triggerdef(oid) definition
      from pg_trigger where tgrelid='public.document_clauses'::regclass and not tgisinternal order by tgname`);
    const preferencePolicy = () => old.admin.query(`select polname,polcmd,polroles::text roles,
      polpermissive,pg_get_expr(polqual,polrelid) qualification,pg_get_expr(polwithcheck,polrelid) checks
      from pg_policy where polrelid='public.owner_dashboard_preferences'::regclass order by polname`);
    const preferenceTable = () => old.admin.query(`select relowner owner,relacl::text grants,relrowsecurity rls,
      relforcerowsecurity forced from pg_class where oid='public.owner_dashboard_preferences'::regclass`);
    const prefs = (await preferenceTable())[0], personal = await preferencePolicy();
    assert.equal(prefs.rls,true);
    assert.equal(prefs.forced,true);
    assert.deepEqual(personal.map(p => p.polname),['personal_owner']);
    const policies = await clausePolicy();
    const triggers = await clauseTrigger();
    const table = (await clauseTable())[0];
    assert.equal(policies.length, 3);
    assert.ok(triggers.some(t => t.tgname === 'document_clause_guard'));
    assert.equal(table.rls, true);
    assert.equal(table.forced, true);
    copyFileSync(join(migrations, '042_function_name_resolution.sql'), join(dir,'042_function_name_resolution.sql'));
    assert.deepEqual(await migrate(old, dir), ['042_function_name_resolution.sql']);
    assert.deepEqual(await inventory(), baseline);
    assert.deepEqual(await clauseTable(), [table]);
    copyFileSync(join(migrations,'043_clause_owner_recovery_boundary.sql'),join(dir,'043_clause_owner_recovery_boundary.sql'));
    assert.deepEqual(await migrate(old,dir), ['043_clause_owner_recovery_boundary.sql']);
    assert.deepEqual(await inventory(), baseline);
    assert.deepEqual(await clausePolicy(), policies);
    assert.deepEqual(await clauseTrigger(), triggers);
    assert.deepEqual(await clauseTable(), [{...table, forced: false}], 'only owner FORCE mode changes');
    assert.equal((await old.admin.query(`select row_security_active('public.document_clauses') active`))[0].active, false);
    await old.tx({firmId:null}, async q => {
      const [r] = await q.query(`select current_user as role, row_security_active('public.document_clauses') active`);
      assert.equal(r.role, 'fido_app');
      assert.equal(r.active, true);
      assert.deepEqual(await q.query('select key from document_clauses'), []);
    });
    await assert.rejects(old.tx({firmId:null}, q => q.query('alter table public.document_clauses disable row level security')), /must be owner|permission denied/);
    assert.deepEqual(await preferenceTable(),[prefs], '043 cannot change dashboard preferences');
    copyFileSync(join(migrations,'044_owner_preferences_recovery_boundary.sql'),join(dir,'044_owner_preferences_recovery_boundary.sql'));
    assert.deepEqual(await migrate(old,dir), ['044_owner_preferences_recovery_boundary.sql']);
    assert.deepEqual(await inventory(),baseline);
    assert.deepEqual(await clauseTable(),[{...table,forced:false}]);
    assert.deepEqual(await clausePolicy(),policies);
    assert.deepEqual(await clauseTrigger(),triggers);
    assert.deepEqual(await preferenceTable(),[{...prefs,forced:false}], 'only preference owner FORCE mode changes');
    assert.deepEqual(await preferencePolicy(),personal);
    assert.equal((await old.admin.query(`select row_security_active('public.owner_dashboard_preferences') active`))[0].active,false);
    await old.tx({firmId:null},async q=>{
      assert.equal((await q.query(`select row_security_active('public.owner_dashboard_preferences') active`))[0].active,true);
      assert.deepEqual(await q.query('select * from owner_dashboard_preferences'),[]);
    });
    await assert.rejects(old.tx({firmId:null},q=>q.query('alter table public.owner_dashboard_preferences disable row level security')), /must be owner|permission denied/);
    copyFileSync(join(migrations,'045_flat_fee_time_inclusion.sql'),join(dir,'045_flat_fee_time_inclusion.sql'));
    assert.deepEqual(await migrate(old,dir), ['045_flat_fee_time_inclusion.sql']);
    const afterInclusion=await inventory();
    const guard=afterInclusion.find(r=>r.signature==='guard_flat_fee_time_inclusion()');
    assert.ok(guard);
    assert.equal(guard.definer,false,'flat fee guard preserves invoker RLS');
    assert.deepEqual(afterInclusion.filter(r=>r.signature!==guard.signature),baseline,'045 adds only the new guard');
    assert.deepEqual(await clauseTable(),[{...table,forced:false}]);
    assert.deepEqual(await preferenceTable(),[{...prefs,forced:false}]);
    assert.deepEqual(await migrate(old), []);
  } finally { await old.close(); rmSync(dir, { recursive: true, force: true }); }
});


test('full owner backup catalog: no application table forces RLS against the schema owner', async () => {
  const forced = await db.admin.query(`select relname from pg_class where relnamespace='public'::regnamespace
    and relkind in ('r','p') and relforcerowsecurity order by relname`);
  assert.deepEqual(forced,[], 'pg_dump must never silently omit tenant rows or reject a schema-owner backup');
});
