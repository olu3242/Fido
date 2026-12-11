// V01: Vercel function entry. One initialization per instance (cold start): guard the deployment's
// environment, open the pool, apply pending migrations under an advisory lock (or refuse when
// FIDO_MIGRATE=build and the schema is behind), seed synthetic demo data where allowed, and evaluate
// agents. Requests then use the same handler as the Node server. Nothing is kept on local disk.
// If any step fails the instance stays live but unready: /healthz 200 (alive, ready:false, codes),
// /readyz 503, every other function route 503 with the code (see ops/startup.ts). No false success.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { openDb, migrate, type Db } from './db/client.ts';
import { openBlobStore, type BlobStore } from './storage/blob.ts';
import { seed } from './seed/seed.ts';
import { handler } from './http/server.ts';
import { authMode } from './auth/session.ts';
import { evaluateAll } from './agents/runtime.ts';
import { deploymentGuard, preflight, expectedMigrations } from './ops/health.ts';
import { classifyProblems, sanitizeError, step, StartupError, unreadyHandler, type StartupCode, type Unready } from './ops/startup.ts';

type H = (req: IncomingMessage, res: ServerResponse) => Promise<void>;
let ready: Promise<H> | null = null;
let unready: Unready | null = null;
const RETRY_MS = 30_000;

function refuse(codes: StartupCode[], retryable: boolean, detail: object): H {
  unready = { codes, retryable, at: Date.now() };
  console.error(JSON.stringify({ level: 'fatal', msg: 'fido function not ready; failing closed', codes, retryable, vercel_env: process.env.VERCEL_ENV, ...detail }));
  return unreadyHandler(unready);
}

async function init(): Promise<H> {
  unready = null;
  // Static, per-deployment configuration: a refusal here is not retried (env vars cannot change in a deployment).
  const problems = [...deploymentGuard(), ...preflight()];
  if (problems.length) return refuse(classifyProblems(problems), false, { problems });
  let db: Db | null = null;
  try {
    authMode();
    db = await step('FIDO_E_DB', async () => { const d = await openDb(); await d.admin.query('select 1'); return d; });
    const conn = db;
    let applied: string[] = [];
    if (process.env.FIDO_MIGRATE === 'build') {
      const have = new Set((await step('FIDO_E_MIGRATION', () => conn.admin.query<{ name: string }>('select name from schema_migrations'))).map(r => r.name));
      const missing = expectedMigrations().filter(f => !have.has(f));
      if (missing.length) throw new StartupError('FIDO_E_MIGRATION', new Error(`schema behind this build: ${missing.length} migration(s) missing: ${missing.join(', ')}`));
    } else applied = await step('FIDO_E_MIGRATION', () => migrate(conn));
    const blobs: BlobStore = await step('FIDO_E_STORAGE', () => openBlobStore(conn));
    const seeded = process.env.FIDO_SEED === 'off' ? { seeded: false } : await step('FIDO_E_INIT', () => seed(conn, blobs));
    const evals = await step('FIDO_E_INIT', () => evaluateAll(conn));
    console.log(JSON.stringify({ level: 'info', msg: 'fido function ready', db: conn.kind, vercel_env: process.env.VERCEL_ENV, migrations: applied.length, seeded: seeded.seeded,
      agent_evals: `${evals.filter(e => e.passed).length}/${evals.length}`, note: conn.kind === 'pglite' ? 'ephemeral embedded database: per instance, resets on cold start' : undefined }));
    return handler(conn, blobs, { kickAfterWrite: process.env.FIDO_KICK !== 'off' });
  } catch (e) {
    await db?.close().catch(() => undefined);
    const code: StartupCode = e instanceof StartupError ? e.code : 'FIDO_E_CONFIG';
    return refuse([code], true, { error: sanitizeError(e instanceof StartupError ? e.cause : e) });
  }
}

export default async function vercelHandler(req: IncomingMessage, res: ServerResponse) {
  // A retryable failure (database, migration, storage, init) is retried at most every 30 s per instance.
  if (unready?.retryable && Date.now() - unready.at > RETRY_MS) ready = null;
  ready ??= init();
  const h = await ready;
  return h(req, res);
}
