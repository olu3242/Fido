// B14: the durable worker as its own process (any long-running host; on Vercel, /cron/tick and
// after-write drains replace it — see src/vercel.ts). The web process is the only
// migrator and seeder; the worker waits until every migration in this image is applied, then runs jobs,
// agents, escalations and alert rules. SIGTERM stops scheduling and lets the in-flight tick finish.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from './db/client.ts';
import { openBlobStore } from './storage/blob.ts';
import { startWorker } from './agents/runtime.ts';
import { preflight } from './ops/health.ts';

const problems = preflight();
if (problems.length) {
  console.error(JSON.stringify({ level: 'fatal', msg: 'production preflight failed; worker not starting', problems }));
  process.exit(1);
}
const db = await openDb();
const expected = readdirSync(join(import.meta.dirname, '../db/migrations')).filter(f => f.endsWith('.sql'));
const deadline = Date.now() + Number(process.env.FIDO_WORKER_SCHEMA_WAIT_MS ?? 300_000);
for (;;) {
  const rows = await db.admin.query<{ name: string }>(`select name from schema_migrations`).catch(() => [] as { name: string }[]);
  const have = new Set(rows.map(r => r.name));
  const missing = expected.filter(f => !have.has(f));
  if (!missing.length) break;
  if (Date.now() > deadline) {
    console.error(JSON.stringify({ level: 'fatal', msg: 'schema not current; the web service migrates first', missing }));
    await db.close(); process.exit(1);
  }
  await new Promise(r => setTimeout(r, 2000));
}
const stop = startWorker(db, openBlobStore(db));
console.log(JSON.stringify({ level: 'info', msg: 'fido worker running', db: db.kind, migrations: expected.length }));
// Keep the event loop alive: startWorker's timer is unref'd so the web process can exit cleanly.
const keepAlive = setInterval(() => {}, 1 << 30);
let closing = false;
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, async () => {
  if (closing) return; closing = true;
  console.log(JSON.stringify({ level: 'info', msg: 'worker draining', signal: sig }));
  await stop(); clearInterval(keepAlive); await db.close();
  console.log(JSON.stringify({ level: 'info', msg: 'worker stopped' }));
  process.exit(0);
});
