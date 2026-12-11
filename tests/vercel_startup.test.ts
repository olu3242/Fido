// Vercel entry startup states: liveness is honest, readiness and app routes fail closed with a code,
// bodies and logs never carry configuration values. Each case imports a fresh copy of the entry module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { classifyProblems, sanitizeError } from '../src/ops/startup.ts';

const KEYS = ['VERCEL', 'VERCEL_ENV', 'FIDO_DATA_CLASS', 'FIDO_ENV', 'FIDO_STORAGE', 'FIDO_STORAGE_KEY', 'FIDO_PRODUCTION_APPROVED', 'DATABASE_URL', 'DATABASE_APP_URL', 'FIDO_KICK', 'FIDO_MIGRATE'];
let n = 0;
async function boot(env: Record<string, string>) {
  const saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, { FIDO_KICK: 'off' }, env);
  const logs: string[] = [];
  const [log, err] = [console.log, console.error];
  console.log = (...a) => logs.push(a.join(' ')); console.error = (...a) => logs.push(a.join(' '));
  const mod = await import(`../src/vercel.ts?case=${++n}`);
  const s = createServer((req, res) => { mod.default(req, res).catch((e: unknown) => { res.writeHead(500); res.end(String(e)); }); });
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const get = async (p: string, init?: RequestInit) => { const r = await fetch(base + p, init); return { status: r.status, headers: r.headers, text: await r.text() }; };
  return { get, logs, close: async () => {
    await new Promise(r => s.close(r)); console.log = log; console.error = err;
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  } };
}

test('classification: release gate vs configuration', () => {
  assert.deepEqual(classifyProblems(['Production deployment is not approved (FIDO_PRODUCTION_APPROVED). Promote only after certification.']), ['FIDO_E_RELEASE_GATE']);
  assert.deepEqual(classifyProblems(['preview deployments must declare FIDO_DATA_CLASS=synthetic', 'FIDO_STORAGE must be pg on Vercel (no persistent disk)']), ['FIDO_E_CONFIG']);
  const s = sanitizeError(Object.assign(new Error('connect to postgres://app:hunter2@db.example.test:5432/x failed; password=hunter2'), { code: '28P01' }));
  assert.equal(s.sqlstate, '28P01');
  assert.ok(!s.message.includes('hunter2') && !s.message.includes('db.example.test'), 'credentials and hosts are stripped');
});

test('unapproved production: alive, not ready, every function route fails closed (no approval bypass)', async () => {
  const b = await boot({ VERCEL: '1', VERCEL_ENV: 'production', FIDO_STORAGE: 'pg' });
  try {
    const h = await b.get('/healthz');
    assert.equal(h.status, 200);
    assert.deepEqual(JSON.parse(h.text), { alive: true, ready: false, codes: ['FIDO_E_RELEASE_GATE'] });
    assert.equal(h.headers.get('cache-control'), 'no-store');
    const r = await b.get('/readyz');
    assert.equal(r.status, 503);
    assert.deepEqual(JSON.parse(r.text), { ready: false, codes: ['FIDO_E_RELEASE_GATE'] });
    assert.equal(r.headers.get('retry-after'), null, 'a static refusal is not retryable');
    for (const p of ['/app', '/app/sign-in', '/early-access', '/cron/tick', '/app/documents/x/1']) {
      const x = await b.get(p);
      assert.equal(x.status, 503, p);
      assert.match(x.text, /FIDO_E_RELEASE_GATE/);
    }
    const post = await b.get('/early-access', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' }, body: 'email=a%40example.test' });
    assert.equal(post.status, 503, 'the waitlist write is refused, never acknowledged');
    assert.match(post.text, /not available right now/);
    assert.match(post.text, /nothing was submitted/);
    assert.ok(post.headers.get('content-security-policy'), 'security headers on the HTML refusal');
    const home = await b.get('/');
    assert.equal(home.status, 200, 'the static landing page still renders');
    assert.match(home.text, /From intake to resolution/);
    assert.ok(!home.text.includes('__FORM_TOKEN__') && /name="ft" value=""/.test(home.text), 'no form token while unready');
    assert.ok(home.headers.get('content-security-policy'));
    assert.ok(b.logs.some(l => l.includes('"level":"fatal"') && l.includes('FIDO_PRODUCTION_APPROVED')), 'the log names the variable');
  } finally { await b.close(); }
});

test('database unreachable: FIDO_E_DB, retryable, no connection string in body or log', async () => {
  const b = await boot({ VERCEL: '1', VERCEL_ENV: 'preview', FIDO_DATA_CLASS: 'synthetic', FIDO_STORAGE: 'pg',
    DATABASE_URL: 'postgres://fido_owner:not-a-real-pw@127.0.0.1:1/fido?connect_timeout=2' });
  try {
    const h = await b.get('/healthz');
    assert.equal(h.status, 200);
    assert.deepEqual(JSON.parse(h.text).codes, ['FIDO_E_DB']);
    const r = await b.get('/readyz');
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('retry-after'), '30');
    assert.equal((await b.get('/app')).status, 503);
    const all = b.logs.join('\n') + h.text + r.text;
    assert.ok(!all.includes('not-a-real-pw') && !all.includes('fido_owner'), 'no credentials leak');
  } finally { await b.close(); }
});

test('malformed storage key: FIDO_E_STORAGE', async () => {
  const b = await boot({ VERCEL: '1', VERCEL_ENV: 'preview', FIDO_DATA_CLASS: 'synthetic', FIDO_STORAGE: 'pg', FIDO_STORAGE_KEY: 'c2hvcnQ=' });
  try {
    assert.deepEqual(JSON.parse((await b.get('/healthz')).text).codes, ['FIDO_E_STORAGE']);
    assert.equal((await b.get('/readyz')).status, 503);
  } finally { await b.close(); }
});

test('synthetic preview with valid configuration: live and ready, app serves', async () => {
  const b = await boot({ VERCEL: '1', VERCEL_ENV: 'preview', FIDO_DATA_CLASS: 'synthetic', FIDO_STORAGE: 'pg' });
  try {
    assert.equal((await b.get('/healthz')).status, 200);
    const r = await b.get('/readyz');
    assert.equal(r.status, 200, r.text);
    const page = await b.get('/app/sign-in');
    assert.equal(page.status, 200);
    assert.ok(b.logs.some(l => l.includes('fido function ready')));
  } finally { await b.close(); }
});
