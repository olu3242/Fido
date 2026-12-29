import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { token } from '../src/core/secrets.ts';
import { createSession, revokeSession } from '../src/auth/session.ts';
import * as C from '../src/auth/continuation.ts';
import { world, person, firm, matter, type World } from './helpers.ts';

let w: World;
before(async () => { w = await world(); });
after(async () => { await w?.db.close(); });
const proofCookie = (value: string) => value.split(';')[0];
const create = async (target = '/app/tasks', header?: string, secure = false) => {
  const start = await C.startContinuation(w.db, target, header, secure);
  assert.ok(start);
  return { ...start, header: proofCookie(start.cookie) };
};
const session = (who = 'dana', mfa = false) => createSession(w.db,
  { personId: person(who), firmId: firm('juniper'), method: 'mock_idp', mfa });

test('continuation accepts reviewed GET paths and canonical navigation queries only', () => {
  for (const target of ['/app', '/app/', '/app/tasks', '/app/w/lawyer', '/app/platform/personas?persona=finance', '/app/platform/demo-agent',
    '/app/platform/waitlist?status=qualified', '/app/matters/' + matter('m1004'), '/app/documents',
    '/app/tasks?q=two+words', '/app/trust/export.csv?account=sample-account', '/app/calendar.ics']) {
    assert.ok(C.safeDestination(target), target);
  }
  assert.equal(C.safeDestination('/app/'), '/app');
  assert.equal(C.safeDestination('/app/tasks?q=two%20words'), '/app/tasks?q=two+words');
});

test('task filters and practice selection stay on their own read-only destinations', () => {
  const id = person('dana');
  for (const target of ['/app/tasks?scope=mine', '/app/tasks?bucket=none&assignee=',
    '/app/tasks?scope=mine&bucket=overdue&assignee=' + id,
    '/app/admin/practices', '/app/admin/practices?template=' + id,
    '/app/admin/practices?template=' + id + '&compare=' + person('priya')]) {
    assert.equal(C.safeDestination(target), target);
  }
  for (const target of ['/app/tasks?scope=firm', '/app/tasks?bucket=invalid', '/app/tasks?assignee=all',
    '/app/tasks?scope=mine&scope=mine', '/app/tasks?template=' + id, '/app/admin/practices?assignee=' + id,
    '/app/admin/practices?template=invalid', '/app/admin/practices?compare=' + id,
    '/app/admin/practices/publish', '/app/admin/practices/export?template=' + id]) {
    assert.equal(C.safeDestination(target), null, target);
  }
});

test('continuation rejects redirects, auth/action loops, encoded bypasses and secret parameters', () => {
  for (const target of ['https://foreign.example/app/tasks', '//foreign.example/app/tasks', '/\\foreign.example/app',
    '/app//tasks', '/app/../tasks', '/app/%2e%2e/tasks', '/app/%252f%252fforeign.example',
    '/app/%2ftasks', '/application/tasks', '/app/tasks#fragment', '/app/tasks\r\nlocation:evil',
    '/app/tasks?next=https%3A%2F%2Fforeign.example', '/app/tasks?token=secret', '/app/tasks?code=secret',
    '/app/tasks?access_token=secret', '/app/tasks?password=secret', '/app/tasks?role=owner',
    '/app/tasks?q=one&q=two', '/app/tasks?q=%00', '/app/tasks?q=%zz', '/app/tasks?persona=owner',
    '/app/platform/personas?persona=administrator', '/app/auth/supabase/callback', '/app/sign-in',
    '/app/sign-out', '/app/mfa', '/app/firm', '/app/invite', '/app/continue',
    '/app/platform/personas/switch', '/app/platform/demo-agent/runner.js', '/app/platform/demo-agent/style.css', '/app/notifications/read', '/app/platform/tenants/status',
    '/app/matters/' + matter('m1004') + '/approve']) {
    assert.equal(C.safeDestination(target), null, target);
  }
  assert.equal(C.safeDestination(null), null);
  assert.equal(C.safeDestination('/app/tasks?q=' + 'a'.repeat(201)), null);
});

test('a new continuation is opaque, hashed, HttpOnly and browser-bound before sign-in', async () => {
  const flow = await create('/app/tasks?q=review', undefined, true);
  assert.match(flow.id, /^[A-Za-z0-9_-]{24}$/);
  assert.match(flow.cookie, /; Path=\/app; HttpOnly; SameSite=Lax; Max-Age=3600; Secure$/);
  const row = await C.inspectContinuation(w.db, flow.id, flow.header);
  assert.equal(row?.destination, '/app/tasks?q=review'); assert.equal(row?.person_id, null);
  const [stored] = await w.db.admin.query('select * from auth_continuations where id=$1', [flow.id]);
  assert.equal(stored.browser_hash.length, 64);
  assert.equal(JSON.stringify(stored).includes(flow.header.split('=')[1]), false);
  assert.equal(await C.inspectContinuation(w.db, flow.id, undefined), null);
  assert.equal(await C.inspectContinuation(w.db, flow.id, flow.header.replace(/=.+$/, '=' + token())), null);
  assert.equal(await C.inspectContinuation(w.db, flow.id, flow.header + '; ' + flow.header), null);
});

test('pending continuation cannot be consumed before identity binding or MFA', async () => {
  const flow = await create(), pending = await session();
  assert.equal(await C.consumeContinuation(w.db, flow.id, flow.header, pending), null);
  assert.equal(await C.bindContinuation(w.db, flow.id, flow.header, pending), true);
  assert.equal((await C.inspectContinuation(w.db, flow.id, flow.header))?.person_id, person('dana'));
  assert.equal(await C.consumeContinuation(w.db, flow.id, flow.header, pending), null);
  assert.ok(await C.inspectContinuation(w.db, flow.id, flow.header));
});

test('MFA session rotation retains the same-person destination and consumes it once', async () => {
  const flow = await create('/app/tasks?q=followup'), pending = await session();
  assert.equal(await C.bindContinuation(w.db, flow.id, flow.header, pending), true);
  await revokeSession(w.db, pending.split('.')[0], 'MFA completed with rotation');
  const complete = await session('dana', true);
  assert.equal(await C.consumeContinuation(w.db, flow.id, flow.header, pending), null);
  assert.equal(await C.consumeContinuation(w.db, flow.id, flow.header, complete), '/app/tasks?q=followup');
  assert.equal(await C.consumeContinuation(w.db, flow.id, flow.header, complete), null);
  assert.equal(await C.inspectContinuation(w.db, flow.id, flow.header), null);
  assert.match(C.clearContinuationCookie(flow.id, true), /; Max-Age=0; Secure$/);
  assert.equal(C.clearContinuationCookie('invalid; cookie', true), '');
});

test('a different account cannot bind, inspect as itself or consume the first account destination', async () => {
  const flow = await create(), first = await session(), other = await session('priya', true);
  assert.equal(await C.bindContinuation(w.db, flow.id, flow.header, first), true);
  assert.equal(await C.bindContinuation(w.db, flow.id, flow.header, other), false);
  assert.equal(await C.inspectContinuation(w.db, flow.id, flow.header, other), null);
  assert.equal(await C.consumeContinuation(w.db, flow.id, flow.header, other), null);
  assert.ok(await C.inspectContinuation(w.db, flow.id, flow.header, first));
});

test('two tabs initiated simultaneously retain separate proof cookies and destinations', async () => {
  const [first, second] = await Promise.all([create('/app/tasks'), create('/app/matters/' + matter('m1004'))]);
  assert.notEqual(first.id, second.id);
  const sharedCookies = first.header + '; ' + second.header, pending = await session(), complete = await session('dana', true);
  assert.equal(await C.bindContinuation(w.db, first.id, sharedCookies, pending), true);
  assert.equal(await C.bindContinuation(w.db, second.id, sharedCookies, pending), true);
  assert.equal(await C.consumeContinuation(w.db, second.id, sharedCookies, complete), '/app/matters/' + matter('m1004'));
  assert.equal(await C.consumeContinuation(w.db, first.id, sharedCookies, complete), '/app/tasks');
});

test('concurrent completion consumes a continuation in exactly one request', async () => {
  const flow = await create(), complete = await session('dana', true);
  await C.bindContinuation(w.db, flow.id, flow.header, complete);
  const results = await Promise.all(Array.from({ length: 4 }, () => C.consumeContinuation(w.db, flow.id, flow.header, complete)));
  assert.equal(results.filter(r => r === '/app/tasks').length, 1);
  assert.equal(results.filter(r => r === null).length, 3);
});

test('expired continuation fails without a reusable target and is removed on later initiation', async () => {
  const flow = await create(), complete = await session('dana', true);
  await C.bindContinuation(w.db, flow.id, flow.header, complete);
  await w.db.admin.query(`update auth_continuations set created_at=now()-interval '2 hours',
    expires_at=now()-interval '1 hour' where id=$1`, [flow.id]);
  assert.equal(await C.inspectContinuation(w.db, flow.id, flow.header), null);
  assert.equal(await C.consumeContinuation(w.db, flow.id, flow.header, complete), null);
  await create();
  assert.equal((await w.db.admin.query('select id from auth_continuations where id=$1', [flow.id])).length, 0);
});

test('revoked or expired sessions and stale or substituted cookie secrets cannot finish', async () => {
  const flow = await create(), complete = await session('dana', true);
  await C.bindContinuation(w.db, flow.id, flow.header, complete);
  assert.equal(await C.consumeContinuation(w.db, flow.id, flow.header, complete.split('.')[0] + '.' + token()), null);
  await revokeSession(w.db, complete.split('.')[0], 'authorization revoked during authentication');
  assert.equal(await C.consumeContinuation(w.db, flow.id, flow.header, complete), null);
  assert.equal(await C.bindContinuation(w.db, flow.id, flow.header, complete), false);
  const expired = await session('dana', true);
  await w.db.admin.query(`update auth_sessions set expires_at=now()-interval '1 second' where id=$1`, [expired.split('.')[0]]);
  assert.equal(await C.consumeContinuation(w.db, flow.id, flow.header, expired), null);
});

test('cancellation requires the browser proof and clears every supplied flow cookie', async () => {
  const first = await create(), second = await create('/app/matters'), unrelated = await create('/app/documents');
  assert.deepEqual(await C.cancelContinuations(w.db, first.header.replace(/=.+$/, '=' + token()), true),
    [C.clearContinuationCookie(first.id, true)]);
  assert.ok(await C.inspectContinuation(w.db, first.id, first.header));
  const cleared = await C.cancelContinuations(w.db, first.header + '; ' + second.header, true);
  assert.equal(cleared.length, 2);
  assert.equal(await C.inspectContinuation(w.db, first.id, first.header), null);
  assert.equal(await C.inspectContinuation(w.db, second.id, second.header), null);
  assert.ok(await C.inspectContinuation(w.db, unrelated.id, unrelated.header));
});

test('outstanding flow cookies are bounded and invalid destinations create no state', async () => {
  let header = '';
  for (let i = 0; i < C.MAX_CONTINUATIONS; i++) {
    const next = await create('/app/tasks', header);
    header += (header ? '; ' : '') + next.header;
  }
  assert.equal(await C.startContinuation(w.db, '/app/tasks', header, false), null);
  const [before] = await w.db.admin.query('select count(*)::int n from auth_continuations');
  assert.equal(await C.startContinuation(w.db, '//foreign.example/app', '', false), null);
  const [after] = await w.db.admin.query('select count(*)::int n from auth_continuations');
  assert.equal(before.n, after.n);
});

test('request role cannot read, change or forge continuation state', async () => {
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), personId: person('dana') },
    q => q.query('select * from auth_continuations')), /permission denied/);
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), personId: person('dana') },
    q => q.query('delete from auth_continuations')), /permission denied/);
});
