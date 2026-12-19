import { legacyPractice } from './helpers.ts';
let practiceChoice: {workflowTemplateId:string;expectedTemplateHash:string};
// B05 client portal: invitations (hashed, single-use, expiring), consent, scoped grants,
// exact-revision sharing, messaging, tasks, appointments, signing and payment through the portal,
// isolation from privileged and internal data, and immediate revocation (GOLDEN-11).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as O from '../src/workflow/ops.ts';
import * as B from '../src/billing/billing.ts';
import * as P from '../src/portal/portal.ts';
import * as R from '../src/workspaces/read.ts';
import { deliver } from '../src/platform/email.ts';
import type { Q } from '../src/db/client.ts';
import { doc, firm, matter, person, sess, world, type World } from './helpers.ts';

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
const ALL = ['progress', 'messages', 'documents', 'tasks', 'invoices', 'signatures', 'scheduling'];
const tokenOf = (text: string) => /token=([A-Za-z0-9_-]+)/.exec(text)![1];
const form = (o: Record<string, string>) => ({ method: 'POST', redirect: 'manual' as const, body: new URLSearchParams(o), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });

async function invite(m: string, email: string, scopes = ALL, by = 'lee') {
  const r = await run(by, (q, a) => P.inviteClient(q, a, matter(m), { email, scopes }, base));
  return { ...r, token: tokenOf(r.message.text) };
}
async function accept(token: string) {
  const r = await fetch(base + '/portal/accept', form({ token, consent: '1' }));
  assert.equal(r.status, 303);
  return r.headers.get('set-cookie')!.split(';')[0];
}
const get = (path: string, cookie: string) => fetch(base + path, { headers: { cookie }, redirect: 'manual' });
const csrfOf = async (path: string, cookie: string) => /name="_csrf" value="([^"]+)"/.exec(await (await get(path, cookie)).text())![1];
const post = async (path: string, cookie: string, o: Record<string, string>, csrfPage = '/portal') => {
  const csrf = await csrfOf(csrfPage, cookie);
  const f = form({ _csrf: csrf, _idem: crypto.randomUUID(), ...o });
  return fetch(base + path, { ...f, headers: { ...f.headers, cookie } });
};

test('GOLDEN-11: portal isolation, exact-revision sharing, two-way messages, immediate grant revocation', async () => {
  await run('lee', (q, a) => O.addNote(q, a, matter('m1004'), 'PRIVILEGED internal strategy note (sample)'));
  await run('lee', (q, a) => W.createTask(q, a, matter('m1004'), 'INTERNAL research task (sample)', a.id, null, false));
  const inv = await invite('m1004', 'client.m1004@example.test');
  assert.equal(inv.message.kind, 'portal_invitation');
  assert.equal(Number((await one(`select count(*) n from portal_tokens where token_hash = $1`, [inv.token])).n), 0, 'raw token is never stored');

  // Accept: consent required for a new account; the token works once.
  assert.equal((await get(`/portal/accept?token=${inv.token}`, '')).status, 200, 'GET only shows a form (link prefetch does not consume it)');
  assert.equal((await fetch(base + '/portal/accept', form({ token: inv.token }))).status, 400);
  const c = await accept(inv.token);
  assert.equal((await fetch(base + '/portal/accept', form({ token: inv.token, consent: '1' }))).status, 400, 'single use');
  assert.equal((await fetch(base + '/portal/accept', { ...form({ token: 'x'.repeat(43), consent: '1' }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' } })).status, 403);

  const home = await (await get('/portal', c)).text();
  assert.match(home, /M-1004/);
  assert.doesNotMatch(home, /M-1005|M-1007|C-2001/);
  // Staff cookie and portal cookie are separate: the portal cookie opens nothing under /app.
  assert.equal((await get('/app', c)).status, 303);

  let page = await (await get(`/portal/matters/${matter('m1004')}`, c)).text();
  assert.match(page, /In progress/);
  for (const secret of ['PRIVILEGED', 'INTERNAL research', 'candidate', 'Deadline', 'Dana', 'Lee']) assert.doesNotMatch(page, new RegExp(secret), `portal page leaks ${secret}`);
  assert.match(page, /No documents shared yet/);

  // Share the current revision only; a later revision is not shared automatically.
  const letter = doc('m1004', 'letter');
  const r0 = (await one(`select current_revision from documents where id = $1`, [letter])).current_revision;
  const share = await run('lee', (q, a) => P.shareDocument(q, a, matter('m1004'), inv.accountId, letter));
  await run('lee', (q, a) => O.uploadDocument(q, w.blobs, a, matter('m1004'), { filename: 'l.txt', contentType: 'text/plain', bytes: Buffer.from('SAMPLE revised letter (fictional)') }, { documentId: letter }));
  page = await (await get(`/portal/matters/${matter('m1004')}`, c)).text();
  assert.match(page, new RegExp(`revision ${r0}<`));
  assert.doesNotMatch(page, new RegExp(`revision ${r0 + 1}<`));
  const dl = await get(`/portal/doc/${share}`, c);
  assert.equal(dl.status, 200);
  assert.doesNotMatch(await dl.text(), /revised letter/);
  // Guessing another document id gives nothing.
  assert.equal((await get(`/portal/doc/${crypto.randomUUID()}`, c)).status, 404);

  // Messages both ways; staff email notice never carries the body.
  const note = await run('lee', (q, a) => P.messageClient(q, a, matter('m1004'), inv.accountId, 'Please review the shared letter (sample).'));
  assert.ok(note && !note.text.includes('shared letter'));
  assert.equal((await post(`/portal/matters/${matter('m1004')}/message`, c, { body: 'Thanks, reviewed (sample).' })).status, 303);
  assert.equal(Number((await one(`select count(*) n from portal_messages where matter_id = $1 and direction = 'from_client'`, [matter('m1004')])).n), 1);

  // Other matters, restricted matters and other firms: not reachable by id.
  for (const m of [matter('m1005'), matter('m1007'), matter('c2001')]) {
    assert.equal((await get(`/portal/matters/${m}`, c)).status, 403);
    assert.equal((await post(`/portal/matters/${m}/message`, c, { body: 'probe' })).headers.get('location')?.includes('err='), true);
  }
  assert.equal(Number((await one(`select count(*) n from portal_messages where body = 'probe'`)).n), 0);

  // Revocation is immediate for the same session.
  const csrf = await csrfOf(`/portal/matters/${matter('m1004')}`, c);
  await run('lee', (q, a) => P.revokeGrant(q, a, inv.grantId));
  assert.equal((await get(`/portal/matters/${matter('m1004')}`, c)).status, 403);
  assert.equal((await get(`/portal/doc/${share}`, c)).status, 404);
  const f = form({ _csrf: csrf, _idem: crypto.randomUUID(), body: 'after revoke' });
  const late = await fetch(base + `/portal/matters/${matter('m1004')}/message`, { ...f, headers: { ...f.headers, cookie: c } });
  assert.match(late.headers.get('location') ?? '', /err=/);
  assert.doesNotMatch(await (await get('/portal', c)).text(), /M-1004/);
});

test('who may grant: matter team only; restricted wall holds for owners and finance; scopes are explicit', async () => {
  await assert.rejects(invite('m1007', 'x@example.test', ALL, 'dana'), status(403));   // owner not on the restricted wall
  await assert.rejects(invite('m1004', 'x@example.test', ALL, 'rosa'), status(403));   // finance
  await assert.rejects(invite('m1004', 'x@example.test', ALL, 'jordan'), status(403)); // intake
  await assert.rejects(invite('m1004', 'not-an-email', ALL), status(400));
  await assert.rejects(invite('m1004', 'x@example.test', ['audit']), status(400));   // unknown scopes are refused ('trust' is granted explicitly: portal_trust)
  // Scope limits: messages only → no documents, no invoices.
  const i = await invite('m1004', 'scoped.client@example.test', ['messages']);
  const c = await accept(i.token);
  const page = await (await get(`/portal/matters/${matter('m1004')}`, c)).text();
  assert.match(page, /Messages/);
  assert.doesNotMatch(page, /Shared documents|Invoices|To sign/);
  await assert.rejects(run('lee', (q, a) => P.shareDocument(q, a, matter('m1004'), i.accountId, doc('m1004', 'letter'))), status(409));
  // A different client's email cannot be attached to this matter.
  await assert.rejects(invite('m1006', 'scoped.client@example.test', ALL, 'dana'), status(409));
});

test('sign-in links: generic response, single use; disabling an account ends its sessions', async () => {
  const i = await invite('m1004', 'returning.client@example.test');
  const c1 = await accept(i.token);
  const known = await (await fetch(base + '/portal/sign-in', form({ email: 'returning.client@example.test' }))).text();
  const unknown = await (await fetch(base + '/portal/sign-in', form({ email: 'nobody@example.test' }))).text();
  assert.equal(known.replace(/\s+/g, ' '), unknown.replace(/\s+/g, ' '), 'no email enumeration');
  const links = await P.requestLink(w.db, 'returning.client@example.test', base);
  const c2 = await accept(tokenOf(links[0].text));
  assert.notEqual(c1, c2);
  assert.match(await (await get('/portal', c2)).text(), /M-1004/);
  await assert.rejects(run('lee', (q, a) => P.disableAccount(q, a, i.accountId)), status(403));
  await run('dana', (q, a) => P.disableAccount(q, a, i.accountId));
  for (const c of [c1, c2]) assert.match(await (await get('/portal', c)).text(), /Email me a sign-in link/);
  assert.equal((await P.requestLink(w.db, 'returning.client@example.test', base)).length, 0);
  await assert.rejects(invite('m1004', 'returning.client@example.test'), status(409));
});

test('portal tasks, appointments, consent withdrawal, signing of the exact revision, simulated payment', async () => {
  // Engagement matter with a mock envelope.
  const { matterId } = await run('jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...practiceChoice, requestKey: 'portal-sign', clientName: 'Iris Vale (sample)', clientEmail: 'iris.vale@example.test', parties: [], adverse: [], notes: 'SAMPLE inquiry (fictional).' }));
  await run('priya', (q, a) => W.routeInquiry(q, a, matterId, person('ortega'), person('sam')));
  const cc = await one(`select id, party_hash from conflict_checks where matter_id = $1 and status = 'pending_decision'`, [matterId]);
  await run('ortega', (q, a) => W.decideConflict(q, a, cc.id, 'cleared', 'No hits (sample).', cc.party_hash));
  await run('ortega', (q, a) => W.reviseEngagement(q, w.blobs, a, matterId, 'SAMPLE ENGAGEMENT AGREEMENT (fictional)', 'Draft'));
  const env = await run('ortega', (q, a) => W.sendForSignature(q, a, matterId, ['Iris Vale (sample)']));
  const g = await run('ortega', (q, a) => P.inviteClient(q, a, matterId, { email: 'iris.vale@example.test', scopes: ALL }, base));
  const c = await accept(tokenOf(g.message.text));
  const s = (await P.loadSession(w.db, c.split('=')[1]))!;
  // A new revision after sending makes the envelope stale.
  await run('ortega', (q, a) => W.reviseEngagement(q, w.blobs, a, matterId, 'SAMPLE ENGAGEMENT AGREEMENT v2 (fictional)', 'Changed'));
  await assert.rejects(P.clientSign(w.db, s, env), status(409));
  const env2 = await run('ortega', (q, a) => W.sendForSignature(q, a, matterId, ['Iris Vale (sample)']));
  await P.clientSign(w.db, s, env2);
  const e = await one(`select status, evidence from signing_envelopes where id = $1`, [env2]);
  assert.equal(e.status, 'completed');
  assert.equal(e.evidence.simulated, true);
  await assert.rejects(P.clientSign(w.db, s, env2), status(409));

  // Client to-do and appointment.
  const t = await run('ortega', (q, a) => P.addClientTask(q, a, matterId, g.accountId, 'Upload ID copy (sample)', null));
  assert.equal((await post(`/portal/matters/${matterId}/task`, c, { task: t })).status, 303);
  assert.equal((await one(`select status from portal_client_tasks where id = $1`, [t])).status, 'done');
  const later = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16);
  assert.match((await post(`/portal/matters/${matterId}/appointment`, c, { at: later, note: 'Morning (sample)' })).headers.get('location')!, /ok=/);
  const ap = await one(`select id from portal_appointments where matter_id = $1`, [matterId]);
  await run('ortega', (q, a) => P.decideAppointment(q, a, ap.id, 'confirmed'));

  // Consent withdrawal stops email notices; messages still arrive in the portal.
  await post('/portal/consent', c, { granted: '0' });
  assert.equal(await run('ortega', (q, a) => P.messageClient(q, a, matterId, g.accountId, 'Update (sample)')), null);

  // Open the matter (independent review of the exact evidence), then pay a sent invoice through the portal.
  const act = await run('ortega', (q, a) => W.submitOpening(q, a, matterId));
  const x = await one(`select evidence_hash from actions where id = $1`, [act]);
  await run('sam', (q, a) => W.decideAction(q, a, act, 'approve', x.evidence_hash, 'Reviewed.'));
  await run('ortega', (q, a) => W.executeOpening(q, a, act));
  await run('rosa', (q, a) => B.setRate(q, a, { rateCents: 20000, effectiveFrom: '2026-01-01' }));
  await run('ortega', (q, a) => B.recordTime(q, a, matterId, { workDate: '2026-11-05', minutes: 60, description: 'Plan review (sample)' }));
  const d = await run('rosa', (q, a) => B.draftInvoice(q, a, matterId, { type: 'hourly' }));
  await run('ortega', (q, a) => B.approveInvoice(q, a, d.id, d.hash));
  const m = await run('rosa', (q, a) => B.sendInvoice(q, a, d.id, '2026-12-31'));
  assert.equal(await deliver(w.db, m!), 'sent');
  const pay = await post(`/portal/matters/${matterId}/pay`, c, { invoice: d.id, amount: '200.00' });
  const loc = pay.headers.get('location')!;
  assert.match(loc, /^\/portal\/checkout\?ref=mock_pi_/);
  assert.match(await (await get(loc, c)).text(), /Simulated checkout/);
  assert.equal(Number((await one(`select count(*) n from payments where invoice_id = $1`, [d.id])).n), 0, 'viewing checkout records nothing');
  await post('/portal/checkout', c, { ref: loc.split('ref=')[1] }, loc);
  const p = await one(`select id, status from payments where invoice_id = $1`, [d.id]);
  assert.equal(p.status, 'reported');
  await run('rosa', (q, a) => B.verifyPayment(q, a, p.id));
  assert.equal((await one(`select status from invoices where id = $1`, [d.id])).status, 'paid_simulated');
  // A second account for the same client and matter cannot open the first account's share.
  const agreement = (await one(`select id from documents where matter_id = $1 and kind = 'engagement_agreement'`, [matterId])).id;
  const sh = await run('ortega', (q, a) => P.shareDocument(q, a, matterId, g.accountId, agreement));
  assert.equal((await get(`/portal/doc/${sh}`, c)).status, 200);
  const spouse = await run('ortega', (q, a) => P.inviteClient(q, a, matterId, { email: 'iris.spouse@example.test', scopes: ALL }, base));
  assert.equal((await get(`/portal/doc/${sh}`, await accept(tokenOf(spouse.message.text)))).status, 404);
  // Another portal account cannot open this checkout.
  const other = await invite('m1004', 'other.client@example.test');
  assert.equal((await get(loc, await accept(other.token))).status, 404);
  void firm;
});
