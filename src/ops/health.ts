// B10 operational readiness: liveness/readiness, request metrics, security events,
// production preflight and data-integrity verification (used after a restore).
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from '../db/client.ts';
import type { BlobStore } from '../storage/blob.ts';
import { sha256 } from '../core/ids.ts';

const MIGRATIONS = join(import.meta.dirname, '../../db/migrations');
export const expectedMigrations = () => readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort();

/** Provider modes as configured. "mock" is never confirmation; "live" adapters refuse until certified. */
export const integrations = () => ({
  identity: process.env.FIDO_OIDC_ISSUER ? 'oidc' : 'mock',
  email: process.env.FIDO_EMAIL_MODE ?? 'mock',
  payments: process.env.FIDO_PAYMENTS_MODE ?? 'mock',
  signing: process.env.FIDO_SIGNING_MODE ?? 'mock',
  ai: process.env.FIDO_AI_MODE ?? 'mock',
  storage: 'local-encrypted',
});

/** Ready = database answers, every migration file is applied, and (if a worker is expected) it beat recently. */
export async function readiness(db: Db, opts: { workerExpected?: boolean; maxBeatAgeS?: number } = {}) {
  const checks: Record<string, { ok: boolean; detail?: string }> = {};
  try { await db.admin.query('select 1'); checks.database = { ok: true }; }
  catch (e) { checks.database = { ok: false, detail: (e as Error).message.slice(0, 120) }; }
  if (checks.database.ok) {
    const applied = new Set((await db.admin.query<{ name: string }>('select name from schema_migrations')).map(r => r.name));
    const missing = expectedMigrations().filter(f => !applied.has(f));
    checks.migrations = { ok: !missing.length, detail: missing.length ? `pending: ${missing.join(', ')}` : `${applied.size} applied` };
    if (opts.workerExpected) {
      const [w] = await db.admin.query(`select extract(epoch from now() - max(beat_at))::int age from worker_heartbeats`);
      const age = w?.age == null ? null : Number(w.age);
      checks.worker = { ok: age != null && age <= (opts.maxBeatAgeS ?? 120), detail: age == null ? 'no heartbeat yet' : `last beat ${age}s ago` };
    }
    const [{ dead }] = await db.admin.query(`select count(*)::int dead from jobs where status = 'dead'`);
    checks.dead_letters = { ok: true, detail: `${dead} job(s) need review` };  // informational: does not fail readiness
  }
  return { ok: Object.values(checks).every(c => c.ok), checks, integrations: integrations() };
}

// ----- request metrics (process-local; Prometheus text format) -----
const BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
const m = { requests: new Map<string, number>(), hist: new Array(BUCKETS.length + 1).fill(0) as number[], sum: 0, count: 0, started: Date.now() };
export function observe(status: number, seconds: number) {
  const k = `${Math.floor(status / 100)}xx`;
  m.requests.set(k, (m.requests.get(k) ?? 0) + 1);
  const i = BUCKETS.findIndex(b => seconds <= b);
  m.hist[i < 0 ? BUCKETS.length : i]++;
  m.sum += seconds; m.count++;
}
export async function metricsText(db: Db) {
  const [g] = await db.admin.query(`select (select count(*) from outbox where dispatched_at is null)::int outbox, (select count(*) from jobs where status = 'queued')::int queued,
    (select count(*) from jobs where status = 'dead')::int dead, (select count(*) from security_events where at > now() - interval '1 hour')::int sec,
    (select coalesce(extract(epoch from now() - max(beat_at)), -1)::int from worker_heartbeats) beat`);
  const lines = ['# TYPE fido_http_requests_total counter', ...[...m.requests].map(([k, v]) => `fido_http_requests_total{class="${k}"} ${v}`),
    '# TYPE fido_http_request_seconds histogram'];
  let acc = 0;
  BUCKETS.forEach((b, i) => { acc += m.hist[i]; lines.push(`fido_http_request_seconds_bucket{le="${b}"} ${acc}`); });
  lines.push(`fido_http_request_seconds_bucket{le="+Inf"} ${m.count}`, `fido_http_request_seconds_sum ${m.sum.toFixed(4)}`, `fido_http_request_seconds_count ${m.count}`,
    `fido_outbox_pending ${g.outbox}`, `fido_jobs_queued ${g.queued}`, `fido_jobs_dead ${g.dead}`, `fido_security_events_last_hour ${g.sec}`,
    `fido_worker_heartbeat_age_seconds ${g.beat}`, `fido_process_uptime_seconds ${Math.round((Date.now() - m.started) / 1000)}`);
  return lines.join('\n') + '\n';
}

// ----- security events: status-derived, no bodies or credentials -----
export function securityKind(path: string, status: number): string | null {
  if (status === 429) return 'rate_limited';
  if (path.startsWith('/webhooks/') && status >= 400 && status < 500) return 'webhook_rejected';
  if (status === 403) return 'forbidden';
  if (status >= 500) return 'server_error';
  return null;
}
export async function recordSecurity(db: Db, kind: string, status: number, method: string, path: string, client: string) {
  await db.admin.query(`insert into security_events(kind, status, method, path, client_hash) values ($1, $2, $3, $4, $5)`,
    [kind, status, method.slice(0, 10), path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id').slice(0, 200), sha256('client:' + client).slice(0, 16)]);
}

// ----- production preflight: names problems, never prints values -----
export function preflight(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.FIDO_ENV !== 'production') return [];
  const p: string[] = [];
  const strong = (k: string, min = 32) => { if (!env[k] || env[k]!.length < min) p.push(`${k} must be set (at least ${min} characters)`); };
  const key32 = (k: string) => { if (!env[k] || Buffer.from(env[k]!, 'base64').length !== 32) p.push(`${k} must be a 32-byte key, base64`); };
  strong('FIDO_SESSION_SECRET'); key32('FIDO_STORAGE_KEY'); key32('FIDO_MFA_KEY'); strong('FIDO_PAYMENT_WEBHOOK_SECRET');
  if (!env.DATABASE_URL) p.push('DATABASE_URL must point to PostgreSQL (the embedded database is for development only)');
  if (!env.FIDO_PUBLIC_URL?.startsWith('https://')) p.push('FIDO_PUBLIC_URL must be an https:// URL');
  if (env.FIDO_SEED !== 'off') p.push('FIDO_SEED must be off: synthetic workspaces are never seeded in production');
  for (const k of ['FIDO_OIDC_ISSUER', 'FIDO_OIDC_CLIENT_ID', 'FIDO_OIDC_CLIENT_SECRET', 'FIDO_OIDC_REDIRECT_URI'])
    if (!env[k]) p.push(`${k} is required: demo sign-in is disabled in production, so an identity provider is needed`);
  if (!env.FIDO_STORAGE_DIR) p.push('FIDO_STORAGE_DIR must name persistent, encrypted, backed-up storage');
  if (env.FIDO_METRICS_TOKEN && env.FIDO_METRICS_TOKEN.length < 24) p.push('FIDO_METRICS_TOKEN must be at least 24 characters');
  return p;
}

/** Integrity after a restore (or any time): money invariants, audit, documents, schema. Read-only. */
export async function verifyIntegrity(db: Db, blobs?: BlobStore) {
  const q = (s: string) => db.admin.query(s);
  const failures: string[] = [];
  const [unbalanced] = await q(`select count(*)::int n from (select entry_id from trust_journal_lines group by entry_id having sum(amount_cents) <> 0) x`);
  if (unbalanced.n) failures.push(`${unbalanced.n} unbalanced trust journal entr(ies)`);
  const [neg] = await q(`select count(*)::int n from (select a.id from trust_ledger_accounts a join trust_journal_lines l on l.account_id = a.id where a.kind = 'client' group by a.id having -sum(l.amount_cents) < 0) x`);
  if (neg.n) failures.push(`${neg.n} client trust ledger(s) below zero`);
  const [ctl] = await q(`select count(*)::int n from (select a.bank_account_id from trust_ledger_accounts a join trust_journal_lines l on l.account_id = a.id
      group by a.bank_account_id having coalesce(sum(l.amount_cents) filter (where a.kind = 'bank'), 0) <> -coalesce(sum(l.amount_cents) filter (where a.kind = 'client'), 0)) x`);
  if (ctl.n) failures.push(`${ctl.n} trust account(s) where control ≠ sum of client ledgers`);
  const [orph] = await q(`select count(*)::int n from trust_journal_entries e where not exists (select 1 from trust_journal_lines l where l.entry_id = e.id)`);
  if (orph.n) failures.push(`${orph.n} trust entr(ies) without lines`);
  const applied = new Set((await q('select name from schema_migrations')).map(r => r.name));
  const missing = expectedMigrations().filter(f => !applied.has(f));
  if (missing.length) failures.push(`migrations not applied: ${missing.join(', ')}`);
  let docs = 0;
  if (blobs) for (const r of await q(`select firm_id, storage_key, sha256 from document_revisions`)) {
    docs++;
    try { const b = await blobs.get(r.firm_id, r.storage_key); if (sha256(b) !== r.sha256) failures.push(`document content digest mismatch: ${r.storage_key}`); }
    catch { failures.push(`document content missing or unreadable: ${r.storage_key}`); }
  }
  const counts: Record<string, number> = {};
  for (const t of ['firms', 'persons', 'matters', 'clients', 'documents', 'document_revisions', 'trust_journal_entries', 'trust_journal_lines', 'invoices', 'payments', 'audit_events'])
    counts[t] = Number((await q(`select count(*) n from ${t}`))[0].n);
  return { ok: !failures.length, failures, counts, documents_checked: docs };
}
