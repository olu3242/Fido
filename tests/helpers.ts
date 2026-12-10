import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openPg, openPglite, migrate, type Db, type Q } from '../src/db/client.ts';
import { localEncryptedStore, type BlobStore } from '../src/storage/blob.ts';
import { seed, ids } from '../src/seed/seed.ts';
import { seedId } from '../src/core/ids.ts';
import * as R from '../src/workspaces/read.ts';

export type World = { db: Db; blobs: BlobStore; storageDir: string };

/** Fresh embedded PostgreSQL (or, with FIDO_TEST_PG_ADMIN_URL, a fresh real PostgreSQL database). */
export async function freshDb(): Promise<Db> {
  const url = await freshUrl();
  return url ? openPg(url) : openPglite();
}
/** A fresh real PostgreSQL database URL (FIDO_TEST_PG_ADMIN_URL), or null on the embedded engine. */
export async function freshUrl(): Promise<string | null> {
  const admin = process.env.FIDO_TEST_PG_ADMIN_URL;
  if (!admin) return null;
  const { default: pg } = await import('pg');
  const name = 'fido_t_' + randomBytes(6).toString('hex');
  const c = new pg.Client({ connectionString: admin });
  await c.connect();
  await c.query(`create database ${name}`);
  await c.end();
  const url = new URL(admin);
  url.pathname = '/' + name;
  return url.toString();
}

/** Fresh database with RLS + the synthetic workspaces. */
export async function world(): Promise<World> {
  const db = await freshDb();
  await migrate(db);
  const storageDir = mkdtempSync(join(tmpdir(), 'fido-test-'));
  const blobs = localEncryptedStore(storageDir);
  await seed(db, blobs);
  return { db, blobs, storageDir };
}

export const firm = ids.firm;
export const person = ids.person;
export const matter = ids.matter;
export const doc = (matterKey: string, docKey: string) => seedId(`${matterKey}:doc:${docKey}`);
export const sess = (p: string, f = 'juniper'): R.Session => ({ firmId: ids.firm(f), personId: ids.person(p) });

/** Run read-model code as a seeded persona. */
export async function as<T>(w: World, p: string, fn: (q: Q, actor: R.Actor) => Promise<T>, f = 'juniper'): Promise<T> {
  return R.inSession(w.db, sess(p, f), async q => fn(q, (await R.loadActor(q, ids.person(p)))!));
}
export const visibleNumbers = (w: World, p: string, f = 'juniper') =>
  as(w, p, async q => (await R.matterSummaries(q, { includeClosed: true })).map(m => m.number), f);
