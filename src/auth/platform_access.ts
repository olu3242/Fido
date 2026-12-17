// Owner-approved platform enrollment. Only call bind after authoritative provider verification.
// No provider metadata, public persona choice, or email alone grants a platform role.
import type { Db } from '../db/client.ts';
import type { VerifiedIdentity } from './provider.ts';
import { normalizedEmail } from './supabase.ts';

function validProvider(provider: string): boolean {
  if (!provider.startsWith('supabase:')) return false;
  try {
    const value = provider.slice('supabase:'.length), url = new URL(value);
    return value === url.origin && (url.protocol === 'https:' ||
      (process.env.FIDO_ENV === 'test' && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
  } catch { return false; }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Signup is allowed only while an explicit owner approval is still pending. */
export async function canSignUp(db: Db, provider: string, email: string): Promise<boolean> {
  if (!validProvider(provider)) return false;
  let normalized: string;
  try { normalized = normalizedEmail(email); } catch { return false; }
  const [row] = await db.admin.query<{ allowed: boolean }>(`select exists (
    select 1 from platform_access_approvals where provider = $1 and email_norm = $2
      and revoked_at is null and bound_at is null and expires_at > now()
  ) allowed`, [provider, normalized]);
  return row?.allowed === true;
}

/** A single owner-only database function locks, validates and binds atomically. */
export async function bindPlatformIdentity(db: Db, identity: VerifiedIdentity): Promise<string | null> {
  if (identity.emailVerified !== true || !validProvider(identity.provider) || !uuid.test(identity.subject)) return null;
  let email: string;
  try { email = normalizedEmail(identity.email); } catch { return null; }
  // The name is owner-supplied in the approval; identity.name and user_metadata are ignored.
  const [row] = await db.admin.query<{ person_id: string | null }>(
    'select platform_access_bind($1, $2, $3) person_id', [identity.provider, identity.subject, email]);
  return row?.person_id ?? null;
}

/** Recheck bound authorization for existing Supabase platform sessions, including revocation. */
export async function platformSessionValid(db: Db, personId: string, provider?: string): Promise<boolean> {
  if (!uuid.test(personId) || (provider !== undefined && !validProvider(provider))) return false;
  const [row] = await db.admin.query<{ allowed: boolean }>(`select exists (
    select 1 from platform_access_approvals a
      join platform_staff s on s.person_id = a.bound_person and s.role = 'platform_admin' and s.revoked_at is null
      join identities i on i.person_id = a.bound_person and i.provider = a.provider and i.subject = a.bound_subject and i.email = a.email_norm
      join persons p on p.id = a.bound_person and p.email = a.email_norm
    where a.bound_person = $1 and a.bound_at is not null and a.revoked_at is null
      and ($2::text is null or a.provider = $2)
  ) allowed`, [personId, provider ?? null]);
  return row?.allowed === true;
}
