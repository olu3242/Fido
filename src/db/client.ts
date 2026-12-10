// One DB interface over real PostgreSQL (pg) and embedded PostgreSQL (PGlite, tests/demo).
// App code only gets a Q inside tx(): every such transaction runs as role fido_app with
// tenant context set, so RLS is always in force. `admin` bypasses RLS and is reserved for
// migrations, seeding and the demo sign-in directory.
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

export async function openPg(url: string): Promise<Db> {
  const { default: pgmod } = await import('pg');
  const pool = new pgmod.Pool({ connectionString: url, max: Number(process.env.PG_POOL_MAX ?? 10) });
  const wrap = (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }): Q => ({
    query: async <T extends Row>(s: string, p?: unknown[]) => (await c.query(s, p as any[])).rows as T[],
  });
  return {
    kind: 'pg',
    admin: wrap(pool),
    exec: async sql => { await pool.query(sql); },
    async tx(ctx, fn) {
      const c = await pool.connect();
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
    close: () => pool.end(),
  };
}

/** DATABASE_URL → PostgreSQL; otherwise embedded PGlite (in-memory, or FIDO_PGLITE_DIR). */
export function openDb(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  return url ? openPg(url) : openPglite(process.env.FIDO_PGLITE_DIR || undefined);
}

export async function migrate(db: Db, dir = join(import.meta.dirname, '../../db/migrations')): Promise<string[]> {
  await db.admin.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.admin.query<{ name: string }>('select name from schema_migrations')).map(r => r.name));
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = readFileSync(join(dir, f), 'utf8');
    try {
      await db.exec(`begin;\n${sql}\n;insert into schema_migrations(name) values ('${f.replace(/'/g, "''")}');\ncommit;`);
    } catch (e) {
      await db.exec('rollback').catch(() => {});
      throw new Error(`migration ${f} failed: ${(e as Error).message}`);
    }
    applied.push(f);
  }
  return applied;
}
