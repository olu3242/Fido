#!/usr/bin/env node
// Safe, dependency-free gate for Fido's lean, synthetic Vercel Preview MVP.
// Checks variable presence and mode only; NEVER prints secret values or connection strings.
// Usage: node scripts/check_mvp_preview_env.mjs [--phase=foundation|pilot]
// 
// An absent external provider is expected, not a startup blocker for the mock MVP.
export function inspectMvpEnv(env, phase = 'foundation') {
  if (!['foundation', 'pilot'].includes(phase)) throw new Error('phase must be foundation or pilot');
  const errors = [];
  const advisories = [];
  const must = (name) => { if (!env[name]?.trim()) errors.push(name + ' is required'); };
  const exact = (name, expected) => { if (env[name] !== expected) errors.push(name + ' must equal ' + expected); };
  const mock = (name) => exact(name, 'mock');
  const key32 = (name) => {
    if (!env[name]) { errors.push(name + ' is required'); return; }
    const raw = env[name].trim();
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw)
      || Buffer.from(raw, 'base64').length !== 32) errors.push(name + ' must encode exactly 32 bytes as base64');
  };
  const longSecret = (name, size = 32) => {
    if (!env[name] || env[name].length < size) errors.push(name + ' must contain at least ' + size + ' characters');
  };
  exact('FIDO_ENV', 'staging');
  exact('FIDO_DATA_CLASS', 'synthetic');
  exact('FIDO_STORAGE', 'pg');
  exact('FIDO_SEED', 'on');
  exact('FIDO_WORKER', 'off');
  for (const k of ['FIDO_EMAIL_MODE', 'FIDO_SAAS_BILLING_MODE', 'FIDO_PAYMENTS_MODE',
    'FIDO_BANK_FEED_MODE', 'FIDO_SIGNING_MODE', 'FIDO_AI_MODE']) mock(k);
  if (env.VERCEL_ENV && env.VERCEL_ENV !== 'preview') errors.push('VERCEL_ENV must be preview; do not run on a production target');
  if (env.FIDO_PRODUCTION_APPROVED) errors.push('FIDO_PRODUCTION_APPROVED must be unset');
  if (env.FIDO_LIVE_PROVIDERS) errors.push('FIDO_LIVE_PROVIDERS must be empty');
  if (env.FIDO_WORKER_EXPECTED) errors.push('FIDO_WORKER_EXPECTED must be unset for initial preview');
  must('DATABASE_URL');
  must('DATABASE_APP_URL');
  if (env.DATABASE_URL && env.DATABASE_APP_URL && env.DATABASE_URL === env.DATABASE_APP_URL) {
    errors.push('DATABASE_APP_URL must use a separate, restricted application login');
  }
  if (env.DATABASE_URL) {
    try {
      const u = new URL(env.DATABASE_URL);
      if (!['postgres:', 'postgresql:'].includes(u.protocol)) errors.push('DATABASE_URL must use PostgreSQL');
      if (env.FIDO_PRODUCTION_DB_HOST && u.hostname === env.FIDO_PRODUCTION_DB_HOST) {
        errors.push('Preview database hostname matches the declared production database');
      }
    } catch { errors.push('DATABASE_URL must be a valid PostgreSQL connection URL'); }
  }
  if (env.DATABASE_APP_URL) {
    try { if (!['postgres:', 'postgresql:'].includes(new URL(env.DATABASE_APP_URL).protocol)) errors.push('DATABASE_APP_URL must use PostgreSQL'); }
    catch { errors.push('DATABASE_APP_URL must be a valid PostgreSQL connection URL'); }
  }
  key32('FIDO_STORAGE_KEY');
  key32('FIDO_MFA_KEY');
  longSecret('FIDO_SESSION_SECRET');
  if (env.PG_POOL_MAX && (!/^[1-9][0-9]*$/.test(env.PG_POOL_MAX) || Number(env.PG_POOL_MAX) > 5)) {
    errors.push('PG_POOL_MAX must be 1 to 5 for the initial MVP');
  }
  if (env.FIDO_UPLOAD_MAX_BYTES && (!/^\d+$/.test(env.FIDO_UPLOAD_MAX_BYTES)
    || Number(env.FIDO_UPLOAD_MAX_BYTES) > 4000000)) {
    errors.push('FIDO_UPLOAD_MAX_BYTES must be 4,000,000 or less for the MVP');
  }
  if (env.FIDO_MIGRATE_ON_BUILD === '1') errors.push('Do not run database migrations using build-time secrets');
  if (env.FIDO_MIGRATE === 'build') advisories.push('Verify migrations are applied in a separate, approved owner-role step');
  if (phase === 'pilot') {
    longSecret('CRON_SECRET');
    if (!env.FIDO_PUBLIC_URL || !/^https:\/\//.test(env.FIDO_PUBLIC_URL)) {
      errors.push('FIDO_PUBLIC_URL must be an HTTPS URL for pilot invitations');
    }
    if (!env.FIDO_PRODUCTION_DB_HOST) advisories.push('Record production DB hostname when one exists to prevent preview crossover');
  } else if (!env.CRON_SECRET) {
    advisories.push('Cron remains disabled until CRON_SECRET is configured (acceptable for foundation checks)');
  }
  advisories.push('Configuration validation cannot prove database role isolation, SQL migrations, backups, delivery or RLS. Run hosted readiness and security tests.');
  return { ok: errors.length === 0, phase, errors, advisories };
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const arg = process.argv.find(s => s.startsWith('--phase='));
  const phase = arg ? arg.split('=')[1] : 'foundation';
  const result = inspectMvpEnv(process.env, phase);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}
