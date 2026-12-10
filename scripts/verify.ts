// Integrity check (read-only), for after a restore or during an incident:
//   DATABASE_URL=… FIDO_STORAGE_KEY=… (FIDO_STORAGE=pg | FIDO_STORAGE_DIR=…) node scripts/verify.ts
// Exit 0 when every invariant holds; 1 otherwise. Prints counts and named failures, never content.
import { openDb } from '../src/db/client.ts';
import { localEncryptedStore, pgEncryptedStore, storageKind } from '../src/storage/blob.ts';
import { verifyIntegrity } from '../src/ops/health.ts';

const db = await openDb();
const blobs = storageKind() === 'pg' ? pgEncryptedStore(db) : process.env.FIDO_STORAGE_DIR ? localEncryptedStore(process.env.FIDO_STORAGE_DIR) : undefined;
const r = await verifyIntegrity(db, blobs);
console.log(JSON.stringify({ ...r, storage_checked: !!blobs }, null, 2));
await db.close();
process.exit(r.ok ? 0 : 1);
