// The client portal wired into the rest of Fido, on synthetic data: client activity notifies the matter team
// (walls hold, no client text in the notification, no repeats while unread), the staff inbox and its nav count,
// client items surface in lawyer / paralegal / manager / owner workspaces and as a matter blocker, closeout waits
// for them (and so does the compliance agent's read), a firm escalation policy fires on items that wait too long,
// and the invoice email points to the portal only when the client can actually see the invoice there.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as R from '../src/workspaces/read.ts';
import * as P from '../src/portal/portal.ts';
import * as B from '../src/billing/billing.ts';
import * as ESC from '../src/ops/escalations.ts';
import type { Q } from '../src/db/client.ts';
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
const read = <T>(p: string, fn: (q: Q, a: any) => Promise<T>) => R.inSession(w.db, sess(p, 'juniper'), async q => fn(q, (await R.loadActor(q, person(p)))!));
const rows = (sql: string, p: unknown[] = []) => w.db.admin.query(sql, p);
const PDF = Buffer.from('%PDF-1.4\n% synthetic sample for the portal wiring test\n%%EOF\n');
const ALL = ['progress', 'messages', 'documents', 'tasks', 'invoices', 'signatures', 'scheduling', 'uploads'];
const inbox = (p: string, m: string) => rows(`select body, urgent, status from notifications where recipient_id = $1 and matter_id = $2 order by created_at`, [person(p), matter(m)]);
const responsibleOf = async (m: string) => (await rows(`select person_id from matter_assignments where matter_id = $1 and kind = 'responsible' and ended_at is null`, [matter(m)]))[0].person_id as string;

// ---- client side over HTTP ----
async function client(m: string, email: string, scopes = ALL, by = 'lee') {
  const inv = await run(by, (q, a) => P.inviteClient(q, a, matter(m), { email, scopes }, base));
  const token = /token=([A-Za-z0-9_-]+)/.exec(inv.message.text)![1];
  const r = await fetch(base + '/portal/accept', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ token, consent: '1' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  assert.equal(r.status, 303);
  return { ...inv, cookie: r.headers.get('set-cookie')!.split(';')[0] };
}
const get = (path: string, cookie: string) => fetch(base + path, { headers: { cookie }, redirect: 'manual' });
const csrfOf = async (cookie: string) => /name="_csrf" value="([^"]+)"/.exec(await (await get('/portal', cookie)).text())![1];
const cpost = async (path: string, cookie: string, o: Record<string, string>) => fetch(base + path, { method: 'POST', redirect: 'manual',
  body: new URLSearchParams({ _csrf: await csrfOf(cookie), _idem: crypto.randomUUID(), ...o }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie } });
async function cupload(path: string, cookie: string) {
  const fd = new FormData();
  fd.set('_csrf', await csrfOf(cookie)); fd.set('_idem', crypto.randomUUID()); fd.set('note', '');
  fd.set('file', new Blob([new Uint8Array(PDF)], { type: 'application/pdf' }), 'statement (sample).pdf');
  return fetch(base + path, { method: 'POST', redirect: 'manual', body: fd, headers: { origin: base, cookie } });
}
const ok = (r: Response) => assert.equal(new URL(r.headers.get('location') ?? '/', base).searchParams.get('err'), null);
// ---- staff side over HTTP ----
async function signIn(p: string) {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(p), firm: firm('juniper') }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie')!.split(';')[0];
}
const sid = (cookie: string) => cookie.split('=')[1].split('.')[0];
const spost = (path: string, cookie: string, o: Record<string, string> = {}) => fetch(base + path, { method: 'POST', redirect: 'manual',
  body: new URLSearchParams({ _idem: crypto.randomUUID(), ...o, _csrf: csrfFor(sid(cookie)) }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, cookie } });

test('client activity notifies the matter team: walls hold, no client text, no repeats while unread, inbox and nav count', async () => {
  const c = await client('m1004', 'wiring.notify@client.example');
  const page = `/portal/matters/${matter('m1004')}`;
  ok(await cpost(`${page}/message`, c.cookie, { body: 'PRIVATE-DETAIL: my account number is in the letter (sample).' }));
  ok(await cpost(`${page}/message`, c.cookie, { body: 'A second message (sample).' }));
  ok(await cupload(`${page}/upload`, c.cookie));
  ok(await cpost(`${page}/appointment`, c.cookie, { at: new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 16), note: 'Afternoon (sample)' }));

  // Team on M-1004: dana (responsible), lee (assigned), ava (team). One notification per kind, not per message.
  for (const p of ['dana', 'lee', 'ava']) {
    const n = await inbox(p, 'm1004');
    assert.deepEqual(n.map(x => x.body).sort(), ['Client portal: appointment request on M-1004', 'Client portal: client file to review on M-1004', 'Client portal: new client message on M-1004'], p);
    assert.ok(n.every(x => !x.urgent && x.status === 'pending' && !/PRIVATE-DETAIL/.test(x.body)));
  }
  for (const p of ['priya', 'rosa', 'sam', 'jordan']) assert.equal((await inbox(p, 'm1004')).length, 0, `${p} is not on the matter team`);
  // A firm message to the client notifies nobody.
  await run('lee', (q, a) => P.messageClient(q, a, matter('m1004'), c.accountId, 'Thank you (sample).'));
  assert.equal((await inbox('lee', 'm1004')).length, 3);

  // Restricted matter: only people on the wall are notified; the owner is not.
  const resp = await responsibleOf('m1007');
  const respKey = (await rows(`select email from persons where id = $1`, [resp]))[0].email.split('@')[0];
  const rk = respKey === 'marisol' ? 'ortega' : respKey;
  const r7 = await client('m1007', 'wiring.wall@client.example', ['progress', 'messages'], rk);
  ok(await cpost(`/portal/matters/${matter('m1007')}/message`, r7.cookie, { body: 'Restricted matter message (sample).' }));
  assert.equal((await rows(`select count(*)::int n from notifications where recipient_id = $1 and matter_id = $2`, [resp, matter('m1007')]))[0].n, 1);
  assert.equal((await inbox('dana', 'm1007')).length, 0, 'owner gets no automatic restricted access');
  assert.equal((await read('dana', (q, a) => R.inbox(q, a))).filter((i: any) => i.matter_id === matter('m1007')).length, 0);

  // Inbox page and nav count (lee), mark one, then all; nobody else can mark lee's notifications.
  const lee = await signIn('lee');
  let html = await (await get('/app/w/lawyer', lee)).text();
  assert.match(html, /Notifications \(3 unread\)/);
  html = await (await get('/app/notifications', lee)).text();
  assert.match(html, /Client portal: new client message on M-1004/);
  assert.match(html, new RegExp(`/app/matters/${matter('m1004')}#portal`));
  assert.doesNotMatch(html, /PRIVATE-DETAIL/);
  const [first] = await rows(`select id from notifications where recipient_id = $1 and status = 'pending' order by created_at limit 1`, [person('lee')]);
  assert.equal(await run('rosa', (q, a) => R.markInboxRead(q, a, first.id)), 0);
  await spost('/app/notifications/read', lee, { id: first.id });
  assert.match(await (await get('/app/notifications', lee)).text(), /2 unread/);
  await spost('/app/notifications/read', lee);
  html = await (await get('/app/notifications', lee)).text();
  assert.match(html, /All read/);
  assert.doesNotMatch(html, /Notifications \(\d+ unread\)/);
  // Read notifications do not block a new one of the same kind.
  ok(await cpost(`${page}/message`, c.cookie, { body: 'One more (sample).' }));
  assert.equal((await inbox('lee', 'm1004')).filter(x => x.status === 'pending').length, 1);
});

test('workspaces: client items appear for the lawyer, paralegal, manager and owner, and as a matter blocker; finance sees none', async () => {
  const lw = await read('lee', (q, a) => R.lawyerWorkspace(q, a));
  const m4 = lw.clients.find((m: any) => m.id === matter('m1004'))!;
  assert.ok(m4 && m4.portal!.unread >= 1 && m4.portal!.uploads >= 1 && m4.portal!.appointments >= 1);
  const b = m4.blockers.find((x: any) => x.code === 'client_waiting')!;
  assert.equal(b.severity, 'warn');
  assert.match(b.text, /^Client portal: \d+ unread messages? · 1 file to review · 1 appointment request$/);
  const boards: [string, (q: Q, a: any) => Promise<any>][] = [['ava', R.paralegalWorkspace], ['priya', R.managerDashboard], ['dana', R.ownerDashboard]];
  for (const [p, fn] of boards) {
    const d: any = await read(p, fn);
    assert.ok(d.clients.some((m: any) => m.id === matter('m1004')), p);
    // Restricted matter waiting items reach its team, never the owner's or manager's dashboards.
    if (p !== 'ava') assert.ok(!d.clients.some((m: any) => m.id === matter('m1007')), p);
  }
  // Finance has billing-only access: no portal detail.
  const [fs] = await read('rosa', q => R.matterSummaries(q, { ids: [matter('m1004')] }));
  assert.equal(fs.access, 'billing');
  assert.equal(fs.portal, null);

  const lee = await signIn('lee');
  const html = await (await get('/app/w/lawyer', lee)).text();
  assert.match(html, /Clients waiting on you/);
  assert.match(html, /Client items waiting/);
  assert.match(await (await get(`/app/matters/${matter('m1004')}`, lee)).text(), /Client portal: \d+ unread message/);
});

test('closeout waits for client items; the compliance agent reads them; accepting, reading and answering clears it', async () => {
  const m = matter('m1004');
  await run('dana', (q, a) => W.beginClosing(q, a, m));
  const list = await run('dana', q => W.closeoutBlockers(q, m));
  assert.ok(list.some(x => /^client portal: \d+ unread client messages?, 1 client file not reviewed, 1 appointment request not answered$/.test(x)), list.join(' | '));
  const [s] = await read('dana', q => R.matterSummaries(q, { ids: [m] }));
  assert.equal(s.blockers.find(x => x.code === 'client_waiting')!.severity, 'block');
  // System context (agent tool) sees the same items.
  const [sys] = await w.db.tx({ firmId: firm('juniper'), system: true }, q => q.query(`select
      ((select count(*) from portal_messages where matter_id = $1 and direction = 'from_client' and read_at is null)
       + (select count(*) from portal_uploads where matter_id = $1 and status = 'received')
       + (select count(*) from portal_appointments where matter_id = $1 and status = 'requested'))::int n`, [m]));
  assert.ok(sys.n >= 3);

  const [u] = await rows(`select id from portal_uploads where matter_id = $1 and status = 'received'`, [m]);
  await run('lee', (q, a) => P.acceptUpload(q, w.blobs, a, u.id, 'Client statement (sample)'));
  await run('lee', (q, a) => P.markClientRead(q, a, m));
  for (const p of await rows(`select id from portal_appointments where matter_id = $1 and status = 'requested'`, [m]))
    await run('lee', (q, a) => P.decideAppointment(q, a, p.id, 'declined'));
  assert.ok(!(await run('dana', q => W.closeoutBlockers(q, m))).some(x => /client portal/.test(x)));
  const [after] = await read('dana', q => R.matterSummaries(q, { ids: [m] }));
  assert.ok(!after.blockers.some(x => x.code === 'client_waiting'));
});

test('escalation policy: client items waiting too long notify the responsible lawyer once; walls hold', async () => {
  await assert.rejects(run('lee', (q, a) => ESC.add(q, a, { trigger: 'client_waiting', afterHours: 4, notify: 'responsible_lawyer' })), (e: any) => e?.status === 403);
  await run('dana', (q, a) => ESC.add(q, a, { trigger: 'client_waiting', afterHours: 4, notify: 'responsible_lawyer' }));
  await run('dana', (q, a) => ESC.add(q, a, { trigger: 'client_waiting', afterHours: 4, notify: 'owner' }));
  // Nothing has waited 4 hours yet.
  const before = await ESC.sweep(w.db);
  const fresh = await rows(`select count(*)::int n from escalations e join escalation_policies p on p.id = e.policy_id where p.trigger = 'client_waiting'`);
  assert.equal(fresh[0].n, 0, `sweep sent ${before} for other policies only`);
  // Messages cannot be edited (guard), so old waiting items are inserted with a past timestamp.
  for (const m of ['m1004', 'm1007']) {
    const [g] = await rows(`select account_id, firm_id from portal_grants where matter_id = $1 and revoked_at is null and 'messages' = any(scopes) limit 1`, [matter(m)]);
    await rows(`insert into portal_messages(id, firm_id, matter_id, account_id, direction, body, created_at) values (gen_random_uuid(), $1, $2, $3, 'from_client', 'Waiting (sample).', now() - interval '5 hours')`, [g.firm_id, matter(m), g.account_id]);
  }
  await ESC.sweep(w.db);
  const sent = await rows(`select e.matter_id, e.recipient_id, p.notify_role from escalations e join escalation_policies p on p.id = e.policy_id where p.trigger = 'client_waiting'`);
  const m7 = sent.filter(x => x.matter_id === matter('m1007'));
  assert.ok(m7.length >= 1 && m7.every(x => x.recipient_id === (sent.find(y => y.matter_id === matter('m1007') && y.notify_role === 'responsible_lawyer') ?? x).recipient_id));
  assert.ok(!sent.some(x => x.matter_id === matter('m1007') && x.recipient_id === person('dana')), 'owner not escalated on a restricted matter they cannot see');
  const urgent = await rows(`select body from notifications where urgent and body like 'Escalation: Client waiting over 4h:%'`);
  assert.ok(urgent.length >= 1 && urgent.every(n => /unread client message|client file to review|appointment request/.test(n.body)));
  const n1 = urgent.length;
  await ESC.sweep(w.db);
  assert.equal((await rows(`select body from notifications where urgent and body like 'Escalation: Client waiting over 4h:%'`)).length, n1, 'each item escalates once per recipient');
});

test('invoice email points to the portal only when the client can see invoices there', async () => {
  const send = async () => {
    const d = await run('rosa', (q, a) => B.draftInvoice(q, a, matter('m1005'), { type: 'flat', flatCents: 10000, description: 'Follow-up letter (sample)' }));
    await run('ortega', (q, a) => B.approveInvoice(q, a, d.id, d.hash));
    return (await run('rosa', (q, a) => B.sendInvoice(q, a, d.id, '2027-01-31')))!;
  };
  const without = await send();
  assert.match(without.text, /Your firm will send payment instructions/);
  assert.doesNotMatch(without.text, /client portal/);
  const g = await run('ortega', (q, a) => P.inviteClient(q, a, matter('m1005'), { email: 'wiring.invoice@client.example', scopes: ['progress', 'invoices'] }, base));
  assert.match((await send()).text, /Sign in to your client portal to view and pay it/);
  // Finance gets only the yes/no answer, never the grant rows.
  assert.equal((await read('rosa', q => q.query(`select count(*)::int n from portal_grants`)))[0].n, 0);
  await run('ortega', (q, a) => P.revokeGrant(q, a, g.grantId));
  assert.match((await send()).text, /Your firm will send payment instructions/);
});

test('inbox and workspace cards lay out on desktop and phone', async () => {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const c = await client('m1004', 'wiring.layout.long-address-to-stress-wrapping@client.example');
  await cpost(`/portal/matters/${matter('m1004')}/message`, c.cookie, { body: 'Layout check (sample).' });
  await cupload(`/portal/matters/${matter('m1004')}/upload`, c.cookie);
  const browser = await chromium.launch();
  try {
    for (const [who, paths] of [['lee', ['/app/notifications', '/app/w/lawyer']], ['ava', ['/app/notifications', '/app/w/paralegal']], ['priya', ['/app/w/manager']], ['dana', ['/app/w/owner']]] as const) {
      const cookie = await signIn(who);
      for (const [label, viewport] of [['desktop', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
        const ctx = await browser.newContext({ viewport });
        await ctx.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: base }]);
        const page = await ctx.newPage();
        for (const path of paths) {
          const res = await page.goto(base + path);
          assert.equal(res.status(), 200, `${who} ${path}`);
          const l = await audit(page);
          assert.deepEqual(l.overlaps, [], `${label} ${who} ${path}: overlapping text`);
          assert.deepEqual(l.slivers, [], `${label} ${who} ${path}: text squeezed to a sliver`);
          assert.equal(l.states, 0, `${label} ${who} ${path}: a status pill without a text label`);
          assert.equal(l.overflow, false, `${label} ${who} ${path}: horizontal page overflow`);
          if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/wiring-${label}-${who}${path.replace(/\//g, '_')}.png`, fullPage: true });
        }
        await ctx.close();
      }
    }
  } finally { await browser.close(); }
});
