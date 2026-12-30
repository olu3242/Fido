// B01 firm administration: onboarding, offices, practice areas, policies, staff invitations,
// role grants, deactivation, matter staffing and restricted-matter grants. Every command runs
// inside the caller's RLS transaction; role checks here only ever narrow what RLS allows.
// Hierarchy (owner, office, practice group) never confers matter access: the wall stays in SQL.
import { isJurisdiction, validTimezone } from '../domain/reference_data.ts';
export { validTimezone } from '../domain/reference_data.ts';
import type { Db, Q } from '../db/client.ts';
import { Forbidden, loadActor, type Actor } from '../workspaces/read.ts';
import { hashToken, token } from '../core/secrets.ts';
import { deliver } from '../platform/email.ts';
import type { Role } from '../domain/policy.ts';
import { templates } from '../../fixtures/workspaces.ts';
import * as Practice from '../practice/data.ts';
import { STARTERS, PRACTICE_AREA_KEYS, installStarterDrafts, type PracticeAreaKey } from '../practice/starters.ts';

export class Invalid extends Error { status = 400; }
export class Conflict extends Error { status = 409; }
const ALL_ROLES: Role[] = ['owner', 'manager', 'lawyer', 'intake', 'paralegal', 'finance'];
/** Managers staff the practice; owners also govern money and ownership. */
const MANAGER_MAY_INVITE: Role[] = ['lawyer', 'intake', 'paralegal'];
export const AREA_KEYS = Object.keys(PRACTICE_AREA_KEYS) as PracticeAreaKey[];
export const REVIEW_ACTIONS = ['conflict_clearance', 'engagement_approval', 'open_matter', 'deadline_confirmation', 'trust_disbursement'] as const;

const isOwner = (a: Actor) => a.roles.includes('owner');
const isStaffer = (a: Actor) => isOwner(a) || a.roles.includes('manager');
export function requireOwner(a: Actor) { if (!isOwner(a)) throw new Forbidden('Only a firm owner can do this.'); }
export function requireStaffer(a: Actor) { if (!isStaffer(a)) throw new Forbidden('Only an owner or practice manager can do this.'); }

export async function audit(q: Q, a: { id: string }, action: string, subjectType: string, subjectId: string, data: object = {}, matterId: string | null = null) {
  await q.query(`insert into audit_events(firm_id, actor_person, action, subject_type, subject_id, matter_id, data) values (app_firm(), $1, $2, $3, $4, $5, $6)`,
    [a.id, action, subjectType, subjectId, matterId, JSON.stringify(data)]);
}

export async function overview(q: Q, a: Actor) {
  requireStaffer(a);
  const [firm] = await q.query(`select id, name, environment, status, jurisdiction, timezone, onboarded_at from firms where id = app_firm()`);
  const members = await q.query(`select p.id, p.display_name, p.email, m.status, o.name office,
      array(select r.role from role_grants r where r.person_id = p.id and r.firm_id = m.firm_id and r.revoked_at is null order by r.role) roles
    from memberships m join persons p on p.id = m.person_id left join offices o on o.id = m.office_id order by m.status, p.display_name`);
  const invitations = await q.query(`select id, email, roles, expires_at, accepted_at, revoked_at, created_at from invitations order by created_at desc limit 50`);
  const offices = await q.query(`select id, name, jurisdiction, timezone, is_primary from offices where closed_at is null order by is_primary desc, name`);
  const areas = await q.query(`select key, enabled from firm_practice_areas`);
  const templateStates = await q.query(`select c.area_key, bool_or(w.status='published') as published, bool_or(w.status='draft') as draft, bool_or(w.status='retired') as retired
    from practice_catalog c join workflow_templates w on w.firm_id=c.firm_id and w.practice_area=c.key
    where c.status='active' and w.definition ? 'practice' group by c.area_key`);
  const practiceTemplates = Object.fromEntries(templateStates.map(r => [r.area_key, r.published ? 'published' : r.draft ? 'draft' : r.retired ? 'retired' : 'available']));
  const [policy] = await q.query(`select version, value, set_at from firm_policies where key = 'approvals' order by version desc limit 1`);
  const [access] = await q.query(`select version, value from firm_policies where key = 'access' order by version desc limit 1`);
  const [intake] = await q.query(`select version, value - 'token_hash' as value from firm_policies where key = 'intake' order by version desc limit 1`);
  return { firm, members, invitations, offices, areas: Object.fromEntries(areas.map(r => [r.key, r.enabled])) as Record<string, boolean>, practiceTemplates, policy, access, intake, history: await policyHistory(q, a) };
}

export async function updateFirm(q: Q, a: Actor, v: { name: string; timezone: string; jurisdiction: string }) {
  requireOwner(a);
  const name = v.name.trim();
  if (name.length < 2 || name.length > 160) throw new Invalid('Firm name must be 2–160 characters.');
  if (!isJurisdiction(v.jurisdiction)) throw new Invalid('Choose a listed U.S. practice jurisdiction.');
  if (!validTimezone(v.timezone)) throw new Invalid('Unknown timezone.');
  await q.query(`update firms set name = $1, timezone = $2, jurisdiction = $3 where id = app_firm()`, [name, v.timezone, v.jurisdiction]);
  await audit(q, a, 'firm.updated', 'firm', a.firmId, { name, timezone: v.timezone, jurisdiction: v.jurisdiction });
}

export async function addOffice(q: Q, a: Actor, v: { name: string; jurisdiction: string; timezone: string }) {
  requireOwner(a);
  if (!isJurisdiction(v.jurisdiction) || !validTimezone(v.timezone) || v.name.trim().length < 2) throw new Invalid('Office needs a name, a listed U.S. jurisdiction and a valid timezone.');
  const [{ n }] = await q.query<{ n: number }>(`select count(*)::int n from offices where closed_at is null`);
  const [o] = await q.query(`insert into offices(id, firm_id, name, jurisdiction, timezone, is_primary) values (gen_random_uuid(), app_firm(), $1, $2, $3, $4) returning id`,
    [v.name.trim().slice(0, 120), v.jurisdiction, v.timezone, n === 0]);
  await audit(q, a, 'office.added', 'office', o.id, v);
  return o.id as string;
}

export async function setPracticeArea(q: Q, a: Actor, key: string, enabled: boolean) {
  requireOwner(a);
  if (!(AREA_KEYS as readonly string[]).includes(key)) throw new Invalid('Unknown practice area.');
  const area = key as PracticeAreaKey;
  const configured = PRACTICE_AREA_KEYS[area], p = STARTERS[configured].practice!;
  // The estate practice area brings the versioned pilot workflow template (flat fee).
  if (enabled && key === 'estate') {
    const t = templates.find(x => x.key === 'estate_flat_fee')!;
    await q.query(`insert into practice_templates(firm_id, key, version, name, status, definition) values (app_firm(), $1, $2, $3, 'pilot', $4) on conflict do nothing`,
      [t.key, t.version, t.name.replace(' (fictional)', ''), JSON.stringify(t.definition)]);
  }
  // Saving a selection provisions its starter draft once, without publishing it.
  // Existing published versions, retired versions and tenant customizations are untouched.
  if (enabled) await installStarterDrafts(q, a, [area]);
  await q.query(`insert into practice_catalog(firm_id,key,area_key,name,description) values(app_firm(),$1,$2,$3,$4) on conflict do nothing`, [configured,key,p.name,p.description]);
  await Practice.setEnabled(q, a, configured, enabled);
  await audit(q, a, 'practice_area.set', 'practice_area', key, { enabled });
}

/** Versioned approval policy (G29). Independence is always by person ID. */
export async function setApprovalPolicy(q: Q, a: Actor, independent: string[], o: { invoiceOwnerOverCents?: number | null } = {}) {
  requireOwner(a);
  const list = [...new Set(independent)].filter(x => (REVIEW_ACTIONS as readonly string[]).includes(x)).sort();
  const lim = o.invoiceOwnerOverCents;
  if (lim != null && (!Number.isSafeInteger(lim) || lim < 0)) throw new Invalid('The invoice threshold is a whole number of cents, zero or more.');
  const value = { independent_review: list, ...(lim != null ? { invoice_owner_over_cents: lim } : {}) };
  const v = await putPolicy(q, a, 'approvals', value);
  return v;
}

// ---------- B12: versioned policy editor (G29), office scope (G26), public intake link (G04) ----------
async function putPolicy(q: Q, a: Actor, key: 'approvals' | 'access' | 'intake', value: object, auditValue: object = value) {
  const [{ v }] = await q.query<{ v: number }>(`select coalesce(max(version), 0) + 1 v from firm_policies where key = $1`, [key]);
  await q.query(`insert into firm_policies(firm_id, key, version, value, set_by) values (app_firm(), $1, $2, $3, $4)`, [key, v, JSON.stringify(value), a.id]);
  await audit(q, a, `policy.${key}.set`, 'policy', `${key}@${v}`, auditValue);
  return v as number;
}
/** Every version of every policy is kept; the latest one applies. Token hashes are never shown. */
export async function policyHistory(q: Q, a: Actor) {
  requireStaffer(a);
  const rows = await q.query(`select f.key, f.version, f.value - 'token_hash' as value, f.set_at, p.display_name set_by from firm_policies f left join persons p on p.id = f.set_by order by f.key, f.version desc`);
  return rows;
}
/** Office scope narrows managers to their own office's matters; owners, assignees and grantees are unaffected. */
export async function setAccessPolicy(q: Q, a: Actor, officeScoped: boolean) {
  requireOwner(a);
  return putPolicy(q, a, 'access', { office_scoped: officeScoped });
}
/** Turning public intake on issues a new link (the old one stops working); turning it off disables it. */
export async function setIntakePolicy(q: Q, a: Actor, enabled: boolean) {
  requireOwner(a);
  const [f] = await q.query(`select environment from firms where id = app_firm()`);
  if (enabled && f.environment === 'production') throw new Conflict('Public intake stays off for production firms until production certification.');
  const t = enabled ? token(24) : null;
  await putPolicy(q, a, 'intake', { enabled, ...(t ? { token_hash: hashToken(t) } : {}) }, { enabled });
  return t;
}
export async function setMatterOffice(q: Q, a: Actor, matterId: string, officeId: string | null) {
  requireOwner(a);
  if (officeId) { const [o] = await q.query(`select id from offices where id = $1 and closed_at is null`, [officeId]); if (!o) throw new Invalid('Unknown office.'); }
  const r = await q.query(`update matters set office_id = $2 where id = $1 returning id`, [matterId, officeId]);
  if (!r.length) throw new Forbidden('Matter not available.');
  await audit(q, a, 'matter.office_set', 'matter', matterId, { office_id: officeId }, matterId);
}

/** Firm setup checklist. Required steps gate activation; the same list drives the UI and completeOnboarding. */
export type SetupStep = { key: string; label: string; need: string; done: boolean; required: boolean; anchor: string };
export function onboardingSteps(o: { firm: any; offices: any[]; areas: Record<string, boolean>; policy: any; members: any[]; invitations: any[] }): SetupStep[] {
  return [
    { key: 'jurisdiction', label: 'Set the firm jurisdiction', need: 'jurisdiction', done: isJurisdiction(o.firm.jurisdiction) && validTimezone(o.firm.timezone), required: true, anchor: 'profile' },
    { key: 'office', label: 'Add an office', need: 'an office', done: o.offices.length > 0, required: true, anchor: 'offices' },
    { key: 'area', label: 'Enable a practice area', need: 'a practice area', done: Object.values(o.areas).some(Boolean), required: true, anchor: 'areas' },
    { key: 'policy', label: 'Save the approval policy', need: 'an approval policy', done: !!o.policy, required: true, anchor: 'policy' },
    { key: 'team', label: 'Invite your team', need: 'a team invitation', done: o.members.length > 1 || o.invitations.some((i: any) => !i.accepted_at && !i.revoked_at), required: false, anchor: 'invitations' },
  ];
}

export async function completeOnboarding(q: Q, a: Actor) {
  requireOwner(a);
  const o = await overview(q, a);
  if (o.firm.status !== 'onboarding') throw new Conflict('This firm is not in onboarding.');
  const missing = onboardingSteps(o).filter(x => x.required && !x.done).map(x => x.need);
  if (missing.length) throw new Invalid('Onboarding needs ' + missing.join(', ') + '.');
  await q.query(`update firms set status = 'active', onboarded_at = now() where id = app_firm()`);
  await audit(q, a, 'firm.onboarded', 'firm', a.firmId);
}

export async function inviteStaff(db: Db, s: { firmId: string; personId: string }, a: Actor, v: { email: string; roles: string[]; officeId?: string | null }, baseUrl: string) {
  requireStaffer(a);
  const email = v.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Invalid('Enter a valid email address.');
  const roles = [...new Set(v.roles)] as Role[];
  if (!roles.length || roles.some(r => !ALL_ROLES.includes(r))) throw new Invalid('Choose at least one valid role.');
  if (!isOwner(a) && roles.some(r => !MANAGER_MAY_INVITE.includes(r))) throw new Forbidden('Practice managers may invite lawyers, intake and paralegals only.');
  const t = token();
  const id = await db.tx({ firmId: s.firmId, personId: s.personId }, async q => {
    const [dupe] = await q.query(`select 1 from memberships m join persons p on p.id = m.person_id where lower(p.email) = $1 and m.status = 'active'`, [email]);
    if (dupe) throw new Conflict('That person is already an active member.');
    try {
      const [r] = await q.query(`insert into invitations(id, firm_id, email, roles, office_id, invited_by, token_hash, expires_at)
        values (gen_random_uuid(), app_firm(), $1, $2::text[], $3, $4, $5, now() + interval '7 days') returning id`,
        [email, roles, v.officeId || null, a.id, hashToken(t)]);
      await audit(q, a, 'invitation.created', 'invitation', r.id, { email, roles });
      return r.id as string;
    } catch (e) {
      if (/one_open_invitation/.test((e as Error).message)) throw new Conflict('An open invitation already exists for that email.');
      const seat = /seats: (.*)/.exec((e as Error).message);
      if (seat) throw new Conflict(`No seat available: ${seat[1]}. Remove a member or change the plan.`);
      throw e;
    }
  });
  await deliver(db, { kind: 'staff_invitation', to: email, idempotencyKey: 'invite:' + hashToken(t), subject: `You are invited to ${a.firmName} on Fido`,
    text: `${a.name} invited you to ${a.firmName} on Fido as ${roles.join(', ')}.\nAccept within 7 days: ${baseUrl}/app/invite?token=${t}\nYou will sign in with your identity provider and set up multi-factor authentication.` });
  return id;
}
export async function revokeInvitation(q: Q, a: Actor, id: string) {
  requireStaffer(a);
  const r = await q.query(`update invitations set revoked_at = now(), revoked_by = $2 where id = $1 and accepted_at is null and revoked_at is null returning id`, [id, a.id]);
  if (!r.length) throw new Conflict('Invitation is not open.');
  await audit(q, a, 'invitation.revoked', 'invitation', id);
}

async function activeMember(q: Q, personId: string) {
  const [m] = await q.query(`select status from memberships where person_id = $1`, [personId]);
  if (!m) throw new Invalid('Not a member of this firm.');
  return m.status as string;
}
async function ownerCount(q: Q) {
  const [{ n }] = await q.query<{ n: number }>(`select count(distinct r.person_id)::int n from role_grants r join memberships m on m.person_id = r.person_id and m.firm_id = r.firm_id and m.status = 'active' where r.role = 'owner' and r.revoked_at is null`);
  return n;
}
export async function grantRole(q: Q, a: Actor, personId: string, role: string) {
  requireOwner(a);
  if (!ALL_ROLES.includes(role as Role)) throw new Invalid('Unknown role.');
  if ((await activeMember(q, personId)) !== 'active') throw new Conflict('Membership is not active.');
  const r = await q.query(`insert into role_grants(id, firm_id, person_id, role, granted_by) values (gen_random_uuid(), app_firm(), $1, $2, $3) on conflict do nothing returning id`, [personId, role, a.id]);
  if (r.length) await audit(q, a, 'role.granted', 'person', personId, { role });
}
export async function revokeRole(q: Q, a: Actor, personId: string, role: string) {
  requireOwner(a);
  if (role === 'owner' && (await ownerCount(q)) <= 1) {
    const [still] = await q.query(`select 1 from role_grants where person_id = $1 and role = 'owner' and revoked_at is null`, [personId]);
    if (still) throw new Conflict('A firm must keep at least one owner.');
  }
  const r = await q.query(`update role_grants set revoked_at = now() where person_id = $1 and role = $2 and revoked_at is null returning id`, [personId, role]);
  if (r.length) await audit(q, a, 'role.revoked', 'person', personId, { role });
}
/** Deactivation ends access at once: sessions are revoked by trigger, memberships re-checked per request. */
export async function deactivate(q: Q, a: Actor, personId: string, reason: string) {
  requireOwner(a);
  if (personId === a.id) throw new Conflict('You cannot deactivate yourself.');
  if (!reason.trim()) throw new Invalid('Give a reason.');
  const r = await q.query(`update memberships set status = 'deactivated', changed_at = now() where person_id = $1 and status = 'active' returning person_id`, [personId]);
  if (!r.length) throw new Conflict('Membership is not active.');
  if ((await ownerCount(q)) < 1) throw new Conflict('A firm must keep at least one active owner.');
  await audit(q, a, 'membership.deactivated', 'person', personId, { reason: reason.trim().slice(0, 300) });
}

// ---------- matter staffing (managers staff; the wall still decides who can see) ----------
const KINDS = ['responsible', 'reviewing', 'assigned', 'backup', 'intake', 'team'] as const;
export async function assignMatter(q: Q, a: Actor, matterId: string, personId: string, kind: string) {
  requireStaffer(a);
  if (!(KINDS as readonly string[]).includes(kind)) throw new Invalid('Unknown assignment kind.');
  const [m] = await q.query(`select id from matters where id = $1 and can_see_matter(id)`, [matterId]);
  if (!m) throw new Forbidden('Matter not available.');
  if ((await activeMember(q, personId)) !== 'active') throw new Conflict('Membership is not active.');
  const roles = (await q.query<{ role: string }>(`select role from role_grants where person_id = $1 and revoked_at is null`, [personId])).map(r => r.role);
  if (['responsible', 'reviewing', 'assigned', 'backup'].includes(kind) && !roles.includes('lawyer')) throw new Conflict('Only a lawyer can hold that assignment.');
  if (kind === 'intake' && !roles.includes('intake')) throw new Conflict('Only intake staff can hold the intake assignment.');
  const [dupe] = await q.query(`select 1 from matter_assignments where matter_id = $1 and person_id = $2 and kind = $3 and ended_at is null`, [matterId, personId, kind]);
  if (dupe) return;
  if (kind === 'responsible') await q.query(`update matter_assignments set ended_at = now(), ended_reason = 'reassigned' where matter_id = $1 and kind = 'responsible' and ended_at is null`, [matterId]);
  await q.query(`insert into matter_assignments(id, firm_id, matter_id, person_id, kind, assigned_by) values (gen_random_uuid(), app_firm(), $1, $2, $3, $4)`, [matterId, personId, kind, a.id]);
  await audit(q, a, 'matter.assigned', 'matter', matterId, { person: personId, kind }, matterId);
}
/** Explicit staffing for bound, nonrestricted matter preparation. Do not use this
 * convenience operation to grant or extend access to a restricted matter. */
export async function preparationStaffingOptions(q: Q, a: Actor, matterId: string) {
  if (!isStaffer(a)) return [];
  return q.query<{id:string;name:string}>(`select distinct p.id,p.display_name name
    from matters m join memberships ms on ms.firm_id=m.firm_id and ms.status='active'
    join persons p on p.id=ms.person_id
    join role_grants r on r.firm_id=m.firm_id and r.person_id=p.id and r.role='paralegal' and r.revoked_at is null
    where m.id=$1 and m.firm_id=app_firm() and can_see_matter(m.id) and not m.restricted
      and m.workflow_template_id is not null and m.stage in ('active','closing')
      and not exists(select 1 from matter_assignments ma where ma.firm_id=m.firm_id and ma.matter_id=m.id
        and ma.person_id=p.id and ma.kind='team' and ma.ended_at is null)
    order by name,p.id`, [matterId]);
}
export async function staffPreparationParalegal(q: Q, a: Actor, matterId: string, personId: string) {
  const current = await loadActor(q,a.id);
  if (!current || current.firmId !== a.firmId) throw new Forbidden('Active staff access is required.');
  requireStaffer(current);
  const [m] = await q.query(`select id from matters where id=$1 and firm_id=app_firm()
    and can_see_matter(id) and not restricted and workflow_template_id is not null
    and stage in ('active','closing') for update`, [matterId]);
  if (!m) throw new Forbidden('Staffing is available only for an accessible, nonrestricted active or closing workflow matter.');
  if (!(await preparationStaffingOptions(q,current,matterId)).some(p=>p.id===personId))
    throw new Invalid('Choose an active paralegal not already on this matter team.');
  await assignMatter(q,current,matterId,personId,'team');
}
export async function endAssignment(q: Q, a: Actor, matterId: string, personId: string, kind: string, reason: string) {
  requireStaffer(a);
  if (kind === 'responsible') throw new Conflict('Assign a new responsible lawyer instead; a matter always has one.');
  const r = await q.query(`update matter_assignments set ended_at = now(), ended_reason = $4 where matter_id = $1 and person_id = $2 and kind = $3 and ended_at is null returning id`,
    [matterId, personId, kind, reason.slice(0, 200) || 'ended']);
  if (r.length) await audit(q, a, 'matter.unassigned', 'matter', matterId, { person: personId, kind }, matterId);
}
/** Restricted-matter grants come from the responsible lawyer, never from firm hierarchy. */
async function requireResponsible(q: Q, a: Actor, matterId: string) {
  const [r] = await q.query(`select 1 from matter_assignments where matter_id = $1 and person_id = $2 and kind = 'responsible' and ended_at is null`, [matterId, a.id]);
  if (!r || !a.roles.includes('lawyer')) throw new Forbidden('Only the responsible lawyer can grant or revoke access to this matter.');
}
export async function grantAccess(q: Q, a: Actor, matterId: string, personId: string, reason: string) {
  await requireResponsible(q, a, matterId);
  if (!reason.trim()) throw new Invalid('Give a reason for the grant.');
  if ((await activeMember(q, personId)) !== 'active') throw new Conflict('Membership is not active.');
  const [g] = await q.query(`insert into matter_grants(id, firm_id, matter_id, person_id, granted_by, reason) values (gen_random_uuid(), app_firm(), $1, $2, $3, $4) returning id`,
    [matterId, personId, a.id, reason.trim().slice(0, 300)]);
  await audit(q, a, 'matter.access_granted', 'matter_grant', g.id, { person: personId }, matterId);
}
export async function revokeAccess(q: Q, a: Actor, matterId: string, personId: string) {
  await requireResponsible(q, a, matterId);
  const r = await q.query(`update matter_grants set revoked_at = now(), revoked_by = $3 where matter_id = $1 and person_id = $2 and revoked_at is null returning id`, [matterId, personId, a.id]);
  if (r.length) await audit(q, a, 'matter.access_revoked', 'matter', matterId, { person: personId }, matterId);
}
