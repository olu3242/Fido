// Fido Early Access: public registration (validated, rate-limited, enumeration-safe), email
// verification, opt-out, and the platform administration queue. Public lead data lives in
// platform tables and never mixes with firm data.
import { isJurisdiction } from '../domain/reference_data.ts';
import { randomUUID } from 'node:crypto';
import type { Db, Q } from '../db/client.ts';
import { hashToken, token } from '../core/secrets.ts';
import { deliver, emailProvider } from './email.ts';
import { emailBrand } from './email_config.ts';
import { demoVerificationEmail, demoReviewEmail, earlyAccessVerificationEmail, proposedDemoEmail } from './email_templates.ts';

export const PRIVACY_VERSION = 'draft-2026-12-10 (not yet published)';
export const SIZES = { solo: 'Solo practitioner', '2-5': '2–5 people', '6-20': '6–20 people', '21-50': '21–50 people', '51+': '51+ people' } as const;
export const ROLES = { owner: 'Owner / managing partner', partner: 'Partner', attorney: 'Attorney', operations: 'Operations / practice manager', it: 'IT / technology', other: 'Other' } as const;
export const PLATFORMS = { clio: 'Clio', mycase: 'MyCase', practicepanther: 'PracticePanther', smokeball: 'Smokeball', filevine: 'Filevine', leap: 'LEAP', cosmolex: 'CosmoLex', other: 'Other / spreadsheets', none: 'None yet', unknown: 'Not provided' } as const;
export const DEMO_BOTTLENECKS = { intake: 'Intake and follow-up', coordination: 'Matter coordination', time_billing: 'Timekeeping and billing', governance: 'AI governance and approvals' } as const;
export const DEMO_PERSONAS = { owner: 'Managing Partner', lawyer: 'Associate', paralegal: 'Paralegal', finance: 'Finance & Admin' } as const;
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
  const jurisdiction = (f.get('jurisdiction') ?? '').trim().toUpperCase() || null;
  if (jurisdiction && !isJurisdiction(jurisdiction)) e.push({ field: 'jurisdiction', message: 'Choose a listed U.S. jurisdiction.' });
  const area = s('practice_area', 10) || null;
  if (area && !has(AREAS, area)) e.push({ field: 'practice_area', message: 'Choose a listed practice area.' });
  if (f.get('consent') !== 'yes') e.push({ field: 'consent', message: 'Please agree to be contacted about your request.' });
  if (e.length) return { ok: false, errors: e };
  return { ok: true, value: { email, fullName, firmName, firmSize: size as any, role: role as any, platform: platform as any,
    interests: interests as any, jurisdiction, practiceArea: area as any, contactConsent: true, marketingConsent: f.get('marketing') === 'yes' } };
}

/** Normalize for duplicate detection: lower-case, strip +tags. */
export const normalizeEmail = (e: string) => { const [u, d] = e.toLowerCase().split('@'); return `${u.split('+')[0]}@${d}`; };

/** A resend needs its own usable opt-out link even when the original verification
 * is superseded before delivery. Existing opt-out tokens remain valid. */
async function preserveResendUnsubscribe(db: Db, registrationId: string, secret: string): Promise<boolean> {
  const [saved] = await db.admin.query(`with eligible as materialized (
      select id from waitlist_registrations where id=$1 and status='registered'
        and purged_at is null and contact_consent_at is not null for update
    ) insert into waitlist_tokens(id,registration_id,purpose,token_hash,expires_at)
      select gen_random_uuid(),id,'unsubscribe',$2,now()+interval '3 years' from eligible returning id`,
    [registrationId, hashToken(secret)]);
  return !!saved;
}

export type DemoRequest = { email: string; name: string; size: keyof typeof SIZES; role: keyof typeof DEMO_PERSONAS; bottleneck: keyof typeof DEMO_BOTTLENECKS };
/** Only categorical business context is collected; no client/matter narrative or marketing opt-in. */
export function validateDemo(f: URLSearchParams): { ok: true; value: DemoRequest } | { ok: false; errors: Invalid } {
  const errors: Invalid = [], s = (k: string, max: number) => (f.get(k) ?? '').trim().slice(0, max + 1);
  const email = s('email', 254).toLowerCase(), name = s('name', 120), size = s('size', 10), role = s('role', 20), bottleneck = s('bottleneck', 30);
  if (!EMAIL.test(email) || email.length > 254) errors.push({ field: 'email', message: 'Enter a valid work email address.' });
  if (name.length > 120) errors.push({ field: 'name', message: 'Use at most 120 characters for your contact name.' });
  if (!has(SIZES, size)) errors.push({ field: 'size', message: 'Choose a firm size.' });
  if (!has(DEMO_PERSONAS, role)) errors.push({ field: 'role', message: 'Choose one of the four demonstration perspectives.' });
  if (!has(DEMO_BOTTLENECKS, bottleneck)) errors.push({ field: 'bottleneck', message: 'Choose your primary operational bottleneck.' });
  if (f.get('privacy') !== 'yes') errors.push({ field: 'privacy', message: 'Consent to the use of your details and contact about this request is required.' });
  return errors.length ? { ok: false, errors } : { ok: true, value: { email, name, size: size as any, role: role as any, bottleneck: bottleneck as any } };
}

/** Persist through the existing verification/qualification lifecycle. The HTTP outcome stays generic.
 * Notifications use only configured providers; the durable staff review queue does not depend on mail. */
export async function requestDemo(db: Db, r: DemoRequest, baseUrl: string) {
  const norm = normalizeEmail(r.email);
  const [limit] = await db.tx({ firmId: null }, q => q.query<{ ok: boolean }>(`select rate_hit($1, 3600, 3) ok`, ['wl:email:' + hashToken(norm)]));
  if (!limit.ok) return 'throttled';
  const verify = token(), unsub = token();
  const [row] = await db.tx({ firmId: null }, q => q.query<{ o: { outcome: string; registration?: string } }>(
    `select waitlist_request_demo($1,$2,$3,$4,$5,$6,$7,$8,$9) o`,
    [r.email, norm, r.name, r.size, r.role, r.bottleneck, PRIVACY_VERSION, hashToken(verify), hashToken(unsub)]));
  const result = row.o;
  // Read only this request's persisted profile for mail metadata. A later request
  // cannot replace the original contact details or the staff notification body.
  const [lead] = result.outcome === 'created' || result.outcome === 'resend' || result.registration ?
    await db.admin.query<{ id: string; email: string; full_name: string; firm_size: keyof typeof SIZES; demo_persona: keyof typeof DEMO_PERSONAS; demo_bottleneck: keyof typeof DEMO_BOTTLENECKS; status: string }>(
      `select id, email, full_name, firm_size, demo_persona, demo_bottleneck, status
        from waitlist_registrations where email_norm = $1 and purged_at is null`, [norm]) : [];
  const brand = emailBrand(baseUrl);
  if (result.outcome === 'created' || result.outcome === 'resend') {
    const unsubscribeReady = lead && (result.outcome === 'created' || await preserveResendUnsubscribe(db, lead.id, unsub));
    if (lead && unsubscribeReady) await deliver(db, { kind: 'waitlist_verify', to: r.email, idempotencyKey: 'wl-verify:' + hashToken(verify), leadId: lead.id,
      ...demoVerificationEmail(brand, { name: lead.full_name,
        verifyUrl: brand.publicOrigin ? `${brand.publicOrigin}/early-access/verify?token=${verify}` : undefined,
        unsubscribeUrl: brand.publicOrigin ? `${brand.publicOrigin}/early-access/unsubscribe?token=${unsub}` : undefined }),
      replyTo: brand.replyTo });
  }
  const recipient = process.env.FIDO_DEMO_REVIEW_EMAIL?.trim().toLowerCase();
  if (result.registration && lead && recipient && EMAIL.test(recipient) && recipient.length <= 254) {
    await deliver(db, { kind: 'demo_review', to: recipient, idempotencyKey: 'demo-review:' + result.registration, leadId: lead.id,
      ...demoReviewEmail(brand, { contactName: lead.full_name, contactEmail: lead.email, firmSize: SIZES[lead.firm_size],
        persona: DEMO_PERSONAS[lead.demo_persona], bottleneck: DEMO_BOTTLENECKS[lead.demo_bottleneck], status: lead.status,
        reviewUrl: brand.adminOrigin ? `${brand.adminOrigin}/app/platform/waitlist/${lead.id}` : undefined,
        nextAction: lead.status === 'registered' ? 'Wait for email verification, then review and qualify the request in Platform Admin.' : 'Review and qualify the request in Platform Admin before proposing a demonstration time.' }),
      replyTo: brand.replyTo });
  }
  return result.outcome;
}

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
    const [lead] = await db.admin.query<{ id: string; full_name: string }>(`select id, full_name from waitlist_registrations where email_norm = $1 and purged_at is null`, [norm]);
    const brand = emailBrand(baseUrl);
    const unsubscribeReady = lead && (o.o === 'created' || await preserveResendUnsubscribe(db, lead.id, unsub));
    if (lead && unsubscribeReady) await deliver(db, { kind: 'waitlist_verify', to: r.email, idempotencyKey: 'wl-verify:' + hashToken(verify), leadId: lead.id,
      ...earlyAccessVerificationEmail(brand, { name: lead.full_name,
        verifyUrl: brand.publicOrigin ? `${brand.publicOrigin}/early-access/verify?token=${verify}` : undefined,
        unsubscribeUrl: brand.publicOrigin ? `${brand.publicOrigin}/early-access/unsubscribe?token=${unsub}` : undefined }),
      replyTo: brand.replyTo });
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
      marketing_consent, contact_consent_at, created_at, verified_at, firm_id, demo_persona, demo_bottleneck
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
/**
 * Mock email only, outside production: the simulated messages the platform sent about one lead
 * (verification and demo emails to the lead, and the pilot owner invitation the platform issued
 * for the lead's staging firm). Firm-originated mail (staff, client, portal) is never included,
 * so a platform administrator sees no tenant correspondence. Returns [] in live mode.
 */
export async function simulatedMessages(db: Db, lead: { email: string; firm_id: string | null }) {
  if (emailProvider().mode !== 'mock' || process.env.FIDO_ENV === 'production') return [];
  const rows = await db.admin.query<{ kind: string; to: string; subject: string; text: string; at: string }>(
    `select pm.kind, s.data->>'to' "to", s.data->>'subject' subject, s.data->>'text' text, pm.created_at at
       from platform_messages pm join mock_provider_state s on s.provider = 'email' and s.idempotency_key = pm.idempotency_key
      where pm.mode = 'mock' and (
        (pm.kind in ('waitlist_verify','demo_scheduled') and lower(pm.recipient) = lower($1))
        or (pm.kind = 'staff_invitation' and pm.idempotency_key in (
          select 'invite:' || i.token_hash from invitations i join platform_staff ps on ps.person_id = i.invited_by
           where i.firm_id = $2 and 'owner' = any(i.roles))))
      order by pm.created_at desc limit 20`, [lead.email, lead.firm_id]);
  return rows;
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

// ---------- B17: demo scheduling, migration interest, qualification, conversion ----------
export const MATTERS_EST = { lt100: 'Under 100', '100-1k': '100–1,000', '1k-10k': '1,000–10,000', '10k+': 'Over 10,000', unknown: 'Unknown' } as const;
export const DOCS_EST = { lt10gb: 'Under 10 GB', '10-100gb': '10–100 GB', '100gb+': 'Over 100 GB', unknown: 'Unknown' } as const;
export const DATA_KINDS = { contacts: 'Contacts', matters: 'Matters', documents: 'Documents', time_billing: 'Time and billing', trust_history: 'Trust history', calendar: 'Calendar' } as const;
export const EXPORT = { yes: 'Yes', no: 'No', unknown: 'Unknown' } as const;
export const WINDOWS = { lt1m: 'Within a month', '1-3m': '1–3 months', '3-6m': '3–6 months', later: 'Later', unknown: 'Unknown' } as const;
const bad = (m: string) => Object.assign(new Error(m), { status: 400 });

/** A hand-entered time and a sent email are proposals, never calendar-provider evidence. */
export function demoConfirmationReadiness() {
  return { available: false as const, blocker: 'No independently verified calendar provider is configured. A proposed time is not a confirmed booking.' };
}

/** Records one proposed time per lead and emails it when consent stands. No calendar booking is confirmed. */
export async function scheduleDemo(db: Db, admin: { personId: string }, id: string, input: { when: string; durationMin: number; channel: string }) {
  const when = new Date(input.when);
  if (Number.isNaN(when.getTime())) throw bad('Enter a date and time.');
  if (when.getTime() < Date.now() + 15 * 60_000) throw bad('Propose a time at least 15 minutes ahead.');
  if (when.getTime() > Date.now() + 90 * 86_400_000) throw bad('Propose a time within 90 days.');
  if (!Number.isInteger(input.durationMin) || input.durationMin < 15 || input.durationMin > 120) throw bad('Duration is 15–120 minutes.');
  if (!['video', 'phone'].includes(input.channel)) throw bad('Choose video or phone.');
  const lead = await db.tx({ firmId: null, personId: admin.personId }, async q => {
    await requirePlatformAdmin(q);
    const [r] = await q.query<{ id: string; email: string; status: string; contact_consent_at: string | null }>(`select id, email, status, contact_consent_at from waitlist_registrations where id = $1 and purged_at is null for update`, [id]);
    if (!r) throw new PlatformForbidden('Unknown lead.');
    if (!['qualified', 'demo_scheduled'].includes(r.status)) throw Object.assign(new Error(`A demonstration time is proposed for qualified leads; this lead is ${r.status}.`), { status: 409 });
    await q.query(`update waitlist_demos set status = 'cancelled', outcome_note = 'Proposed time updated', updated_at = now() where registration_id = $1 and status = 'scheduled'`, [id]);
    const demoId = randomUUID();
    await q.query(`insert into waitlist_demos(id, registration_id, scheduled_for, duration_min, channel, scheduled_by) values ($1,$2,$3,$4,$5,$6)`,
      [demoId, id, when.toISOString(), input.durationMin, input.channel, admin.personId]);
    if (r.status === 'qualified') await transition(q, id, 'demo_scheduled', `Proposed demonstration time ${when.toISOString().slice(0, 16)}Z`);
    return { ...r, demoId };
  });
  const confirmation = { bookingConfirmed: false as const, confirmationBlocker: demoConfirmationReadiness().blocker };
  if (!lead.contact_consent_at) return { demoId: lead.demoId, emailed: false, ...confirmation };
  const brand = emailBrand(process.env.FIDO_PUBLIC_URL ?? '');
  const sent = await deliver(db, { kind: 'demo_scheduled', to: lead.email, idempotencyKey: 'demo:' + lead.demoId, leadId: lead.id,
    ...proposedDemoEmail(brand, { startsAt: when, timeZone: 'UTC', durationMin: input.durationMin, channel: input.channel,
      coordinationDetails: brand.replyTo ? 'Reply to coordinate the proposed time and joining details with the team.' : 'The Fido team will coordinate the proposed time and joining details separately.' }),
    replyTo: brand.replyTo });
  return { demoId: lead.demoId, emailed: sent === 'sent', ...confirmation };
}
export async function recordDemoOutcome(q: Q, id: string, outcome: 'completed' | 'no_show' | 'cancelled', note: string) {
  await requirePlatformAdmin(q);
  if (!['completed', 'no_show', 'cancelled'].includes(outcome)) throw bad('Unknown outcome.');
  const [d] = await q.query(`update waitlist_demos set status = $2, outcome_note = nullif($3, ''), updated_at = now() where registration_id = $1 and status = 'scheduled' returning id`, [id, outcome, note.trim().slice(0, 500)]);
  if (!d) throw Object.assign(new Error('No scheduled demonstration for this lead.'), { status: 409 });
  if (outcome === 'completed') await transition(q, id, 'demo_completed', 'Demonstration completed');
}
/** Migration interest: categorical estimates only (no free text), so no client data enters the pipeline. */
export async function recordMigrationInterest(q: Q, author: string, id: string, f: URLSearchParams) {
  await requirePlatformAdmin(q);
  const v = { source: f.get('source_platform') ?? '', matters: f.get('matters_estimate') ?? '', docs: f.get('documents_estimate') ?? '',
    kinds: [...new Set(f.getAll('data_kinds'))], exp: f.get('export_available') ?? '', win: f.get('target_window') ?? '' };
  if (!has(PLATFORMS, v.source) || !has(MATTERS_EST, v.matters) || !has(DOCS_EST, v.docs) || !has(EXPORT, v.exp) || !has(WINDOWS, v.win) || v.kinds.some(k => !has(DATA_KINDS, k)))
    throw bad('Choose from the listed options.');
  const [r] = await q.query(`select status from waitlist_registrations where id = $1 and purged_at is null`, [id]);
  if (!r) throw new PlatformForbidden('Unknown lead.');
  await q.query(`insert into waitlist_migration_interest(registration_id, source_platform, matters_estimate, documents_estimate, data_kinds, export_available, target_window, recorded_by)
      values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (registration_id) do update set source_platform = excluded.source_platform, matters_estimate = excluded.matters_estimate,
      documents_estimate = excluded.documents_estimate, data_kinds = excluded.data_kinds, export_available = excluded.export_available, target_window = excluded.target_window,
      recorded_by = excluded.recorded_by, recorded_at = now()`, [id, v.source, v.matters, v.docs, v.kinds, v.exp, v.win, author]);
  if (['qualified', 'demo_completed'].includes(r.status)) await transition(q, id, 'migration_assessment', 'Migration interest recorded');
}

/**
 * Explainable pilot-fit score. Advisory only: it never changes a lead's status; a platform
 * administrator decides. Criteria follow the proposed pilot (estate planning, Texas, small firms).
 */
export function qualify(r: { status: string; verified_at: string | null; practice_area: string | null; jurisdiction: string | null; firm_size: string; role: string; interests: string[]; contact_consent_at: string | null }) {
  const reasons: { points: number; why: string }[] = [];
  const add = (points: number, why: string) => reasons.push({ points, why });
  if (!r.contact_consent_at) return { score: 0, suggestion: 'do not contact' as const, reasons: [{ points: 0, why: 'Contact consent withdrawn' }] };
  r.verified_at ? add(20, 'Email verified') : add(0, 'Email not verified yet');
  r.practice_area === 'estate' ? add(25, 'Estate planning matches the pilot workflow') : add(0, r.practice_area ? 'Practice area is outside the pilot workflow' : 'No practice area given');
  r.jurisdiction === 'US-TX' ? add(20, 'Texas is the proposed pilot jurisdiction') : add(0, r.jurisdiction ? 'Outside the proposed pilot jurisdiction' : 'No jurisdiction given');
  ['solo', '2-5', '6-20'].includes(r.firm_size) ? add(15, 'Firm size fits the pilot') : add(0, 'Larger than the pilot scope');
  ['owner', 'partner', 'operations'].includes(r.role) ? add(10, 'Decision maker or operations lead') : add(0, 'May need a decision maker involved');
  if (r.interests.includes('design_partner') || r.interests.includes('early_access')) add(10, 'Asked for early access or design partnership');
  if (r.interests.includes('migration')) add(0, 'Needs a migration assessment (authorized export required)');
  if (r.interests.includes('trust')) add(0, 'Trust interest: native trust funds stay disabled; external ledger only');
  const score = reasons.reduce((s, x) => s + x.points, 0);
  return { score, suggestion: score >= 70 ? 'pilot fit' as const : score >= 40 ? 'review' as const : 'not a pilot fit now' as const, reasons };
}
export async function opsDetail(q: Q, id: string) {
  await requirePlatformAdmin(q);
  const demos = await q.query(`select id, scheduled_for, duration_min, channel, status, outcome_note from waitlist_demos where registration_id = $1 order by created_at desc`, [id]);
  const [migration] = await q.query(`select * from waitlist_migration_interest where registration_id = $1`, [id]);
  return { demos, migration: migration ?? null };
}
/** Stage conversion from the append-only event history, and demonstration attendance. */
export async function conversion(q: Q) {
  await requirePlatformAdmin(q);
  const [base] = await q.query<{ n: number }>(`select count(*)::int n from waitlist_registrations`);
  const reached = await q.query<{ k: string; n: number }>(`select to_status k, count(distinct registration_id)::int n from waitlist_events group by 1`);
  const m = Object.fromEntries(reached.map(r => [r.k, r.n]));
  const stages = ['email_verified', 'qualified', 'demo_scheduled', 'demo_completed', 'pilot_approved', 'invited', 'activated'];
  const [d] = await q.query<{ done: number; missed: number }>(`select count(*) filter (where status = 'completed')::int done, count(*) filter (where status = 'no_show')::int missed from waitlist_demos`);
  return { registered: base.n, stages: stages.map(s => ({ stage: s, reached: m[s] ?? 0, pct: base.n ? Math.round(100 * (m[s] ?? 0) / base.n) : 0 })),
    demoAttendance: d.done + d.missed ? Math.round(100 * d.done / (d.done + d.missed)) : null };
}
