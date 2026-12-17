// B15 boundaries: no provider or application secrets belong in session cookies or alert diagnostics.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { token } from '../src/core/secrets.ts';
import { sessionCookie } from '../src/auth/session.ts';
import { postAlertWebhook } from '../src/ops/health.ts';

test('session cookie accepts only an opaque lookup handle and retains HTTPS/HttpOnly restrictions', () => {
  const handle = token(18) + '.' + token(32), cookie = sessionCookie(handle, true);
  assert.equal(cookie.split(';')[0], 'fido_session=' + handle);
  for (const attribute of ['Path=/app', 'HttpOnly', 'SameSite=Lax', 'Max-Age=28800', 'Secure']) assert.ok(cookie.includes(attribute));
  assert.equal(sessionCookie(handle, false).includes('; Secure'), false, 'controlled HTTP fixture only');
});

test('session cookie refuses passwords, provider JWTs, claims, malformed and header-injected values', () => {
  const fakeJwt = [JSON.stringify({ alg: 'HS256' }), JSON.stringify({ role: 'admin' })]
    .map(part => Buffer.from(part).toString('base64url')).concat('signature').join('.');
  for (const value of ['a password', fakeJwt,
    '{"role":"platform_admin"}', token(18), token(18) + '.' + token(32) + '.extra',
    token(18) + '.' + token(32) + '\r\nX-Leak: value', token(18) + '.' + token(32) + '; Domain=foreign.example']) {
    assert.throws(() => sessionCookie(value, true), { message: 'Invalid Fido session handle.' });
  }
});

test('alert transport rejects unsafe destinations and signatures before network access', async () => {
  let calls = 0;
  const transport: typeof fetch = async () => { calls++; return new Response(null, { status: 204 }); };
  for (const value of ['http://alerts.example/hook', 'file:///private', 'https://name:password@alerts.example/hook',
    'https://localhost/hook', 'https://127.0.0.1/hook', 'https://service.internal/hook',
    'https://alerts.example./hook', 'https://alerts.example/hook#fragment', 'https://alerts.example/\nprivate']) {
    await assert.rejects(postAlertWebhook(value, '{}', 'a'.repeat(64), transport), { message: 'Invalid alert webhook configuration.' });
  }
  await assert.rejects(postAlertWebhook('https://alerts.example/hook', '{}', 'bad\r\nsignature', transport));
  await assert.rejects(postAlertWebhook('https://alerts.example/hook', 'x'.repeat(1025), 'a'.repeat(64), transport));
  assert.equal(calls, 0);
});

test('alert transport uses explicit HTTPS, no redirect forwarding and a signed bounded payload', async () => {
  let calls = 0;
  const body = JSON.stringify({ kind: 'server_errors', detail: { server_errors_15m: 5, worker_ready: false } });
  const transport: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(String(url), 'https://alerts.example/hook');
    assert.equal(init?.method, 'POST'); assert.equal(init?.redirect, 'error'); assert.equal(init?.body, body);
    assert.equal(new Headers(init?.headers).get('fido-signature'), 'a'.repeat(64));
    assert.ok(init?.signal);
    return new Response(null, { status: 204 });
  };
  assert.equal(await postAlertWebhook('https://alerts.example/hook', body, 'a'.repeat(64), transport), 204);
  assert.equal(calls, 1);
});
