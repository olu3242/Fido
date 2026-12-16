// B17: early-access operations. Explainable qualification (advisory only), demo scheduling with a
// lead email, outcomes, migration interest as categorical estimates, conversion analytics, purge
// coverage, and platform-only access. Synthetic leads only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import { formToken } from '../src/core/secrets.ts';
import { mockInbox } from '../src/platform/email.ts';
import * as WL from '../src/platform/waitlist.ts';
import { firm, person, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const sid = (cookie: string) => cookie.split('=')[1].split('.')[0];
function post(path: string, fields: Record<string, string | string[]>, cookie?: string) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) body.append(k, x);
  if (cookie) body.set('_csrf', csrfFor(sid(cookie)));
  return fetch(base + path, { method: 'POST', redirect: 'manual', body, headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, ...(cookie ? { cookie } : {}) } });
}
async function signIn(p: string, f: string | null) {
  const r = await post('/app/sign-in', { person: person(p), firm: f ? firm(f) : '' });
  return r.headers.get('set-cookie')!.split(';')[0];
}
const errOf = (r: Response) => new URL(r.headers.get('location') ?? '/', base).searchParams.get('err');
const admin = { firmId: null, personId: '' };
async function newLead(email: string, over: Record<string, string | string[]> = {}) {
  const f = new URLSearchParams();
  const fields = { full_name: 'Quinn Sample', email, firm_name: 'Sample Estate Firm · Test', firm_size: 'solo', role: 'owner', platform: 'clio',
    interests: ['early_access', 'migration'], jurisdiction: 'US-TX', practice_area: 'estate', consent: 'yes', ft: formToken(Date.now() - 5000), ...over };
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) f.append(k, x);
  const v = WL.validate(f);
  assert.ok(v.ok);
  await WL.register(w.db, (v as any).value, base);
  const [r] = await w.db.admin.query(`select id from waitlist_registrations where email = $1`, [email]);
  return r.id as string;
}
/** Verifies through the real link in the (mock) email, as the lead would. */
async function verified(email: string, over: Record<string, string | string[]> = {}) {
  const id = await newLead(email, over);
  const [m] = await mockInbox(w.db, email);
  const t = m.data.text.match(/verify\?token=([\w-]+)/)![1];
  assert.equal(await WL.verify(w.db, t), true);
  return id;
}
const morganTx = <T>(fn: (q: any) => Promise<T>) => w.db.tx({ ...admin, personId: person('morgan') }, fn);
const status = async (id: string) => (await w.db.admin.query(`select status from waitlist_registrations where id = $1`, [id]))[0].status;

test('qualification is explainable and advisory: pilot fit, review, not a fit, consent withdrawn', () => {
  const base = { status: 'email_verified', verified_at: '2026-12-01', practice_area: 'estate', jurisdiction: 'US-TX', firm_size: 'solo', role: 'owner', interests: ['early_access', 'trust'], contact_consent_at: '2026-12-01' };
  const fit = WL.qualify(base);
  assert.equal(fit.score, 100);
  assert.equal(fit.suggestion, 'pilot fit');
  assert.ok(fit.reasons.some(r => /native trust funds stay disabled/.test(r.why)), 'trust interest is answered honestly');
  const other = WL.qualify({ ...base, practice_area: 'lit', jurisdiction: 'US-IL', firm_size: '51+', verified_at: null });
  assert.equal(other.suggestion, 'not a pilot fit now');
  assert.ok(other.reasons.some(r => /outside the proposed pilot jurisdiction/i.test(r.why)));
  assert.equal(WL.qualify({ ...base, practice_area: 'family' }).suggestion, 'pilot fit', '75 points');
  assert.equal(WL.qualify({ ...base, practice_area: 'family', jurisdiction: 'US-IL' }).suggestion, 'review');
  const gone = WL.qualify({ ...base, contact_consent_at: null });
  assert.deepEqual([gone.score, gone.suggestion], [0, 'do not contact']);
});

test('demo scheduling: qualified leads only, one open slot, lead emailed (mock), outcome moves the lead; conversion counts it', async () => {
  const id = await verified('quinn@sample-estate.example');
  const when = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const M = { personId: person('morgan') };
  await assert.rejects(WL.scheduleDemo(w.db, M, id, { when, durationMin: 30, channel: 'video' }), /qualified leads/);
  await morganTx(q => WL.transition(q, id, 'qualified', 'test'));
  await assert.rejects(WL.scheduleDemo(w.db, M, id, { when: new Date(Date.now() - 60_000).toISOString(), durationMin: 30, channel: 'video' }), /15 minutes ahead/);
  await assert.rejects(WL.scheduleDemo(w.db, M, id, { when, durationMin: 500, channel: 'video' }), /15–120/);
  await assert.rejects(WL.scheduleDemo(w.db, M, id, { when, durationMin: 30, channel: 'carrier pigeon' }), /video or phone/);
  await assert.rejects(WL.scheduleDemo(w.db, { personId: person('dana') }, id, { when, durationMin: 30, channel: 'video' }), /Platform|not|Unknown/i, 'firm owners are not platform administrators');

  const first = await WL.scheduleDemo(w.db, M, id, { when, durationMin: 30, channel: 'video' });
  assert.equal(first.emailed, true);
  assert.equal(await status(id), 'demo_scheduled');
  const [mail] = await mockInbox(w.db, 'quinn@sample-estate.example');
  assert.match(mail.data.subject, /Proposed time/);
  assert.match(mail.data.text, /team proposes/);
  assert.match(mail.data.text, /No calendar booking is confirmed/);
  assert.doesNotMatch(mail.data.text, /demonstration is scheduled|booking is confirmed without|meeting is confirmed/i);
  assert.match(mail.data.text, /do not send client or matter information/);
  const [pm] = await w.db.admin.query(`select mode from platform_messages where kind = 'demo_scheduled'`);
  assert.equal(pm.mode, 'mock', 'simulated delivery is recorded as mock');

  const later = new Date(Date.now() + 4 * 86_400_000).toISOString();
  await WL.scheduleDemo(w.db, M, id, { when: later, durationMin: 45, channel: 'phone' });
  const demos = await w.db.admin.query(`select status from waitlist_demos where registration_id = $1 order by created_at`, [id]);
  assert.deepEqual(demos.map((d: any) => d.status), ['cancelled', 'scheduled'], 'rescheduling cancels the old slot');

  await morganTx(q => WL.recordDemoOutcome(q, id, 'completed', 'Walkthrough of the estate workflow'));
  assert.equal(await status(id), 'demo_completed');
  await assert.rejects(morganTx(q => WL.recordDemoOutcome(q, id, 'completed', '')), /No scheduled demonstration/);
  const conv = await morganTx(q => WL.conversion(q));
  assert.equal(conv.demoAttendance, 100);
  assert.ok(conv.stages.find((s: any) => s.stage === 'demo_completed')!.reached >= 1);
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), personId: person('dana') }, q => WL.conversion(q)), 'firms cannot read pipeline analytics');
});

test('withdrawn contact consent: no demonstration email is sent', async () => {
  const id = await verified('quiet@sample-estate.example');
  await morganTx(q => WL.transition(q, id, 'qualified', 'test'));
  await w.db.admin.query(`alter table waitlist_registrations disable trigger user`);
  await w.db.admin.query(`update waitlist_registrations set contact_consent_at = null where id = $1`, [id]);
  await w.db.admin.query(`alter table waitlist_registrations enable trigger user`);
  const r = await WL.scheduleDemo(w.db, { personId: person('morgan') }, id, { when: new Date(Date.now() + 86_400_000).toISOString(), durationMin: 30, channel: 'video' });
  assert.equal(r.emailed, false);
  assert.equal((await mockInbox(w.db, 'quiet@sample-estate.example')).filter((m: any) => m.data.kind === 'demo_scheduled').length, 0);
});

test('migration interest: categorical estimates only, moves the lead to assessment; purge removes demos and migration profiles', async () => {
  const id = await verified('mig@sample-estate.example');
  await morganTx(q => WL.transition(q, id, 'qualified', 'test'));
  const f = (o: Record<string, string | string[]>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) p.append(k, x); return p; };
  const ok = { source_platform: 'clio', matters_estimate: '100-1k', documents_estimate: '10-100gb', data_kinds: ['matters', 'documents', 'trust_history'], export_available: 'unknown', target_window: '1-3m' };
  await assert.rejects(morganTx(q => WL.recordMigrationInterest(q, person('morgan'), id, f({ ...ok, matters_estimate: 'lots' }))), /listed options/);
  await assert.rejects(morganTx(q => WL.recordMigrationInterest(q, person('morgan'), id, f({ ...ok, data_kinds: ['client_ssn'] }))), /listed options/);
  await morganTx(q => WL.recordMigrationInterest(q, person('morgan'), id, f({ ...ok, client_name: 'Should be ignored', notes: 'ignored' })));
  assert.equal(await status(id), 'migration_assessment');
  const [m] = await w.db.admin.query(`select * from waitlist_migration_interest where registration_id = $1`, [id]);
  assert.deepEqual(m.data_kinds, ['matters', 'documents', 'trust_history']);
  assert.ok(!JSON.stringify(m).includes('Should be ignored'), 'no free text is stored');
  const cols = (await w.db.admin.query(`select column_name from information_schema.columns where table_name = 'waitlist_migration_interest' and data_type = 'text'`)).map((c: any) => c.column_name);
  for (const c of cols) assert.ok((await w.db.admin.query(`select 1 from information_schema.check_constraints cc join information_schema.constraint_column_usage u using (constraint_name) where u.table_name = 'waitlist_migration_interest' and u.column_name = $1`, [c])).length, `${c} is constrained to listed values`);

  // Purge: a declined lead past the retention window loses its demo notes and migration profile.
  await WL.scheduleDemo(w.db, { personId: person('morgan') }, id, { when: new Date(Date.now() + 86_400_000).toISOString(), durationMin: 30, channel: 'video' }).catch(() => {});
  await w.db.admin.query(`insert into waitlist_demos(id, registration_id, scheduled_for, duration_min, channel, scheduled_by, status, outcome_note) values (gen_random_uuid(), $1, now(), 30, 'video', $2, 'completed', 'note')`, [id, person('morgan')]);
  await morganTx(q => WL.transition(q, id, 'declined', 'test'));
  await w.db.admin.query(`alter table waitlist_registrations disable trigger user`);
  await w.db.admin.query(`update waitlist_registrations set updated_at = now() - interval '200 days' where id = $1`, [id]);
  await w.db.admin.query(`alter table waitlist_registrations enable trigger user`);
  await w.db.admin.query(`select waitlist_purge()`);
  assert.equal((await w.db.admin.query(`select 1 from waitlist_demos where registration_id = $1`, [id])).length, 0);
  assert.equal((await w.db.admin.query(`select 1 from waitlist_migration_interest where registration_id = $1`, [id])).length, 0);
});

test('HTTP: platform administrators schedule and record from the lead page; firm users and forged posts are refused', async () => {
  const id = await verified('http@sample-estate.example');
  const morgan = await signIn('morgan', null);
  const L = `/app/platform/waitlist/${id}`;
  assert.equal(errOf(await post(L + '/status', { to: 'qualified', note: 'fit' }, morgan)), null);
  const page = await (await fetch(base + L, { headers: { cookie: morgan } })).text();
  assert.match(page, /Pilot fit: \d+\/100/);
  assert.match(page, /Advisory only/);
  assert.match(page, /Propose demo time/);
  assert.match(page, /No calendar booking is confirmed/);
  const when = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 16);
  assert.equal(errOf(await post(L + '/demo', { when, duration: '30', channel: 'video' }, morgan)), null);
  assert.equal(await status(id), 'demo_scheduled');
  const proposed = await (await fetch(base + L, { headers: { cookie: morgan } })).text();
  assert.match(proposed, /Time proposed/);
  assert.match(proposed, /Update proposed time/);
  assert.match(proposed, /No calendar booking is confirmed/);
  assert.doesNotMatch(proposed, />Demo scheduled<|>Scheduled</);
  assert.match(errOf(await post(L + '/demo', { when: 'yesterday', duration: '30', channel: 'video' }, morgan)) ?? '', /date and time/);
  assert.equal(errOf(await post(L + '/demo-outcome', { outcome: 'completed', note: 'ok' }, morgan)), null);
  assert.equal(errOf(await post(L + '/migration', { source_platform: 'clio', matters_estimate: 'lt100', documents_estimate: 'lt10gb', data_kinds: 'contacts', export_available: 'yes', target_window: 'lt1m' }, morgan)), null);
  assert.equal(await status(id), 'migration_assessment');
  const queue = await (await fetch(base + '/app/platform/waitlist', { headers: { cookie: morgan } })).text();
  assert.match(queue, /Conversion/);
  assert.match(queue, /Demonstration attendance: <b>\d+%/);
  const dana = await signIn('dana', 'juniper');
  const r = await post(L + '/demo', { when, duration: '30', channel: 'video' }, dana);
  assert.ok([403, 404].includes(r.status) || /err=/.test(r.headers.get('location') ?? ''), `firm owner → ${r.status}`);
  assert.equal((await fetch(base + L, { headers: { cookie: dana }, redirect: 'manual' })).status === 200, false, 'firm owner cannot open the lead');
  const forged = await fetch(base + L + '/demo', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ when, duration: '30', channel: 'video', _csrf: 'x' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie: morgan } });
  assert.equal(forged.status, 403);
});
