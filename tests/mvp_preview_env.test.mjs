import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { inspectMvpEnv } from '../scripts/check_mvp_preview_env.mjs';

const base = () => ({
  FIDO_ENV: 'staging', FIDO_DATA_CLASS: 'synthetic', FIDO_STORAGE: 'pg',
  FIDO_SEED: 'on', FIDO_WORKER: 'off', FIDO_EMAIL_MODE: 'mock',
  FIDO_SAAS_BILLING_MODE: 'mock', FIDO_PAYMENTS_MODE: 'mock',
  FIDO_BANK_FEED_MODE: 'mock', FIDO_SIGNING_MODE: 'mock', FIDO_AI_MODE: 'mock',
  VERCEL_ENV: 'preview', DATABASE_URL: 'postgres://owner:password@staging-db.example/fido',
  DATABASE_APP_URL: 'postgres://restricted:password@staging-db.example/fido',
  FIDO_STORAGE_KEY: randomBytes(32).toString('base64'),
  FIDO_MFA_KEY: randomBytes(32).toString('base64'),
  FIDO_SESSION_SECRET: randomBytes(32).toString('hex'),
  PG_POOL_MAX: '3', FIDO_UPLOAD_MAX_BYTES: '4000000',
});
test('synthetic, isolated foundation passes without optional external providers', () => {
  assert.equal(inspectMvpEnv(base()).ok, true);
});
test('pilot requires cron and HTTPS public URL', () => {
  assert.equal(inspectMvpEnv(base(), 'pilot').ok, false);
  const e = { ...base(), CRON_SECRET: randomBytes(32).toString('hex'), FIDO_PUBLIC_URL: 'https://preview.example' };
  assert.equal(inspectMvpEnv(e, 'pilot').ok, true);
});
test('production gate cannot be bypassed', () => {
  const e = { ...base(), VERCEL_ENV: 'production', FIDO_PRODUCTION_APPROVED: 'yes' };
  const result = inspectMvpEnv(e);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(s => s.includes('VERCEL_ENV')));
  assert.ok(result.errors.some(s => s.includes('FIDO_PRODUCTION_APPROVED')));
});
test('all live provider switches are rejected', () => {
  const e = { ...base(), FIDO_AI_MODE: 'live', FIDO_LIVE_PROVIDERS: 'anthropic' };
  assert.equal(inspectMvpEnv(e).ok, false);
});
test('database isolation and valid secret lengths enforced', () => {
  const e = base();
  e.DATABASE_APP_URL = e.DATABASE_URL;
  e.FIDO_STORAGE_KEY = 'not-base64';
  const r = inspectMvpEnv(e);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(s => s.includes('DATABASE_APP_URL')));
  assert.ok(r.errors.some(s => s.includes('FIDO_STORAGE_KEY')));
});
test('production database hostname cannot match preview', () => {
  const e = { ...base(), FIDO_PRODUCTION_DB_HOST: 'staging-db.example' };
  assert.equal(inspectMvpEnv(e).ok, false);
});
test('no secrets are echoed in diagnostic output', () => {
  const e = { ...base(), DATABASE_URL: 'postgres://hidden:ultrasecret@db.example/fido' };
  const result = JSON.stringify(inspectMvpEnv(e));
  assert.ok(!result.includes('ultrasecret'));
  assert.ok(!result.includes('postgres://'));
});
test('MVP request, pool and build-migration limits', () => {
  const e = { ...base(), PG_POOL_MAX: '20', FIDO_UPLOAD_MAX_BYTES: '9000000', FIDO_MIGRATE_ON_BUILD: '1' };
  assert.equal(inspectMvpEnv(e).ok, false);
  assert.ok(inspectMvpEnv(e).errors.length >= 3);
});
