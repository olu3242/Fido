// Explicit impersonation of fixed fictional fixtures, never a grant on real tenant data.
import { randomUUID } from 'node:crypto';
import type { Db } from '../db/client.ts';
import { hashToken, token } from '../core/secrets.ts';
import { seedId } from '../core/ids.ts';
import { Forbidden } from '../workspaces/read.ts';
import { LAB_CLIENT_ID, LAB_FIRM_ID, LAB_MATTER_ID, loadController, splitControllerCookie, type LabController } from './lab_guard.ts';
export { loadController, readControllerCookie, controllerCookie, clearControllerCookie } from './lab_guard.ts';

export type LabPersona = {
  key: string; label: string; role: string; description: string; boundary: string;
  kind: 'staff' | 'client' | 'platform'; person?: string; firm?: string; extra?: boolean;
};
export const PERSONAS: readonly LabPersona[] = [
  { key: 'platform', label: 'Platform Admin', role: 'platform', kind: 'platform', description: 'Review requests, tenants and operational readiness as yourself.', boundary: 'Platform administration does not confer firm membership or access to confidential matter content.' },
  { key: 'owner', label: 'Owner', role: 'owner', kind: 'staff', person: 'dana', firm: 'juniper', description: 'Set firm policy and review the firm overview as Dana.', boundary: 'Restricted matters still require explicit access. Ownership alone does not authorize legal approval.' },
  { key: 'manager', label: 'Manager', role: 'manager', kind: 'staff', person: 'priya', firm: 'juniper', description: 'Route work, coordinate staffing and review workload as Priya.', boundary: 'Legal decisions stay with eligible lawyers; matter walls still apply.' },
  { key: 'lawyer', label: 'Lawyer', role: 'lawyer', kind: 'staff', person: 'sam', firm: 'juniper', description: 'Review current evidence and assigned matters as Sam.', boundary: 'Approvals bind the exact revision and the fictional person’s current authority.' },
  { key: 'paralegal', label: 'Paralegal', role: 'paralegal', kind: 'staff', person: 'ava', firm: 'juniper', description: 'Prepare tasks and documents and coordinate client work as Ava.', boundary: 'A paralegal cannot make a lawyer’s legal decisions or confirm a critical deadline.' },
  { key: 'intake', label: 'Intake', role: 'intake', kind: 'staff', person: 'jordan', firm: 'juniper', description: 'Capture and route new inquiries as Jordan.', boundary: 'Intake preparation does not clear a conflict or open a matter.' },
  { key: 'finance', label: 'Finance', role: 'finance', kind: 'staff', person: 'rosa', firm: 'juniper', description: 'Review billing and synthetic financial workflows as Rosa.', boundary: 'Financial controls and independent approvals remain. No real funds move.' },
  { key: 'client', label: 'Client', role: 'client', kind: 'client', description: 'Open one fictional client account with explicitly shared sample matter access.', boundary: 'The client sees only granted portal content and cannot enter staff workspaces.' },
  { key: 'lawyer-ortega', label: 'Lawyer · Ortega', role: 'lawyer', kind: 'staff', person: 'ortega', firm: 'juniper', extra: true, description: 'Explore Ortega’s assigned lawyer workload.', boundary: 'Fictional assignments and current approval authority still determine access.' },
  { key: 'lawyer-lee', label: 'Lawyer · Lee', role: 'lawyer', kind: 'staff', person: 'lee', firm: 'juniper', extra: true, description: 'Explore Lee’s assigned matters and client coordination.', boundary: 'This is the same human controlling another fictional person, not evidence of real-person independence.' },
  { key: 'cedar-owner', label: 'Cedar · Owner', role: 'owner', kind: 'staff', person: 'hank', firm: 'cedar', extra: true, description: 'Open the separate Cedar sample firm as Hank.', boundary: 'Juniper data stays outside this firm’s access scope.' },
  { key: 'cedar-lawyer', label: 'Cedar · Lawyer', role: 'lawyer', kind: 'staff', person: 'ines', firm: 'cedar', extra: true, description: 'Explore Cedar’s lawyer workload as Ines.', boundary: 'Cross-firm and restricted-matter rules remain enforced by the database.' },
];

export type SwitchResult = { kind: LabPersona['kind']; sessionValue: string; destination: string; controller: LabController; persona: LabPersona };
const requireController = async (db: Db, cookie: string | undefined) => {
  const c = await loadController(db, cookie);
  if (!c) throw new Forbidden('Verified platform administration with MFA is required for the synthetic persona lab.');
  return c;
};

/** End every child of this browser’s authenticated controller; mapping history is retained. */
async function retireChildren(db: Db, controllerId: string, reason: string) {
  await db.admin.query(`with ended as (
      update persona_lab_sessions set revoked_at = now(), revoked_reason = $2
      where controller_session_id = $1 and revoked_at is null returning staff_session_id, portal_token_hash
    ), staff as (
      update auth_sessions set revoked_at = now(), revoked_reason = $2
      where id in (select staff_session_id from ended) and revoked_at is null returning id
    ) update portal_sessions set revoked_at = now()
      where token_hash in (select portal_token_hash from ended) and revoked_at is null`, [controllerId, reason]);
}

export async function restoreController(db: Db, cookie: string | undefined): Promise<SwitchResult> {
  const c = await requireController(db, cookie);
  await retireChildren(db, c.id, 'returned to platform administration');
  return { kind: 'platform', sessionValue: cookie!, destination: '/app/platform/personas', controller: c, persona: PERSONAS[0] };
}

export async function endController(db: Db, cookie: string | undefined): Promise<void> {
  // Signing out only needs proof of this cookie, even after expiry, lost MFA or
  // platform revocation. It never restores access and must work after lab closure.
  const parsed = splitControllerCookie(cookie);
  if (!parsed) return;
  const [c] = await db.admin.query(`select s.id from auth_sessions s
    where s.id = $1 and s.token_hash = $2 and s.firm_id is null and s.method in ('supabase','oidc')
      and not exists (select 1 from persona_lab_sessions l where l.staff_session_id = s.id)`, [parsed.id, parsed.hash]);
  if (!c) return;
  await retireChildren(db, c.id, 'persona controller signed out');
  await db.admin.query(`update auth_sessions set revoked_at = now(), revoked_reason = 'persona controller signed out' where id = $1 and revoked_at is null`, [c.id]);
}

export async function startPersona(db: Db, cookie: string | undefined, key: string, opts: { clientAck?: boolean } = {}): Promise<SwitchResult> {
  const c = await requireController(db, cookie);
  const persona = PERSONAS.find(p => p.key === key);
  if (!persona) throw new Forbidden('Choose a listed fictional persona.');
  if (persona.kind === 'platform') return restoreController(db, cookie);
  if (persona.kind === 'client' && !opts.clientAck) throw new Forbidden('Acknowledge the fictional client portal before opening it.');
  const parsed = splitControllerCookie(cookie)!;
  if (persona.kind === 'client') return startClient(db, parsed, c, persona);
  const personId = seedId('person:' + persona.person), firmId = seedId('firm:' + persona.firm);
  const [target] = await db.admin.query(`select p.id from persons p join memberships m on m.person_id = p.id
    join firms f on f.id = m.firm_id join role_grants g on g.person_id = p.id and g.firm_id = f.id
    where p.id = $1 and f.id = $2 and f.environment = 'demo' and f.status = 'active'
      and m.status = 'active' and g.role = $3 and g.revoked_at is null`, [personId, firmId, persona.role]);
  if (!target) throw new Forbidden('That sample persona is not currently available.');
  await retireChildren(db, c.id, 'switched fictional persona');
  const sid = token(18), secret = token(32);
  const [created] = await db.admin.query(`with allowed as (
      select s.id, s.expires_at from auth_sessions s join platform_staff ps on ps.person_id = s.person_id
      join firms f on f.id = $5 join memberships m on m.firm_id = f.id and m.person_id = $4
      join role_grants rg on rg.firm_id = f.id and rg.person_id = $4 and rg.role = $6 and rg.revoked_at is null
      where s.id = $1 and s.token_hash = $2 and s.revoked_at is null and s.expires_at > now()
        and s.method in ('supabase','oidc') and s.firm_id is null and s.mfa_verified_at is not null
        and ps.revoked_at is null and f.environment = 'demo' and f.status = 'active' and m.status = 'active'
    ), child as (
      insert into auth_sessions(id, token_hash, person_id, firm_id, method, expires_at)
      select $3, $7, $4, $5, 'demo', least(expires_at, now() + interval '1 hour') from allowed returning id
    ) insert into persona_lab_sessions(id, controller_session_id, staff_session_id, persona, target_role, target_person_id, target_firm_id)
      select $8, $1, id, $9, $6, $4, $5 from child returning id`,
    [parsed.id, parsed.hash, sid, personId, firmId, persona.role, hashToken(secret), randomUUID(), persona.key]);
  if (!created) throw new Forbidden('The controller or sample access changed. Sign in again.');
  return { kind: 'staff', sessionValue: `${sid}.${secret}`, destination: '/app/w/' + persona.role, controller: c, persona };
}

async function startClient(db: Db, parsed: { id: string; hash: string }, c: LabController, persona: LabPersona): Promise<SwitchResult> {
  const [sample] = await db.admin.query(`select m.client_id from matters m join firms f on f.id = m.firm_id
    where m.id = $1 and f.id = $2 and f.environment = 'demo' and f.status = 'active'`, [LAB_MATTER_ID, LAB_FIRM_ID]);
  if (!sample) throw new Forbidden('The fictional client workspace is not available.');
  // This reserved account is a test fixture. Its acknowledgement is explicitly not real-client consent.
  await db.admin.query(`insert into portal_accounts(id, firm_id, client_id, email, display_name, status, created_by)
    values ($1,$2,$3,'persona-lab@client.example','Client persona · Sample','active',$4) on conflict (id) do nothing`,
    [LAB_CLIENT_ID, LAB_FIRM_ID, sample.client_id, c.personId]);
  const [account] = await db.admin.query(`select id from portal_accounts where id = $1 and firm_id = $2 and client_id = $3
    and email = 'persona-lab@client.example' and status = 'active'`, [LAB_CLIENT_ID, LAB_FIRM_ID, sample.client_id]);
  if (!account) throw new Forbidden('The sample client account is disabled or no longer matches its fixture.');
  await db.admin.query(`insert into portal_grants(id, firm_id, account_id, matter_id, scopes, granted_by)
    select $1,$2,$3,$4,array['progress','messages','documents','tasks','invoices','signatures','scheduling']::text[],$5
    where not exists (select 1 from portal_grants where account_id = $3 and matter_id = $4)
    on conflict do nothing`, [randomUUID(), LAB_FIRM_ID, LAB_CLIENT_ID, LAB_MATTER_ID, c.personId]);
  const [grant] = await db.admin.query(`select id from portal_grants where account_id = $1 and matter_id = $2 and revoked_at is null`, [LAB_CLIENT_ID, LAB_MATTER_ID]);
  if (!grant) throw new Forbidden('Sample client access was revoked. A matter-team member must review it before it can be restored.');
  await db.admin.query(`insert into portal_consents(id, firm_id, account_id, kind, granted, text_version)
    select gen_random_uuid(),$1,$2,k,true,'synthetic persona-lab acknowledgement; not real-client consent'
    from unnest(array['portal_terms','electronic_communications']) k
    where not exists(select 1 from portal_consents where account_id = $2 and kind = k)`, [LAB_FIRM_ID, LAB_CLIENT_ID]);
  await retireChildren(db, c.id, 'switched fictional persona');
  const secret = token(), th = hashToken(secret);
  const [created] = await db.admin.query(`with allowed as (
      select s.expires_at from auth_sessions s join platform_staff ps on ps.person_id = s.person_id
      join firms f on f.id = $3 join portal_accounts a on a.id = $5 and a.firm_id = f.id and a.status = 'active'
      where s.id = $1 and s.token_hash = $2 and s.revoked_at is null and s.expires_at > now()
        and s.method in ('supabase','oidc') and s.firm_id is null and s.mfa_verified_at is not null
        and ps.revoked_at is null and f.environment = 'demo' and f.status = 'active'
        and exists (select 1 from matters m join portal_grants g on g.matter_id = m.id
          where m.id = $7 and m.firm_id = f.id and m.client_id = a.client_id
            and g.account_id = a.id and g.revoked_at is null)
    ), child as (
      insert into portal_sessions(token_hash, firm_id, account_id, expires_at)
      select $4,$3,$5,least(expires_at,now() + interval '1 hour') from allowed returning token_hash
    ) insert into persona_lab_sessions(id, controller_session_id, portal_token_hash, persona, target_role, target_firm_id)
      select $6,$1,token_hash,'client','client',$3 from child returning id`,
    [parsed.id, parsed.hash, LAB_FIRM_ID, th, LAB_CLIENT_ID, randomUUID(), LAB_MATTER_ID]);
  if (!created) throw new Forbidden('The controller or sample access changed. Sign in again.');
  return { kind: 'client', sessionValue: secret, destination: '/portal', controller: c, persona };
}

export async function currentPersona(db: Db, cookie: string | undefined, appSessionId?: string, portalTokenHash?: string): Promise<string | null> {
  const c = await loadController(db, cookie);
  if (!c) return null;
  const [row] = await db.admin.query(`select persona from persona_lab_sessions where controller_session_id = $1 and revoked_at is null
    and (staff_session_id = $2 or portal_token_hash = $3) order by created_at desc limit 1`, [c.id, appSessionId ?? null, portalTokenHash ?? null]);
  return row?.persona ?? null;
}
