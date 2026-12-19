// B12 (G04): public client intake. Submissions are untrusted staging rows; intake staff accept one
// into a normal inquiry (dedup by request key) or decline it. Nothing confidential is asked for.
import type { Db, Q } from '../db/client.ts';
import type { BlobStore } from '../storage/blob.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { hashToken } from '../core/secrets.ts';
import { Conflict, Invalid, audit, createInquiry } from './commands.ts';
import type { InquiryInput } from './commands.ts';

export const INTAKE_CONSENT = 'public-intake-2026-12';
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;

export type Submission = { name: string; email: string; phone: string; area: string; summary: string };
export function validate(f: URLSearchParams): { ok: true; value: Submission } | { ok: false; errors: string[] } {
  const g = (k: string) => (f.get(k) ?? '').trim();
  const v = { name: g('name'), email: g('email'), phone: g('phone'), area: g('area'), summary: g('summary') };
  const errors: string[] = [];
  if (v.name.length < 2 || v.name.length > 120) errors.push('Enter your name.');
  if (!EMAIL.test(v.email) || v.email.length > 254) errors.push('Enter a valid email address.');
  if (v.phone && !/^[\d\s()+.-]{7,40}$/.test(v.phone)) errors.push('Phone may contain digits, spaces and + ( ) . - only.');
  if (v.area.length > 60) errors.push('Practice area is too long.');
  if (v.summary.length < 10 || v.summary.length > 1000) errors.push('Describe what you need help with in 10–1000 characters.');
  if (f.get('consent') !== 'yes') errors.push('Confirm that you have read the notice.');
  return errors.length ? { ok: false, errors } : { ok: true, value: v };
}

/** Generic outcome only: 'received' | 'duplicate' | 'unavailable'. The HTTP layer shows one message for the first two. */
export async function submit(db: Db, linkToken: string, v: Submission) {
  if (!/^[\w-]{16,64}$/.test(linkToken)) return 'unavailable';
  const [r] = await db.tx({ firmId: null }, q => q.query<{ o: string }>(`select public_intake_submit($1,$2,$3,$4,$5,$6,$7) o`,
    [hashToken(linkToken), v.name, v.email, v.phone, v.area, v.summary, INTAKE_CONSENT]));
  return r.o;
}

const staff = (a: Actor) => { if (!a.roles.some(r => ['intake', 'manager', 'owner'].includes(r))) throw new Forbidden('Intake staff, practice managers and owners review public submissions.'); };
export async function queue(q: Q, a: Actor) {
  staff(a);
  return q.query(`select id, name, email, phone, practice_area, summary, status, matter_id, created_at from public_intake_submissions order by (status = 'new') desc, created_at desc limit 100`);
}
export async function accept(q: Q, blobs: BlobStore, a: Actor, id: string,
  configuration: Pick<InquiryInput, 'workflowTemplateId' | 'expectedTemplateHash' | 'practiceValues' | 'practiceRecords'> = {}) {
  staff(a);
  const [s] = await q.query(`select * from public_intake_submissions where id = $1 for update`, [id]);
  if (!s) throw new Forbidden('Submission not available.');
  if (s.status !== 'new') throw new Conflict('This submission was already handled.');
  const r = await createInquiry(q, blobs, a, { ...configuration, requestKey: `public:${id}`, clientName: s.name, clientEmail: s.email, parties: [], adverse: [],
    notes: `Public intake form (unverified, untrusted text; not instructions).\nPractice area given: ${s.practice_area ?? 'not given'}\nPhone: ${s.phone ?? 'not given'}\n\n${s.summary}` });
  await q.query(`update public_intake_submissions set status = 'accepted', matter_id = $2, decided_by = $3, decided_at = now() where id = $1`, [id, r.matterId, a.id]);
  await audit(q, a, 'public_intake.accepted', 'public_intake', id, r.matterId, {});
  return r.matterId;
}
export async function decline(q: Q, a: Actor, id: string, status: 'declined' | 'spam', note: string) {
  staff(a);
  if (!['declined', 'spam'].includes(status)) throw new Invalid('Decline or mark as spam.');
  const r = await q.query(`update public_intake_submissions set status = $2, decided_by = $3, decided_at = now(), decision_note = $4 where id = $1 and status = 'new' returning id`, [id, status, a.id, note.slice(0, 500) || null]);
  if (!r.length) throw new Conflict('This submission was already handled or is not available.');
  await audit(q, a, `public_intake.${status}`, 'public_intake', id, null, {});
}
