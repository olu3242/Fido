// Applies pending migrations to DATABASE_URL under an advisory lock (safe to run concurrently).
import { openDb, migrate } from '../src/db/client.ts';
if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is required'); process.exit(1); }
const db = await openDb();
const applied = await migrate(db);
console.log(JSON.stringify({ msg: 'migrations applied', applied }));
await db.close();
