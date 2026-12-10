// B04 matter operations: uploads/versioning, templates, search, task dependencies/recurrence,
// workload, notes, source-linked deadlines and reminders, calendar, legal holds, retention purge.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as O from '../src/workflow/ops.ts';
import * as R from '../src/workspaces/read.ts';
import type { Q } from '../src/db/client.ts';
import { doc, firm, matter, person, sess, world, type World } from './helpers.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const run = <T>(p: string, fn: (q: Q, a: any) => Promise<T>) => W.inCommand(w.db, sess(p), async q => fn(q, (await R.loadActor(q, person(p)))!));
const one = async (sql: string, p: unknown[] = []) => (await w.db.admin.query(sql, p))[0];
const status = (n: number) => (e: any) => e?.status === n;
const PDF = Buffer.from('%PDF-1.4\n% SAMPLE (fictional)\n%%EOF\n');
const txt = (s: string) => ({ filename: 'note.txt', contentType: 'text/plain', bytes: Buffer.from(s) });
const iso = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

async function signIn(p: string) {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: firm('juniper') }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  return r.headers.get('set-cookie')!.split(';')[0];
}

test('upload over HTTP (multipart): type checked by content, encrypted, versioned; new version invalidates bound candidate deadlines', async () => {
  const lee = await signIn('lee');
  const up = async (file: Blob, name: string, extra: Record<string, string> = {}, csrf = true) => {
    const fd = new FormData();
    if (csrf) fd.set('_csrf', csrfFor(lee.split('=')[1].split('.')[0]));
    fd.set('_idem', crypto.randomUUID());
    for (const [k, v] of Object.entries(extra)) fd.set(k, v);
    fd.set('file', file, name);
    const r = await fetch(`${base}/app/matters/${matter('m1004')}/ops/upload`, { method: 'POST', redirect: 'manual', body: fd, headers: { origin: base, cookie: lee } });
    return { status: r.status, msg: new URL(r.headers.get('location') ?? '/', base).searchParams.get('err') ?? new URL(r.headers.get('location') ?? '/', base).searchParams.get('ok') };
  };
  assert.equal((await up(new Blob([PDF], { type: 'application/pdf' }), 'will.pdf', {}, false)).status, 403, 'CSRF');
  assert.match((await up(new Blob(['not a pdf'], { type: 'application/pdf' }), 'fake.pdf')).msg!, /does not match its type/);
  assert.match((await up(new Blob(['MZ'], { type: 'application/x-msdownload' }), 'x.exe')).msg!, /Allowed types/);
  assert.match((await up(new Blob([PDF], { type: 'application/pdf' }), 'Draft will (sample).pdf', { title: 'Draft will (sample)' })).msg!, /Uploaded/);
  const d = await one(`select id, current_revision from documents where title = 'Draft will (sample)'`);
  assert.equal(d.current_revision, 1);
  const rev = await one(`select storage_key, content_type, sha256 from document_revisions where document_id = $1`, [d.id]);
  assert.equal(rev.content_type, 'application/pdf');
  assert.deepEqual(await w.blobs.get(firm('juniper'), rev.storage_key), PDF);
  // The seeded letter carries a candidate deadline; a new version of it invalidates the candidate.
  const letter = doc('m1004', 'letter');
  const cand = await one(`select id from deadlines where source_document_id = $1 and status = 'candidate'`, [letter]);
  assert.match((await up(new Blob(['SAMPLE LETTER revision 2 (fictional)'], { type: 'text/plain' }), 'letter.txt', { document: letter })).msg!, /Uploaded/);
  assert.equal((await one(`select status from deadlines where id = $1`, [cand.id])).status, 'invalidated');
  assert.equal(await one(`select current_revision r from documents where id = $1`, [letter]).then(r => r.r), 2);
});

test('document search respects the wall; templates merge only known fields', async () => {
  const lee = await run('lee', q => O.searchDocuments(q, 'memo'));
  assert.equal(lee.length, 0, 'restricted M-1007 memo hidden from Lee');
  const sam = await run('sam', q => O.searchDocuments(q, 'memo'));
  assert.ok(sam.some((d: any) => d.number === 'M-1007'));
  await assert.rejects(run('dana', (q, a) => O.saveTemplate(q, a, 'cover_letter', 'Cover letter', 'correspondence', 'Dear {{client.ssn}}')), /Unknown merge field/);
  await assert.rejects(run('lee', (q, a) => O.saveTemplate(q, a, 'cover_letter', 'Cover letter', 'correspondence', 'x')), status(403));
  assert.equal(await run('dana', (q, a) => O.saveTemplate(q, a, 'cover_letter', 'Cover letter', 'correspondence', 'SAMPLE\nRe: {{matter.number}} {{matter.title}}\nDear {{client.name}}, from {{firm.name}}.')), 1);
  assert.equal(await run('dana', (q, a) => O.saveTemplate(q, a, 'cover_letter', 'Cover letter', 'correspondence', 'SAMPLE v2 for {{client.name}} on {{matter.number}}')), 2);
  const r = await run('lee', (q, a) => O.instantiateTemplate(q, w.blobs, a, matter('m1004'), 'cover_letter'));
  const key = (await one(`select storage_key from document_revisions where document_id = $1`, [r.documentId])).storage_key;
  const text = (await w.blobs.get(firm('juniper'), key)).toString();
  assert.match(text, /^SAMPLE v2 for .+ on M-1004$/);
});

test('tasks: prerequisites enforced in the database, no cycles; recurrence creates the next occurrence', async () => {
  const m = matter('m1004');
  const a = await run('lee', (q, x) => W.createTask(q, x, m, 'Collect asset list (sample)', person('lee'), iso(3), false));
  const b = await run('lee', (q, x) => W.createTask(q, x, m, 'Draft schedule A (sample)', person('lee'), iso(5), false));
  await run('lee', (q, x) => O.addDependency(q, x, b, a));
  await assert.rejects(run('lee', (q, x) => O.addDependency(q, x, a, b)), /cycle/);
  await assert.rejects(run('lee', (q, x) => W.completeTask(q, x, b)), /blocked by an open prerequisite/);
  await assert.rejects(w.db.admin.query(`update tasks set status = 'done' where id = $1`, [b]), /blocked by an open prerequisite/, 'even the owner connection');
  await run('lee', (q, x) => W.completeTask(q, x, a));
  await run('lee', (q, x) => W.completeTask(q, x, b));
  const r = await run('lee', (q, x) => W.createTask(q, x, m, 'Weekly client update (sample)', person('lee'), '2027-01-04', false));
  await run('lee', (q, x) => O.setRecurrence(q, x, r, 'weekly'));
  await run('lee', (q, x) => W.completeTask(q, x, r));
  const next = await one(`select due_on::text due, status, recurrence, recurrence_of from tasks where recurrence_of = $1`, [r]);
  assert.deepEqual([next.due, next.status, next.recurrence], ['2027-01-11', 'open', 'weekly']);
  assert.equal((await run('priya', (q, x) => O.workload(q, x))).length > 0, true);
  await assert.rejects(run('lee', (q, x) => O.workload(q, x)), status(403));
});

test('internal notes: team only, never visible to finance', async () => {
  await run('lee', (q, a) => O.addNote(q, a, matter('m1004'), 'Privileged: client may revise beneficiaries (sample).'));
  await assert.rejects(run('rosa', (q, a) => O.addNote(q, a, matter('m1004'), 'x')), status(403));
  const seen = await w.db.tx({ firmId: firm('juniper'), personId: person('rosa') }, q => q.query(`select count(*)::int n from matter_notes`));
  assert.equal(seen[0].n, 0);
});

test('source-linked deadline → lawyer verification → reminders once → calendar feed', async () => {
  const m = matter('m1004');
  const up = await run('lee', (q, a) => O.uploadDocument(q, w.blobs, a, m, txt('SAMPLE court notice (fictional): respond within 30 days.'), { title: 'Court notice (sample)', kind: 'correspondence' }));
  const due = iso(20);
  await assert.rejects(run('lee', (q, a) => O.proposeDeadline(q, a, m, { title: 'Respond to notice', dueOn: due, documentId: up.documentId, revision: 0, location: 'p. 1', excerpt: 'respond within 30 days' })), /current revision/);
  const id = await run('lee', (q, a) => O.proposeDeadline(q, a, m, { title: 'Respond to notice; "urgent"', dueOn: due, documentId: up.documentId, revision: 1, location: 'p. 1', excerpt: 'respond within 30 days' }));
  assert.equal((await one(`select status from deadlines where id = $1`, [id])).status, 'candidate');
  await run('dana', (q, a) => W.confirmDeadline(q, a, id, 'verified', 1));
  const rem = await w.db.admin.query(`select recipient_id, remind_on::text d from deadline_reminders where deadline_id = $1 order by d, recipient_id`, [id]);
  assert.deepEqual(rem.map(r => r.d), [iso(13), iso(19)]);
  const sys = (today: string) => w.db.tx({ firmId: firm('juniper'), system: true }, q => O.sendDueReminders(q, today));
  assert.equal(await sys(iso(12)), 0);
  assert.equal(await sys(iso(13)), 1);
  assert.equal(await sys(iso(13)), 0, 'sent once');
  assert.equal(Number((await one(`select count(*) n from notifications where body like 'Reminder: "Respond to notice%'`)).n), 1);
  const ics = await run('dana', (q, a) => O.calendarIcs(q, a));
  assert.match(ics, /BEGIN:VCALENDAR[\s\S]*SUMMARY:M-1004: Respond to notice\\; "urgent"[\s\S]*END:VCALENDAR/);
  assert.match(ics, new RegExp(`DTSTART;VALUE=DATE:${due.replace(/-/g, '')}`));
  const lee = await run('lee', (q, a) => O.calendarIcs(q, a));
  assert.ok(!/M-1007/.test(lee), 'feed respects the wall');
});

test('legal hold blocks purge; retention date enforced; purge removes stored revisions after it', async () => {
  const m = matter('m1008');
  const up = await w.db.tx({ firmId: firm('juniper'), personId: person('ortega'), system: true }, async q => {
    const id = crypto.randomUUID();
    const s = await w.blobs.put(firm('juniper'), `doc/${id}/r1`, Buffer.from('SAMPLE closed-file memo (fictional)'));
    await q.query(`insert into documents(id, firm_id, matter_id, kind, title, current_revision) values ($1, app_firm(), $2, 'work_product', 'Closed file memo (sample)', 1)`, [id, m]);
    await q.query(`insert into document_revisions(firm_id, document_id, revision, storage_key, sha256, size_bytes, content_type) values (app_firm(), $1, 1, $2, $3, $4, 'text/plain')`, [id, s.storageKey, s.sha256, s.size]);
    return s.storageKey;
  });
  await run('ortega', (q, a) => W.toRetention(q, a, m));
  const ru = (await one(`select retention_until::text r, closed_at::date::text c from matters where id = $1`, [m]));
  assert.equal(Number(ru.r.slice(0, 4)) - Number(ru.c.slice(0, 4)), 7);
  await assert.rejects(run('dana', (q, a) => O.purgeMatter(q, w.blobs, a, m)), /retention period has not ended/);
  await w.db.admin.query(`update matters set retention_until = current_date - 1 where id = $1`, [m]);
  await run('ortega', (q, a) => O.placeHold(q, a, m, 'Litigation hold (sample)'));
  await assert.rejects(run('ortega', (q, a) => O.placeHold(q, a, m, 'Second hold (sample)')), status(409));
  await assert.rejects(run('dana', (q, a) => O.purgeMatter(q, w.blobs, a, m)), /legal hold prevents purge/);
  await assert.rejects(w.db.admin.query(`update documents set purged_at = now() where matter_id = $1`, [m]), /legal hold prevents purge/, 'no bypass');
  await assert.rejects(run('ortega', (q, a) => O.purgeMatter(q, w.blobs, a, m)), status(403), 'owner only');
  await run('ortega', (q, a) => O.releaseHold(q, a, m, 'Litigation concluded (sample)'));
  const keys = await run('dana', (q, a) => O.purgeMatter(q, w.blobs, a, m));
  assert.deepEqual(keys, [up]);
  await O.removeBlobs(w.blobs, firm('juniper'), keys);
  await assert.rejects(w.blobs.get(firm('juniper'), up));
  assert.ok((await one(`select purged_at from documents where matter_id = $1`, [m])).purged_at);
  assert.equal(Number((await one(`select count(*) n from retention_purges where matter_id = $1`, [m])).n), 1);
});
