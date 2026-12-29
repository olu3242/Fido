import { supabaseTargetProblems } from '../db/supabase_target.ts';
// B10 operational readiness: liveness/readiness, request metrics, security events,
// production preflight and data-integrity verification (used after a restore).
import { readdirSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { join } from 'node:path';
import type { Db } from '../db/client.ts';
import { storageKind, type BlobStore } from '../storage/blob.ts';
import { sha256 } from '../core/ids.ts';
import { runtimeSchedulerContract } from './scheduler.ts';
import { requireEmailSender } from '../platform/email_config.ts';

const MIGRATIONS = join(import.meta.dirname, '../../db/migrations');
export const expectedMigrations = () => readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort();

/** Provider modes as configured. "mock" is never confirmation; "live" adapters refuse until certified. */
export const integrations = () => ({
  identity: process.env.FIDO_SUPABASE_URL?.trim() && process.env.FIDO_SUPABASE_PUBLISHABLE_KEY?.trim() ? 'supabase' :
    process.env.FIDO_OIDC_ISSUER || process.env.FIDO_OIDC_PRESET === 'auth0' ? 'oidc' : 'mock',
  saas_billing: process.env.FIDO_SAAS_BILLING_MODE ?? 'mock',
  email: process.env.FIDO_EMAIL_MODE ?? 'mock',
  payments: process.env.FIDO_PAYMENTS_MODE ?? 'mock',
  signing: process.env.FIDO_SIGNING_MODE ?? 'mock',
  ai: process.env.FIDO_AI_MODE ?? 'mock',
  bank_feed: process.env.FIDO_BANK_FEED_MODE ?? 'mock',
  storage: storageKind() === 'pg' ? 'postgres-encrypted' : 'local-encrypted',
  runtime: process.env.VERCEL ? `vercel-${process.env.VERCEL_ENV ?? 'unknown'}` : 'node-server',
});

export type ReadinessCheck = { ok: boolean; detail?: string; evidence_scope?: 'shared_database'; schedule_state?: 'not_checked' };

/** A resident worker beats continuously. Serverless readiness measures cron availability for
 * the shared database queue. It does not inspect the calling deployment's native schedule. */
export async function workerSignal(db: Db, env: NodeJS.ProcessEnv = process.env, maxBeatAgeS = 120): Promise<ReadinessCheck & { detail: string }> {
  if (!env.VERCEL) {
    const [w] = await db.admin.query(`select extract(epoch from now() - max(beat_at))::int age from worker_heartbeats`);
    const age = w?.age == null ? null : Number(w.age);
    return { ok: age != null && age >= 0 && age <= maxBeatAgeS, detail: age == null ? 'no heartbeat yet' : `last beat ${age}s ago` };
  }
  const shared = (ok: boolean, detail: string) => ({ ok, detail, evidence_scope: 'shared_database' as const, schedule_state: 'not_checked' as const });
  let contract;
  try { contract = runtimeSchedulerContract(env); }
  catch (e) { return shared(false, `cron invocation freshness: ${(e as Error).message}`); }
  if (!env.CRON_SECRET) return shared(false, 'cron invocation freshness: CRON_SECRET is not configured');
  const [run] = await db.admin.query(`select r.ok, r.finished_at is not null finished,
      extract(epoch from now() - r.started_at) running_age,
      (select ok from worker_runs where trigger = 'cron' and finished_at is not null order by finished_at desc, id desc limit 1) completed_ok,
      (select extract(epoch from now() - max(finished_at)) from worker_runs where trigger = 'cron' and ok and finished_at is not null) success_age
    from worker_runs r where r.trigger = 'cron' order by r.started_at desc, r.id desc limit 1`);
  const age = run?.success_age == null ? null : Number(run.success_age);
  if (run?.completed_ok === false) return shared(false, 'cron invocation freshness: latest completed cron invocation failed');
  if (!run || age == null) return shared(false, 'cron invocation freshness: no completed successful cron invocation');
  if (run.completed_ok !== true) return shared(false, 'cron invocation freshness: latest completed cron invocation was not successful');
  const maxDuration = Number(env.FIDO_MAX_DURATION_S || 60);
  if (!Number.isFinite(maxDuration) || maxDuration <= 0) return shared(false, 'cron invocation freshness: FIDO_MAX_DURATION_S must be positive');
  if (!run.finished && Number(run.running_age) > maxDuration + 60) return shared(false, 'cron invocation freshness: latest cron invocation did not finish within its duration and grace');
  return shared(age >= 0 && age <= contract.maxAgeS, `cron invocation freshness: last success ${Math.round(age)}s ago; window ${contract.maxAgeS}s; schedule ${contract.schedule}${run.finished ? '' : '; latest invocation in progress'}`);
}

/** Ready = database, migrations, request role, and (if expected) runtime-appropriate worker evidence. */
export async function readiness(db: Db, opts: { workerExpected?: boolean; maxBeatAgeS?: number; env?: NodeJS.ProcessEnv } = {}) {
  const checks: Record<string, ReadinessCheck> = {};
  try { await db.admin.query('select 1'); checks.database = { ok: true }; }
  catch (e) { checks.database = { ok: false, detail: (e as Error).message.slice(0, 120) }; }
  if (checks.database.ok) {
    const applied = new Set((await db.admin.query<{ name: string }>('select name from schema_migrations')).map(r => r.name));
    const missing = expectedMigrations().filter(f => !applied.has(f));
    checks.migrations = { ok: !missing.length, detail: missing.length ? `pending: ${missing.join(', ')}` : `${applied.size} applied` };
    if (opts.workerExpected) {
      checks.worker = await workerSignal(db, opts.env ?? process.env, opts.maxBeatAgeS);
    }
    try {  // the role request transactions log in as: never superuser, never BYPASSRLS, never the owner
      const [r] = await db.tx({ firmId: null }, q => q.query(`select session_user u, r.rolsuper su, r.rolbypassrls br, pg_has_role(session_user, (select tableowner from pg_tables where tablename = 'matters'), 'MEMBER') owner_member
        from pg_roles r where r.rolname = session_user`));
      const split = !!r && !r.su && !r.br && !r.owner_member;
      checks.app_role = { ok: split || db.kind === 'pglite' || process.env.FIDO_ENV !== 'production', detail: split ? `request role ${r.u}: member of fido_app only` : 'request transactions share the owner login (set DATABASE_APP_URL)' };
    } catch (e) { checks.app_role = { ok: false, detail: (e as Error).message.slice(0, 120) }; }
    const [{ dead }] = await db.admin.query(`select count(*)::int dead from jobs where status = 'dead'`);
    checks.dead_letters = { ok: true, detail: `${dead} job(s) need review` };  // informational: does not fail readiness
  }
  return { ok: Object.values(checks).every(c => c.ok), checks, integrations: integrations() };
}

// ----- request metrics: process-local counters plus a shared per-minute table (V01: many function
// instances). Pending deltas are flushed at most every FLUSH_MS; a frozen instance loses at most that much.
const BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
const m = { requests: new Map<string, number>(), hist: new Array(BUCKETS.length + 1).fill(0) as number[], sum: 0, count: 0, started: Date.now() };
type Pending = { count: number; sum: number; buckets: number[] };
let pending = new Map<string, Pending>(), lastFlush = Date.now();
const FLUSH_MS = 5000;
export function observe(status: number, seconds: number) {
  const k = `${Math.floor(status / 100)}xx`;
  m.requests.set(k, (m.requests.get(k) ?? 0) + 1);
  const i = BUCKETS.findIndex(b => seconds <= b);
  const bi = i < 0 ? BUCKETS.length : i;
  m.hist[bi]++;
  m.sum += seconds; m.count++;
  const p = pending.get(k) ?? { count: 0, sum: 0, buckets: new Array(BUCKETS.length + 1).fill(0) };
  p.count++; p.sum += seconds; p.buckets[bi]++; pending.set(k, p);
}
/** Writes pending deltas into http_metrics (additive upsert, safe from many instances). */
export async function flushMetrics(db: Db, force = false) {
  if (!pending.size || (!force && Date.now() - lastFlush < FLUSH_MS)) return 0;
  const batch = pending; pending = new Map(); lastFlush = Date.now();
  const minute = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();
  for (const [k, p] of batch) await db.admin.query(`insert into http_metrics(minute, class, count, sum_seconds, buckets) values ($1, $2, $3, $4, $5)
      on conflict (minute, class) do update set count = http_metrics.count + excluded.count, sum_seconds = http_metrics.sum_seconds + excluded.sum_seconds,
      buckets = (select array_agg(a + b order by n) from unnest(http_metrics.buckets, excluded.buckets) with ordinality t(a, b, n))`, [minute, k, p.count, p.sum, p.buckets]);
  return batch.size;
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
  // Shared across instances (last hour, flushed every few seconds).
  const shared = await db.admin.query(`select class, sum(count)::bigint n, sum(sum_seconds) s from http_metrics where minute > now() - interval '1 hour' group by class order by class`);
  lines.push('# TYPE fido_http_requests_last_hour gauge', ...shared.map(r => `fido_http_requests_last_hour{class="${r.class}"} ${r.n}`));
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
  if (!env.DATABASE_APP_URL) p.push('DATABASE_APP_URL must name a login role that is a member of fido_app only (request transactions must not run on the owner connection)');
  if (!env.FIDO_PUBLIC_URL?.startsWith('https://')) p.push('FIDO_PUBLIC_URL must be an https:// URL');
  if (env.FIDO_SEED !== 'off') p.push('FIDO_SEED must be off: synthetic workspaces are never seeded in production');
  for (const k of ['FIDO_OIDC_ISSUER', 'FIDO_OIDC_CLIENT_ID', 'FIDO_OIDC_CLIENT_SECRET', 'FIDO_OIDC_REDIRECT_URI'])
    if (!env[k] && !(k === 'FIDO_OIDC_ISSUER' && env.FIDO_OIDC_PRESET === 'auth0' && env.AUTH0_DOMAIN)) p.push(`${k} is required: demo sign-in is disabled in production, so an identity provider is needed`);
  // Live providers: each needs explicit approval and its credentials; client payments have no live adapter.
  const approved = (env.FIDO_LIVE_PROVIDERS ?? '').split(',').map(s => s.trim());
  const need: [string, string, string[]][] = [['FIDO_EMAIL_MODE', 'resend', ['RESEND_API_KEY', 'FIDO_EMAIL_FROM', 'RESEND_WEBHOOK_SECRETS']], ['FIDO_AI_MODE', 'anthropic', ['ANTHROPIC_API_KEY']],
    ['FIDO_SAAS_BILLING_MODE', 'stripe', ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRETS']], ['FIDO_SIGNING_MODE', 'docusign', ['DOCUSIGN_BASE_URI', 'DOCUSIGN_ACCOUNT_ID', 'DOCUSIGN_CONNECT_SECRETS']]];
  for (const [mode, name, vars] of need) if (env[mode] === 'live') {
    if (!approved.includes(name)) p.push(`${mode}=live needs "${name}" in FIDO_LIVE_PROVIDERS (recorded approval)`);
    for (const v of vars) if (!env[v]) p.push(`${v} is required when ${mode}=live`);
  }
  if (env.FIDO_EMAIL_MODE === 'live') {
    try { requireEmailSender(env); } catch (e) { p.push((e as Error).message); }
  }
  if (env.FIDO_SIGNING_MODE === 'live' && !env.DOCUSIGN_ACCESS_TOKEN) for (const v of ['DOCUSIGN_INTEGRATION_KEY', 'DOCUSIGN_USER_ID', 'DOCUSIGN_PRIVATE_KEY']) if (!env[v]) p.push(`${v} is required for the DocuSign JWT grant`);
  if (env.FIDO_PAYMENTS_MODE && env.FIDO_PAYMENTS_MODE !== 'mock') p.push('FIDO_PAYMENTS_MODE must stay mock: live client payments are disabled until a provider is certified');
  if (env.FIDO_BANK_FEED_MODE && env.FIDO_BANK_FEED_MODE !== 'mock') p.push('FIDO_BANK_FEED_MODE must stay mock: no bank-feed provider is selected or certified');
  if (storageKind(env) === 'local' && !env.FIDO_STORAGE_DIR) p.push('FIDO_STORAGE_DIR must name persistent, encrypted, backed-up storage (or set FIDO_STORAGE=pg)');
  if (env.VERCEL && storageKind(env) !== 'pg') p.push('FIDO_STORAGE must be pg on Vercel (no persistent disk)');
  if (env.VERCEL && !env.CRON_SECRET) p.push('CRON_SECRET is required on Vercel (authenticates the worker cron)');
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

// ---------- B12 (G39): alert rules and routing ----------
// Rules read aggregate operational signals only. An alert opens once per kind and resolves when the
// signal clears. Routing: FIDO_ALERT_WEBHOOK_URL (HMAC-signed JSON); without it, the alert is recorded
// as not delivered ('not_configured') and shown on the platform operations page. Never a confirmation.
export type AlertPost = (url: string, body: string, signature: string) => Promise<number>;
export async function postAlertWebhook(value: string, body: string, signature: string, fetchImpl: typeof fetch = fetch): Promise<number> {
  if (value.length > 2048 || Buffer.byteLength(body) > 1024 || /[\u0000-\u0020\u007f\\]/.test(value)) throw new Error('Invalid alert webhook configuration.');
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Invalid alert webhook configuration.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || !url.hostname.includes('.') || isIP(url.hostname) || url.hostname.endsWith('.') ||
      /(?:^|\.)(?:localhost|local|internal)$/.test(url.hostname) || !/^[a-f0-9]{64}$/.test(signature))
    throw new Error('Invalid alert webhook configuration.');
  return (await fetchImpl(url.toString(), { method: 'POST', body, redirect: 'error',
    headers: { 'content-type': 'application/json', 'fido-signature': signature }, signal: AbortSignal.timeout(5000) })).status;
}
const defaultPost: AlertPost = postAlertWebhook;
export async function evaluateAlerts(db: Db, o: { workerExpected?: boolean; post?: AlertPost; env?: NodeJS.ProcessEnv } = {}) {
  const env = o.env ?? process.env;
  const worker = o.workerExpected ? await workerSignal(db, env) : null;
  const [x] = await db.admin.query(`select
      (select extract(epoch from now() - max(beat_at))::int from worker_heartbeats) beat_age,
      (select count(*)::int from jobs where status = 'dead' and updated_at > now() - interval '1 hour') dead,
      (select count(*)::int from security_events where at > now() - interval '15 minutes') sec,
      (select count(*)::int from security_events where kind = 'webhook_rejected' and at > now() - interval '15 minutes') wh,
      (select count(*)::int from security_events where kind = 'server_error' and at > now() - interval '15 minutes') se`);
  const rules: [kind: string, severity: 'warning' | 'critical', on: boolean][] = [
    ['worker_stale', 'critical', !!worker && !worker.ok],
    ['jobs_dead', 'warning', x.dead > 0],
    ['security_spike', 'warning', x.sec >= 50],
    ['webhook_rejections', 'warning', x.wh >= 10],
    ['server_errors', 'critical', x.se >= 5],
  ];
  const opened: string[] = [], resolved: string[] = [];
  for (const [kind, severity, on] of rules) {
    const [open] = await db.admin.query(`select id from ops_alerts where kind = $1 and resolved_at is null`, [kind]);
    if (on && !open) {
      const detail = { beat_age_s: x.beat_age, worker_signal: worker?.detail, dead_jobs_1h: x.dead, security_events_15m: x.sec, webhook_rejections_15m: x.wh, server_errors_15m: x.se };
      let delivery = 'not_configured', info: string | null = null;
      if (env.FIDO_ALERT_WEBHOOK_URL) {
        // External alerts carry aggregate counters and a boolean only. File/config-derived
        // worker diagnostics stay in the internal operations record, never in a webhook body.
        const external = { beat_age_s: x.beat_age, worker_ready: worker ? worker.ok === true : null,
          dead_jobs_1h: x.dead, security_events_15m: x.sec, webhook_rejections_15m: x.wh, server_errors_15m: x.se };
        const body = JSON.stringify({ kind, severity, detail: external, at: new Date().toISOString() });
        try { const st = await (o.post ?? defaultPost)(env.FIDO_ALERT_WEBHOOK_URL, body, createHmac('sha256', env.FIDO_ALERT_WEBHOOK_SECRET ?? '').update(body).digest('hex')); delivery = st >= 200 && st < 300 ? 'sent' : 'failed'; info = `HTTP ${st}`; }
        catch { delivery = 'failed'; info = 'Alert transport failed.'; }
      }
      const r = await db.admin.query(`insert into ops_alerts(kind, severity, detail, delivery, delivery_detail) values ($1, $2, $3, $4, $5) on conflict do nothing returning id`, [kind, severity, JSON.stringify(detail), delivery, info]);
      if (r.length) opened.push(kind);
    } else if (!on && open) {
      await db.admin.query(`update ops_alerts set resolved_at = now() where id = $1`, [open.id]);
      resolved.push(kind);
    }
  }
  return { opened, resolved };
}
export const openAlerts = (db: Db) => db.admin.query(`select kind, severity, opened_at, resolved_at, delivery, delivery_detail from ops_alerts order by resolved_at is null desc, opened_at desc limit 50`);

// ---------- V05: deployment environment isolation (Vercel) ----------
/** Refuses to serve when a deployment's environment and data class disagree. Previews only ever run on
 *  synthetic data and never against the production database; production needs an explicit approval flag. */
export function deploymentGuard(env: NodeJS.ProcessEnv = process.env): string[] {
  if (!env.VERCEL) return [];
  const p: string[] = [...supabaseTargetProblems(env)];
  const venv = env.VERCEL_ENV ?? 'unknown';
  const host = (u?: string) => { try { return u ? new URL(u).hostname : ''; } catch { return '?'; } };
  if (venv === 'production') {
    if (env.FIDO_PRODUCTION_APPROVED !== 'yes') p.push('Production deployment is not approved (FIDO_PRODUCTION_APPROVED). Promote only after certification.');
  } else {
    if (env.FIDO_ENV === 'production') p.push(`FIDO_ENV=production is not allowed in a ${venv} deployment`);
    if (env.FIDO_DATA_CLASS !== 'synthetic') p.push(`${venv} deployments must declare FIDO_DATA_CLASS=synthetic`);
    if (env.FIDO_PRODUCTION_DB_HOST && host(env.DATABASE_URL) === env.FIDO_PRODUCTION_DB_HOST) p.push(`${venv} deployment points at the production database host`);
  }
  if (storageKind(env) !== 'pg') p.push('FIDO_STORAGE must be pg on Vercel (no persistent disk)');
  return p;
}
