// B02/B04 transactional lifecycle commands (PRD §3). Each runs inside the caller's RLS
// transaction, checks role + assignment + current evidence, writes audit, and is idempotent
// by key (command_log). Stage changes are also guarded by a database trigger.
import { randomUUID } from 'node:crypto';
import { DEFAULT_RETENTION_YEARS, scheduleReminders } from './ops.ts';
import type { Db, Q } from '../db/client.ts';
import type { BlobStore } from '../storage/blob.ts';
import { Forbidden, inSession, type Actor, type Session } from '../workspaces/read.ts';
import { actionHash, canonical, evidenceHash, sha256, type EvidenceRef } from '../core/ids.ts';
import { eligibleReviewers, deadlineConfirmers, type Assignment, type PersonRoles, type Role } from '../domain/policy.ts';
import { localDay } from '../domain/work_date.ts';
import * as Practice from '../practice/data.ts';

export class Invalid extends Error { status = 400; }
export class Conflict extends Error { status = 409; }
/** Refusal whose invalidation writes must persist: inCommand commits the transaction, then throws. */
export class Stale extends Error { status = 409; }

/** Runs a command in the caller's RLS transaction. A Stale refusal commits what it invalidated. */
export async function inCommand<T>(db: Db, s: Session, fn: (q: Q) => Promise<T>): Promise<T> {
  const r = await inSession(db, s, async q => { try { return { ok: await fn(q) }; } catch (e) { if (e instanceof Stale) return { stale: e }; throw e; } });
  if ('stale' in r) throw r.stale;
  return r.ok;
}
export const RULES = 'pilot-rules@1';

export async function audit(q: Q, a: { id: string } | null, action: string, subjectType: string, subjectId: string, matterId: string | null, data: object = {}, agent?: string) {
  await q.query(`insert into audit_events(firm_id, actor_person, actor_agent, action, subject_type, subject_id, matter_id, data) values (app_firm(), $1, $2, $3, $4, $5, $6, $7)`,
    [a?.id ?? null, agent ?? null, action, subjectType, subjectId, matterId, JSON.stringify(data)]);
}

/** Exactly-once by key: a replay returns the first result; a key reused for another command is refused. */
export async function once<T>(q: Q, key: string | null | undefined, command: string, personId: string, fn: () => Promise<T>): Promise<T> {
  if (!key) return fn();
  if (key.length > 200) throw new Invalid('Idempotency key too long.');
  const [hit] = await q.query(`select command, result from command_log where idempotency_key = $1`, [key]);
  if (hit) { if (hit.command !== command) throw new Conflict('Idempotency key already used for another command.'); return hit.result as T; }
  const r = await fn();
  await q.query(`insert into command_log(firm_id, idempotency_key, command, person_id, result) values (app_firm(), $1, $2, $3, $4)`, [key, command, personId, JSON.stringify(r ?? null)]);
  return r;
}

// ---------- shared lookups ----------
export async function matterRow(q: Q, id: string) {
  const [m] = await q.query(`select m.*, f.environment from matters m join firms f on f.id = m.firm_id where m.id = $1 and can_see_matter(m.id) for update of m`, [id]);
  if (!m) throw new Forbidden('Matter not available.');
  return m;
}
export async function assignments(q: Q, matterId: string) {
  return q.query<Assignment & { matter_id: string }>(`select matter_id, person_id, kind, ended_at from matter_assignments where matter_id = $1`, [matterId]);
}
export async function roleMap(q: Q): Promise<PersonRoles> {
  const m: PersonRoles = new Map();
  for (const r of await q.query<{ person_id: string; role: Role }>(`select r.person_id, r.role from role_grants r join memberships ms on ms.person_id = r.person_id and ms.firm_id = r.firm_id and ms.status = 'active' where r.revoked_at is null`))
    m.set(r.person_id, [...(m.get(r.person_id) ?? []), r.role]);
  return m;
}
const current = (a: Assignment[]) => a.filter(x => !x.ended_at);
const has = (a: Actor, r: Role) => a.roles.includes(r);
export async function onMatter(q: Q, a: Actor, matterId: string, kinds: string[], role: Role) {
  const as = current(await assignments(q, matterId));
  if (!has(a, role) || !as.some(x => x.person_id === a.id && kinds.includes(x.kind))) throw new Forbidden(`Only the ${kinds.join(' or ')} ${role} on this matter can do this.`);
}
async function policy(q: Q): Promise<string[]> {
  const [p] = await q.query(`select value from firm_policies where key = 'approvals' order by version desc limit 1`);
  return p?.value?.independent_review ?? ['open_matter'];
}
export const partyHash = (parties: string[], adverse: string[]) => sha256(canonical({ parties: [...parties].sort(), adverse: [...adverse].sort() }));
const cleanList = (xs: string[]) => [...new Set(xs.map(x => x.trim().replace(/\s+/g, ' ')).filter(x => x.length >= 2 && x.length <= 120))].slice(0, 30);

export async function setNext(q: Q, matterId: string, title: string, assignee: string | null, dueInDays: number | null) {
  await q.query(`update tasks set is_next = false where matter_id = $1 and is_next and status = 'open'`, [matterId]);
  const [t] = await q.query(`insert into tasks(id, firm_id, matter_id, title, assignee_id, due_on, is_next) values (gen_random_uuid(), app_firm(), $1, $2, $3,
    case when $4::int is null then null else current_date + $4::int end, true) returning id`, [matterId, title, assignee, dueInDays]);
  return t.id as string;
}
export async function closeNextTasks(q: Q, a: Actor, matterId: string) {
  await q.query(`update tasks set status = 'done', is_next = false, completed_by = $2, completed_at = now() where matter_id = $1 and is_next and status = 'open'`, [matterId, a.id]);
}
export async function responsibleOf(q: Q, matterId: string) {
  return current(await assignments(q, matterId)).find(x => x.kind === 'responsible')?.person_id ?? null;
}

async function writeRevision(q: Q, blobs: BlobStore, a: Actor, matterId: string, kind: string, title: string, text: string, note: string) {
  if (!text.trim() || text.length > 200_000) throw new Invalid('Document text is empty or too long.');
  let [d] = await q.query(`select id, current_revision from documents where matter_id = $1 and kind = $2 order by created_at limit 1 for update`, [matterId, kind]);
  if (!d) [d] = await q.query(`insert into documents(id, firm_id, matter_id, kind, title, current_revision) values (gen_random_uuid(), app_firm(), $1, $2, $3, 0) returning id, current_revision`, [matterId, kind, title]);
  const rev = d.current_revision + 1;
  const stored = await blobs.put(a.firmId, `doc/${d.id}/r${rev}`, Buffer.from(text, 'utf8'));
  await q.query(`insert into document_revisions(firm_id, document_id, revision, storage_key, sha256, size_bytes, content_type, note, created_by) values (app_firm(), $1, $2, $3, $4, $5, 'text/plain; charset=utf-8', $6, $7)`,
    [d.id, rev, stored.storageKey, stored.sha256, stored.size, note.slice(0, 300), a.id]);
  await q.query(`update documents set current_revision = $2 where id = $1`, [d.id, rev]);
  await audit(q, a, 'document.revised', 'document', d.id, matterId, { revision: rev, note });
  return { documentId: d.id as string, revision: rev };
}

/** Evidence changed: pending or approved actions bound to older revisions are invalidated and their approvals superseded. */
export async function invalidateFor(q: Q, matterId: string, reason: string, test: (ev: EvidenceRef[]) => boolean) {
  const acts = await q.query(`select id, evidence from actions where matter_id = $1 and status in ('proposed','approved') for update`, [matterId]);
  const hit = acts.filter(x => test(x.evidence));
  for (const x of hit) {
    await q.query(`update actions set status = 'invalidated', status_reason = $2, updated_at = now() where id = $1`, [x.id, reason]);
    const sup = await q.query(`update approvals set superseded_at = now(), superseded_reason = $2 where action_id = $1 and superseded_at is null returning id`, [x.id, reason]);
    for (const s of sup) await audit(q, null, 'approval.superseded', 'approval', s.id, matterId, { reason }, 'invalidation-rule');
    await audit(q, null, 'action.invalidated', 'action', x.id, matterId, { reason }, 'invalidation-rule');
  }
  return hit.length;
}

// ---------- G04 intake ----------
export type InquiryInput = { requestKey: string; clientName: string; clientEmail?: string | null; parties: string[]; adverse: string[]; notes: string; title?: string;
  workflowTemplateId?: string; expectedTemplateHash?: string; practiceValues?: Record<string, unknown>;
  practiceRecords?: { objectKey: string; values: Record<string, unknown> }[] };
/** Duplicate request = one matter: the request key is unique per firm. */
export async function createInquiry(q: Q, blobs: BlobStore, a: Actor, v: InquiryInput) {
  if (!['intake', 'manager', 'owner'].some(r => has(a, r as Role))) throw new Forbidden('Only intake staff, practice managers or owners record inquiries.');
  const key = v.requestKey.trim();
  if (!/^[\w:.@-]{6,120}$/.test(key)) throw new Invalid('Request key must be 6–120 letters, digits or : . @ - _');
  if (!v.workflowTemplateId || !v.expectedTemplateHash) throw new Invalid('Select a published practice configuration and review its exact version.');
  await q.query(`select pg_advisory_xact_lock(hashtextextended(app_firm()::text || ':intake:' || $1, 0))`, [key]);
  const inputHash = sha256(canonical({ ...v, requestKey: key }));
  const [dupe] = await q.query(`select i.matter_id, i.payload from intake_requests i where i.request_key = $1`, [key]);
  if (dupe) {
    if (dupe.payload.input_hash && dupe.payload.input_hash !== inputHash) throw new Conflict('This request key was already used for different inquiry data or a practice version.');
    if (!(await q.query(`select id from matters where id = $1 and can_see_matter(id)`, [dupe.matter_id])).length) throw new Forbidden('Inquiry not available.');
    return { matterId: dupe.matter_id as string, duplicate: true };
  }
  const clientName = v.clientName.trim();
  if (clientName.length < 2 || clientName.length > 120) throw new Invalid('Client name is required.');
  const parties = cleanList([clientName, ...v.parties]), adverse = cleanList(v.adverse);
  const configuration = await Practice.selected(q, a, v.workflowTemplateId, v.expectedTemplateHash);
  const [{ n: number }] = await q.query(`select next_matter_number() n`);
  const [c] = await q.query(`insert into clients(id, firm_id, name, email) values (gen_random_uuid(), app_firm(), $1, $2) returning id`, [clientName, v.clientEmail?.trim().toLowerCase() || null]);
  // No RETURNING: the new matter is not yet visible to its creator until the intake assignment exists.
  const m = { id: randomUUID(), number: number as string };
  // The caller selects one exact published, enabled version. Existing matters never rebind.
  // B12 (G26): the matter belongs to the recording person's office, when they have one.
  await q.query(`insert into matters(id, firm_id, number, client_id, title, template_key, template_version, parties, adverse_parties, stage, workflow_template_id, office_id, fee_type)
    values ($1, app_firm(), $2, $3, $4, $5, $6, $7, $8, 'inquiry', $9, (select office_id from memberships where person_id = $10 and firm_id = app_firm()), $11)`,
    [m.id, m.number, c.id, (v.title?.trim() || `${clientName} inquiry`).slice(0, 160), configuration.legacyTemplateKey, configuration.legacyTemplateVersion, parties, adverse, configuration.id, a.id, configuration.definition.billing.type]);
  if (has(a, 'intake')) await q.query(`insert into matter_assignments(id, firm_id, matter_id, person_id, kind, assigned_by) values (gen_random_uuid(), app_firm(), $1, $2, 'intake', $2)`, [m.id, a.id]);
  await Practice.persistInitial(q, a, m.id, v.practiceValues ?? {}, v.practiceRecords ?? []);
  try {
    await q.query(`insert into intake_requests(id, firm_id, request_key, payload, matter_id, created_by) values (gen_random_uuid(), app_firm(), $1, $2, $3, $4)`,
      [key, JSON.stringify({ clientName, parties, adverse, workflow_template_id: configuration.id, configuration_hash: configuration.hash, input_hash: inputHash }), m.id, a.id]);
  } catch (e) { if (/intake_requests_firm_id_request_key_key/.test((e as Error).message)) throw new Conflict('This request was recorded concurrently; reload.'); throw e; }
  await writeRevision(q, blobs, a, m.id, 'inquiry_notes', 'Inquiry notes', v.notes || `Inquiry recorded for ${clientName}.`, 'Inquiry recorded');
  const [mgr] = await q.query(`select r.person_id from role_grants r join memberships ms on ms.person_id = r.person_id and ms.status = 'active' where r.role = 'manager' and r.revoked_at is null order by r.granted_at limit 1`);
  await setNext(q, m.id, 'Route to a responsible lawyer', mgr?.person_id ?? a.id, 1);
  await audit(q, a, 'inquiry.created', 'matter', m.id, m.id, { number: m.number, request_key: key, workflow_template_id: configuration.id, configuration_hash: configuration.hash });
  return { matterId: m.id as string, duplicate: false };
}

// ---------- routing + conflicts ----------
async function runConflictCheck(q: Q, a: Actor, m: any) {
  const [{ hits }] = await q.query(`select conflict_search($1) hits`, [m.id]);
  const [c] = await q.query(`insert into conflict_checks(id, firm_id, matter_id, party_list, hits, status, created_by, party_hash) values (gen_random_uuid(), app_firm(), $1, $2, $3, 'pending_decision', $4, $5) returning id`,
    [m.id, [...m.parties, ...m.adverse_parties], JSON.stringify(hits), a.id, partyHash(m.parties, m.adverse_parties)]);
  await audit(q, a, 'conflict.searched', 'conflict_check', c.id, m.id, { parties: [...m.parties, ...m.adverse_parties], hits: hits.length });
  return { id: c.id as string, hits: hits.length as number };
}
export async function routeInquiry(q: Q, a: Actor, matterId: string, responsible: string, reviewing?: string | null) {
  if (!has(a, 'manager') && !has(a, 'owner')) throw new Forbidden('Only a practice manager or owner routes inquiries.');
  const m = await matterRow(q, matterId);
  if (m.stage !== 'inquiry') throw new Conflict('Only inquiries can be routed.');
  const roles = await roleMap(q);
  if (!(roles.get(responsible) ?? []).includes('lawyer')) throw new Invalid('The responsible person must be an active lawyer.');
  if (reviewing && (reviewing === responsible || !(roles.get(reviewing) ?? []).includes('lawyer'))) throw new Invalid('The reviewing lawyer must be a different active lawyer.');
  await q.query(`insert into matter_assignments(id, firm_id, matter_id, person_id, kind, assigned_by) values (gen_random_uuid(), app_firm(), $1, $2, 'responsible', $3)`, [matterId, responsible, a.id]);
  if (reviewing) await q.query(`insert into matter_assignments(id, firm_id, matter_id, person_id, kind, assigned_by) values (gen_random_uuid(), app_firm(), $1, $2, 'reviewing', $3)`, [matterId, reviewing, a.id]);
  await q.query(`update matters set stage = 'triage' where id = $1`, [matterId]);
  await closeNextTasks(q, a, matterId);
  const c = await runConflictCheck(q, a, m);
  await q.query(`update matters set stage = 'conflict_review' where id = $1`, [matterId]);
  await setNext(q, matterId, 'Record conflict decision against current party list', responsible, 2);
  await audit(q, a, 'matter.routed', 'matter', matterId, matterId, { responsible, reviewing: reviewing ?? null, conflict_hits: c.hits });
  return c;
}

/** A conflict decision binds to the exact party list it was made on. */
export async function decideConflict(q: Q, a: Actor, checkId: string, decision: 'cleared' | 'declined', note: string, expectedPartyHash: string) {
  const [c] = await q.query(`select * from conflict_checks where id = $1 for update`, [checkId]);
  if (!c) throw new Forbidden('Conflict check not available.');
  await onMatter(q, a, c.matter_id, ['responsible', 'reviewing'], 'lawyer');
  const m = await matterRow(q, c.matter_id);
  if (c.status !== 'pending_decision') throw new Conflict('This conflict check is no longer awaiting a decision.');
  if (c.party_hash !== partyHash(m.parties, m.adverse_parties) || expectedPartyHash !== c.party_hash) throw new Stale('The party list changed. Review the new conflict search.');
  if ((await policy(q)).includes('conflict_clearance') && c.created_by === a.id) throw new Forbidden('Firm policy: conflict clearance needs a lawyer other than the person who ran the search.');
  if (!['cleared', 'declined'].includes(decision)) throw new Invalid('Choose clear or decline.');
  if (!note.trim()) throw new Invalid('Record the reasoning for the decision.');
  await q.query(`update conflict_checks set status = $2, decided_by = $3, decided_at = now(), decision_note = $4 where id = $1`, [checkId, decision, a.id, note.trim().slice(0, 1000)]);
  await closeNextTasks(q, a, m.id);
  if (decision === 'cleared' && m.stage === 'conflict_review') {
    await q.query(`update matters set stage = 'engagement', hold = null where id = $1`, [m.id]);
    await setNext(q, m.id, 'Prepare the engagement agreement', await responsibleOf(q, m.id), 3);
  } else if (decision === 'declined') {
    await q.query(`update matters set stage = 'declined' where id = $1`, [m.id]);
  } else if (decision === 'cleared') {
    await q.query(`update matters set hold = null where id = $1`, [m.id]);
    await setNext(q, m.id, 'Continue the matter', await responsibleOf(q, m.id), 3);
  }
  await audit(q, a, `conflict.${decision}`, 'conflict_check', checkId, m.id, { note: note.trim().slice(0, 300), parties: c.party_list });
}

/** Added or changed parties invalidate earlier conflict decisions and anything that relied on them. */
export async function updateParties(q: Q, a: Actor, matterId: string, parties: string[], adverse: string[]) {
  const m = await matterRow(q, matterId);
  if (!(has(a, 'lawyer') || has(a, 'intake') || has(a, 'manager'))) throw new Forbidden('Not permitted.');
  if (['closed', 'retention', 'declined'].includes(m.stage)) throw new Conflict('Reopen the matter first.');
  const p = cleanList(parties), ad = cleanList(adverse);
  if (!p.length) throw new Invalid('At least one party is required.');
  if (partyHash(p, ad) === partyHash(m.parties, m.adverse_parties)) return { changed: false };
  await q.query(`update matters set parties = $2, adverse_parties = $3 where id = $1`, [matterId, p, ad]);
  const reason = 'Parties changed: a new conflict decision is required';
  await q.query(`update conflict_checks set status = 'invalidated', invalidated_reason = $2 where matter_id = $1 and status in ('pending_decision','cleared')`, [matterId, reason]);
  const invalidated = await invalidateFor(q, matterId, reason, () => true);
  await audit(q, a, 'matter.parties_changed', 'matter', matterId, matterId, { parties: p, adverse: ad });
  if (['inquiry', 'triage'].includes(m.stage)) return { changed: true, invalidated };
  await runConflictCheck(q, a, { ...m, parties: p, adverse_parties: ad });
  if (m.stage === 'engagement') await q.query(`update matters set stage = 'conflict_review' where id = $1`, [matterId]);
  else if (m.stage !== 'conflict_review') await q.query(`update matters set hold = $2 where id = $1`, [matterId, 'New party: conflict decision required']);
  await setNext(q, matterId, 'Record conflict decision against the new party list', await responsibleOf(q, matterId), 1);
  return { changed: true, invalidated };
}

export async function addAlias(q: Q, a: Actor, name: string, alias: string) {
  if (!has(a, 'lawyer') && !has(a, 'intake') && !has(a, 'manager')) throw new Forbidden('Not permitted.');
  if (name.trim().length < 2 || alias.trim().length < 2) throw new Invalid('Name and alias are required.');
  await q.query(`insert into party_aliases(id, firm_id, name, alias, created_by) values (gen_random_uuid(), app_firm(), $1, $2, $3)`, [name.trim(), alias.trim(), a.id]);
}

// ---------- consultation (calendar provider: mock only until a live provider is selected) ----------
export async function scheduleConsultation(q: Q, a: Actor, matterId: string, lawyerId: string, startsAt: string, timezone: string) {
  const m = await matterRow(q, matterId);
  if (!has(a, 'intake') && !has(a, 'manager') && !has(a, 'lawyer')) throw new Forbidden('Not permitted.');
  if (!['triage', 'conflict_review', 'engagement'].includes(m.stage)) throw new Conflict('Consultations are scheduled between triage and engagement.');
  const when = new Date(startsAt);
  if (isNaN(+when) || +when < Date.now()) throw new Invalid('Choose a future time.');
  const [c] = await q.query(`insert into consultations(id, firm_id, matter_id, lawyer_id, starts_at, timezone, mode, provider_ref, status, created_by)
    values (gen_random_uuid(), app_firm(), $1, $2, $3, $4, 'mock', 'mock-cal-' || substr(md5(random()::text), 1, 12), 'scheduled', $5) returning id`, [matterId, lawyerId, when.toISOString(), timezone, a.id]);
  await audit(q, a, 'consultation.scheduled', 'consultation', c.id, matterId, { starts_at: when.toISOString(), mode: 'mock' });
  return c.id as string;
}

// ---------- engagement, signing, opening ----------
export async function reviseEngagement(q: Q, blobs: BlobStore, a: Actor, matterId: string, text: string, note: string) {
  await onMatter(q, a, matterId, ['responsible', 'assigned', 'team'], has(a, 'lawyer') ? 'lawyer' : 'paralegal');
  const m = await matterRow(q, matterId);
  if (m.stage !== 'engagement') throw new Conflict('Engagement documents change only in the engagement stage.');
  const r = await writeRevision(q, blobs, a, matterId, 'engagement_agreement', 'Engagement agreement', text, note || 'Revised');
  const reason = `Evidence changed: engagement agreement revision ${r.revision} replaced revision ${r.revision - 1}`;
  await q.query(`update signing_envelopes set status = 'voided', voided_reason = $3 where document_id = $1 and revision < $2 and status = 'sent'`, [r.documentId, r.revision, 'superseded by a new revision']);
  const invalidated = r.revision > 1 ? await invalidateFor(q, matterId, reason, ev => ev.some(e => e.document_id === r.documentId && e.revision < r.revision)) : 0;
  return { ...r, invalidated };
}

/** Signing provider (mock). Live mode refuses until a provider is selected and certified. */
export function signingMode(): 'mock' {
  if ((process.env.FIDO_SIGNING_MODE ?? 'mock') !== 'mock') throw new Conflict('Live e-signature provider is not configured (release gate).');
  return 'mock';
}
export async function sendForSignature(q: Q, a: Actor, matterId: string, signers: string[]) {
  await onMatter(q, a, matterId, ['responsible', 'assigned', 'team'], has(a, 'lawyer') ? 'lawyer' : 'paralegal');
  const m = await matterRow(q, matterId);
  if (m.stage !== 'engagement') throw new Conflict('Not in the engagement stage.');
  const [d] = await q.query(`select id, current_revision from documents where matter_id = $1 and kind = 'engagement_agreement'`, [matterId]);
  if (!d) throw new Conflict('Prepare the engagement agreement first.');
  const s = cleanList(signers);
  if (!s.length) throw new Invalid('Name at least one signer.');
  const mode = signingMode();
  const ref = 'mock-env-' + sha256(`${d.id}:${d.current_revision}:${Date.now()}:${Math.random()}`).slice(0, 16);
  const [e] = await q.query(`insert into signing_envelopes(id, firm_id, matter_id, document_id, revision, provider, mode, provider_ref, signers, status, sent_by)
    values (gen_random_uuid(), app_firm(), $1, $2, $3, 'signing', $4, $5, $6, 'sent', $7) returning id`, [matterId, d.id, d.current_revision, mode, ref, s, a.id]);
  await q.query(`insert into provider_calls(id, firm_id, provider, mode, operation, idempotency_key, request, response, outcome) values (gen_random_uuid(), app_firm(), 'signing', $1, 'send_envelope', $2, $3, $4, 'ok')`,
    [mode, ref, JSON.stringify({ document: d.id, revision: d.current_revision, signers: s }), JSON.stringify({ ref })]);
  await audit(q, a, 'envelope.sent', 'envelope', e.id, matterId, { revision: d.current_revision, signers: s, mode });
  return e.id as string;
}
/** Simulates the signing provider's completion callback. Mock mode only, labeled as simulated. */
export async function completeEnvelopeMock(q: Q, a: Actor, envelopeId: string) {
  const [e] = await q.query(`select * from signing_envelopes where id = $1 for update`, [envelopeId]);
  if (!e) throw new Forbidden('Envelope not available.');
  if (e.mode !== 'mock') throw new Conflict('Live envelopes complete only through the provider callback.');
  await onMatter(q, a, e.matter_id, ['responsible', 'assigned', 'team'], has(a, 'lawyer') ? 'lawyer' : 'paralegal');
  if (e.status !== 'sent') throw new Conflict('Envelope is not awaiting signature.');
  const [d] = await q.query(`select current_revision from documents where id = $1`, [e.document_id]);
  if (d.current_revision !== e.revision) throw new Stale('The agreement changed after this envelope was sent.');
  await q.query(`update signing_envelopes set status = 'completed', completed_at = now(), evidence = $2 where id = $1`,
    [envelopeId, JSON.stringify({ signers: e.signers, simulated: true, note: 'mock signing provider: not provider confirmation' })]);
  await audit(q, a, 'envelope.completed', 'envelope', envelopeId, e.matter_id, { revision: e.revision, mode: 'mock', simulated: true });
}

async function currentEvidence(q: Q, matterId: string): Promise<EvidenceRef[]> {
  const docs = await q.query(`select id, kind, current_revision from documents where matter_id = $1 and kind in ('engagement_agreement','signer_log') order by kind`, [matterId]);
  return docs.map(d => ({ document_id: d.id, revision: d.current_revision }));
}
async function openingPayload(q: Q, m: any) {
  const [t] = m.workflow_template_id ? await q.query(`select id,definition,definition_hash from workflow_templates where id=$1`, [m.workflow_template_id]) : [];
  // Preserve the exact hashes of historical opening requests.
  if (!t?.definition.practice) return { matter: m.number, fee: m.fee_type, scope: 'estate plan' };
  const [data] = await q.query(`select revision from matter_practice_data where matter_id=$1`, [m.id]);
  return { matter: m.number, fee: m.fee_type, scope: t.definition.practice.name, practice_template_id: t.id,
    practice_hash: t.definition_hash, practice_revision: Number(data?.revision ?? 0) };
}

export async function submitOpening(q: Q, a: Actor, matterId: string) {
  await onMatter(q, a, matterId, ['responsible'], 'lawyer');
  const m = await matterRow(q, matterId);
  if (m.stage !== 'engagement') throw new Conflict('Not in the engagement stage.');
  const [cleared] = await q.query(`select party_hash from conflict_checks where matter_id = $1 and status = 'cleared' order by decided_at desc limit 1`, [matterId]);
  if (!cleared || cleared.party_hash !== partyHash(m.parties, m.adverse_parties)) throw new Conflict('A conflict decision on the current party list is required.');
  const [pending] = await q.query(`select id from actions where matter_id = $1 and kind = 'open_matter' and status in ('proposed','approved')`, [matterId]);
  if (pending) throw new Conflict('An opening request is already pending.');
  const ev = await currentEvidence(q, matterId);
  const agreement = ev.length && (await q.query(`select id from documents where matter_id = $1 and kind = 'engagement_agreement'`, [matterId]))[0];
  if (!agreement) throw new Conflict('No engagement agreement.');
  const payload = await openingPayload(q, m);
  const [x] = await q.query(`insert into actions(id, firm_id, matter_id, kind, payload, action_hash, evidence, evidence_hash, trig, rule_version, submitted_by, rationale, status)
    values (gen_random_uuid(), app_firm(), $1, 'open_matter', $2, $3, $4, $5, 'engagement.submitted', $6, $7, $8, 'proposed') returning id`,
    [matterId, JSON.stringify(payload), actionHash('open_matter', matterId, payload), JSON.stringify(ev), evidenceHash(ev), RULES, a.id, 'Submitted for review against the current agreement revision.']);
  await closeNextTasks(q, a, matterId);
  const as = await assignments(q, matterId);
  const reviewer = eligibleReviewers({ kind: 'open_matter', submitted_by: a.id, proposed_by_agent: null, status: 'proposed' }, as, await roleMap(q))[0] ?? null;
  await setNext(q, matterId, 'Review the matter-opening request', reviewer, 1);
  await audit(q, a, 'action.proposed', 'action', x.id, matterId, { kind: 'open_matter', evidence: ev });
  return x.id as string;
}

/** Review: the reviewer decides on exactly the evidence they saw (expected evidence hash). */
export async function decideAction(q: Q, a: Actor, actionId: string, decision: 'approve' | 'reject' | 'return', expectedEvidenceHash: string, note: string) {
  const [candidate] = await q.query(`select matter_id from actions where id=$1`, [actionId]);
  if (!candidate) throw new Forbidden('Action not available.');
  await matterRow(q, candidate.matter_id);
  const [x] = await q.query(`select * from actions where id = $1 for update`, [actionId]);
  if (!x) throw new Forbidden('Action not available.');
  if (x.status !== 'proposed') throw new Conflict('This request is not awaiting review.');
  const eligible = eligibleReviewers(x as any, await assignments(q, x.matter_id), await roleMap(q));
  if (!eligible.includes(a.id)) throw new Forbidden('You are not an eligible reviewer for this request (independence is by person).');
  const now = await currentEvidence(q, x.matter_id);
  if (expectedEvidenceHash !== x.evidence_hash || (x.kind === 'open_matter' && evidenceHash(now) !== x.evidence_hash)) {
    await invalidateFor(q, x.matter_id, 'Evidence changed before review', ev => evidenceHash(ev) === x.evidence_hash);
    throw new Stale('The evidence changed since this request was submitted. It was invalidated; resubmit against the current revision.');
  }
  if (!['approve', 'reject', 'return'].includes(decision)) throw new Invalid('Unknown decision.');
  await q.query(`insert into approvals(id, firm_id, action_id, approver_id, decision, action_hash, evidence_hash, evidence, note) values (gen_random_uuid(), app_firm(), $1, $2, $3, $4, $5, $6, $7)`,
    [actionId, a.id, decision, x.action_hash, x.evidence_hash, JSON.stringify(x.evidence), note.trim().slice(0, 1000) || null]);
  await q.query(`update actions set status = $2, updated_at = now() where id = $1`, [actionId, decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'returned']);
  await closeNextTasks(q, a, x.matter_id);
  if (decision === 'approve') await setNext(q, x.matter_id, 'Open the matter', x.submitted_by, 1);
  else await setNext(q, x.matter_id, decision === 'return' ? 'Address review comments and resubmit' : 'Decide next step after rejection', x.submitted_by, 2);
  await audit(q, a, `approval.${decision}`, 'action', actionId, x.matter_id, { evidence: x.evidence });
}

/** Atomic opening. Every precondition is re-checked at effect time; the effect happens once. */
export async function executeOpening(q: Q, a: Actor, actionId: string) {
  const [candidate] = await q.query(`select matter_id from actions where id=$1 and kind='open_matter'`, [actionId]);
  if (!candidate) throw new Forbidden('Action not available.');
  const m = await matterRow(q, candidate.matter_id);
  const [x] = await q.query(`select * from actions where id = $1 and kind = 'open_matter' for update`, [actionId]);
  if (!x) throw new Forbidden('Action not available.');
  if (x.status === 'executed') return { executed: false, already: true };
  await onMatter(q, a, x.matter_id, ['responsible'], 'lawyer');
  if (x.status !== 'approved') throw new Conflict(`Opening needs an approved request (status: ${x.status}).`);
  const fail = async (why: string) => {
    await invalidateFor(q, m.id, why, ev => evidenceHash(ev) === x.evidence_hash);
    throw new Stale(why);
  };
  const [ap] = await q.query(`select * from approvals where action_id = $1 and decision = 'approve' and superseded_at is null order by created_at desc limit 1`, [actionId]);
  if (!ap || ap.action_hash !== x.action_hash || ap.action_hash !== actionHash('open_matter', m.id, await openingPayload(q, m))) return fail('Approval does not match the current action or practice revision.');
  const ev = await currentEvidence(q, m.id);
  if (ap.evidence_hash !== evidenceHash(ev)) return fail('Evidence changed after approval.');
  const asg = await assignments(q, m.id);
  if (!eligibleReviewers({ ...(x as any), status: 'proposed' }, asg, await roleMap(q)).includes(ap.approver_id)) return fail('The approver is no longer eligible (role or assignment changed).');
  const [cl] = await q.query(`select party_hash from conflict_checks where matter_id = $1 and status = 'cleared' order by decided_at desc limit 1`, [m.id]);
  if (!cl || cl.party_hash !== partyHash(m.parties, m.adverse_parties)) return fail('Parties changed after the conflict decision.');
  const [agr] = await q.query(`select id, current_revision from documents where matter_id = $1 and kind = 'engagement_agreement'`, [m.id]);
  const [env] = agr ? await q.query(`select mode from signing_envelopes where document_id = $1 and revision = $2 and status = 'completed' order by completed_at desc limit 1`, [agr.id, agr.current_revision]) : [];
  if (!env) throw new Conflict('The current agreement revision has no completed signature.');
  if (env.mode === 'mock' && m.environment !== 'demo') throw new Conflict('Mock signing evidence is not confirmation outside demo firms. A live signing provider is required.');
  if (m.hold) throw new Conflict(`Hold: ${m.hold}`);
  if (m.stage !== 'engagement') throw new Conflict('Not in the engagement stage.');
  await q.query(`select set_config('fido.cmd', 'open_matter', true)`);
  await q.query(`update matters set stage = 'active', opened_at = now() where id = $1`, [m.id]);
  await q.query(`select set_config('fido.cmd', '', true)`);
  await q.query(`update actions set status = 'executed', result = $2, updated_at = now() where id = $1`, [actionId, JSON.stringify({ opened_at: new Date().toISOString(), signature_mode: env.mode })]);
  await q.query(`update matter_assignments set ended_at = now(), ended_reason = 'Intake complete' where matter_id = $1 and kind = 'intake' and ended_at is null`, [m.id]);
  await closeNextTasks(q, a, m.id);
  await setNext(q, m.id, 'Begin work: confirm scope and timeline with the client', a.id, 5);
  await audit(q, a, 'matter.opened', 'matter', m.id, m.id, { action: actionId, evidence: x.evidence, signature_mode: env.mode });
  return { executed: true, already: false };
}

// ---------- tasks, deadlines ----------
export async function createTask(q: Q, a: Actor, matterId: string, title: string, assignee: string | null, dueOn: string | null, next: boolean) {
  const m = await matterRow(q, matterId);
  if (!has(a, 'lawyer') && !has(a, 'paralegal') && !has(a, 'manager')) throw new Forbidden('Not permitted.');
  if (title.trim().length < 3) throw new Invalid('Describe the task.');
  if (dueOn && (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn) || dueOn.startsWith('0000-')
    || !Number.isFinite(Date.parse(dueOn + 'T00:00:00Z')) || new Date(dueOn + 'T00:00:00Z').toISOString().slice(0, 10) !== dueOn)) throw new Invalid('Due date must be a valid YYYY-MM-DD date.');
  if (assignee) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assignee)) throw new Invalid('Assignee is not an active member.');
    const [ok] = await q.query(`select 1 from memberships where firm_id = app_firm() and person_id = $1 and status = 'active'`, [assignee]);
    if (!ok) throw new Invalid('Assignee is not an active member.');
    if (m.restricted && !(await q.query<{ ok: boolean }>(`select can_see_matter($1, $2) ok`, [m.id, assignee]))[0].ok) throw new Invalid('Assignee needs current access to this restricted matter.');
  }
  if (next) await q.query(`update tasks set is_next = false where matter_id = $1 and is_next and status = 'open'`, [m.id]);
  const [t] = await q.query(`insert into tasks(id, firm_id, matter_id, title, assignee_id, due_on, is_next) values (gen_random_uuid(), app_firm(), $1, $2, $3, $4, $5) returning id`,
    [m.id, title.trim().slice(0, 200), assignee, dueOn, next]);
  await audit(q, a, 'task.created', 'task', t.id, m.id, { title: title.trim().slice(0, 200) });
  return t.id as string;
}
/** Completing the next action always leaves a next action on an open matter (BR1). */
export async function completeTask(q: Q, a: Actor, taskId: string) {
  // Match createTask/setNext's matter-before-task order without granting delegated task
  // assignees access to legal matter contents. The bounded helper rechecks task access.
  const [visible] = await q.query(`select matter_id from tasks where id = $1`, [taskId]);
  if (!visible) throw new Conflict('Task is not open.');
  const [m] = await q.query(`select task_lock_matter($1) id`, [taskId]);
  if (!m?.id || m.id !== visible.matter_id) throw new Conflict('Task is not open.');
  const [t] = await q.query(`select *, due_on::text due_on from tasks where id = $1 and matter_id = $2 for update`, [taskId, m.id]);
  if (!t || t.status !== 'open') throw new Conflict('Task is not open.');
  const resp = await responsibleOf(q, t.matter_id);
  if (t.assignee_id !== a.id && resp !== a.id) throw new Forbidden('Only the assignee or the responsible lawyer completes this task.');
  try { await q.query(`update tasks set status = 'done', is_next = false, completed_by = $2, completed_at = now() where id = $1`, [taskId, a.id]); }
  catch (e) { const m = /tasks: (.*)/.exec((e as Error).message); if (m) throw new Conflict(m[1]); throw e; }
  if (t.recurrence && t.due_on) {
    const step = t.recurrence === 'weekly' ? `7 days` : t.recurrence === 'monthly' ? `1 month` : `3 months`;
    await q.query(`insert into tasks(id, firm_id, matter_id, title, assignee_id, due_on, recurrence, recurrence_of, created_by) values (gen_random_uuid(), app_firm(), $1, $2, $3, ($4::date + $5::interval)::date, $6, $7, $8)`,
      [t.matter_id, t.title, t.assignee_id, t.due_on, step, t.recurrence, t.recurrence_of ?? t.id, a.id]);
  }
  if (t.is_next) await q.query(`select task_advance_next($1)`, [taskId]);
  await audit(q, a, 'task.completed', 'task', taskId, t.matter_id, { title: t.title });
}
/** Critical deadline confirmation by a lawyer on the matter, against the cited source revision. */
export async function confirmDeadline(q: Q, a: Actor, deadlineId: string, decision: 'verified' | 'rejected', expectedRevision: number) {
  if (!['verified', 'rejected'].includes(decision)) throw new Invalid('Choose whether to verify or reject the candidate deadline.');
  const [visible] = await q.query(`select matter_id from deadlines where id = $1`, [deadlineId]);
  if (!visible) throw new Forbidden('Deadline not available.');
  // Confirmation and completion both lock the matter before its deadline/reminders.
  const m = await matterRow(q, visible.matter_id);
  const [d] = await q.query(`select * from deadlines where id = $1 and matter_id = $2 for update`, [deadlineId, m.id]);
  if (!d) throw new Forbidden('Deadline not available.');
  if (d.status !== 'candidate') throw new Conflict('Deadline is not a candidate.');
  if (!deadlineConfirmers(await assignments(q, d.matter_id), await roleMap(q)).includes(a.id)) throw new Forbidden('Only a lawyer on the matter confirms deadlines.');
  if (d.source_document_id) {
    const [doc] = await q.query(`select current_revision from documents where id = $1`, [d.source_document_id]);
    if (doc.current_revision !== d.source_revision || expectedRevision !== d.source_revision) {
      await q.query(`update deadlines set status = 'invalidated' where id = $1`, [deadlineId]);
      await audit(q, a, 'deadline.invalidated', 'deadline', deadlineId, d.matter_id, { reason: 'source document revised' });
      throw new Stale('The source document changed. The candidate was invalidated; re-derive it from the current revision.');
    }
  }
  await q.query(`update deadlines set status = $2, verified_by = $3, verified_at = now() where id = $1`, [deadlineId, decision, a.id]);
  if (decision === 'verified') await scheduleReminders(q, deadlineId);
  await audit(q, a, `deadline.${decision}`, 'deadline', deadlineId, d.matter_id, { title: d.title, due_on: d.due_on });
}

/** A lawyer records an already-performed verified deadline; this never verifies a candidate. */
export async function completeDeadline(q: Q, a: Actor, deadlineId: string, expectedRevision: number, note: string, expectedVersion?: string): Promise<void> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deadlineId)) throw new Forbidden('Deadline not available.');
  const [visible] = await q.query(`select matter_id from deadlines where id = $1`, [deadlineId]);
  if (!visible) throw new Forbidden('Deadline not available.');
  // Serialize with closure and document writers, while permitting a reminder already
  // being delivered to finish its notification's matter foreign-key check (KEY SHARE).
  const [m] = await q.query(`select m.*, f.environment from matters m join firms f on f.id = m.firm_id
    where m.id = $1 and can_see_matter(m.id) for no key update of m`, [visible.matter_id]);
  if (!m) throw new Forbidden('Matter not available.');
  const [d] = await q.query(`select *, due_on::text due_on, xmin::text row_version from deadlines where id = $1 and matter_id = $2 for update`, [deadlineId, m.id]);
  if (!d) throw new Forbidden('Deadline not available.');
  if (!deadlineConfirmers(await assignments(q, m.id), await roleMap(q)).includes(a.id))
    throw new Forbidden('Only an assigned lawyer on the matter completes deadlines.');
  if (expectedVersion !== undefined && expectedVersion !== d.row_version) throw new Conflict('The deadline changed. Refresh and review its current details.');
  if (['closed', 'retention', 'declined'].includes(m.stage)) throw new Conflict('Reopen the matter before completing a deadline.');
  if (d.status !== 'verified') throw new Conflict('Only a verified deadline can be completed.');
  if (!d.verified_by || !d.verified_at || !localDay(new Date(), d.timezone))
    throw new Conflict('Review the lawyer verification and time zone before recording completion.');
  const reason = note.trim();
  if (reason.length < 10 || reason.length > 1000) throw new Invalid('Record a completion note of 10–1000 characters.');
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new Invalid('Review the deadline source revision.');
  if (expectedRevision !== (d.source_revision ?? 0)) throw new Stale('The deadline source revision changed. Refresh and review it before recording completion.');
  if (d.source_document_id) {
    const [source] = await q.query(`select current_revision, purged_at from documents where id = $1 and matter_id = $2 for share`, [d.source_document_id, m.id]);
    if (!source || source.purged_at || source.current_revision !== d.source_revision) {
      await q.query(`update deadlines set status = 'invalidated' where id = $1`, [deadlineId]);
      await q.query(`update deadline_reminders set status = 'cancelled' where deadline_id = $1 and status = 'scheduled'`, [deadlineId]);
      await audit(q, a, 'deadline.invalidated', 'deadline', deadlineId, m.id, {
        reason: !source || source.purged_at ? 'source document unavailable' : 'source document revised',
        source_revision: d.source_revision, attempted_completion_note: reason,
      });
      // inCommand retains this invalidation and its audit before surfacing the refusal.
      throw new Stale('The cited source is unavailable or changed. The deadline was invalidated, not completed. Propose a fresh candidate from current evidence for lawyer verification.');
    }
  }
  await q.query(`update deadlines set status = 'done' where id = $1`, [deadlineId]);
  await q.query(`update deadline_reminders set status = 'cancelled' where deadline_id = $1 and status = 'scheduled'`, [deadlineId]);
  await audit(q, a, 'deadline.completed', 'deadline', deadlineId, m.id, {
    title: d.title, due_on: d.due_on, source_revision: d.source_revision, verified_by: d.verified_by, note: reason,
  });
}

// ---------- closing, reopening, retention ----------
export async function closeoutBlockers(q: Q, matterId: string): Promise<string[]> {
  const m = await matterRow(q, matterId);
  const out: string[] = [];
  const [{ n: tasks }] = await q.query(`select count(*)::int n from tasks where matter_id = $1 and status = 'open' and not is_next`, [matterId]);
  if (tasks) out.push(`${tasks} open task${tasks === 1 ? '' : 's'}`);
  const [{ n: dl }] = await q.query(`select count(*)::int n from deadlines where matter_id = $1 and status in ('candidate','verified')`, [matterId]);
  if (dl) out.push(`${dl} deadline${dl === 1 ? '' : 's'} not done or rejected`);
  const pays = await q.query(`select p.status from payments p join invoices i on i.id = p.invoice_id where i.matter_id = $1`, [matterId]);
  if (pays.some(p => p.status === 'reported')) out.push('a payment awaits finance verification');
  if (m.environment !== 'demo' && pays.some(p => p.status === 'simulated')) out.push('a payment is verified only in mock mode');
  const [inv] = await q.query(`select count(*)::int n from invoices where matter_id = $1 and status in ('draft','approved','sent','partially_paid')`, [matterId]);
  if (inv.n) out.push(`${inv.n} invoice${inv.n === 1 ? '' : 's'} unpaid`);
  const [dsp] = await q.query(`select count(*)::int n from invoices where matter_id = $1 and status = 'disputed'`, [matterId]);
  if (dsp.n) out.push('a payment dispute is open');
  const [ub] = await q.query(`select (select count(*) from time_entries where matter_id = $1 and status = 'unbilled' and billable) + (select count(*) from expenses where matter_id = $1 and status = 'unbilled') n`, [matterId]);
  if (Number(ub.n)) out.push(`${ub.n} unbilled time or expense entr${Number(ub.n) === 1 ? 'y' : 'ies'}`);
  const [rf] = await q.query(`select count(*)::int n from refund_requests r join payments p on p.id = r.payment_id join invoices i on i.id = p.invoice_id where i.matter_id = $1 and r.status in ('requested','approved','submitted')`, [matterId]);
  if (rf.n) out.push('a refund is in progress');
  const [snap] = await q.query(`select balance_cents, authority from trust_snapshots where matter_id = $1 order by as_of desc limit 1`, [matterId]);
  if (snap && Number(snap.balance_cents) !== 0) out.push(`external trust balance (${snap.authority}) is not zero`);
  const [led] = await q.query(`select coalesce(sum(-l.amount_cents), 0)::bigint bal from trust_journal_lines l join trust_ledger_accounts la on la.id = l.account_id where la.kind = 'client' and la.matter_id = $1`, [matterId]);
  if (Number(led?.bal ?? 0) !== 0) out.push('native trust ledger balance is not zero');
  const [cw] = await q.query(`select (select count(*) from portal_messages where matter_id = $1 and direction = 'from_client' and read_at is null)::int unread,
      (select count(*) from portal_uploads where matter_id = $1 and status = 'received')::int uploads,
      (select count(*) from portal_appointments where matter_id = $1 and status = 'requested')::int appointments`, [matterId]);
  const waiting = [cw.unread && `${cw.unread} unread client message${cw.unread === 1 ? '' : 's'}`, cw.uploads && `${cw.uploads} client file${cw.uploads === 1 ? '' : 's'} not reviewed`,
    cw.appointments && `${cw.appointments} appointment request${cw.appointments === 1 ? '' : 's'} not answered`].filter(Boolean);
  if (waiting.length) out.push('client portal: ' + waiting.join(', '));
  return out;
}
export async function beginClosing(q: Q, a: Actor, matterId: string) {
  await onMatter(q, a, matterId, ['responsible'], 'lawyer');
  const m = await matterRow(q, matterId);
  if (!['active', 'reopened'].includes(m.stage)) throw new Conflict('Only active matters move to closing.');
  if (m.stage === 'reopened') await q.query(`update matters set stage = 'active' where id = $1`, [matterId]);
  await q.query(`update matters set stage = 'closing' where id = $1`, [matterId]);
  await closeNextTasks(q, a, matterId);
  await setNext(q, matterId, 'Clear closeout blockers and close the matter', a.id, 7);
  await audit(q, a, 'matter.closing', 'matter', matterId, matterId);
}
export async function closeMatter(q: Q, a: Actor, matterId: string, note: string) {
  await onMatter(q, a, matterId, ['responsible'], 'lawyer');
  const m = await matterRow(q, matterId);
  if (m.stage !== 'closing') throw new Conflict('Move the matter to closing first.');
  const blockers = await closeoutBlockers(q, matterId);
  if (blockers.length) throw new Conflict('Cannot close: ' + blockers.join('; ') + '.');
  await closeNextTasks(q, a, matterId);
  await q.query(`select set_config('fido.cmd', 'close_matter', true)`);
  await q.query(`update matters set stage = 'closed', closed_at = now() where id = $1`, [matterId]);
  await q.query(`select set_config('fido.cmd', '', true)`);
  await audit(q, a, 'matter.closed', 'matter', matterId, matterId, { note: note.slice(0, 300) });
}
export async function reopenMatter(q: Q, a: Actor, matterId: string, reason: string) {
  await onMatter(q, a, matterId, ['responsible'], 'lawyer');
  const m = await matterRow(q, matterId);
  if (m.stage !== 'closed') throw new Conflict('Only closed matters reopen.');
  if (!reason.trim()) throw new Invalid('Give a reason to reopen.');
  await q.query(`update matters set stage = 'reopened', closed_at = null where id = $1`, [matterId]);
  await setNext(q, matterId, 'Reopened: ' + reason.trim().slice(0, 120), a.id, 3);
  await audit(q, a, 'matter.reopened', 'matter', matterId, matterId, { reason: reason.trim().slice(0, 300) });
}
export async function toRetention(q: Q, a: Actor, matterId: string) {
  await onMatter(q, a, matterId, ['responsible'], 'lawyer');
  const m = await matterRow(q, matterId);
  if (m.stage !== 'closed') throw new Conflict('Only closed matters move to retention.');
  await q.query(`update matters set stage = 'retention', retention_until = (coalesce(closed_at, now())::date + make_interval(years => $2))::date where id = $1`, [matterId, DEFAULT_RETENTION_YEARS]);
  await audit(q, a, 'matter.retention', 'matter', matterId, matterId);
}
