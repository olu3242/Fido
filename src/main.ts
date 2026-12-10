// Entry point: migrate, seed synthetic workspaces (demo only), serve landing + workspaces.
import { openDb, migrate } from './db/client.ts';
import { localEncryptedStore } from './storage/blob.ts';
import { seed } from './seed/seed.ts';
import { createApp } from './http/server.ts';
import { authMode } from './auth/session.ts';
import { evaluateAll, startWorker } from './agents/runtime.ts';
import { preflight } from './ops/health.ts';

const problems = preflight();
if (problems.length) {
  console.error(JSON.stringify({ level: 'fatal', msg: 'production preflight failed; not starting', problems }));
  process.exit(1);
}
authMode(); // refuses to start demo sign-in in production
const db = await openDb();
const applied = await migrate(db);
const blobs = localEncryptedStore(process.env.FIDO_STORAGE_DIR ?? 'var/storage');
const seeded = process.env.FIDO_SEED === 'off' ? { seeded: false } : await seed(db, blobs);
// Agents: evaluate every agent (release gate), then run the durable worker unless disabled.
const evals = await evaluateAll(db);
const stopWorker = process.env.FIDO_WORKER !== 'off' ? startWorker(db, blobs) : async () => {};
const port = Number(process.env.PORT ?? 3000);
const server = createApp(db, blobs);
server.listen(port, () => {
  console.log(JSON.stringify({ level: 'info', msg: 'fido listening', port, db: db.kind, migrations: applied, seeded: seeded.seeded, agent_evals: `${evals.filter(e => e.passed).length}/${evals.length}`, worker: process.env.FIDO_WORKER !== 'off',
    note: db.kind === 'pglite' && !process.env.FIDO_PGLITE_DIR ? 'in-memory database: data resets on restart' : undefined }));
});
// B14: graceful shutdown. Stop accepting connections, let in-flight requests and the worker tick finish,
// then close the pool. A hard cap keeps a stuck request from blocking a deploy forever.
let closing = false;
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => {
  if (closing) return; closing = true;
  console.log(JSON.stringify({ level: 'info', msg: 'draining', signal: sig }));
  setTimeout(() => process.exit(1), Number(process.env.FIDO_DRAIN_MS ?? 25_000)).unref();
  server.close(async () => { await stopWorker(); await db.close(); console.log(JSON.stringify({ level: 'info', msg: 'stopped' })); process.exit(0); });
  server.closeIdleConnections?.();
});
