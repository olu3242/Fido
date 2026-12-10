import { createHash, randomUUID } from 'node:crypto';

export const newId = (): string => randomUUID();

/** Deterministic UUID (v5-shaped) for seed keys, so fixtures are stable across runs. */
export function seedId(key: string): string {
  const h = createHash('sha1').update('fido-seed:' + key).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** Canonical JSON (sorted keys) so hashes bind to content, not key order. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v as object).sort().map(k => JSON.stringify(k) + ':' + canonical((v as any)[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

export const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

export type EvidenceRef = { document_id: string; revision: number };

/** What an approval binds to: the exact action and the exact evidence revisions. */
export function actionHash(kind: string, matterId: string, payload: unknown): string {
  return sha256(canonical({ kind, matter_id: matterId, payload }));
}
export function evidenceHash(evidence: EvidenceRef[]): string {
  const sorted = [...evidence].sort((a, b) => a.document_id.localeCompare(b.document_id) || a.revision - b.revision);
  return sha256(canonical(sorted));
}
