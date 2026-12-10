// Private document storage: AES-256-GCM at rest, never web-served directly.
// Ciphertext is bound to its tenant and key path (AAD), so a blob copied to another
// firm's path will not decrypt. Downloads go through the authorized app route only.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile , rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { sha256 } from '../core/ids.ts';
import type { Db } from '../db/client.ts';

export interface BlobStore {
  put(firmId: string, key: string, bytes: Uint8Array): Promise<{ storageKey: string; sha256: string; size: number }>;
  get(firmId: string, storageKey: string): Promise<Buffer>;
  /** Deletes a stored object (retention purge). Missing objects are not an error. */
  remove(firmId: string, storageKey: string): Promise<void>;
}

const DEMO_KEY_NOTE = 'fido-demo-storage-key: synthetic data only';

export function storageKeyFromEnv(): Buffer {
  const raw = process.env.FIDO_STORAGE_KEY;
  if (raw) {
    const k = Buffer.from(raw, 'base64');
    if (k.length !== 32) throw new Error('FIDO_STORAGE_KEY must be 32 bytes, base64');
    return k;
  }
  if (process.env.FIDO_ENV === 'production') throw new Error('FIDO_STORAGE_KEY is required in production');
  return createHash('sha256').update(DEMO_KEY_NOTE).digest(); // demo only, labeled
}

const checkKey = (firmId: string, storageKey: string) => {
  if (!/^[0-9a-f-]{36}$/.test(firmId) || !/^[a-z0-9][a-z0-9/_.-]*$/i.test(storageKey) || storageKey.includes('..')) throw new Error('invalid storage key');
};
function seal(key: Buffer, firmId: string, storageKey: string, bytes: Uint8Array) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(`${firmId}/${storageKey}`));
  const body = Buffer.concat([c.update(bytes), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
function open(key: Buffer, firmId: string, storageKey: string, buf: Buffer) {
  const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  d.setAAD(Buffer.from(`${firmId}/${storageKey}`));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

export function localEncryptedStore(rootDir: string, key: Buffer = storageKeyFromEnv()): BlobStore {
  const root = resolve(rootDir);
  const pathFor = (firmId: string, storageKey: string) => { checkKey(firmId, storageKey); return join(root, firmId, storageKey + '.enc'); };
  return {
    async put(firmId, storageKey, bytes) {
      const p = pathFor(firmId, storageKey);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, seal(key, firmId, storageKey, bytes), { mode: 0o600 });
      return { storageKey, sha256: sha256(bytes), size: bytes.length };
    },
    async get(firmId, storageKey) { return open(key, firmId, storageKey, await readFile(pathFor(firmId, storageKey))); },
    async remove(firmId, storageKey) { await rm(pathFor(firmId, storageKey), { force: true }); },
  };
}

/** V03: durable private storage for serverless hosts (no persistent disk). Same AES-256-GCM sealing and
 *  tenant/path binding as the local store; ciphertext lives in `document_blobs`, which the app role
 *  (fido_app) cannot read: only this service connection does, after the app route has authorized the
 *  download. The key never enters the database, so a database copy alone does not reveal documents. */
export function pgEncryptedStore(db: Pick<Db, 'admin'>, key: Buffer = storageKeyFromEnv()): BlobStore {
  return {
    async put(firmId, storageKey, bytes) {
      checkKey(firmId, storageKey);
      const digest = sha256(bytes);
      await db.admin.query(`insert into document_blobs(firm_id, storage_key, ciphertext, sha256, size) values ($1, $2, $3, $4, $5)
        on conflict (firm_id, storage_key) do update set ciphertext = excluded.ciphertext, sha256 = excluded.sha256, size = excluded.size, created_at = now()`,
        [firmId, storageKey, seal(key, firmId, storageKey, bytes), digest, bytes.length]);
      return { storageKey, sha256: digest, size: bytes.length };
    },
    async get(firmId, storageKey) {
      checkKey(firmId, storageKey);
      const [r] = await db.admin.query(`select ciphertext from document_blobs where firm_id = $1 and storage_key = $2`, [firmId, storageKey]);
      if (!r) throw Object.assign(new Error('document content not found'), { code: 'ENOENT' });
      return open(key, firmId, storageKey, Buffer.from(r.ciphertext));
    },
    async remove(firmId, storageKey) {
      checkKey(firmId, storageKey);
      await db.admin.query(`delete from document_blobs where firm_id = $1 and storage_key = $2`, [firmId, storageKey]);
    },
  };
}

/** FIDO_STORAGE=pg (default on Vercel) or local (FIDO_STORAGE_DIR, default var/storage). */
export const storageKind = (env: NodeJS.ProcessEnv = process.env) => (env.FIDO_STORAGE ?? (env.VERCEL ? 'pg' : 'local')) as 'pg' | 'local';
export function openBlobStore(db: Pick<Db, 'admin'>, env: NodeJS.ProcessEnv = process.env): BlobStore {
  return storageKind(env) === 'pg' ? pgEncryptedStore(db) : localEncryptedStore(env.FIDO_STORAGE_DIR ?? 'var/storage');
}
