// Fido Early Access: public registration (validated, rate-limited, enumeration-safe), email
// verification, opt-out, and the platform administration queue. Public lead data lives in
// platform tables and never mixes with firm data.
import type { Db, Q } from '../db/client.ts';
import { hashToken, token } from '../core/secrets.ts';
import { deliver } from './email.ts';

export const PRIVACY_VERSION = 'draft-2026-12-10 (not yet published)';
export const SIZES = { solo: 'Solo practitioner', '2-5': '2–5 people', '6-20': '6–20 people', '21-50': '21–50 people', '51+': '51+ people' } as const;
export const ROLES = { owner: 'Owner / managing partner', partner: 'Partner', attorney: 'Attorney', operations: 'Operations / practice manager', it: 'IT / technology', other: 'Other' } as const;
export const PLATFORMS = { clio: 'Clio', mycase: 'MyCase', practicepanther: 'PracticePanther', smokeball: 'Smokeball', filevine: 'Filevine', leap: 'LEAP', cosmolex: 'CosmoLex', other: 'Other / spreadsheets', none: 'None yet' } as const;
export const INTERESTS = { early_access: 'Early access', demo: 'Personalized demonstration', migration: 'Migration assistance', ai: 'AI automation', trust: 'Trust accounting', design_partner: 'Design partner program' } as const;
export const AREAS = { estate: 'Estate planning', imm: 'Immigration', lit: 'Civil litigation', family: 'Family law', crim: 'Criminal defense', pi: 'Personal injury', corp: 'Corporate', re: 'Real estate' } as const;
export const STATUSES = ['registered', 'email_verified', 'qualified', 'demo_scheduled', 'demo_completed', 'migration_assessment',
  'pilot_approved', 'invited', 'onboarding', 'activated', 'declined', 'withdrawn', 'unsubscribed'] as const;
/** Transitions a platform administrator may make by hand; the rest have their own workflow. */
export const ADMIN_TRANSITIONS: Record<string, string[]> = {
  email_verified: ['qualified', 'declined'], qualified: ['demo_scheduled', 'migration_assessment', 'pilot_approved', 'declined'],
  demo_scheduled: ['demo_completed', 'declined'], demo_completed: ['migration_assessment', 'pilot_approved', 'declined'],
  migration_assessment: ['pilot_approved', 'declined'], registered: ['declined'], pilot_approved: ['declined'],
  invited: ['declined'], onboarding: ['declined'],
};

export type Registration = {
  email: string; fullName: string; firmName: string; firmSize: keyof typeof SIZES; role: keyof typeof ROLES;
  platform: keyof typeof PLATFORMS; interests: (keyof typeof INTERESTS)[]; jurisdiction: string | null; practiceArea: keyof typeof AREAS | null;
  contactConsent: true; marketingConsent: boolean;
};
export type Invalid = { field: string; message: string }[];

const EMAIL = /^[^\s@<>()"']{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
const has = <T extends object>(o: T, k: string): k is Extract<keyof T, string> => Object.prototype.hasOwnProperty.call(o, k);

/** Server-side validation (WL08). Never trusts the browser. */
export function validate(f: URLSearchParams): { ok: true; value: Registration } | { ok: false; errors: Invalid } {
  const e: Invalid = [];
  const s = (k: string, max: number) => (f.get(k) ?? '').trim().slice(0, max + 1);
  const email = s('email', 254).toLowerCase(), fullName = s('full_name', 120), firmName = s('firm_name', 160);
  if (!EMAIL.test(email) || email.length > 254) e.push({ field: 'email', message: 'Enter a valid business email address.' });
  if (fullName.length < 2 || fullName.length > 120) e.push({ field: 'full_name', message: 'Enter your full name.' });
  if (firmName.length < 2 || firmName.length > 160) e.push({ field: 'firm_name', message: 'Enter your law firm name.' });
  const size = s('firm_size', 10), role = s('role', 20), platform = s('platform', 20);
  if (!has(SIZES, size)) e.push({ field: 'firm_size', message: 'Choose a firm size.' });
  if (!has(ROLES, role)) e.push({ field: 'role', message: 'Choose your role.' });
  if (!has(PLATFORMS, platform)) e.push({ field: 'platform', message: 'Choose your current software.' });
  const interests = [...new Set(f.getAll('interests'))];
  if (interests.some(i => !has(INTERESTS, i)) || interests.length > 6) e.push({ field: 'interests', message: 'Choose from the listed interests.' });
  const jurisdiction = s('jurisdiction', 5).toUpperCase() || null;
  if (jurisdiction && !/^US-[A-Z]{2}$/.test(jurisdiction)) e.push({ field: 'jurisdiction', message: 'Use a state code like US-IL.' });
  const area = s('practice_area', 10) || null;
  if (area && !has(AREAS, area)) e.push({ field: 'practice_area', message: 'Choose a listed practice area.' });
  if (f.get('consent') !== 'yes') e.push({ field: 'consent', message: 'Please agree to be contacted about your request.' });
  if (e.length) return { ok: false, errors: e };
  return { ok: true, value: { email, fullName, firmName, firmSize: size as any, role: role as any, platform: platform as any,
    interests: interests as any, jurisdiction, practiceArea: area as any, contactConsent: true, marketingConsent: f.get('marketing') === 'yes' } };
}

/** Normalize for duplicate detection: lower-case, strip +tags. */
export const normalizeEmail = (e: string) => { const [u, d] = e.toLowerCase().split('@'); return `${u.split('+')[0]}@${d}`; };

/**
 * Register (WL01–WL12). Outcome is for logs and tests only; the HTTP layer shows one generic
 * message whatever happens, so the form cannot be used to learn who has registered.
 */
export async function register(db: Db, r: Registration, baseUrl: string): Promise<'created' | 'resend' | 'noop' | 'throttled'> {
  const norm = normalizeEmail(r.email);
  const [ok] = await db.tx({ firmId: null }, q => q.query<{ ok: boolean }>(`select rate_hit($1, 3600, 3) ok`, ['wl:email:' + hashToken(norm)]));
  if (!ok.ok) return 'throttled';
  const verify = token(), unsub = token();
  const [o] = await db.tx({ firmId: null }, q => q.query<{ o: string }>(
    `select waitlist_register($1,$2,$3,$4,$5,$6,$7,$8::text[],$9,$10,$11,$12,$13,$14) o`,
    [r.email, norm, r.fullName, r.firmName, r.firmSize, r.role, r.platform, r.interests, r.jurisdiction, r.practiceArea,
      r.marketingConsent, PRIVACY_VERSION, hashToken(verify), hashToken(unsub)]));
  if (o.o === 'created' || o.o === 'resend') {
    const unsubLine = o.o === 'created' ? `\nTo withdraw and stop all contact: ${baseUrl}/early-access/unsubscribe?token=${unsub}\n` : '';
    await deliver(db, {
      kind: 'waitlist_verify', to: r.email, idempotencyKey: 'wl-verify:' + hashToken(verify),
      subject: 'Confirm your Fido early-access request',
      text: `Hello ${r.fullName},\n\nConfirm your email to join the Fido early-access list:\n${baseUrl}/early-access/verify?token=${verify}\n\nThe link expires in 24 hours and works once.${unsubLine}\nIf you did not ask for this, ignore this message.`,
    });
  }
  return o.o as any;
}
export async function verify(db: Db, t: string): Promise<boolean> {
  if (!/^[\w-]{20,60}$/.test(t)) return false;
  const [r] = await db.tx({ firmId: null }, q => q.query<{ v: boolean }>(`select waitlist_verify($1) v`, [hashToken(t)]));
  return r.v;
}
export async function unsubscribe(db: Db, t: string): Promise<boolean> {
  if (!/^[\w-]{20,60}$/.test(t)) return false;
  const [r] = await db.tx({ firmId: null }, q => q.query<{ v: boolean }>(`select waitlist_unsubscribe($1) v`, [hashToken(t)]));
  return r.v;
}

// ---------- platform administration (RLS: is_platform_admin) ----------
export class PlatformForbidden extends Error { status = 403; }
export async function requirePlatformAdmin(q: Q) {
  const [r] = await q.query<{ a: boolean }>(`select is_platform_admin() a`);
  if (!r.a) throw new PlatformForbidden('Platform administration only.');
}
export async function queue(q: Q, status?: string) {
  await requirePlatformAdmin(q);
  return q.query(`select id, email, full_name, firm_name, firm_size, role, current_platform, interests, jurisdiction, practice_area, status,
      marketing_consent, contact_consent_at, created_at, verified_at, firm_id
    from waitlist_registrations where purged_at is null and ($1::text is null or status = $1) order by created_at desc limit 200`, [status ?? null]);
}
export async function lead(q: Q, id: string) {
  await requirePlatformAdmin(q);
  const [r] = await q.query(`select * from waitlist_registrations where id = $1 and purged_at is null`, [id]);
  if (!r) return null;
  const events = await q.query(`select from_status, to_status, note, at, (select display_name from persons p where p.id = actor_person) actor
    from waitlist_events where registration_id = $1 order by id`, [id]);
  const notes = await q.query(`select body, at from waitlist_notes where registration_id = $1 order by at`, [id]);
  const consents = await q.query(`select kind, granted, source, privacy_version, at from consent_events where registration_id = $1 order by id`, [id]);
  return { r, events, notes, consents };
}
export async function transition(q: Q, id: string, to: string, note: string) {
  await requirePlatformAdmin(q);
  const [r] = await q.query(`select status from waitlist_registrations where id = $1 for update`, [id]);
  if (!r) throw new PlatformForbidden('Unknown lead.');
  if (!(ADMIN_TRANSITIONS[r.status] ?? []).includes(to)) throw Object.assign(new Error(`Cannot move a lead from ${r.status} to ${to}.`), { status: 409 });
  await q.query(`select set_config('fido.transition_note', $1, true)`, [note.slice(0, 500)]);
  await q.query(`update waitlist_registrations set status = $2 where id = $1`, [id, to]);
}
export async function addNote(q: Q, author: string, id: string, body: string) {
  await requirePlatformAdmin(q);
  await q.query(`insert into waitlist_notes(id, registration_id, author, body) values (gen_random_uuid(), $1, $2, $3)`, [id, author, body.trim().slice(0, 2000)]);
}
export async function analytics(q: Q) {
  await requirePlatformAdmin(q);
  const live = `from waitlist_registrations where purged_at is null`;
  const count = (col: string) => q.query<{ k: string; n: number }>(`select ${col} k, count(*)::int n ${live} group by 1 order by 2 desc, 1`);
  const funnel = await q.query<{ k: string; n: number }>(`select to_status k, count(distinct registration_id)::int n from waitlist_events group by 1`);
  return { status: await count('status'), platform: await count('current_platform'), size: await count('firm_size'),
    interests: await q.query<{ k: string; n: number }>(`select unnest(interests) k, count(*)::int n ${live} group by 1 order by 2 desc`),
    reached: Object.fromEntries(funnel.map(f => [f.k, f.n])) as Record<string, number> };
}
/** WL17: pilot invitation → staging firm in onboarding + single-use owner invitation by email. */
export async function invitePilot(db: Db, adminSession: { personId: string }, id: string, firmName: string, ownerEmail: string, baseUrl: string) {
  const t = token();
  const email = ownerEmail.trim().toLowerCase();
  if (!EMAIL.test(email)) throw Object.assign(new Error('Enter a valid owner email.'), { status: 400 });
  if (firmName.trim().length < 2) throw Object.assign(new Error('Enter the firm name.'), { status: 400 });
  const [r] = await db.tx({ firmId: null, personId: adminSession.personId }, q =>
    q.query<{ f: string }>(`select platform_invite_pilot($1, $2, $3, $4) f`, [id, firmName.trim().slice(0, 160), email, hashToken(t)]));
  await deliver(db, { kind: 'staff_invitation', to: email, idempotencyKey: 'invite:' + hashToken(t),
    subject: 'Your Fido pilot workspace invitation',
    text: `You are invited to set up ${firmName.trim()} on Fido (pilot, staging environment).\nAccept within 7 days: ${baseUrl}/app/invite?token=${t}\nYou will sign in with your identity provider and set up multi-factor authentication.` });
  return r.f;
}
