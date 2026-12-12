// B05 client portal. Clients have portal accounts (not persons or memberships). Access is an
// explicit, scoped grant per matter, re-checked by portal_can() on every request; revocation is
// immediate. Staff decide what is shared: exact document revisions, client tasks, messages.
import { randomUUID } from 'node:crypto';
import type { Db, Q } from '../db/client.ts';
import { hashToken, token } from '../core/secrets.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { Conflict, Invalid, Stale, audit, matterRow } from '../workflow/commands.ts';
import type { Message } from '../platform/email.ts';
import * as B from '../billing/billing.ts';

export const SCOPES = ['progress', 'messages', 'documents', 'tasks', 'invoices', 'signatures', 'scheduling', 'trust'] as const;
export type Scope = typeof SCOPES[number];
export type PortalSession = { firmId: string; accountId: string; sid: string };
const INVITE_HOURS = 72, LINK_MINUTES = 30, SESSION_HOURS = 12;
export const CONSENT_VERSION = 'draft-2026-12 (pending owner/legal approval)';
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const has = (a: Actor, ...r: string[]) => r.some(x => a.roles.includes(x as any));

// ---------- staff side ----------
export async function entitled(q: Q, feature: string) {
  const [{ ok }] = await q.query(`select firm_entitled($1) ok`, [feature]);
  if (!ok) throw new Conflict(`Your plan does not include ${feature === 'portal' ? 'the client portal' : feature}, or the subscription is not in good standing.`);
}
async function staffOn(q: Q, a: Actor, matterId: string) {
  if (!has(a, 'lawyer', 'paralegal', 'owner', 'manager')) throw new Forbidden('Client portal access is managed by the matter team.');
  return matterRow(q, matterId);  // can_see_matter: restricted matters need membership on the wall
}
async function issueToken(q: Q, accountId: string, purpose: 'invitation' | 'sign_in', minutes: number) {
  const t = token();
  await q.query(`insert into portal_tokens(token_hash, firm_id, account_id, purpose, expires_at) values ($1, app_firm(), $2, $3, now() + make_interval(mins => $4))`, [hashToken(t), accountId, purpose, minutes]);
  return t;
}
/** Grants a client scoped access to one matter and sends an invitation (mock email). */
export async function inviteClient(q: Q, a: Actor, matterId: string, o: { email: string; scopes: string[] }, baseUrl: string): Promise<{ accountId: string; grantId: string; message: Message }> {
  const m = await staffOn(q, a, matterId);
  await entitled(q, 'portal');
  const email = o.email.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new Invalid('Enter the client email.');
  const scopes = [...new Set(o.scopes)].filter(s => (SCOPES as readonly string[]).includes(s));
  if (!scopes.length) throw new Invalid('Choose at least one thing to share.');
  const [c] = await q.query(`select id, name from clients where id = $1`, [m.client_id]);
  let [acct] = await q.query(`select * from portal_accounts where email = $1`, [email]);
  if (acct && acct.client_id !== m.client_id) throw new Conflict('That email belongs to a different client’s portal account.');
  if (acct?.status === 'disabled') throw new Conflict('That portal account is disabled. An owner re-enables it first.');
  if (!acct) {
    acct = { id: randomUUID(), status: 'invited' };
    await q.query(`insert into portal_accounts(id, firm_id, client_id, email, display_name, created_by) values ($1, app_firm(), $2, $3, $4, $5)`, [acct.id, m.client_id, email, c.name, a.id]);
  }
  const [prior] = await q.query(`select id from portal_grants where account_id = $1 and matter_id = $2 and revoked_at is null`, [acct.id, matterId]);
  if (prior) await q.query(`update portal_grants set revoked_at = now(), revoked_by = $2 where id = $1`, [prior.id, a.id]);  // superseded, kept in history
  const grantId = randomUUID();
  await q.query(`insert into portal_grants(id, firm_id, account_id, matter_id, scopes, granted_by) values ($1, app_firm(), $2, $3, $4, $5)`, [grantId, acct.id, matterId, scopes, a.id]);
  await audit(q, a, 'portal.granted', 'portal_grant', grantId, matterId, { account: acct.id, scopes, superseded: prior?.id ?? null });
  const t = await issueToken(q, acct.id, acct.status === 'active' ? 'sign_in' : 'invitation', acct.status === 'active' ? LINK_MINUTES : INVITE_HOURS * 60);
  return { accountId: acct.id, grantId, message: { kind: 'portal_invitation', to: email, idempotencyKey: `portal:${grantId}`, subject: 'Your secure client portal',
    text: `You have been given access to a secure client portal for ${m.number}. Open ${baseUrl}/portal/accept?token=${t} (expires in ${acct.status === 'active' ? `${LINK_MINUTES} minutes` : `${INVITE_HOURS} hours`}). Synthetic demo; mock email.` } };
}
export async function revokeGrant(q: Q, a: Actor, grantId: string) {
  const [g] = await q.query(`select * from portal_grants where id = $1 for update`, [grantId]);
  if (!g) throw new Forbidden('Grant not available.');
  await staffOn(q, a, g.matter_id);
  if (g.revoked_at) return;
  await q.query(`update portal_grants set revoked_at = now(), revoked_by = $2 where id = $1`, [grantId, a.id]);
  await audit(q, a, 'portal.revoked', 'portal_grant', grantId, g.matter_id, { account: g.account_id });
}
/** Disables the account everywhere and ends its sessions (owner). */
export async function disableAccount(q: Q, a: Actor, accountId: string) {
  if (!has(a, 'owner')) throw new Forbidden('Owners disable portal accounts.');
  const [r] = await q.query(`update portal_accounts set status = 'disabled', disabled_at = now() where id = $1 returning id`, [accountId]);
  if (!r) throw new Forbidden('Account not available.');
  await q.query(`select portal_end_sessions($1)`, [accountId]);
  await audit(q, a, 'portal.account_disabled', 'portal_account', accountId, null, {});
}
async function grantFor(q: Q, accountId: string, matterId: string, scope: Scope) {
  const [{ ok }] = await q.query(`select portal_can($1, $2, $3) ok`, [accountId, matterId, scope]);
  if (!ok) throw new Conflict(`The client has no active portal access to ${scope} on this matter.`);
}
/** Shares the current revision of a document; later revisions are not shared automatically. */
export async function shareDocument(q: Q, a: Actor, matterId: string, accountId: string, documentId: string) {
  await staffOn(q, a, matterId);
  await grantFor(q, accountId, matterId, 'documents');
  const [d] = await q.query(`select id, current_revision, purged_at from documents where id = $1 and matter_id = $2`, [documentId, matterId]);
  if (!d || d.purged_at || d.current_revision < 1) throw new Invalid('Choose a stored document on this matter.');
  const id = randomUUID();
  await q.query(`insert into portal_document_shares(id, firm_id, account_id, matter_id, document_id, revision, shared_by) values ($1, app_firm(), $2, $3, $4, $5, $6)`, [id, accountId, matterId, documentId, d.current_revision, a.id]);
  await audit(q, a, 'portal.document_shared', 'document', documentId, matterId, { revision: d.current_revision, account: accountId });
  return id;
}
export async function unshareDocument(q: Q, a: Actor, shareId: string) {
  const [s] = await q.query(`select * from portal_document_shares where id = $1`, [shareId]);
  if (!s) throw new Forbidden('Share not available.');
  await staffOn(q, a, s.matter_id);
  await q.query(`update portal_document_shares set revoked_at = now() where id = $1 and revoked_at is null`, [shareId]);
  await audit(q, a, 'portal.document_unshared', 'document', s.document_id, s.matter_id, { share: shareId });
}
export async function messageClient(q: Q, a: Actor, matterId: string, accountId: string, body: string): Promise<Message | null> {
  await staffOn(q, a, matterId);
  await grantFor(q, accountId, matterId, 'messages');
  const text = body.trim();
  if (!text || text.length > 5000) throw new Invalid('Write a message (up to 5,000 characters).');
  await q.query(`insert into portal_messages(id, firm_id, matter_id, account_id, direction, author_person, body) values (gen_random_uuid(), app_firm(), $1, $2, 'to_client', $3, $4)`, [matterId, accountId, a.id, text]);
  await audit(q, a, 'portal.message_sent', 'portal_account', accountId, matterId, { length: text.length });
  const [acct] = await q.query(`select email from portal_accounts where id = $1`, [accountId]);
  // Notify by email only with current consent to electronic communications. The email never carries the message.
  return (await consented(q, accountId)) ? { kind: 'portal_invitation', to: acct.email, idempotencyKey: `portal-msg:${randomUUID()}`, subject: 'New secure message', text: 'You have a new message in your client portal. Sign in to read it. Synthetic demo; mock email.' } : null;
}
export async function consented(q: Q, accountId: string) {
  const [c] = await q.query(`select portal_consented($1) ok`, [accountId]);
  return !!c?.ok;
}
export async function addClientTask(q: Q, a: Actor, matterId: string, accountId: string, title: string, dueOn: string | null) {
  await staffOn(q, a, matterId);
  await grantFor(q, accountId, matterId, 'tasks');
  if (dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) throw new Invalid('Due date YYYY-MM-DD.');
  const id = randomUUID();
  await q.query(`insert into portal_client_tasks(id, firm_id, matter_id, account_id, title, due_on, created_by) values ($1, app_firm(), $2, $3, $4, $5, $6)`, [id, matterId, accountId, title.trim(), dueOn, a.id]);
  return id;
}
export async function decideAppointment(q: Q, a: Actor, appointmentId: string, decision: 'confirmed' | 'declined') {
  const [p] = await q.query(`select * from portal_appointments where id = $1 for update`, [appointmentId]);
  if (!p) throw new Forbidden('Request not available.');
  await staffOn(q, a, p.matter_id);
  if (p.status !== 'requested') throw new Conflict('Already decided.');
  if (!['confirmed', 'declined'].includes(decision)) throw new Invalid('Confirm or decline.');
  await q.query(`update portal_appointments set status = $2, decided_by = $3 where id = $1`, [appointmentId, decision, a.id]);
}
/** Staff view of portal state on a matter. */
export async function staffPortal(q: Q, matterId: string) {
  return {
    grants: await q.query(`select g.id, g.scopes, g.granted_at, g.revoked_at, a.id account_id, a.email, a.status from portal_grants g join portal_accounts a on a.id = g.account_id where g.matter_id = $1 order by g.granted_at desc`, [matterId]),
    shares: await q.query(`select s.id, s.revision, s.revoked_at, d.title, a.email from portal_document_shares s join documents d on d.id = s.document_id join portal_accounts a on a.id = s.account_id where s.matter_id = $1 order by s.shared_at desc`, [matterId]),
    messages: await q.query(`select m.direction, m.body, m.created_at, p.display_name author from portal_messages m left join persons p on p.id = m.author_person where m.matter_id = $1 order by m.created_at desc limit 50`, [matterId]),
    tasks: await q.query(`select title, status, due_on::text due_on from portal_client_tasks where matter_id = $1 order by status, due_on`, [matterId]),
    appointments: await q.query(`select id, requested_for, note, status from portal_appointments where matter_id = $1 order by requested_for`, [matterId]),
    documents: await q.query(`select id, title, current_revision from documents where matter_id = $1 and current_revision > 0 and purged_at is null order by title`, [matterId]),
  };
}

// ---------- client side ----------
/** Single-use, hashed, expiring token → active account + consent + session. */
export async function acceptToken(db: Db, t: string, consent: boolean): Promise<{ sid: string } | 'invalid' | 'consent_required'> {
  const [row] = await db.admin.query(`select t.*, a.status from portal_tokens t join portal_accounts a on a.id = t.account_id where t.token_hash = $1`, [hashToken(t)]);
  if (!row || row.used_at || new Date(row.expires_at) < new Date() || row.status === 'disabled') return 'invalid';
  if (row.purpose === 'invitation' && !consent) return 'consent_required';
  return db.tx({ firmId: row.firm_id, system: true }, async q => {
    const [u] = await q.query(`update portal_tokens set used_at = now() where token_hash = $1 and used_at is null returning account_id`, [row.token_hash]);
    if (!u) return 'invalid' as const;
    if (row.purpose === 'invitation') {
      await q.query(`update portal_accounts set status = 'active' where id = $1 and status = 'invited'`, [row.account_id]);
      for (const kind of ['portal_terms', 'electronic_communications'])
        await q.query(`insert into portal_consents(id, firm_id, account_id, kind, granted, text_version) values (gen_random_uuid(), app_firm(), $1, $2, true, $3)`, [row.account_id, kind, CONSENT_VERSION]);
    }
    const sid = token();
    await q.query(`insert into portal_sessions(token_hash, firm_id, account_id, expires_at) values ($1, app_firm(), $2, now() + make_interval(hours => $3))`, [hashToken(sid), row.account_id, SESSION_HOURS]);
    await audit(q, null, 'portal.signed_in', 'portal_account', row.account_id, null, { purpose: row.purpose }, 'client-portal');
    return { sid };
  });
}
/** Sends a sign-in link to each active account with this email. The caller always shows the same response. */
export async function requestLink(db: Db, email: string, baseUrl: string): Promise<Message[]> {
  const e = email.trim().toLowerCase();
  if (!EMAIL.test(e)) return [];
  const [ok] = await db.tx({ firmId: null }, q => q.query<{ ok: boolean }>(`select rate_hit($1, 3600, 5) ok`, ['portal:link:' + hashToken(e)]));
  if (!ok.ok) return [];
  const out: Message[] = [];
  for (const a of await db.admin.query(`select id, firm_id from portal_accounts where email = $1 and status = 'active'`, [e])) {
    const t = await db.tx({ firmId: a.firm_id, system: true }, q => issueToken(q, a.id, 'sign_in', LINK_MINUTES));
    out.push({ kind: 'portal_invitation', to: e, idempotencyKey: `portal-link:${hashToken(t)}`, subject: 'Your sign-in link', text: `Sign in: ${baseUrl}/portal/accept?token=${t} (expires in ${LINK_MINUTES} minutes, single use). Synthetic demo; mock email.` });
  }
  return out;
}
export async function loadSession(db: Db, sid: string | undefined): Promise<PortalSession | null> {
  if (!sid || sid.length > 100) return null;
  const [s] = await db.admin.query(`select s.firm_id, s.account_id from portal_sessions s join portal_accounts a on a.id = s.account_id
    where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now() and a.status = 'active'`, [hashToken(sid)]);
  return s ? { firmId: s.firm_id, accountId: s.account_id, sid } : null;
}
export const signOut = (db: Db, sid: string) => db.admin.query(`update portal_sessions set revoked_at = now() where token_hash = $1`, [hashToken(sid)]);
export const inPortal = <T>(db: Db, s: PortalSession, fn: (q: Q) => Promise<T>) => db.tx({ firmId: s.firmId, portal: s.accountId }, fn);

export async function home(q: Q) {
  const [me] = await q.query(`select id, display_name, email from portal_accounts where id = app_portal()`);
  return { me, matters: await q.query(`select * from portal_matters()`), consent: me ? await consented(q, me.id) : false };
}
export const CLIENT_STAGE: Record<string, string> = { inquiry: 'Received', triage: 'Being reviewed', conflict_review: 'Being reviewed', engagement: 'Engagement', opening: 'Opening', active: 'In progress', closing: 'Wrapping up', closed: 'Closed', reopened: 'In progress', retention: 'Closed', declined: 'Closed' };
/** The client's own trust ledger on this matter, per account, with a running balance and what is still clearing. */
function trustStatement(rows: any[]) {
  const accounts = new Map<string, { name: string; balanceCents: number; clearingCents: number; entries: any[] }>();
  for (const r of rows) {
    const a = accounts.get(r.account) ?? { name: r.account as string, balanceCents: 0, clearingCents: 0, entries: [] };
    const change = Number(r.change_cents);
    a.balanceCents += change;
    if (r.held) a.clearingCents += change;
    a.entries.push({ effectiveOn: r.effective_on, kind: r.kind, memo: r.memo, payee: r.payee, changeCents: change, balanceCents: a.balanceCents, clearsOn: r.held ? r.clears_on : null });
    accounts.set(r.account, a);
  }
  return [...accounts.values()];
}
export async function matterView(q: Q, matterId: string) {
  const [m] = await q.query(`select * from portal_matters() where id = $1`, [matterId]);
  if (!m) throw new Forbidden('Not available.');
  const can = (s: Scope) => m.scopes.includes(s);
  return {
    matter: { id: m.id, number: m.number, title: m.title, stage: can('progress') ? CLIENT_STAGE[m.stage] ?? 'In progress' : null }, scopes: m.scopes as string[],
    messages: can('messages') ? await q.query(`select direction, body, created_at from portal_messages where matter_id = $1 order by created_at`, [matterId]) : [],
    documents: can('documents') ? await q.query(`select * from portal_documents($1)`, [matterId]) : [],
    tasks: can('tasks') ? await q.query(`select id, title, due_on::text due_on, status from portal_client_tasks where matter_id = $1 order by status, due_on`, [matterId]) : [],
    invoices: can('invoices') ? await q.query(`select id, number, status, amount_cents::bigint amount_cents, due_on::text due_on from portal_invoices($1)`, [matterId]) : [],
    envelopes: can('signatures') ? await q.query(`select * from portal_envelopes($1)`, [matterId]) : [],
    appointments: can('scheduling') ? await q.query(`select requested_for, note, status from portal_appointments where matter_id = $1 order by requested_for`, [matterId]) : [],
    trust: can('trust') ? trustStatement(await q.query(`select account, effective_on::text effective_on, kind, memo, payee, change_cents::bigint change_cents, clears_on::text clears_on, held from portal_trust_ledger($1)`, [matterId])) : null,
  };
}
export async function clientMessage(q: Q, matterId: string, body: string) {
  const text = body.trim();
  if (!text || text.length > 5000) throw new Invalid('Write a message (up to 5,000 characters).');
  try {
    const id = randomUUID();
    await q.query(`insert into portal_messages(id, firm_id, matter_id, account_id, direction, body) values ($1, app_firm(), $2, app_portal(), 'from_client', $3)`, [id, matterId, text]);
    await q.query(`insert into audit_events(firm_id, actor_agent, action, subject_type, subject_id, matter_id, data) values (app_firm(), 'client-portal', 'portal.message_received', 'portal_message', $1, $2, $3)`, [id, matterId, JSON.stringify({ account: null, length: text.length })]);
  }
  catch (e) { if (/row-level security/.test((e as Error).message)) throw new Forbidden('Not available.'); throw e; }
}
export async function clientCompleteTask(q: Q, taskId: string) {
  const r = await q.query(`update portal_client_tasks set status = 'done', completed_at = now() where id = $1 and account_id = app_portal() and status = 'open' returning id`, [taskId]);
  if (!r.length) throw new Forbidden('Not available.');
}
export async function requestAppointment(q: Q, matterId: string, at: string, note: string) {
  const when = new Date(at);
  if (isNaN(+when) || when < new Date()) throw new Invalid('Choose a future date and time.');
  try { await q.query(`insert into portal_appointments(id, firm_id, matter_id, account_id, requested_for, note) values (gen_random_uuid(), app_firm(), $1, app_portal(), $2, $3)`, [matterId, when.toISOString(), note.trim().slice(0, 500) || null]); }
  catch (e) { if (/row-level security/.test((e as Error).message)) throw new Forbidden('Not available.'); throw e; }
}
export async function setConsent(q: Q, granted: boolean) {
  await q.query(`insert into portal_consents(id, firm_id, account_id, kind, granted, text_version) values (gen_random_uuid(), app_firm(), app_portal(), 'electronic_communications', $1, $2)`, [granted, CONSENT_VERSION]);
}
export async function documentBlob(q: Q, shareId: string) {
  const [r] = await q.query(`select * from portal_document_blob($1)`, [shareId]);
  return r ?? null;
}

/** Mock signing from the portal: binds to the envelope's exact revision; live envelopes complete only via the provider. */
export async function clientSign(db: Db, s: PortalSession, envelopeId: string) {
  return db.tx({ firmId: s.firmId, system: true }, async q => {
    const [e] = await q.query(`select * from signing_envelopes where id = $1 for update`, [envelopeId]);
    if (!e) throw new Forbidden('Not available.');
    const [{ ok }] = await q.query(`select portal_can($1, $2, 'signatures') ok`, [s.accountId, e.matter_id]);
    if (!ok) throw new Forbidden('Not available.');
    if (e.mode !== 'mock') throw new Conflict('This document is signed with the signing provider.');
    if (e.status !== 'sent') throw new Conflict('This document is not awaiting signature.');
    const [d] = await q.query(`select current_revision from documents where id = $1`, [e.document_id]);
    if (d.current_revision !== e.revision) throw new Stale('The document changed after it was sent; the firm will send it again.');
    await q.query(`insert into portal_signatures(id, firm_id, envelope_id, account_id, revision, mode) values (gen_random_uuid(), app_firm(), $1, $2, $3, 'mock') on conflict do nothing`, [envelopeId, s.accountId, e.revision]);
    await q.query(`update signing_envelopes set status = 'completed', completed_at = now(), evidence = $2 where id = $1`,
      [envelopeId, JSON.stringify({ signers: e.signers, simulated: true, via: 'client portal', portal_account: s.accountId, note: 'mock signing provider: not provider confirmation' })]);
    await audit(q, null, 'envelope.completed', 'envelope', envelopeId, e.matter_id, { revision: e.revision, mode: 'mock', simulated: true, via: 'portal' }, 'client-portal');
  });
}
/** Payment link for a granted invoice. Same intent and webhook path as staff payments. */
export async function clientPay(db: Db, s: PortalSession, invoiceId: string, amountCents: number, key: string) {
  return db.tx({ firmId: s.firmId, system: true }, async q => {
    const [i] = await q.query(`select matter_id from invoices where id = $1`, [invoiceId]);
    const [{ ok }] = i ? await q.query(`select portal_can($1, $2, 'invoices') ok`, [s.accountId, i.matter_id]) : [{ ok: false }];
    if (!ok) throw new Forbidden('Not available.');
    return B.createIntent(q, null, invoiceId, amountCents, `portal:${s.accountId}:${key}`);
  });
}
export async function clientIntent(db: Db, s: PortalSession, ref: string) {
  return db.tx({ firmId: s.firmId, system: true }, async q => {
    const i = await B.intentByRef(q, ref);
    if (!i || !i.idempotency_key.startsWith(`portal:${s.accountId}:`)) return null;
    const [{ ok }] = await q.query(`select portal_can($1, (select matter_id from invoices where id = $2), 'invoices') ok`, [s.accountId, i.invoice_id]);
    return ok ? i : null;
  });
}
