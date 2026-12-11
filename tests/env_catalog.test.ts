// env/ is the catalogue of every environment variable. It must cover what the code reads, hold no secret
// values, and its profiles must keep the release gate and mock providers intact.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { preflight, deploymentGuard } from '../src/ops/health.ts';

const ROOT = join(import.meta.dirname, '..');
const parse = (file: string) => {
  const vars = new Map<string, string>();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (m) { assert.ok(!vars.has(m[1]), `${file}: ${m[1]} declared twice`); vars.set(m[1], m[2]); }
  }
  return vars;
};
const dir = (d: string) => readdirSync(join(ROOT, d)).filter(f => f.endsWith('.env.example')).map(f => join(ROOT, d, f));
const walk = (d: string): string[] => readdirSync(d).flatMap(f => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : /\.(ts|mjs|js)$/.test(f) ? [p] : [];
});
function referenced(dirs: string[]) {
  const out = new Set<string>();
  for (const f of dirs.flatMap(d => walk(join(ROOT, d)))) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\benv\.([A-Z][A-Z0-9_]+)|\benv\[['"]([A-Z][A-Z0-9_]+)['"]\]/g)) out.add(m[1] ?? m[2]);
    for (const m of src.matchAll(/const \{([^}]+)\} = process\.env/g)) for (const k of m[1].matchAll(/([A-Z][A-Z0-9_]+)\s*:/g)) out.add(k[1]);
  }
  return out;
}

const integrations = new Map<string, string>(); // var -> file
for (const f of dir('env/integrations')) for (const k of parse(f).keys()) {
  assert.ok(!integrations.has(k), `${k} is declared in both ${integrations.get(k)} and ${f}`);
  integrations.set(k, f);
}
const SECRET = (k: string) => /SECRET|_KEY$|_KEYS$|TOKEN|PASSWORD|PRIVATE/.test(k) || ['DATABASE_URL', 'DATABASE_APP_URL', 'FIDO_TEST_PG_ADMIN_URL'].includes(k);

test('every variable the code reads is declared once in env/integrations', () => {
  const missing = [...referenced(['src', 'scripts'])].filter(k => !integrations.has(k));
  assert.deepEqual(missing, [], 'declare these in an env/integrations file');
});

test('no stale declarations: every declared variable is read somewhere', () => {
  const used = referenced(['src', 'scripts', 'tests']);
  const stale = [...integrations.keys()].filter(k => !used.has(k));
  assert.deepEqual(stale, []);
});

test('no secret-bearing variable has a value anywhere under env/', () => {
  for (const f of [...dir('env/integrations'), ...dir('env/profiles')])
    for (const [k, v] of parse(f)) if (SECRET(k)) assert.equal(v, '', `${f}: ${k} must stay blank`);
});

test('profiles only use declared variables', () => {
  for (const f of dir('env/profiles')) for (const k of parse(f).keys()) assert.ok(integrations.has(k), `${f}: ${k} is not declared`);
});

test('preview profile: synthetic, never production, never approved, all providers mock', () => {
  const p = parse(join(ROOT, 'env/profiles/preview.env.example'));
  assert.equal(p.get('FIDO_DATA_CLASS'), 'synthetic');
  assert.notEqual(p.get('FIDO_ENV'), 'production');
  assert.equal(p.get('FIDO_PRODUCTION_APPROVED'), '');
  for (const [k, v] of p) if (k.endsWith('_MODE')) assert.equal(v, 'mock', k);
  assert.deepEqual(deploymentGuard({ VERCEL: '1', VERCEL_ENV: 'preview', ...Object.fromEntries(p) }), []);
});

test('production profile lists everything preflight needs, and the release gate still refuses', () => {
  const p = parse(join(ROOT, 'env/profiles/production.env.example'));
  assert.equal(p.get('FIDO_PRODUCTION_APPROVED'), '', 'approval is never pre-filled');
  assert.equal(p.get('FIDO_SEED'), 'off');
  assert.equal(p.get('FIDO_LIVE_PROVIDERS'), '');
  for (const [k, v] of p) if (k.endsWith('_MODE')) assert.equal(v, 'mock', k);
  // Fill each blank with a well-formed placeholder: preflight must then pass, proving the profile is complete.
  const filled: Record<string, string> = { VERCEL: '1' };
  for (const [k, v] of p) filled[k] = v !== '' || ['FIDO_PRODUCTION_APPROVED', 'FIDO_DATA_CLASS', 'FIDO_LIVE_PROVIDERS'].includes(k) ? v
    : /_KEY$/.test(k) && k.startsWith('FIDO_') ? Buffer.alloc(32, 1).toString('base64')
    : k.startsWith('DATABASE') ? 'postgres://placeholder@db.example.test/fido'
    : /URL$|URI$|ISSUER$/.test(k) ? 'https://example.test/x' : 'p'.repeat(40);
  assert.deepEqual(preflight(filled), []);
  assert.match(deploymentGuard({ ...filled, VERCEL_ENV: 'production' }).join(), /not approved/);
});
