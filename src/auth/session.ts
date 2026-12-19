// Server-side sessions. The cookie carries `<session id>.<random token>`; the database keeps only
// the token's hash. Every request re-checks the row (expiry, revocation) and then membership.
// Methods: `demo` (seeded personas in demo firms only, refused in production), `mock_idp`
// (labeled test identity provider, refused in production) and `oidc` (live provider).
// Staff sessions from an identity provider need a verified MFA factor before any workspace opens.
import type { Db } from '../db/client.ts';
import { hashToken, safeEqual, token, seal, unseal } from '../core/secrets.ts';
import { matchStep, newTotpSecret } from './totp.ts';
import { validAppChild } from './lab_guard.ts';
import { platformSessionValid } from './platform_access.ts';

export const COOKIE = 'fido_session';
const TTL_MS = 8 * 60 * 60 * 1000;
const SESSION_HANDLE = /^[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{43}$/;
export type Method = 'demo' | 'mock_idp' | 'oidc' | 'supabase';
export type SessionRow = { id: string; person_id: string; firm_id: string | null; method: Method; mfa_verified_at: string | null; expires_at: string };

export function authMode(): 'demo' {
  if (process.env.FIDO_ENV === 'production') {
    throw new Error('Demo sign-in is disabled in production; use the live identity provider with staff MFA.');
  }
  return 'demo';
}

export async function createSession(db: Db, o: { personId: string; firmId: string | null; method: Method; mfa?: boolean }): Promise<string> {
  const id = token(18), tok = token(32);
  await db.admin.query(
    `insert into auth_sessions(id, token_hash, person_id, firm_id, method, mfa_verified_at, expires_at)
     values ($1, $2, $3, $4, $5, $6, now() + ($7 || ' milliseconds')::interval)`,
    [id, hashToken(tok), o.personId, o.firmId, o.method, o.mfa ? new Date() : null, String(TTL_MS)]);
  return `${id}.${tok}`;
}

export async function loadSession(db: Db, cookieValue: string | undefined): Promise<SessionRow | null> {
  if (!SESSION_HANDLE.test(cookieValue ?? '')) return null;
  const [id, tok] = cookieValue!.split('.');
  const [s] = await db.admin.query<SessionRow & { token_hash: string }>(
    `update auth_sessions set last_seen_at = now() where id = $1 and revoked_at is null and expires_at > now()
     returning id, token_hash, person_id, firm_id, method, mfa_verified_at, expires_at`, [id]);
  if (!s || !safeEqual(s.token_hash, hashToken(tok)) || !(await validAppChild(db, id))) return null;
  if (s.method === 'supabase' && !(await platformSessionValid(db, s.person_id))) return null;
  return s;
}
export const revokeSession = (db: Db, id: string, reason: string) =>
  db.admin.query(`update auth_sessions set revoked_at = now(), revoked_reason = $2 where id = $1 and revoked_at is null`, [id, reason]);
export const needsMfa = (s: SessionRow) => s.method !== 'demo' && !s.mfa_verified_at;

export function sessionCookie(value: string, secure: boolean): string {
  // Only an opaque database lookup handle belongs here, never a password, provider JWT or claims.
  if (!SESSION_HANDLE.test(value)) throw new Error('Invalid Fido session handle.');
  return `${COOKIE}=${value}; Path=/app; HttpOnly; SameSite=Lax; Max-Age=${TTL_MS / 1000}${secure ? '; Secure' : ''}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/app; HttpOnly; SameSite=Lax; Max-Age=0`;
export function readCookie(header: string | undefined, name = COOKIE): string | undefined {
  const values = header?.split(';').map(s => s.trim()).filter(s => s.startsWith(name + '='));
  return values?.length === 1 ? values[0].slice(name.length + 1) : undefined;
}

/** Demo persona directory (privileged read; demo firms only, refused in production). */
export async function demoDirectory(db: Db) {
  authMode();
  const staff = await db.admin.query<{ person_id: string; name: string; firm_id: string | null; firm: string; title: string | null; roles: string[] }>(`
    select p.id person_id, p.display_name name, f.id firm_id, f.name firm, pr.title,
           array(select r.role from role_grants r where r.person_id = p.id and r.firm_id = f.id and r.revoked_at is null order by r.role) roles
      from persons p join memberships m on m.person_id = p.id and m.status = 'active' join firms f on f.id = m.firm_id
      left join profiles pr on pr.person_id = p.id and pr.firm_id = f.id
     where f.environment = 'demo' order by f.name, p.display_name`);
  const platform = await db.admin.query<{ person_id: string; name: string }>(`
    select p.id person_id, p.display_name name from platform_staff s join persons p on p.id = s.person_id
     where s.revoked_at is null and p.email like '%.example' order by p.display_name`);
  return [...staff, ...platform.map(p => ({ ...p, firm_id: null, firm: 'Fido platform · Sample', title: 'Platform administrator', roles: ['platform_admin'] }))];
}

// ---------- MFA (TOTP + single-use recovery codes) ----------
export async function mfaState(db: Db, personId: string): Promise<'none' | 'pending' | 'active'> {
  const [f] = await db.admin.query(`select confirmed_at from mfa_factors where person_id = $1 and disabled_at is null`, [personId]);
  return !f ? 'none' : f.confirmed_at ? 'active' : 'pending';
}
export async function beginEnrollment(db: Db, personId: string): Promise<string> {
  // Concurrent first-time tabs must share the pending factor. Deleting then inserting
  // can replace a key already shown in another tab or fail the unique active-factor index.
  // A confirmed factor is never updated, including when confirmation wins this race.
  const [factor] = await db.admin.query<{ secret_enc: string }>(`
    insert into mfa_factors as existing(id, person_id, kind, secret_enc)
      values (gen_random_uuid(), $1, 'totp', $2)
    on conflict (person_id) where disabled_at is null do update
      set secret_enc = existing.secret_enc where existing.confirmed_at is null
    returning secret_enc`, [personId, seal(newTotpSecret(), 'mfa:' + personId)]);
  if (!factor) throw new Error('An MFA factor is already active.');
  return unseal(factor.secret_enc, 'mfa:' + personId);
}
export async function pendingSecret(db: Db, personId: string): Promise<string | null> {
  const [f] = await db.admin.query(`select secret_enc from mfa_factors where person_id = $1 and disabled_at is null and confirmed_at is null`, [personId]);
  return f ? unseal(f.secret_enc, 'mfa:' + personId) : null;
}
/** Consume a TOTP step once (replay protection). Returns true if accepted. */
async function useCode(db: Db, personId: string, code: string, confirmed: boolean): Promise<boolean> {
  const [f] = await db.admin.query(`select id, secret_enc, last_step from mfa_factors where person_id = $1 and disabled_at is null and (confirmed_at is not null) = $2`, [personId, confirmed]);
  if (!f) return false;
  const step = matchStep(unseal(f.secret_enc, 'mfa:' + personId), code.trim());
  if (step === null) return false;
  const r = await db.admin.query(`update mfa_factors set last_step = $2, confirmed_at = coalesce(confirmed_at, now())
    where id = $1 and (last_step is null or last_step < $2) returning id`, [f.id, step]);
  return r.length === 1;
}
export async function confirmEnrollment(db: Db, personId: string, code: string): Promise<string[] | null> {
  if (!(await useCode(db, personId, code, false))) return null;
  const codes = Array.from({ length: 10 }, () => token(6).replace(/[-_]/g, 'x').slice(0, 8).toLowerCase());
  await db.admin.query(`delete from mfa_recovery_codes where person_id = $1`, [personId]);
  for (const c of codes) await db.admin.query(`insert into mfa_recovery_codes(person_id, code_hash) values ($1, $2)`, [personId, hashToken('rc:' + c)]);
  return codes;
}
export async function verifyMfa(db: Db, personId: string, code: string): Promise<boolean> {
  const c = code.trim().toLowerCase();
  if (/^\d{6}$/.test(c)) return useCode(db, personId, c, true);
  const r = await db.admin.query(`update mfa_recovery_codes set used_at = now() where person_id = $1 and code_hash = $2 and used_at is null returning 1`,
    [personId, hashToken('rc:' + c)]);
  return r.length === 1;
}
export const markMfaVerified = (db: Db, sessionId: string) =>
  db.admin.query(`update auth_sessions set mfa_verified_at = now() where id = $1`, [sessionId]);

/** Completing MFA replaces the bearer secret and ID atomically; the pre-MFA cookie stays revoked. */
export async function rotateMfaSession(db: Db, value: string): Promise<string | null> {
  const previous = await loadSession(db, value);
  if (!previous || !needsMfa(previous) || (await mfaState(db, previous.person_id)) !== 'active') return null;
  // Same opaque handle convention as createSession; the MFA factor and identity stay server-side.
  const id = token(18), tok = token(32), [, oldToken] = value.split('.');
  const rows = await db.admin.query(`with eligible as (
      select s.* from auth_sessions s where s.id = $1 and s.token_hash = $2
        and s.revoked_at is null and s.expires_at > now() and s.mfa_verified_at is null
        and exists (select 1 from mfa_factors f where f.person_id = s.person_id and f.confirmed_at is not null and f.disabled_at is null)
        and (s.firm_id is null or exists (select 1 from memberships m join firms f on f.id = m.firm_id
          where m.person_id = s.person_id and m.firm_id = s.firm_id and m.status = 'active' and f.status in ('active','onboarding')))
        and (s.method <> 'supabase' or exists (select 1 from platform_access_approvals a
          join platform_staff p on p.person_id = a.bound_person and p.role = 'platform_admin' and p.revoked_at is null
          where a.bound_person = s.person_id and a.bound_at is not null and a.revoked_at is null))
      for update of s
    ), retired as (
      update auth_sessions s set revoked_at = now(), revoked_reason = 'MFA session rotated'
        from eligible e where s.id = e.id and s.revoked_at is null
        returning e.person_id, e.firm_id, e.method, e.expires_at
    ) insert into auth_sessions(id, token_hash, person_id, firm_id, method, mfa_verified_at, expires_at)
      select $3, $4, person_id, firm_id, method, now(), expires_at from retired returning id`,
    [previous.id, hashToken(oldToken), id, hashToken(tok)]);
  return rows.length === 1 ? `${id}.${tok}` : null;
}
/** Bounded attempts per key (true while allowed). */
export async function allow(db: Db, bucket: string, windowS: number, max: number): Promise<boolean> {
  const [r] = await db.admin.query<{ ok: boolean }>(`select rate_hit($1, $2, $3) ok`, [bucket, windowS, max]);
  return r.ok;
}
