// Private document storage: AES-256-GCM at rest, never web-served directly.
// Ciphertext is bound to its tenant and key path (AAD), so a blob copied to another
// firm's path will not decrypt. Downloads go through the authorized app route only.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile , rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { sha256 } from '../core/ids.ts';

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

export function localEncryptedStore(rootDir: string, key: Buffer = storageKeyFromEnv()): BlobStore {
  const root = resolve(rootDir);
  const pathFor = (firmId: string, storageKey: string) => {
    if (!/^[0-9a-f-]{36}$/.test(firmId) || !/^[a-z0-9][a-z0-9/_.-]*$/i.test(storageKey) || storageKey.includes('..')) {
      throw new Error('invalid storage key');
    }
    return join(root, firmId, storageKey + '.enc');
  };
  return {
    async put(firmId, storageKey, bytes) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      c.setAAD(Buffer.from(`${firmId}/${storageKey}`));
      const body = Buffer.concat([c.update(bytes), c.final()]);
      const p = pathFor(firmId, storageKey);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 });
      return { storageKey, sha256: sha256(bytes), size: bytes.length };
    },
    async get(firmId, storageKey) {
      const buf = await readFile(pathFor(firmId, storageKey));
      const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
      d.setAAD(Buffer.from(`${firmId}/${storageKey}`));
      d.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
    },
    async remove(firmId, storageKey) {
      await rm(pathFor(firmId, storageKey), { force: true });
    },
  };
}
