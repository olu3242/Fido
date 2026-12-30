// One DB interface over real PostgreSQL (pg) and embedded PostgreSQL (PGlite, tests/demo).
// App code only gets a Q inside tx(): every such transaction runs as role fido_app with
// tenant context set, so RLS is always in force. `admin` bypasses RLS and is reserved for
// migrations, seeding and the demo sign-in directory.
import { pinnedPgConfig, supabaseTargetProblems } from './supabase_target.ts';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export type Row = Record<string, any>;
export interface Q { query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]> }
export interface Ctx { firmId: string | null; personId?: string | null; system?: boolean; worker?: boolean; /** client portal account (B05); never combined with personId */ portal?: string | null }
export interface Db {
  kind: 'pg' | 'pglite';
  admin: Q;
  /** Multi-statement SQL on the privileged connection (migrations only). */
  exec(sql: string): Promise<void>;
  tx<T>(ctx: Ctx, fn: (q: Q) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

async function setContext(q: Q, ctx: Ctx) {
  // Explicitly place the temporary schema last for relation/type resolution.
  // Pool reuse and per-request SQL should not depend on the session's default path.
  await q.query('set local search_path to pg_catalog, public, pg_temp');
  await q.query(
    `select set_config('app.firm_id', $1, true), set_config('app.person_id', $2, true),
            set_config('app.system', $3, true), set_config('app.worker', $4, true), set_config('app.portal_account', $5, true)`,
    [ctx.firmId ?? '', ctx.personId ?? '', ctx.system ? 'on' : '', ctx.worker ? 'on' : '', ctx.portal ?? ''],
  );
  await q.query('set local role fido_app');
}

export async function openPglite(dataDir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite(dataDir);
  await pg.waitReady;
  const wrap = (t: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }): Q => ({
    query: async <T extends Row>(s: string, p?: unknown[]) => (await t.query(s, p)).rows as T[],
  });
  return {
    kind: 'pglite',
    admin: wrap(pg),
    exec: async sql => { await pg.exec(sql); },
    tx: (ctx, fn) => pg.transaction(async t => { const q = wrap(t); await setContext(q, ctx); return fn(q); }),
    close: () => pg.close(),
  };
}

/** `appUrl` (DATABASE_APP_URL): a login role that is only a member of fido_app. Request transactions then
 *  run on that connection, so even arbitrary SQL there (RESET ROLE included) cannot become the owner. */
export async function openPg(url: string, appUrl?: string): Promise<Db> {
  const { default: pgmod } = await import('pg');
  // V02: serverless instances keep few, short-lived connections; point DATABASE_URL at the provider's
  // transaction pooler. Tenant context uses set_config(..., true) inside each transaction, so it never
  // leaks between pooled sessions, and no named prepared statements are used.
  const serverless = !!process.env.VERCEL;
  const ref = process.env.FIDO_SUPABASE_DB_REF;
  const pgConfig = (value: string) => ref ? pinnedPgConfig(value, ref) : { connectionString: value };
  const pool = new pgmod.Pool({ ...pgConfig(url), max: Number(process.env.PG_POOL_MAX ?? (serverless ? 3 : 10)),
    idleTimeoutMillis: serverless ? 10_000 : 30_000, connectionTimeoutMillis: 10_000 });
  const appPool = appUrl ? new pgmod.Pool({ ...pgConfig(appUrl), max: Number(process.env.PG_POOL_MAX ?? (serverless ? 3 : 10)),
    idleTimeoutMillis: serverless ? 10_000 : 30_000, connectionTimeoutMillis: 10_000 }) : pool;
  const wrap = (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }): Q => ({
    query: async <T extends Row>(s: string, p?: unknown[]) => (await c.query(s, p as any[])).rows as T[],
  });
  return {
    kind: 'pg',
    admin: wrap(pool),
    // One connection per script so a failed multi-statement transaction is rolled back on the same
    // connection (never returned to the pool in an aborted state).
    exec: async sql => { const c = await pool.connect(); try { await c.query(sql); } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); } },
    async tx(ctx, fn) {
      const c = await appPool.connect();
      try {
        await c.query('begin');
        const q = wrap(c);
        await setContext(q, ctx);
        const out = await fn(q);
        await c.query('commit');
        return out;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally { c.release(); }
    },
    close: async () => { await pool.end(); if (appPool !== pool) await appPool.end(); },
  };
}

/** DATABASE_URL → PostgreSQL; otherwise embedded PGlite (in-memory, or FIDO_PGLITE_DIR). */
export function openDb(): Promise<Db> {
  const problems = supabaseTargetProblems(process.env);
  if (problems.length) throw new Error(problems.join('; '));
  const url = process.env.DATABASE_URL;
  return url ? openPg(url, process.env.DATABASE_APP_URL || undefined) : openPglite(process.env.FIDO_PGLITE_DIR || undefined);
}

// Within one process, migrations run one at a time (the embedded engine has a single connection);
// across processes and instances the advisory lock below does the same.
const migrating = new WeakMap<Db, Promise<unknown>>();
export function migrate(db: Db, dir = join(import.meta.dirname, '../../db/migrations')): Promise<string[]> {
  const run = (migrating.get(db) ?? Promise.resolve()).catch(() => {}).then(() => migrateNow(db, dir));
  migrating.set(db, run);
  return run;
}
async function migrateNow(db: Db, dir: string): Promise<string[]> {
  await db.admin.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.admin.query<{ name: string }>('select name from schema_migrations')).map(r => r.name));
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = readFileSync(join(dir, f), 'utf8');
    const name = f.replace(/'/g, "''");
    // V02: concurrent cold starts or deploys may migrate at once. A transaction-scoped advisory lock
    // (safe behind a transaction pooler) serializes them; a migration applied meanwhile is skipped.
    try {
      await db.exec(`begin;\nselect pg_advisory_xact_lock(7420020);\ndo $fido$ begin if exists (select 1 from schema_migrations where name = '${name}') then raise exception 'fido:already-applied'; end if; end $fido$;\n${sql}\n;insert into schema_migrations(name) values ('${name}');\ncommit;`);
    } catch (e) {
      await db.exec('rollback').catch(() => {});
      if (/fido:already-applied/.test((e as Error).message)) continue;
      throw new Error(`migration ${f} failed: ${(e as Error).message}`);
    }
    applied.push(f);
  }
  return applied;
}
