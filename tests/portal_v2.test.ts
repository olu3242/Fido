// Client portal v2, end to end over HTTP on synthetic data: the overview's "needs your attention" list,
// unread messages that turn read once seen, files a client sends that stay out of the matter until a team
// member accepts them (or returns them with a reason the client sees), withdrawing an appointment request,
// the firm-wide portal page (matter walls respected; owner-only disable/re-enable), and the new pages laid
// out in a real browser at desktop and phone widths with keyboard access to the section bar.
// The database guards are exercised directly: a client cannot decide its own upload, edit a message or
// confirm its own appointment, and uploads are never deleted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server, ServerResponse } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as R from '../src/workspaces/read.ts';
import * as P from '../src/portal/portal.ts';
import type { Db, Q, Row } from '../src/db/client.ts';
import { firm, matter, person, sess, world, type World } from './helpers.ts';
import { audit } from './layout.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

const run = <T>(p: string, fn: (q: Q, a: any) => Promise<T>) => W.inCommand(w.db, sess(p, 'juniper'), async q => fn(q, (await R.loadActor(q, person(p)))!));
const one = async (sql: string, p: unknown[] = []) => (await w.db.admin.query(sql, p))[0];
const status = (n: number) => (e: any) => e?.status === n;
const PDF = Buffer.from('%PDF-1.4\n% synthetic sample statement for the portal test\n%%EOF\n');
const ALL = ['progress', 'messages', 'documents', 'tasks', 'invoices', 'signatures', 'scheduling', 'uploads'];
const where = (r: Response) => new URL(r.headers.get('location') ?? '/', base);
const errOf = (r: Response) => where(r).searchParams.get('err');

// ---- client (portal) side ----
async function client(m: string, email: string, scopes = ALL, by = 'lee') {
  const inv = await run(by, (q, a) => P.inviteClient(q, a, matter(m), { email, scopes }, base));
  const token = /token=([A-Za-z0-9_-]+)/.exec(inv.message.text)![1];
  const r = await fetch(base + '/portal/accept', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ token, consent: '1' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  assert.equal(r.status, 303);
  return { ...inv, cookie: r.headers.get('set-cookie')!.split(';')[0] };
}
const get = (path: string, cookie: string) => fetch(base + path, { headers: { cookie }, redirect: 'manual' });
const csrfOf = async (cookie: string) => /name="_csrf" value="([^"]+)"/.exec(await (await get('/portal', cookie)).text())![1];
async function cpost(path: string, cookie: string, o: Record<string, string>) {
  return fetch(base + path, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ _csrf: await csrfOf(cookie), _idem: crypto.randomUUID(), ...o }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie } });
}
async function cupload(path: string, cookie: string, bytes: Buffer, name: string, type: string, note = '') {
  const fd = new FormData();
  fd.set('_csrf', await csrfOf(cookie)); fd.set('_idem', crypto.randomUUID()); fd.set('note', note);
  fd.set('file', new Blob([new Uint8Array(bytes)], { type }), name);
  return fetch(base + path, { method: 'POST', redirect: 'manual', body: fd, headers: { origin: base, cookie } });
}
// ---- staff side ----
async function signIn(p: string) {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: firm('juniper') }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie')!.split(';')[0];
}
const sid = (cookie: string) => cookie.split('=')[1].split('.')[0];
const spost = (path: string, cookie: string, o: Record<string, string>) => fetch(base + path, { method: 'POST', redirect: 'manual',
  body: new URLSearchParams({ _idem: crypto.randomUUID(), ...o, _csrf: csrfFor(sid(cookie)) }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie } });

test('overview: needs-your-attention list, unread firm messages that turn read once seen, staff mark read', async () => {
  const c = await client('m1004', 'needs.v2@client.example');
  await run('lee', (q, a) => P.messageClient(q, a, matter('m1004'), c.accountId, 'Please send the signed affidavit (sample).'));
  await run('lee', (q, a) => P.addClientTask(q, a, matter('m1004'), c.accountId, 'Send proof of address (sample)', '2027-02-01'));
  const home = await (await get('/portal', c.cookie)).text();
  assert.match(home, /Needs your attention/);
  assert.match(home, /1 new message from your firm/);
  assert.match(home, /Send proof of address \(sample\)/);
  assert.match(home, /Due 2027-02-01/);
  assert.match(home, /Juniper Row Law · Sample/, 'the firm name heads the portal');
  assert.match(home, /aria-current="page">Overview/);

  const first = await (await get(`/portal/matters/${matter('m1004')}`, c.cookie)).text();
  assert.match(first, /1 new/);
  assert.match(first, /aria-current="step"/, 'progress stepper marks the current step');
  assert.match(first, /href="#files"/, 'section bar lists granted sections');
  assert.doesNotMatch(first, /href="#trust"/, 'trust was not granted, so it is absent');
  const again = await (await get(`/portal/matters/${matter('m1004')}`, c.cookie)).text();
  assert.doesNotMatch(again, /1 new/, 'seen messages are no longer new');
  assert.ok((await one(`select read_at from portal_messages where account_id = $1 and direction = 'to_client'`, [c.accountId])).read_at);

  // Client writes back; the team sees it unread and marks it read.
  assert.equal(errOf(await cpost(`/portal/matters/${matter('m1004')}/message`, c.cookie, { body: 'Affidavit is in the post (sample).' })), null);
  const staff = await run('lee', q => P.staffPortal(q, matter('m1004')));
  assert.equal(staff.messages.filter((m: any) => m.direction === 'from_client' && !m.read_at).length, 1);
  assert.equal(await run('lee', (q, a) => P.markClientRead(q, a, matter('m1004'))), 1);
  // A message never changes after it is sent, and its read time is set once.
  // (The app role cannot update messages at all; the owner connection shows the trigger holds even there.)
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), system: true }, q => q.query(`update portal_messages set body = 'edited' where account_id = $1`, [c.accountId])), /permission denied/);
  await assert.rejects(w.db.admin.query(`update portal_messages set body = 'edited' where account_id = $1`, [c.accountId]), /cannot be edited/);
  await assert.rejects(w.db.admin.query(`update portal_messages set read_at = now() - interval '1 day' where account_id = $1 and direction = 'from_client'`, [c.accountId]), /set once/);
});

test('portal response waits for committed read receipt; rollback keeps the message unread and cannot publish a success', async () => {
  const c = await client('m1004', 'read-boundary.v2@client.example');
  const path = `/portal/matters/${matter('m1004')}`;
  await run('lee', (q, a) => P.messageClient(q, a, matter('m1004'), c.accountId, 'Read receipt boundary (sample).'));
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const marking = new Promise<void>(resolve => { entered = resolve; });
  let phase: 'hold' | 'rollback' = 'hold', committed = false;
  const observed: Db = { ...w.db, tx: async (ctx, fn) => {
    let readReceipt = false;
    const result = await w.db.tx(ctx, q => fn({ query: async <T extends Row>(sql: string, params?: unknown[]) => {
      if (!sql.includes('portal_mark_read(')) return q.query<T>(sql, params);
      readReceipt = true;
      if (phase === 'hold') { entered(); await gate; }
      const rows = await q.query<T>(sql, params);
      if (phase === 'rollback') throw new Error('Synthetic read-receipt rollback');
      return rows;
    } }));
    if (readReceipt) committed = true; // the real transaction's COMMIT has completed
    return result;
  } };
  const bounded = createApp(observed, w.blobs);
  let response: ServerResponse | undefined;
  const sent: { status: number; committed: boolean }[] = [];
  bounded.prependListener('request', (req, res) => {
    if (req.url !== path) return;
    response = res;
    res.once('finish', () => sent.push({ status: res.statusCode, committed }));
  });
  await new Promise<void>(resolve => bounded.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(bounded.address() as AddressInfo).port}${path}`;
  const pending = fetch(url, { headers: { cookie: c.cookie } }).then(async res => ({ status: res.status, body: await res.text() }));
  try {
    await marking;
    // The SQL barrier is deterministic: the old route has already ended its HTTP response here.
    assert.equal(response?.headersSent, false, 'no success headers before the receipt commits');
    assert.equal(response?.writableEnded, false, 'no successful body before the receipt commits');
    release();
    const first = await pending;
    assert.equal(first.status, 200);
    assert.match(first.body, /1 new/, 'the first response retains its original unread snapshot');
    assert.equal(committed, true);
    assert.deepEqual(sent[0], { status: 200, committed: true });
    const next = await fetch(url, { headers: { cookie: c.cookie } });
    assert.doesNotMatch(await next.text(), /1 new/, 'an immediate next request observes the committed receipt');

    await run('lee', (q, a) => P.messageClient(q, a, matter('m1004'), c.accountId, 'Keep unread when receipt fails (sample).'));
    phase = 'rollback'; committed = false;
    const failed = await fetch(url, { headers: { cookie: c.cookie } });
    assert.equal(failed.status, 500, 'a failed read transaction cannot publish a successful page');
    await failed.text();
    assert.deepEqual(sent.at(-1), { status: 500, committed: false });
    assert.equal((await one(`select read_at from portal_messages where account_id = $1 and body = $2`, [c.accountId, 'Keep unread when receipt fails (sample).'])).read_at, null);
  } finally {
    release();
    await pending.catch(() => {});
    await new Promise<void>(resolve => bounded.close(() => resolve()));
  }
});

test('client files: held for review, accepted into the matter by the team or returned with a reason; scope, type, revocation and guards', async () => {
  const c = await client('m1004', 'files.v2@client.example');
  const page = `/portal/matters/${matter('m1004')}`;
  const r = await cupload(`${page}/upload`, c.cookie, PDF, 'bank statement (sample).pdf', 'application/pdf', 'November statement');
  assert.equal(r.status, 303); assert.equal(errOf(r), null); assert.equal(where(r).hash, '#files');
  const up = await one(`select * from portal_uploads where account_id = $1`, [c.accountId]);
  assert.equal(up.status, 'received'); assert.equal(up.content_type, 'application/pdf'); assert.equal(up.note, 'November statement');
  assert.equal(Number((await one(`select count(*) n from documents where matter_id = $1 and kind = 'client_upload'`, [matter('m1004')])).n), 0, 'not in the matter until accepted');
  assert.match(await (await get(page, c.cookie)).text(), /Waiting for review/);
  assert.equal((await one(`select count(*)::int n from audit_events where action = 'portal.upload_received' and subject_id = $1`, [up.id])).n, 1);

  // Type is checked by content, not by the name or the declared type.
  assert.match(errOf(await cupload(`${page}/upload`, c.cookie, Buffer.from('MZ not a pdf'), 'evil.pdf', 'application/pdf'))!, /does not match its type/);
  assert.match(errOf(await cupload(`${page}/upload`, c.cookie, Buffer.from('<html>'), 'x.html', 'text/html'))!, /Allowed types/);

  // The client cannot decide, alter or delete its own upload, even through SQL in its own context.
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), portal: c.accountId }, q => q.query(`update portal_uploads set status = 'rejected', reason = 'self' where id = $1`, [up.id])), /firm decides|permission/);
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), system: true }, q => q.query(`delete from portal_uploads where id = $1`, [up.id])), /permission denied/);
  await assert.rejects(w.db.admin.query(`delete from portal_uploads where id = $1`, [up.id]), /never deleted/);
  await assert.rejects(w.db.admin.query(`update portal_uploads set filename = 'renamed.pdf' where id = $1`, [up.id]), /cannot change/);

  // A finance person is not on the matter team: no decision.
  await assert.rejects(run('rosa', (q, a) => P.acceptUpload(q, w.blobs, a, up.id)), status(403));
  const d = await run('lee', (q, a) => P.acceptUpload(q, w.blobs, a, up.id, 'Bank statement November (sample)'));
  const docRow = await one(`select d.kind, d.title, r.sha256 from documents d join document_revisions r on r.document_id = d.id and r.revision = 1 where d.id = $1`, [d.documentId]);
  assert.equal(docRow.kind, 'client_upload'); assert.equal(docRow.title, 'Bank statement November (sample)'); assert.equal(docRow.sha256, up.sha256, 'the accepted bytes are the bytes the client sent');
  assert.equal((await one(`select status, document_id from portal_uploads where id = $1`, [up.id])).document_id, d.documentId);
  await assert.rejects(run('lee', (q, a) => P.acceptUpload(q, w.blobs, a, up.id)), status(409), 'decided once');

  // A second file is returned with a reason the client sees.
  await cupload(`${page}/upload`, c.cookie, Buffer.from('Synthetic note to the firm (sample).'), 'note.txt', 'text/plain');
  const up2 = await one(`select id from portal_uploads where account_id = $1 and status = 'received'`, [c.accountId]);
  await assert.rejects(run('lee', (q, a) => P.rejectUpload(q, a, up2.id, 'x')), status(400));
  await run('lee', (q, a) => P.rejectUpload(q, a, up2.id, 'Wrong matter; please send it on your other matter (sample).'));
  const after = await (await get(page, c.cookie)).text();
  assert.match(after, /Added to your matter/); assert.match(after, /Returned/); assert.match(after, /Wrong matter; please send it/);
  assert.match(after, /Your firm added bank statement \(sample\)\.pdf/, 'activity shows the decision');

  // Pending cap: at most ten files wait for review at once.
  for (let i = 0; i < P.PENDING_UPLOADS_MAX; i++) await cupload(`${page}/upload`, c.cookie, Buffer.from(`file ${i} (sample)`), `f${i}.txt`, 'text/plain');
  assert.match(errOf(await cupload(`${page}/upload`, c.cookie, Buffer.from('one too many'), 'more.txt', 'text/plain'))!, /waiting for your firm to review/);

  // Without the uploads scope, or after revocation, nothing is accepted and the form is absent.
  const noUp = await client('m1004', 'noupload.v2@client.example', ['progress', 'messages']);
  assert.doesNotMatch(await (await get(page, noUp.cookie)).text(), /Send file/);
  assert.equal(errOf(await cupload(`${page}/upload`, noUp.cookie, PDF, 'a.pdf', 'application/pdf')), 'Not available.');
  await run('lee', (q, a) => P.revokeGrant(q, a, c.grantId));
  assert.equal(errOf(await cupload(`${page}/upload`, c.cookie, PDF, 'b.pdf', 'application/pdf')), 'Not available.');
  // Another client's uploads are invisible to this client, also by direct query in its own context.
  const seen = await w.db.tx({ firmId: firm('juniper'), portal: noUp.accountId }, q => q.query(`select id from portal_uploads`));
  assert.equal(seen.length, 0);
});

test('appointments: the client withdraws a waiting request; only the firm confirms; a withdrawn request cannot be decided', async () => {
  const c = await client('m1004', 'appt.v2@client.example');
  const page = `/portal/matters/${matter('m1004')}`;
  const at = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 16);
  assert.equal(where(await cpost(`${page}/appointment`, c.cookie, { at, note: 'Morning please (sample)' })).hash, '#appointments');
  const a1 = await one(`select id from portal_appointments where account_id = $1`, [c.accountId]);
  await assert.rejects(w.db.tx({ firmId: firm('juniper'), portal: c.accountId }, q => q.query(`update portal_appointments set status = 'confirmed' where id = $1`, [a1.id])), /only cancel/);
  assert.equal(errOf(await cpost(`${page}/cancel`, c.cookie, { appointment: a1.id })), null);
  assert.equal((await one(`select status from portal_appointments where id = $1`, [a1.id])).status, 'cancelled');
  assert.match(await (await get(page, c.cookie)).text(), /Withdrawn/);
  await assert.rejects(run('lee', (q, a) => P.decideAppointment(q, a, a1.id, 'confirmed')), status(409));
  assert.match(errOf(await cpost(`${page}/cancel`, c.cookie, { appointment: a1.id }))!, /not waiting/);
});

test('firm portal page: team queues, matter walls respected, owner-only disable and re-enable', async () => {
  // A grant on the restricted matter m1007, made by its responsible lawyer.
  const [resp] = await w.db.admin.query(`select p.email from matter_assignments a join persons p on p.id = a.person_id where a.matter_id = $1 and a.kind = 'responsible' and a.ended_at is null`, [matter('m1007')]);
  const key = resp.email.split('@')[0] === 'marisol' ? 'ortega' : resp.email.split('@')[0];
  await client('m1007', 'walled.v2@client.example', ['progress'], key);
  const c = await client('m1004', 'admin.v2@client.example');
  await cupload(`/portal/matters/${matter('m1004')}/upload`, c.cookie, PDF, 'id card (sample).pdf', 'application/pdf');

  const lee = await signIn('lee'), dana = await signIn('dana'), rosa = await signIn('rosa');
  const leePage = await (await get('/app/portal', lee)).text();
  assert.match(leePage, /Files to review/); assert.match(leePage, /id card \(sample\)\.pdf/); assert.match(leePage, /admin\.v2@client\.example/);
  assert.doesNotMatch(leePage, /Re-enable|>Disable</, 'only owners see disable controls');
  const danaPage = await (await get('/app/portal', dana)).text();
  assert.doesNotMatch(danaPage, /walled\.v2@client\.example|M-1007/, 'owners get no automatic restricted-matter access');
  assert.equal((await get('/app/portal', rosa)).status, 403, 'finance does not manage portal access');
  assert.match(await (await get(`/app/matters/${matter('m1004')}`, lee)).text(), /Files from the client/);

  // Disable (owner only) ends the client's session; re-enable restores grants; the old session stays ended.
  assert.match(errOf(await spost('/app/portal/account', lee, { account: c.accountId, action: 'disable' }))!, /Owners disable/);
  assert.equal(errOf(await spost('/app/portal/account', dana, { account: c.accountId, action: 'disable' })), null);
  assert.equal((await get('/portal', c.cookie)).status, 200);
  assert.match(await (await get('/portal', c.cookie)).text(), /Email me a sign-in link/, 'session ended');
  assert.equal(errOf(await spost('/app/portal/account', dana, { account: c.accountId, action: 'enable' })), null);
  assert.equal((await one(`select status from portal_accounts where id = $1`, [c.accountId])).status, 'active');
  assert.match(errOf(await spost('/app/portal/account', dana, { account: c.accountId, action: 'enable' }))!, /not disabled/);
  assert.equal((await one(`select count(*)::int n from audit_events where action in ('portal.account_disabled','portal.account_enabled') and subject_id = $1`, [c.accountId])).n, 2);
  assert.ok((await one(`select last_sign_in_at from portal_accounts where id = $1`, [c.accountId])).last_sign_in_at, 'last sign-in recorded');
});

test('portal pages lay out on desktop and phone, and the section bar works from the keyboard', async () => {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const c = await client('m1004', 'layout.v2.long-address-to-stress-wrapping@client.example', [...ALL, 'trust']);
  await run('lee', (q, a) => P.messageClient(q, a, matter('m1004'), c.accountId, 'Welcome to your portal (sample).'));
  await run('lee', (q, a) => P.addClientTask(q, a, matter('m1004'), c.accountId, 'Return the questionnaire (sample)', '2027-01-20'));
  await cupload(`/portal/matters/${matter('m1004')}/upload`, c.cookie, PDF, 'passport scan (sample).pdf', 'application/pdf', 'For the file');
  const lee = await signIn('lee');
  const browser = await chromium.launch();
  try {
    for (const [label, viewport] of [['desktop', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport });
      await ctx.addCookies([{ name: c.cookie.split('=')[0], value: c.cookie.split('=').slice(1).join('='), url: base }, { name: lee.split('=')[0], value: lee.split('=').slice(1).join('='), url: base }]);
      const page = await ctx.newPage();
      for (const path of ['/portal', `/portal/matters/${matter('m1004')}`, '/portal/account', '/app/portal', `/app/matters/${matter('m1004')}`]) {
        const res = await page.goto(base + path);
        assert.equal(res.status(), 200, path);
        await page.evaluate(() => document.querySelectorAll('details').forEach(d => (d as HTMLDetailsElement).open = true));
        const l = await audit(page);
        assert.deepEqual(l.overlaps, [], `${label} ${path}: overlapping text`);
        assert.deepEqual(l.slivers, [], `${label} ${path}: text squeezed to a sliver`);
        assert.equal(l.states, 0, `${label} ${path}: a status pill without a text label`);
        assert.equal(l.overflow, false, `${label} ${path}: horizontal page overflow`);
        if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/v2-${label}${path.replace(/\/[0-9a-f-]{36}/, '').replace(/\//g, '_')}.png`, fullPage: true });
      }
      // Keyboard: the section bar is reachable and moves focus to the section.
      await page.goto(`${base}/portal/matters/${matter('m1004')}`);
      const link = page.locator('.pt-sec a[href="#files"]');
      await link.focus(); await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => location.hash), '#files');
      assert.ok(await page.locator('#files').isVisible());
      await ctx.close();
    }
  } finally { await browser.close(); }
});
