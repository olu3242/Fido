// A lab session never outlives the real, MFA-verified platform session that opened it.
// This module does not import session.ts, so both staff and portal loaders can use it.
import type { Db } from '../db/client.ts';
import { hashToken } from '../core/secrets.ts';
import { seedId } from '../core/ids.ts';
import { platformSessionValid } from './platform_access.ts';

export const LAB_CLIENT_ID = seedId('persona-lab:client');
export const LAB_FIRM_ID = seedId('firm:juniper');
export const LAB_MATTER_ID = seedId('matter:m1004');
export const CONTROLLER_COOKIE = 'fido_lab_controller';
export type LabController = { id: string; personId: string; name: string; email: string; expiresAt: string };

export const labEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  env.FIDO_ENV !== 'production' && env.VERCEL_ENV !== 'production' && (!env.VERCEL || env.FIDO_DATA_CLASS === 'synthetic');

export function splitControllerCookie(value: string | undefined): { id: string; hash: string } | null {
  const parts = (value ?? '').split('.'), [id, tok] = parts;
  return parts.length === 2 && /^[\w-]{20,40}$/.test(id ?? '') && /^[\w-]{30,60}$/.test(tok ?? '') ? { id, hash: hashToken(tok) } : null;
}

export async function loadController(db: Db, value: string | undefined): Promise<LabController | null> {
  if (!labEnabled()) return null;
  const parsed = splitControllerCookie(value);
  if (!parsed) return null;
  const [c] = await db.admin.query(`select s.id, s.person_id, p.display_name, p.email, s.expires_at, s.method
    from auth_sessions s join persons p on p.id = s.person_id
    join platform_staff ps on ps.person_id = s.person_id and ps.revoked_at is null
    where s.id = $1 and s.token_hash = $2 and s.revoked_at is null and s.expires_at > now()
      and s.firm_id is null and s.method in ('supabase','oidc') and s.mfa_verified_at is not null
      and not exists (select 1 from persona_lab_sessions l where l.staff_session_id = s.id)`, [parsed.id, parsed.hash]);
  return c && (c.method !== 'supabase' || await platformSessionValid(db, c.person_id))
    ? { id: c.id, personId: c.person_id, name: c.display_name, email: c.email, expiresAt: c.expires_at } : null;
}

/** Ordinary unmapped sessions retain their existing behavior, including outside the lab. */
export async function validAppChild(db: Db, id: string): Promise<boolean> {
  const [r] = await db.admin.query(`select l.revoked_at, c.person_id controller_person_id, c.method controller_method,
      c.revoked_at is null and c.expires_at > now() and c.firm_id is null
        and c.method in ('supabase','oidc') and c.mfa_verified_at is not null
        and ps.person_id is not null and ps.revoked_at is null
        and a.revoked_at is null and a.expires_at > now() and a.method = 'demo'
        and a.person_id = l.target_person_id and a.firm_id = l.target_firm_id
        and f.environment = 'demo' and f.status = 'active'
        and m.status = 'active' and rg.person_id is not null ok
    from persona_lab_sessions l
    left join auth_sessions c on c.id = l.controller_session_id
    left join platform_staff ps on ps.person_id = c.person_id
    left join auth_sessions a on a.id = l.staff_session_id
    left join firms f on f.id = l.target_firm_id
    left join memberships m on m.firm_id = l.target_firm_id and m.person_id = l.target_person_id
    left join role_grants rg on rg.firm_id = l.target_firm_id and rg.person_id = l.target_person_id
      and rg.role = l.target_role and rg.revoked_at is null
    where l.staff_session_id = $1`, [id]);
  return !r || (labEnabled() && !r.revoked_at && r.ok === true &&
    (r.controller_method !== 'supabase' || await platformSessionValid(db, r.controller_person_id)));
}

export async function validPortalChild(db: Db, tokenHash: string): Promise<boolean> {
  const [r] = await db.admin.query(`select l.revoked_at, c.person_id controller_person_id, c.method controller_method,
      c.revoked_at is null and c.expires_at > now() and c.firm_id is null
        and c.method in ('supabase','oidc') and c.mfa_verified_at is not null
        and ps.person_id is not null and ps.revoked_at is null
        and s.revoked_at is null and s.expires_at > now() and s.firm_id = l.target_firm_id
        and a.id = $2 and a.status = 'active' and l.target_role = 'client'
        and a.email = 'persona-lab@client.example' and l.target_firm_id = $3
        and a.firm_id = l.target_firm_id and f.environment = 'demo' and f.status = 'active'
        and exists (select 1 from matters m join portal_grants g on g.matter_id = m.id
          where m.id = $4 and m.firm_id = l.target_firm_id and m.client_id = a.client_id
            and g.account_id = a.id and g.revoked_at is null) ok
    from persona_lab_sessions l
    left join auth_sessions c on c.id = l.controller_session_id
    left join platform_staff ps on ps.person_id = c.person_id
    left join portal_sessions s on s.token_hash = l.portal_token_hash
    left join portal_accounts a on a.id = s.account_id
    left join firms f on f.id = l.target_firm_id
    where l.portal_token_hash = $1`, [tokenHash, LAB_CLIENT_ID, LAB_FIRM_ID, LAB_MATTER_ID]);
  return !r || (labEnabled() && !r.revoked_at && r.ok === true &&
    (r.controller_method !== 'supabase' || await platformSessionValid(db, r.controller_person_id)));
}

export const readControllerCookie = (header: string | undefined) => header?.split(';').map(s => s.trim()).find(s => s.startsWith(CONTROLLER_COOKIE + '='))?.slice(CONTROLLER_COOKIE.length + 1);
export const controllerCookie = (value: string, secure: boolean) => `${CONTROLLER_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800${secure ? '; Secure' : ''}`;
export const clearControllerCookie = () => `${CONTROLLER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
