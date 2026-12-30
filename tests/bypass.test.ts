// Database- and service-level authorization bypass attempts (V07 / directive §3). The app is treated as
// compromised at each layer in turn: a request transaction that runs attacker-chosen SQL, a service call
// with another firm's IDs, and a source change that would splice request values into SQL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openPg, migrate } from '../src/db/client.ts';
import * as W from '../src/workflow/commands.ts';
import * as R from '../src/workspaces/read.ts';
import { firm, freshUrl, matter, person, world, type World } from './helpers.ts';

let w: World;
before(async () => { w = await world(); });
after(async () => { await w.db.close(); });
const PG = !!process.env.FIDO_TEST_PG_ADMIN_URL;
const juniper = { firmId: firm('juniper'), personId: person('dana') };
const cedarMatter = async () => (await w.db.admin.query(`select id from matters where firm_id = $1 limit 1`, [firm('cedar')]))[0].id;

test('request role cannot read, change or create another firm\'s rows', async () => {
  const other = await cedarMatter();
  await w.db.tx(juniper, async q => {
    assert.equal((await q.query(`select * from matters where id = $1`, [other])).length, 0);
    assert.equal((await q.query(`select * from matters where firm_id = $1`, [firm('cedar')])).length, 0);
    assert.equal((await q.query(`update matters set title = 'x' where id = $1 returning id`, [other])).length, 0);
  });
  await assert.rejects(w.db.tx(juniper, q => q.query(`delete from audit_events where firm_id = $1`, [firm('cedar')])), /permission denied/);
  await assert.rejects(w.db.tx(juniper, q => q.query(`insert into clients(id, firm_id, name) values (gen_random_uuid(), $1, 'Injected (sample)')`, [firm('cedar')])), /row-level security|permission denied|violates/);
});

test('request role cannot switch off RLS, change owners\' objects, rewrite audit or posted trust entries', async () => {
  const attempts: [string, RegExp][] = [
    ['alter table matters disable row level security', /must be owner|permission denied/],
    ['drop policy wall on matters', /must be owner|permission denied/],
    ['create table evil(x int)', /permission denied/],
    [`update audit_events set action = 'x'`, /permission denied|append-only|not allowed/],
    [`delete from trust_journal_lines`, /permission denied|immutable|not allowed/],
    [`update trust_journal_entries set memo = 'x'`, /permission denied|immutable|not allowed|posted/],
    [`select * from document_blobs`, /permission denied/],
    [`select * from security_events`, /permission denied/],
    [`select set_config('app.system', 'on', true); insert into platform_staff(person_id, role) values ('${person('dana')}', 'platform_admin')`, /permission denied|row-level|violates/],
  ];
  for (const [sql, re] of attempts) await assert.rejects(w.db.tx(juniper, async q => { for (const part of sql.split('; ')) await q.query(part); }), re, sql);
});

test('privileged database authorization ignores request-scoped shadow relations', async () => {
  const ctx = { firmId: firm('juniper'), personId: person('lee') };
  await w.db.tx(ctx, async q => {
    const [{ allowed }] = await q.query('select is_platform_admin() allowed');
    assert.equal(allowed, false);
    const [{ path }] = await q.query("select current_setting('search_path') path");
    assert.equal(path, 'pg_catalog, public, pg_temp');
    // Fictional local regression: relation names from pg_temp must not affect
    // the SECURITY DEFINER's authoritative platform permission check.
    await q.query('create temp table platform_staff(person_id uuid, revoked_at timestamptz) on commit drop');
    await q.query('insert into pg_temp.platform_staff(person_id) values($1)', [ctx.personId]);
    const [{ allowed: after }] = await q.query('select public.is_platform_admin() allowed');
    assert.equal(after, false, 'only the authoritative platform grant may authorize access');
  });
});

test('services refuse another firm\'s IDs even when called directly', async () => {
  const other = await cedarMatter();
  await assert.rejects(R.inSession(w.db, juniper, async q => {
    const a = (await R.loadActor(q, person('dana')))!;
    return W.beginClosing(q, a, other);
  }), (e: any) => [403, 404, 409].includes(e.status) || /not (found|available)|forbidden/i.test(e.message));
  // Restricted wall holds inside the firm too: the owner (not assigned) cannot read M-1007.
  const n = await R.inSession(w.db, juniper, async q => (await q.query(`select id from matters where id = $1`, [matter('m1007')])).length);
  assert.equal(n, 0);
});

test('no request value is spliced into SQL: every interpolation in a query string is a reviewed fixed fragment', () => {
  const REVIEWED = new Set([
    'name', 'sql',  // migrations: file names and file contents from the image
    "lock ? 'for update' : ''",
    // Agent publication locks: internal booleans select only these fixed SQL keywords;
    // tenant, matter, agent and lease values remain bound parameters.
    "lock ? ' for share' : ''", "lock ? ' for update' : ''",
    // Practice data and selected import-project readers also choose fixed lock
    // keywords only. Their matter/project identifiers remain $n parameters.
    "lock?' for share of p':''", "lock ? ' for no key update' : ''",
    "def.columns.map((c, i) => `${ds.cols[c].sql} as c${i}`).join(', ')", 'ds.from', "where.length ? ' where ' + where.join(' and ') : ''", 'ds.order', 'MAX_ROWS + 1',  // report builder: fixed dataset fragments, values bound as $n
    'col', 'live',  // waitlist analytics: literal column names and a fixed FROM clause
    "where.length ? 'where ' + where.join(' and ') : ''",  // matter list: fixed predicates, values bound as $n
    // Literal fragments from workspaces/read.ts only. Recipient, selection and matter IDs stay bound.
    'visibleNotification', 'noticeLabel', 'portalTimelineSignIns',
  ]);
  const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });
  const found = new Map<string, string>();
  for (const f of walk('src')) {
    const s = readFileSync(f, 'utf8');
    const re = /(?:query|exec)(?:<[^>(]*>)?\(\s*`/g; let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      let depth = 0, expr = '';
      for (let i = re.lastIndex; i < s.length; i++) {
        const c = s[i];
        if (depth === 0 && c === '`') break;
        if (depth === 0 && c === '$' && s[i + 1] === '{') { depth = 1; i++; expr = ''; continue; }
        if (depth > 0) { if (c === '{') depth++; if (c === '}' && --depth === 0) { found.set(expr.trim(), f); continue; } expr += c; }
      }
    }
  }
  const unreviewed = [...found].filter(([e]) => !REVIEWED.has(e));
  assert.deepEqual(unreviewed, [], 'new SQL interpolation: bind it as $n or review and add it here');
});

test('with a separate login role, attacker SQL in a request transaction cannot become the owner (PostgreSQL)', { skip: !PG && 'needs real PostgreSQL roles' }, async () => {
  const url = (await freshUrl())!;
  const owner = await openPg(url);
  await migrate(owner);
  await owner.close();
  const role = 'fido_rt_' + randomBytes(4).toString('hex');
  const adm = await openPg(url);
  const pw = randomBytes(18).toString('hex'); // per run; works with password and trust auth alike
  await adm.admin.query(`create role ${role} login password '${pw}' in role fido_app`);
  const app = new URL(url); app.username = role; app.password = pw;
  const db = await openPg(url, app.toString());
  try {
    const { seed } = await import('../src/seed/seed.ts');
    const { pgEncryptedStore } = await import('../src/storage/blob.ts');
    await seed(db, pgEncryptedStore(db));
    const ctx = { firmId: firm('juniper'), personId: person('dana') };
    // RESET ROLE returns to the login role, which still holds only fido_app's rights under RLS.
    const seen = await db.tx(ctx, async q => { await q.query('reset role'); return q.query(`select firm_id from matters where firm_id = $1`, [firm('cedar')]); });
    assert.equal(seen.length, 0, 'still tenant-bound after RESET ROLE');
    await assert.rejects(db.tx(ctx, async q => { await q.query('reset role'); return q.query(`select * from document_blobs`); }), /permission denied/);
    await assert.rejects(db.tx(ctx, async q => { await q.query('reset role'); return q.query(`alter table matters disable row level security`); }), /must be owner/);
    // The schema owner is whoever ran the migrations (fido_owner in CI); look it up rather than assume.
    const [{ tableowner }] = await adm.admin.query<{ tableowner: string }>(`select tableowner from pg_tables where schemaname = 'public' and tablename = 'matters'`);
    assert.match(tableowner, /^[a-z_][a-z0-9_]*$/);
    await assert.rejects(db.tx(ctx, q => q.query(`set role ${tableowner}`)), /permission denied/);
    // Readiness reports the split.
    const { readiness } = await import('../src/ops/health.ts');
    const r = await readiness(db);
    assert.equal(r.checks.app_role.ok, true);
    assert.match(r.checks.app_role.detail!, new RegExp(role));
  } finally { await db.close(); await adm.admin.query(`drop owned by ${role}`).catch(() => {}); await adm.admin.query(`drop role if exists ${role}`).catch(() => {}); await adm.close(); }
});
