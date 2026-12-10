// V01: Vercel function entry. One initialization per instance (cold start): guard the deployment's
// environment, open the pool, apply pending migrations under an advisory lock (or refuse when
// FIDO_MIGRATE=build and the schema is behind), seed synthetic demo data where allowed, and evaluate
// agents. Requests then use the same handler as the Node server. Nothing is kept on local disk.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { openDb, migrate, type Db } from './db/client.ts';
import { openBlobStore, type BlobStore } from './storage/blob.ts';
import { seed } from './seed/seed.ts';
import { handler } from './http/server.ts';
import { authMode } from './auth/session.ts';
import { evaluateAll } from './agents/runtime.ts';
import { deploymentGuard, preflight, expectedMigrations } from './ops/health.ts';

type H = (req: IncomingMessage, res: ServerResponse) => Promise<void>;
let ready: Promise<H> | null = null;

async function init(): Promise<H> {
  const problems = [...deploymentGuard(), ...preflight()];
  if (problems.length) {
    console.error(JSON.stringify({ level: 'fatal', msg: 'deployment guard failed; not serving', problems }));
    return async (_req, res) => { res.writeHead(503, { 'content-type': 'text/plain' }); res.end('Service unavailable: deployment configuration refused. See logs.'); };
  }
  authMode();
  const db: Db = await openDb();
  let applied: string[] = [];
  if (process.env.FIDO_MIGRATE === 'build') {
    const have = new Set((await db.admin.query<{ name: string }>('select name from schema_migrations').catch(() => [])).map(r => r.name));
    const missing = expectedMigrations().filter(f => !have.has(f));
    if (missing.length) console.error(JSON.stringify({ level: 'error', msg: 'schema behind this build; /readyz reports it', missing }));
  } else applied = await migrate(db);
  const blobs: BlobStore = openBlobStore(db);
  const seeded = process.env.FIDO_SEED === 'off' ? { seeded: false } : await seed(db, blobs);
  const evals = await evaluateAll(db);
  console.log(JSON.stringify({ level: 'info', msg: 'fido function ready', db: db.kind, vercel_env: process.env.VERCEL_ENV, migrations: applied.length, seeded: seeded.seeded,
    agent_evals: `${evals.filter(e => e.passed).length}/${evals.length}`, note: db.kind === 'pglite' ? 'ephemeral embedded database: per instance, resets on cold start' : undefined }));
  return handler(db, blobs, { kickAfterWrite: process.env.FIDO_KICK !== 'off' });
}

export default async function vercelHandler(req: IncomingMessage, res: ServerResponse) {
  ready ??= init().catch(e => { ready = null; throw e; });
  const h = await ready;
  return h(req, res);
}
