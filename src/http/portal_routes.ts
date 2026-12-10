// B05 client portal routes (/portal). Separate cookie (fido_portal, Path=/portal), separate CSRF
// binding, same-origin check on every POST. Every page and action re-checks the grant in SQL.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { html, type Html } from './html.ts';
import * as P from '../portal/portal.ts';
import * as B from '../billing/billing.ts';
import { deliver } from '../platform/email.ts';
import { mockPayments, signWebhook } from '../billing/provider.ts';
import { dollars } from './routes.ts';
import { safeEqual } from '../core/secrets.ts';
import type { Db } from '../db/client.ts';
import type { BlobStore } from '../storage/blob.ts';

type H = {
  send: (res: ServerResponse, status: number, body: string | Buffer, type?: string, extra?: Record<string, string>) => void;
  redirect: (res: ServerResponse, to: string, extra?: Record<string, string>) => void;
  readForm: (req: IncomingMessage, limit?: number) => Promise<URLSearchParams>;
  sameOrigin: (req: IncomingMessage) => boolean; secure: (req: IncomingMessage) => boolean; baseUrl: (req: IncomingMessage) => string;
  csrfFor: (sid: string) => string; layout: (o: { title: string; body: Html }) => string;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COOKIE = 'fido_portal';
const usd = (c: number | string) => '$' + (Number(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const GENERIC = 'If an active portal account uses that email, a single-use sign-in link is on its way. Check your inbox.';
const banner = html`<p class="hint" role="note">Client portal · synthetic demo data · emails, payments and signatures use mock providers and are labeled as simulated.</p>`;

function readCookie(h?: string) { const m = /(?:^|;\s*)fido_portal=([A-Za-z0-9_-]{20,100})/.exec(h ?? ''); return m?.[1]; }
const cookie = (v: string, secure: boolean, maxAge = 43200) => `${COOKIE}=${v}; Path=/portal; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;

export async function portalRoutes(c: { req: IncomingMessage; res: ServerResponse; url: URL; db: Db; blobs: BlobStore }, h: H): Promise<boolean> {
  const { req, res, url, db } = c;
  const path = url.pathname;
  if (path !== '/portal' && !path.startsWith('/portal/')) return false;
  const page = (title: string, body: Html, status = 200) => h.send(res, status, h.layout({ title: `${title} · Client portal`, body: html`${banner}${body}` }));
  const msg = html`${url.searchParams.get('ok') ? html`<p class="okmsg" role="status">${url.searchParams.get('ok')}</p>` : ''}${url.searchParams.get('err') ? html`<p class="err" role="alert">${url.searchParams.get('err')}</p>` : ''}`;
  const isPost = req.method === 'POST';
  if (isPost && !h.sameOrigin(req)) { h.send(res, 403, 'Cross-origin request refused', 'text/plain'); return true; }

  // ----- unauthenticated -----
  if (path === '/portal/accept') {
    const t = isPost ? null : url.searchParams.get('token') ?? '';
    if (!isPost) {
      page('Open your portal', html`<header class="ph"><h1>Open your client portal</h1></header><section class="card"><form method="post" action="/portal/accept" class="stack">
        <input type="hidden" name="token" value="${t}">
        <label><input type="checkbox" name="consent" value="1"> I agree to use this portal and to receive notices about it electronically. <small>Draft terms pending firm and legal approval (${P.CONSENT_VERSION}). New accounts must agree; returning sign-ins do not need to.</small></label>
        <button class="btn">Continue</button></form></section>`);
      return true;
    }
    const f = await h.readForm(req);
    const r = await P.acceptToken(db, f.get('token') ?? '', f.get('consent') === '1');
    if (r === 'invalid') { page('Link not valid', html`<section class="card"><h1>Link not valid</h1><p>This link is invalid, expired or already used. Ask for a new sign-in link.</p><p><a href="/portal">Sign in</a></p></section>`, 400); return true; }
    if (r === 'consent_required') { page('Agreement required', html`<section class="card"><h1>Agreement required</h1><p>To open a new portal account, agree to the portal terms. Go back and tick the box.</p></section>`, 400); return true; }
    h.redirect(res, '/portal', { 'set-cookie': cookie(r.sid, h.secure(req)) });
    return true;
  }
  if (path === '/portal/sign-in' && isPost) {
    const f = await h.readForm(req);
    for (const m of await P.requestLink(db, f.get('email') ?? '', h.baseUrl(req))) await deliver(db, m);
    page('Check your email', html`<section class="card"><h1>Check your email</h1><p>${GENERIC}</p></section>`);
    return true;
  }
  const s = await P.loadSession(db, readCookie(req.headers.cookie));
  if (!s) {
    if (isPost) { h.redirect(res, '/portal', { 'set-cookie': cookie('', h.secure(req), 0) }); return true; }
    page('Sign in', html`<header class="ph"><h1>Client portal</h1><p>Sign in with the email your firm invited.</p></header><section class="card"><form method="post" action="/portal/sign-in" class="stack">
      <label>Email <input type="email" name="email" required autocomplete="email"></label><button class="btn">Email me a sign-in link</button></form>
      <p class="hint">We never ask for matter details here. Passwords are not used: each link works once and expires.</p></section>`, path === '/portal' ? 200 : 401);
    return true;
  }
  const csrf = h.csrfFor('portal:' + s.sid);
  const k = html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
  const form = (action: string, body: Html | string, button: string, cls = 'inl') => html`<form method="post" action="${action}" class="${cls}">${k}${body}<button class="btn">${button}</button></form>`;
  const back = (to: string, e?: unknown, ok?: string) => {
    const err = e as Error & { status?: number };
    if (err && !err.status) throw err;
    const u = new URL(to, 'http://x');
    if (err) u.searchParams.set('err', err.message); else if (ok) u.searchParams.set('ok', ok);
    h.redirect(res, u.pathname + u.search);
  };
  let f: URLSearchParams | null = null;
  if (isPost) {
    f = await h.readForm(req, 20_000);
    if (!safeEqual(f.get('_csrf') ?? '', csrf)) { h.send(res, 403, 'Form expired. Go back, reload and try again.', 'text/plain'); return true; }
  }

  if (path === '/portal/sign-out' && isPost) { await P.signOut(db, s.sid); h.redirect(res, '/portal', { 'set-cookie': cookie('', h.secure(req), 0) }); return true; }
  if (path === '/portal/consent' && isPost) {
    await P.inPortal(db, s, q => P.setConsent(q, f!.get('granted') === '1'));
    back('/portal', undefined, f!.get('granted') === '1' ? 'Email notices turned on.' : 'Email notices withdrawn. Messages stay in the portal.');
    return true;
  }
  if (path === '/portal' && !isPost) {
    const d = await P.inPortal(db, s, q => P.home(q));
    page('Your matters', html`<header class="ph"><h1>Welcome, ${d.me?.display_name ?? ''}</h1></header>${msg}
      <section class="card"><h2>Your matters</h2>${d.matters.length ? html`<ul class="list">${d.matters.map((m: any) => html`<li><a href="/portal/matters/${m.id}">${m.number} · ${m.title}</a></li>`)}</ul>` : html`<p class="empty">Nothing is shared with you right now.</p>`}</section>
      <section class="card"><h2>Email notices</h2><p>${d.consent ? 'You get an email when there is something new. Emails never include matter details.' : 'Email notices are off.'}</p>
        ${form('/portal/consent', html`<input type="hidden" name="granted" value="${d.consent ? '0' : '1'}">`, d.consent ? 'Withdraw email notices' : 'Turn on email notices')}
        ${form('/portal/sign-out', '', 'Sign out')}</section>`);
    return true;
  }
  const doc = path.match(/^\/portal\/doc\/([0-9a-f-]{36})$/);
  if (doc && UUID.test(doc[1]) && !isPost) {
    const r = await P.inPortal(db, s, q => P.documentBlob(q, doc[1]));
    if (!r) { page('Not available', html`<section class="card"><h1>Not available</h1></section>`, 404); return true; }
    const bytes = await c.blobs.get(s.firmId, r.storage_key);
    h.send(res, 200, bytes, r.content_type, { 'content-disposition': `attachment; filename="${r.title.replace(/[^\w.-]+/g, '_')}_r${r.revision}"`, 'cache-control': 'no-store' });
    return true;
  }
  if (path === '/portal/checkout') {
    if (!isPost) {
      const i = await P.clientIntent(db, s, url.searchParams.get('ref') ?? '');
      page('Simulated checkout', html`<header class="ph"><h1>Simulated checkout</h1><p class="hint">Mock payments provider: no card is charged and no money moves. The firm still verifies the payment, and it is recorded as simulated. Returning here changes nothing.</p></header>
        <section class="card">${i ? html`<p>${i.number} · ${usd(i.amount_cents)} · ${i.status}</p>${i.status === 'created' ? form('/portal/checkout', html`<input type="hidden" name="ref" value="${i.provider_ref}">`, 'Simulate payment') : ''}` : html`<p class="err">Not available.</p>`}<p><a href="/portal">Back</a></p></section>`, i ? 200 : 404);
      return true;
    }
    try {
      const i = await P.clientIntent(db, s, f!.get('ref') ?? '');
      if (!i || i.status !== 'created') throw Object.assign(new Error('Not available.'), { status: 404 });
      const body = JSON.stringify({ id: 'evt_mock_' + randomUUID(), type: 'payment.succeeded', data: { intent_ref: i.provider_ref, payment_ref: 'mock_py_' + randomUUID().slice(0, 18), amount_cents: Number(i.amount_cents), currency: i.currency } });
      await B.handleWebhook(db, body, signWebhook(body), mockPayments);
      back('/portal', undefined, 'Payment submitted (simulated). Your firm will confirm it.');
    } catch (e) { back('/portal', e); }
    return true;
  }
  const mm = path.match(/^\/portal\/matters\/([0-9a-f-]{36})(?:\/(message|task|appointment|sign|pay))?$/);
  if (!mm || !UUID.test(mm[1])) { page('Not found', html`<section class="card"><h1>Not found</h1></section>`, 404); return true; }
  const id = mm[1], to = `/portal/matters/${id}`;
  if (isPost) {
    try {
      switch (mm[2]) {
        case 'message': await P.inPortal(db, s, q => P.clientMessage(q, id, f!.get('body') ?? '')); return back(to, undefined, 'Message sent.'), true;
        case 'task': await P.inPortal(db, s, q => P.clientCompleteTask(q, f!.get('task') ?? '')); return back(to, undefined, 'Marked done.'), true;
        case 'appointment': await P.inPortal(db, s, q => P.requestAppointment(q, id, f!.get('at') ?? '', f!.get('note') ?? '')); return back(to, undefined, 'Request sent. The firm will confirm.'), true;
        case 'sign': await P.clientSign(db, s, f!.get('envelope') ?? ''); return back(to, undefined, 'Signed (simulated signing provider).'), true;
        case 'pay': { const i = await P.clientPay(db, s, f!.get('invoice') ?? '', dollars(f!.get('amount')), f!.get('_idem') ?? ''); h.redirect(res, `/portal/checkout?ref=${i.providerRef}`); return true; }
      }
    } catch (e) { back(to, e); return true; }
    h.send(res, 404, 'Not found', 'text/plain'); return true;
  }
  let v: Awaited<ReturnType<typeof P.matterView>>;
  try { v = await P.inPortal(db, s, q => P.matterView(q, id)); }
  catch (e) { if ((e as any).status !== 403) throw e; page('Not available', html`<section class="card"><h1>Not available</h1><p>This matter is not shared with you.</p><p><a href="/portal">Your matters</a></p></section>`, 403); return true; }
  const on = (x: string) => v.scopes.includes(x);
  page(v.matter.number, html`<header class="ph"><h1>${v.matter.number} · ${v.matter.title}</h1>${v.matter.stage ? html`<p><span class="pill">${v.matter.stage}</span></p>` : ''}<p><a href="/portal">Your matters</a></p></header>${msg}
    ${on('tasks') ? html`<section class="card"><h2>Your to-dos</h2>${v.tasks.length ? html`<ul class="list">${v.tasks.map((t: any) => html`<li>${t.title}${t.due_on ? html` <small>due ${t.due_on}</small>` : ''} · ${t.status === 'done' ? 'Done' : form(`${to}/task`, html`<input type="hidden" name="task" value="${t.id}">`, 'Mark done')}</li>`)}</ul>` : html`<p class="empty">Nothing to do.</p>`}</section>` : ''}
    ${on('signatures') ? html`<section class="card"><h2>To sign</h2>${v.envelopes.length ? html`<ul class="list">${v.envelopes.map((e: any) => html`<li>${e.title} (revision ${e.revision}) · ${e.status}${e.status === 'sent' && e.mode === 'mock' ? form(`${to}/sign`, html`<input type="hidden" name="envelope" value="${e.id}">`, 'Sign (simulated)') : ''}</li>`)}</ul>` : html`<p class="empty">Nothing to sign.</p>`}</section>` : ''}
    ${on('documents') ? html`<section class="card"><h2>Shared documents</h2>${v.documents.length ? html`<ul class="list">${v.documents.map((d: any) => html`<li><a href="/portal/doc/${d.share_id}">${d.title}</a> <small>revision ${d.revision}</small></li>`)}</ul>` : html`<p class="empty">No documents shared yet.</p>`}</section>` : ''}
    ${on('invoices') ? html`<section class="card"><h2>Invoices</h2>${v.invoices.length ? html`<ul class="list">${v.invoices.map((i: any) => html`<li>${i.number} · ${usd(i.amount_cents)} · ${i.status.replace('_', ' ')}${i.due_on ? html` <small>due ${i.due_on}</small>` : ''}
      ${['sent', 'partially_paid'].includes(i.status) ? form(`${to}/pay`, html`<input type="hidden" name="invoice" value="${i.id}"><label>Amount <input name="amount" required size="8" inputmode="decimal"></label>`, 'Pay (simulated)') : ''}</li>`)}</ul>` : html`<p class="empty">No invoices.</p>`}</section>` : ''}
    ${on('messages') ? html`<section class="card"><h2>Messages</h2>${v.messages.map((m: any) => html`<p class="${m.direction === 'to_client' ? '' : 'hint'}"><b>${m.direction === 'to_client' ? 'Your firm' : 'You'}:</b> ${m.body}</p>`)}
      ${form(`${to}/message`, html`<label>Message <textarea name="body" required maxlength="5000" rows="3"></textarea></label>`, 'Send', 'stack')}</section>` : ''}
    ${on('scheduling') ? html`<section class="card"><h2>Appointments</h2>${v.appointments.map((a: any) => html`<p>${new Date(a.requested_for).toISOString().slice(0, 16).replace('T', ' ')} UTC · ${a.status}</p>`)}
      ${form(`${to}/appointment`, html`<label>Preferred time <input type="datetime-local" name="at" required></label><label>Note <input name="note" maxlength="500"></label>`, 'Request appointment', 'stack')}</section>` : ''}`);
  return true;
}
