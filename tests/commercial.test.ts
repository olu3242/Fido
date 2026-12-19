import { legacyPractice } from './helpers.ts';
let practiceChoice: {workflowTemplateId:string;expectedTemplateHash:string};
// B08 commercial readiness: plans, seats, entitlements, trials, tenant lifecycle, platform
// isolation from content, firm export (portability), and SaaS/client-funds separation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as F from '../src/admin/firm.ts';
import * as M from '../src/migrate/service.ts';
import * as P from '../src/portal/portal.ts';
import * as AR from '../src/agents/runtime.ts';
import * as CM from '../src/commercial/commercial.ts';
import * as R from '../src/workspaces/read.ts';
import { sha256 } from '../src/core/ids.ts';
import type { Q } from '../src/db/client.ts';
import { firm, matter, person, sess, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world(); practiceChoice = await legacyPractice(w);
  await AR.evaluateAll(w.db);
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const run = <T>(p: string, fn: (q: Q, a: any) => Promise<T>, f = 'juniper') => W.inCommand(w.db, sess(p, f), async q => fn(q, (await R.loadActor(q, person(p)))!));
const one = async (sql: string, p: unknown[] = []) => (await w.db.admin.query(sql, p))[0];
const status = (n: number) => (e: any) => e?.status === n;
const MORGAN = () => person('morgan');
async function signIn(p: string, f: string | null = 'juniper') {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: f ? firm(f) : '' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  return r.headers.get('set-cookie')!.split(';')[0];
}
const get = (path: string, cookie: string) => fetch(base + path, { headers: { cookie }, redirect: 'manual' });

test('seats are enforced on invitations; plans gate portal, agents and migration; expired trials lose entitlements', async () => {
  await CM.setPlan(w.db, MORGAN(), firm('juniper'), 'core_draft', 'active', 0);
  const dana = await run('dana', async (_q, a) => a);
  for (let i = Number((await one(`select seats_used($1) n`, [firm('juniper')])).n); i < 10; i++)
    await F.inviteStaff(w.db, sess('dana'), dana, { email: `fill.${i}@example.test`, roles: ['paralegal'] }, base);
  assert.equal(Number((await one(`select seats_used($1) n`, [firm('juniper')])).n), 10);
  await assert.rejects(F.inviteStaff(w.db, sess('dana'), dana, { email: 'new.lawyer@example.test', roles: ['lawyer'] }, base), (e: any) => e.status === 409 && /seat/i.test(e.message));
  // core_draft: portal yes, migration and agents no.
  await assert.rejects(run('dana', (q, a) => M.createProject(q, a, 'Import (sample)', 'universal_csv', practiceChoice)), status(409));
  await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, requestKey: 'commercial-0001', clientName: 'Plan Client (sample)', parties: [], adverse: [], notes: 'SAMPLE.' }));
  const before = Number((await one(`select count(*) n from jobs`)).n);
  await AR.runOnce(w.db, w.blobs, { noBackoff: true });
  assert.equal(Number((await one(`select count(*) n from jobs`)).n), before, 'no agent work without the agents entitlement');
  const inv = await run('lee', (q, a) => P.inviteClient(q, a, matter('m1004'), { email: 'plan.client@example.test', scopes: ['messages'] }, base));
  assert.ok(inv.grantId);
  // Trial that has ended: no portal.
  await CM.setPlan(w.db, MORGAN(), firm('juniper'), 'practice_draft', 'trialing', 14);
  await w.db.admin.query(`update subscriptions set trial_ends_at = now() - interval '1 day' where firm_id = $1`, [firm('juniper')]);
  await assert.rejects(run('lee', (q, a) => P.inviteClient(q, a, matter('m1004'), { email: 'trial.client@example.test', scopes: ['messages'] }, base)), status(409));
  await CM.setPlan(w.db, MORGAN(), firm('juniper'), 'pilot', 'pilot', 0);
  await F.inviteStaff(w.db, sess('dana'), dana, { email: 'new.lawyer@example.test', roles: ['lawyer'] }, base);
  assert.ok(Number((await one(`select count(*) n from subscription_events where firm_id = $1`, [firm('juniper')])).n) >= 3);
});

test('platform staff see tenant counts only; firm staff cannot use platform functions', async () => {
  const rows = await CM.tenants(w.db, MORGAN());
  const j = rows.find((r: any) => r.id === firm('juniper'));
  assert.ok(j && Number(j.open_matters) > 0 && j.plan_key === 'pilot');
  assert.deepEqual(Object.keys(j).sort(), ['agent_runs_month', 'created_at', 'environment', 'exports', 'id', 'name', 'open_matters', 'plan_key', 'portal_accounts', 'seat_limit', 'seats', 'status', 'storage_bytes', 'sub_status'].sort());
  assert.equal((await w.db.tx({ firmId: null, personId: MORGAN() }, q => q.query(`select id from matters`))).length, 0, 'no content access');
  assert.equal((await w.db.tx({ firmId: firm('juniper'), personId: MORGAN() }, q => q.query(`select id from matters`))).length, 0, 'no membership, no matters');
  assert.equal((await CM.tenants(w.db, person('dana'))).length, 0);
  await assert.rejects(CM.setTenantStatus(w.db, person('dana'), firm('cedar'), 'suspended', 'not allowed'), status(409));
  const morgan = await signIn('morgan', null);
  const page = await (await get('/app/platform/tenants', morgan)).text();
  assert.match(page, /Tenants/);
  assert.doesNotMatch(page, /M-1004|Estate/);
});

test('suspension ends staff and portal sessions and stops agents; offboarding needs an export first', async () => {
  const hank = await signIn('hank', 'cedar');
  assert.equal((await get('/app/matters', hank)).status, 200);
  await assert.rejects(CM.setTenantStatus(w.db, MORGAN(), firm('cedar'), 'suspended', 'no'), status(409));  // reason required
  await CM.setTenantStatus(w.db, MORGAN(), firm('cedar'), 'suspended', 'Pilot paused at firm request (sample)');
  assert.equal((await get('/app/matters', hank)).status, 303);
  assert.equal(Number((await one(`select count(*) n from auth_sessions where firm_id = $1 and revoked_at is null`, [firm('cedar')])).n), 0, 'sessions revoked, not only refused');
  const suspended = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person('hank'), firm: firm('cedar') }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } }).then(r => get('/app/matters', r.headers.get('set-cookie')!.split(';')[0]));
  assert.equal(suspended.status, 403, 'a new session receives an access denial instead of a sign-in loop');
  assert.match(await suspended.text(), /Access unavailable/);
  await assert.rejects(CM.setTenantStatus(w.db, MORGAN(), firm('cedar'), 'offboarded', 'Contract ended (sample)'), (e: any) => /export/.test(e.message));
  await CM.setTenantStatus(w.db, MORGAN(), firm('cedar'), 'active', 'Resumed (sample)');
  const x = await run('hank', (q, a) => CM.exportFirm(q, w.blobs, a), 'cedar');
  assert.ok(x.manifest.counts.matters >= 1);
  await CM.setTenantStatus(w.db, MORGAN(), firm('cedar'), 'offboarded', 'Contract ended (sample)');
  await assert.rejects(CM.setTenantStatus(w.db, MORGAN(), firm('cedar'), 'active', 'Undo (sample)'), status(409));
  const offboarded = await get('/app/matters', await signIn('hank', 'cedar'));
  assert.equal(offboarded.status, 403); assert.match(await offboarded.text(), /Access unavailable/);
  assert.equal(Number((await one(`select count(*) n from tenant_status_events where firm_id = $1`, [firm('cedar')])).n), 3);
});

test('firm export: complete for what the owner may see, integrity-checked, restricted matters excluded and counted, no secrets', async () => {
  await assert.rejects(run('lee', (q, a) => CM.exportFirm(q, w.blobs, a)), status(403));
  const dana = await signIn('dana');
  const sid = dana.split('=')[1].split('.')[0];
  const r = await fetch(base + '/app/admin/export', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ _csrf: csrfFor(sid), _idem: crypto.randomUUID() }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie: dana } });
  assert.equal(r.status, 200);
  const body = await r.text();
  assert.equal(r.headers.get('x-content-sha256'), sha256(body));
  const x = JSON.parse(body);
  assert.equal(x.manifest.format, 'fido-export/1');
  assert.ok(!x.sections.matters.some((m: any) => m.number === 'M-1007'), 'restricted matter not exported by an owner outside the wall');
  assert.ok(x.manifest.excluded.restricted_matters_not_visible >= 1);
  for (const d of x.sections.document_revisions) assert.equal(sha256(Buffer.from(d.base64, 'base64')), d.sha256);
  assert.doesNotMatch(body, /token_hash|totp|secret_enc|recovery/i);
  assert.match((await (await get('/app/admin/plan', dana)).text()), /Export your data/);
});

test('SaaS billing never references client funds', async () => {
  const fks = await w.db.admin.query(`select tc.table_name, ccu.table_name ref from information_schema.table_constraints tc
    join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name
    where tc.constraint_type = 'FOREIGN KEY' and tc.table_name in ('plans','subscriptions','subscription_events','usage_events','firm_exports','tenant_status_events')`);
  assert.ok(fks.length > 0);
  assert.ok(fks.every((f: any) => ['firms', 'plans'].includes(f.ref)), JSON.stringify(fks));
});
