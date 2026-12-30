import { legacyPractice } from './helpers.ts';
let practiceChoice: {workflowTemplateId:string;expectedTemplateHash:string};
// B12 gap closure: office-scoped access (G26), escalation policies (G19), public intake (G04),
// report builder (G20), clause assembly (G21), versioned policy editor (G29), alerts + request IDs (G39).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as F from '../src/admin/firm.ts';
import * as PI from '../src/workflow/public_intake.ts';
import * as ESC from '../src/ops/escalations.ts';
import * as REP from '../src/ops/reports.ts';
import * as O from '../src/workflow/ops.ts';
import * as B from '../src/billing/billing.ts';
import * as OPS from '../src/ops/health.ts';
import * as R from '../src/workspaces/read.ts';
import { formToken } from '../src/core/secrets.ts';
import type { Q } from '../src/db/client.ts';
import { firm, matter, person, sess, visibleNumbers, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world(); practiceChoice = await legacyPractice(w);
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const run = <T>(p: string, fn: (q: Q, a: any) => Promise<T>, f = 'juniper') => W.inCommand(w.db, sess(p, f), async q => fn(q, (await R.loadActor(q, person(p)))!));
const one = async (sql: string, p: unknown[] = []) => (await w.db.admin.query(sql, p))[0];
const status = (n: number) => (e: any) => e?.status === n;

test('G26 office scope: opt-in; narrows managers to their office; owners, assignees and the restricted wall unchanged', async () => {
  const east = await run('dana', (q, a) => F.addOffice(q, a, { name: 'East office (sample)', jurisdiction: 'US-TX', timezone: 'America/Chicago' }).then(() => q.query(`select id from offices where name like 'East%'`)).then(r => r[0].id));
  const west = await run('dana', (q, a) => F.addOffice(q, a, { name: 'West office (sample)', jurisdiction: 'US-TX', timezone: 'America/Chicago' }).then(() => q.query(`select id from offices where name like 'West%'`)).then(r => r[0].id));
  await w.db.admin.query(`update memberships set office_id = $1 where person_id = $2`, [east, person('priya')]);
  await run('dana', (q, a) => F.setMatterOffice(q, a, matter('m1005'), west));
  await run('dana', (q, a) => F.setMatterOffice(q, a, matter('m1006'), east));
  const before = await visibleNumbers(w, 'priya');
  assert.ok(before.includes('M-1005') && before.includes('M-1006'), 'scope off: firm-wide for managers');
  await assert.rejects(run('priya', (q, a) => F.setAccessPolicy(q, a, true)), status(403), 'owner decision');
  await run('dana', (q, a) => F.setAccessPolicy(q, a, true));
  const after = await visibleNumbers(w, 'priya');
  assert.ok(!after.includes('M-1005'), 'other office hidden');
  assert.ok(after.includes('M-1006') && after.includes('M-1004'), 'own office and no-office matters stay');
  assert.ok(!after.includes('M-1007'), 'restricted stays hidden');
  assert.ok((await visibleNumbers(w, 'dana')).includes('M-1005'), 'owner oversight unchanged');
  assert.ok((await visibleNumbers(w, 'ortega')).includes('M-1005'), 'the assigned lawyer keeps access');
  // A grant still opens it; revoking closes it again.
  await run('ortega', (q, a) => F.grantAccess(q, a, matter('m1005'), person('priya'), 'Covering the West office (sample)'));
  assert.ok((await visibleNumbers(w, 'priya')).includes('M-1005'));
  await run('ortega', (q, a) => F.revokeAccess(q, a, matter('m1005'), person('priya')));
  assert.ok(!(await visibleNumbers(w, 'priya')).includes('M-1005'));
  await run('dana', (q, a) => F.setAccessPolicy(q, a, false));
  assert.ok((await visibleNumbers(w, 'priya')).includes('M-1005'), 'policy versions apply immediately');
  const h = await run('priya', (q, a) => F.policyHistory(q, a));
  assert.deepEqual(h.filter((x: any) => x.key === 'access').map((x: any) => x.value.office_scoped), [false, true]);
});

test('G19 escalations: only people who can see the matter, once per item; restricted matters never leak', async () => {
  await assert.rejects(run('lee', (q, a) => ESC.add(q, a, { trigger: 'deadline_unverified', afterHours: 1, notify: 'owner' })), status(403));
  await assert.rejects(run('priya', (q, a) => ESC.add(q, a, { trigger: 'deadline_unverified', afterHours: 0, notify: 'owner' })), status(400));
  await run('priya', (q, a) => ESC.add(q, a, { trigger: 'deadline_unverified', afterHours: 2, notify: 'owner' }));
  await run('priya', (q, a) => ESC.add(q, a, { trigger: 'deadline_unverified', afterHours: 2, notify: 'responsible_lawyer' }));
  const ins = (m: string, title: string, hoursAgo: number) => w.db.admin.query(`insert into deadlines(id, firm_id, matter_id, title, due_on, timezone, status, source, created_at)
    values (gen_random_uuid(), $1, $2, $3, current_date + 10, 'America/Chicago', 'candidate', 'manual', now() - make_interval(hours => $4))`, [firm('juniper'), matter(m), title, hoursAgo]);
  await ins('m1005', 'Escalation probe open (sample)', 5);
  await ins('m1007', 'Escalation probe restricted (sample)', 5);
  await ins('m1006', 'Escalation probe fresh (sample)', 0);
  const before = Number((await one(`select count(*) n from notifications`)).n);
  await ESC.sweep(w.db);
  const got = await w.db.admin.query(`select p.display_name who, n.body from notifications n join persons p on p.id = n.recipient_id where n.body like 'Escalation:%probe%' order by 1, 2`);
  assert.ok(got.some(g => /Dana/.test(g.who) && /open/.test(g.body)), JSON.stringify(got));
  assert.ok(got.some(g => /Ortega/.test(g.who) && /open/.test(g.body)));
  assert.ok(got.some(g => /Okafor/.test(g.who) && /restricted/.test(g.body)), 'the restricted matter\'s own responsible lawyer');
  assert.ok(!got.some(g => /Dana/.test(g.who) && /restricted/.test(g.body)), 'owners are not told about restricted matters');
  assert.ok(!got.some(g => /fresh/.test(g.body)), 'not yet due');
  await ESC.sweep(w.db);
  assert.equal(Number((await one(`select count(*) n from notifications`)).n), before + got.length, 'idempotent');
  assert.ok(await one(`select 1 from audit_events where action = 'escalation.sent'`));
});

test('G04 public intake: off by default, private link, generic answers, dedup, staff acceptance creates one inquiry', async () => {
  const form = (o: Record<string, string>) => new URLSearchParams({ ft: formToken(Date.now() - 5000), website: '', name: 'Pat Public (sample)', email: 'pat.public@example.test', phone: '', area: 'Estate planning', summary: 'Would like help with a simple will (sample).', consent: 'yes', ...o });
  const post = (t: string, b: URLSearchParams) => fetch(`${base}/intake/${t}`, { method: 'POST', body: b, headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  assert.equal((await post('x'.repeat(24), form({}))).status, 404, 'no firm has it on');
  await assert.rejects(run('priya', (q, a) => F.setIntakePolicy(q, a, true)), status(403));
  const t = (await run('dana', (q, a) => F.setIntakePolicy(q, a, true)))!;
  assert.match(await (await fetch(`${base}/intake/${t}`)).text(), /does not make you a client/);
  assert.equal((await post(t, form({ consent: '' }))).status, 400);
  assert.equal((await post(t, form({}))).status, 200);
  assert.equal((await post(t, form({ name: 'Pat Again (sample)' }))).status, 200, 'same answer for a duplicate');
  assert.equal((await post(t, form({ website: 'http://spam.example' }))).status, 200, 'honeypot: same answer, nothing stored');
  const rows = await w.db.admin.query(`select id, name, status from public_intake_submissions`);
  assert.equal(rows.length, 1, 'dedup by email while open; honeypot dropped');
  assert.equal(Number((await one(`select count(*) n from audit_events where action = 'inquiry.created' and data->>'request_key' like 'public:%'`)).n), 0, 'nothing becomes a matter on its own');
  await assert.rejects(run('lee', (q, a) => PI.queue(q, a)), status(403));
  assert.equal((await run('lee', q => q.query(`select * from public_intake_submissions`))).length, 0, 'RLS');
  assert.equal((await run('hank', q => q.query(`select * from public_intake_submissions`), 'cedar')).length, 0, 'other firm');
  const mid = await run('jordan', (q, a) => PI.accept(q, w.blobs, a, rows[0].id, practiceChoice));
  await assert.rejects(run('jordan', (q, a) => PI.accept(q, w.blobs, a, rows[0].id, practiceChoice)), status(409));
  const m = await one(`select stage, title from matters where id = $1`, [mid]);
  assert.equal(m.stage, 'inquiry');
  // Rotating the link: the old one stops working.
  const t2 = (await run('dana', (q, a) => F.setIntakePolicy(q, a, true)))!;
  assert.notEqual(t2, t);
  assert.equal((await post(t, form({ email: 'other@example.test' }))).status, 404);
  await run('dana', (q, a) => F.setIntakePolicy(q, a, false));
  assert.equal((await post(t2, form({ email: 'other@example.test' }))).status, 404);
  assert.equal(await PI.submit(w.db, t2, PI.validate(form({ email: 'z@example.test' })).ok ? (PI.validate(form({ email: 'z@example.test' })) as any).value : null), 'unavailable');
});

test('G20 reports: fixed datasets, columns and filters; RLS decides rows; CSV is formula-safe and audited', async () => {
  const def = { dataset: 'matters', columns: ['number', 'client', 'stage'], filters: {} };
  const dana = await run('dana', (q, a) => REP.run(q, a, def));
  assert.ok(dana.rows.some(r => r[0] === 'M-1004') && !dana.rows.some(r => r[0] === 'M-1007') && !dana.rows.some(r => r[0] === 'C-2001'));
  const ava = await run('ava', (q, a) => REP.run(q, a, def));
  assert.ok(ava.rows.some(r => r[0] === 'M-1007'), 'assigned paralegal sees the restricted matter in reports too');
  await assert.rejects(run('dana', (q, a) => REP.run(q, a, { ...def, columns: ['number', 'm.id; drop table matters'] })), status(400));
  await assert.rejects(run('dana', (q, a) => REP.run(q, a, { ...def, filters: { stage: "x' or 1=1" } })), status(400));
  await assert.rejects(run('dana', (q, a) => REP.run(q, a, { ...def, filters: { opened_from: 'yesterday' } })), status(400));
  await assert.rejects(run('jordan', (q, a) => REP.run(q, a, { dataset: 'invoices', columns: ['number'], filters: {} })), status(403));
  const active = await run('dana', (q, a) => REP.run(q, a, { ...def, filters: { stage: 'active' } }));
  assert.ok(active.rows.length > 0 && active.rows.every(r => r[2] === 'active'));
  await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, requestKey: 'report-formula-0001', clientName: '=HYPERLINK("http://x") (sample)', parties: [], adverse: [], notes: 'SAMPLE.' }));
  const csv = await run('dana', (q, a) => REP.csv(q, a, def));
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/x""\) \(sample\)"/);
  assert.ok(await one(`select 1 from audit_events where action = 'report.exported'`));
  await assert.rejects(run('lee', (q, a) => REP.save(q, a, 'Lee report', def)), status(403));
  await run('rosa', (q, a) => REP.save(q, a, 'Active matters', { ...def, filters: { stage: 'active' } }));
  await assert.rejects(run('rosa', (q, a) => REP.save(q, a, 'Active matters', def)), status(409));
  assert.equal((await run('hank', q => REP.saved(q), 'cedar')).length, 0);
});

test('G21 clause assembly: versioned clauses, conditions from matter data, provenance, team only', async () => {
  await assert.rejects(run('lee', (q, a) => O.saveClause(q, a, { key: 'scope', title: 'Scope', body: 'x' })), status(403));
  await assert.rejects(run('priya', (q, a) => O.saveClause(q, a, { key: 'scope', title: 'Scope', body: 'Hi {{client.ssn}}' })), status(400));
  await assert.rejects(run('priya', (q, a) => O.saveClause(q, a, { key: 'scope', title: 'Scope', body: 'x', condition: { eval: 'true' } })), status(400));
  const make=async (key:string,body:string,condition?:unknown)=>{
    const version=await run('priya',(q,a)=>O.saveClause(q,a,{key,title:'Sample '+key,body,condition}));
    const row=await one('select * from document_clauses where firm_id=$1 and key=$2 and version=$3',[firm('juniper'),key,version]);
    await assert.rejects(run('priya',(q,a)=>O.publishClause(q,a,key,version,row.content_hash)),status(409));
    await assert.rejects(run('priya',(q,a)=>O.reviewClause(q,a,key,version,row.content_hash)),status(403));
    await run('ortega',(q,a)=>O.reviewClause(q,a,key,version,row.content_hash));
    await run('priya',(q,a)=>O.publishClause(q,a,key,version,row.content_hash));
    return O.clauseRef({key:row.key,version:row.version,content_hash:row.content_hash});
  };
  const old=await make('scope','Old scope for {{client.name}}.');
  const scope=await make('scope','Scope for {{client.name}} on {{matter.number}} (sample).',{practice_area:'estate_flat_fee'});
  const adverse=await make('adverse_notice','Notice (sample).',{has_adverse_parties:true});
  const immigration=await make('immigration_only','Terms (sample).',{practice_area:'immigration'});
  const state=await make('texas_only','Sample state clause.',{jurisdiction:'US-TX'});
  // B39-A: owner maintenance can read every revision, without relaxing request RLS.
  assert.equal((await one(`select row_security_active('public.document_clauses') active`)).active,false);
  assert.equal(Number((await one(`select count(*) n from document_clauses`)).n),5);
  assert.equal((await run('ortega',q=>q.query(`select row_security_active('public.document_clauses') active`)))[0].active,true);
  assert.equal((await run('ortega',q=>q.query('select key from document_clauses'))).length,5);
  assert.equal((await one("select status from document_clauses where key='scope' and version=1")).status,'retired');
  assert.deepEqual((await run('ortega',(q,a)=>O.applicableClauses(q,a,matter('m1005')))).rows.map(r=>O.clauseRef({key:r.key,version:r.version,content_hash:r.content_hash})),[scope]);
  await assert.rejects(run('lee', (q, a) => O.assembleDocument(q, w.blobs, a, matter('m1005'), { title: 'Engagement terms', selections: [scope] })), (e: any) => [403, 404].includes(e.status));
  await run('ortega', (q, a) => F.grantAccess(q, a, matter('m1005'), person('lee'), 'Second opinion (sample)'));
  await assert.rejects(run('lee', (q, a) => O.assembleDocument(q, w.blobs, a, matter('m1005'), { title: 'Engagement terms', selections: [scope] })), (e: any) => e.status === 403 && /matter team/.test(e.message));
  await run('ortega', (q, a) => F.revokeAccess(q, a, matter('m1005'), person('lee')));
  await assert.rejects(run('ortega', (q, a) => O.assembleDocument(q, w.blobs, a, matter('m1005'), { title: 'Engagement terms', selections: ['nope'] })), status(400));
  for (const invalid of [old,adverse,immigration,state]) await assert.rejects(run('ortega',(q,a)=>O.assembleDocument(q,w.blobs,a,matter('m1005'),{title:'Engagement terms',selections:[invalid]})),status(409));
  const r = await run('ortega', (q, a) => O.assembleDocument(q, w.blobs, a, matter('m1005'), { title: 'Engagement terms', selections: [scope] }));
  assert.deepEqual(r.included,['scope v2']);
  const d = await one(`select d.title, d.kind, v.storage_key from documents d join document_revisions v on v.document_id = d.id and v.revision = d.current_revision where d.id = $1`, [r.documentId]);
  assert.equal(d.kind, 'draft');
  const text = (await w.blobs.get(firm('juniper'), d.storage_key)).toString('utf8');
  assert.match(text, /Scope for .* on M-1005 \(sample\)\./);
  assert.match(text, /Assembled from clauses: scope v2\. Draft for lawyer review/);
  assert.doesNotMatch(text, /Old scope/);
  const ev=await one("select data from audit_events where subject_id=$1 and action='document.assembled'",[r.documentId]);
  assert.equal(ev.data.provenance[0].hash,scope.split(':')[2]);
  assert.equal(ev.data.provenance[0].reviewedBy,person('ortega'));
  // The raw request role cannot bypass the catalogue transition guard.
  const draftVersion=await run('dana',(q,a)=>O.saveClause(q,a,{key:'self_review',title:'Synthetic self-review test',body:'Sample only.'}));
  const draft=await one("select content_hash from document_clauses where key='self_review'");
  await assert.rejects(run('dana',(q,a)=>O.reviewClause(q,a,'self_review',draftVersion,draft.content_hash)),status(403));
  await assert.rejects(run('dana',q=>q.query("update document_clauses set status='active',published_by=app_person(),published_at=now() where key='self_review'")),/independent attorney review/);
  await assert.rejects(run('priya',q=>q.query("update document_clauses set body='Changed' where key='scope'")),/permission denied/);
  assert.equal((await run('rosa',q=>q.query('select key from document_clauses'))).length,0);
  assert.equal((await run('hank',q=>q.query('select key from document_clauses'),'cedar')).length,0);
  assert.equal((await w.db.tx({firmId:firm('juniper'),system:true},q=>q.query('select key from document_clauses'))).length,0);
  await run('priya',(q,a)=>O.retireClause(q,a,'scope',2,scope.split(':')[2]));
  assert.equal((await w.blobs.get(firm('juniper'),d.storage_key)).toString('utf8'),text);

});

test('G29 policy editor: firm-wide invoice owner threshold, versioned, owner-only; workflow versions can override', async () => {
  await assert.rejects(run('priya', (q, a) => F.setApprovalPolicy(q, a, ['open_matter'], { invoiceOwnerOverCents: 1000 })), status(403));
  await assert.rejects(run('dana', (q, a) => F.setApprovalPolicy(q, a, ['open_matter'], { invoiceOwnerOverCents: -1 })), status(400));
  await run('dana', (q, a) => F.setApprovalPolicy(q, a, ['open_matter'], { invoiceOwnerOverCents: 1000 }));
  const inv = await run('rosa', (q, a) => B.draftInvoice(q, a, matter('m1005'), { type: 'flat', flatCents: 5000, description: 'Flat fee (sample)' }));
  await assert.rejects(run('ortega', (q, a) => B.approveInvoice(q, a, inv.id, inv.hash)), (e: any) => e.status === 403 && /owner to approve/.test(e.message));
  await run('dana', (q, a) => B.approveInvoice(q, a, inv.id, inv.hash));
  const h = await run('dana', (q, a) => F.policyHistory(q, a));
  assert.ok(h.some((x: any) => x.key === 'approvals' && x.value.invoice_owner_over_cents === 1000));
  assert.ok(h.every((x: any) => !('token_hash' in x.value)), 'intake link hashes never shown');
  await run('dana', (q, a) => F.setApprovalPolicy(q, a, ['open_matter']));
  const inv2 = await run('rosa', (q, a) => B.draftInvoice(q, a, matter('m1005'), { type: 'flat', flatCents: 6000, description: 'Second flat fee (sample)' }));
  await run('ortega', (q, a) => B.approveInvoice(q, a, inv2.id, inv2.hash));
});

test('G39 alerts open once, route to a signed webhook (or record "not configured"), and resolve; request IDs on responses', async () => {
  for (let i = 0; i < 5; i++) await w.db.admin.query(`insert into security_events(kind, status, method, path) values ('server_error', 500, 'GET', '/app/x')`);
  const calls: { url: string; body: string; sig: string }[] = [];
  const env = { FIDO_ALERT_WEBHOOK_URL: 'https://alerts.example.test/hook', FIDO_ALERT_WEBHOOK_SECRET: 'test-secret' } as any;
  const post = async (url: string, body: string, sig: string) => { calls.push({ url, body, sig }); return 204; };
  assert.deepEqual((await OPS.evaluateAlerts(w.db, { env, post, workerExpected: false })).opened, ['server_errors']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sig, createHmac('sha256', 'test-secret').update(calls[0].body).digest('hex'));
  assert.deepEqual(Object.keys(JSON.parse(calls[0].body).detail).sort(), ['beat_age_s', 'dead_jobs_1h', 'security_events_15m', 'server_errors_15m', 'webhook_rejections_15m', 'worker_ready']);
  assert.equal(JSON.parse(calls[0].body).detail.worker_ready, null, 'file-derived worker diagnostics are not transmitted');
  assert.equal((await OPS.evaluateAlerts(w.db, { env, post })).opened.length, 0, 'one open alert per kind');
  assert.equal(calls.length, 1);
  const st = await OPS.evaluateAlerts(w.db, { env: {}, workerExpected: true });
  assert.ok(st.opened.includes('worker_stale'));
  assert.equal((await one(`select delivery from ops_alerts where kind = 'worker_stale'`)).delivery, 'not_configured');
  await w.db.admin.query(`delete from security_events where kind = 'server_error'`);
  assert.ok((await OPS.evaluateAlerts(w.db, { env, post })).resolved.includes('server_errors'));
  assert.ok((await one(`select resolved_at from ops_alerts where kind = 'server_errors'`)).resolved_at);
  for (let i = 0; i < 5; i++) await w.db.admin.query(`insert into security_events(kind, status, method, path) values ('server_error', 500, 'GET', '/app/x')`);
  assert.deepEqual((await OPS.evaluateAlerts(w.db, { env, post })).opened, ['server_errors'], 'a new incident after resolution opens a new alert');
  assert.equal(calls.length, 2);
  await w.db.admin.query(`delete from security_events where kind = 'server_error'`);
  assert.equal((await run('dana', q => q.query(`select * from ops_alerts`))).length, 0, 'tenants never see platform alerts');
  const r1 = await fetch(base + '/healthz');
  assert.match(r1.headers.get('x-request-id')!, /^[0-9a-f-]{36}$/);
  assert.equal((await fetch(base + '/healthz', { headers: { 'x-request-id': 'trace-abc-12345' } })).headers.get('x-request-id'), 'trace-abc-12345');
  assert.notEqual((await fetch(base + '/healthz', { headers: { 'x-request-id': 'bad id <script>' } })).headers.get('x-request-id'), 'bad id <script>');
});
