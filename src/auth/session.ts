// Demo authentication: sign in as a seeded synthetic persona. Clearly labeled, and refused
// when FIDO_ENV=production (live identity + staff MFA are a separate release gate).
// Sessions are HMAC-signed cookies; the server re-checks membership on every request.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Db } from '../db/client.ts';

export type SessionData = { p: string; f: string; exp: number };
const COOKIE = 'fido_session';
const TTL_MS = 8 * 60 * 60 * 1000;

export function authMode(): 'demo' {
  if (process.env.FIDO_ENV === 'production') {
    throw new Error('Demo sign-in is disabled in production; a live identity provider with staff MFA is not implemented yet.');
  }
  return 'demo';
}

export function sessionSecret(): string {
  const s = process.env.FIDO_SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.FIDO_ENV === 'production') throw new Error('FIDO_SESSION_SECRET (>= 32 chars) is required');
  return 'fido-demo-session-secret-synthetic-data-only';
}

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const sign = (body: string, secret: string) => createHmac('sha256', secret).update(body).digest('base64url');

export function encodeSession(d: SessionData, secret = sessionSecret()): string {
  const body = b64(JSON.stringify(d));
  return `${body}.${sign(body, secret)}`;
}

export function decodeSession(raw: string | undefined, secret = sessionSecret(), now = Date.now()): SessionData | null {
  if (!raw) return null;
  const [body, mac] = raw.split('.');
  if (!body || !mac) return null;
  const want = Buffer.from(sign(body, secret)), got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const d = JSON.parse(Buffer.from(body, 'base64url').toString()) as SessionData;
    return typeof d.p === 'string' && typeof d.f === 'string' && d.exp > now ? d : null;
  } catch { return null; }
}

export function sessionCookie(d: Omit<SessionData, 'exp'>, secure: boolean): string {
  const v = encodeSession({ ...d, exp: Date.now() + TTL_MS });
  return `${COOKIE}=${v}; Path=/app; HttpOnly; SameSite=Lax; Max-Age=${TTL_MS / 1000}${secure ? '; Secure' : ''}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/app; HttpOnly; SameSite=Lax; Max-Age=0`;
export function readCookie(header: string | undefined): string | undefined {
  return header?.split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
}

/** Demo persona directory (privileged read; demo only). */
export async function demoDirectory(db: Db) {
  authMode();
  return db.admin.query<{ person_id: string; name: string; firm_id: string; firm: string; title: string | null; roles: string[] }>(`
    select p.id person_id, p.display_name name, f.id firm_id, f.name firm, pr.title,
           array(select r.role from role_grants r where r.person_id = p.id and r.firm_id = f.id and r.revoked_at is null order by r.role) roles
      from persons p join memberships m on m.person_id = p.id and m.status = 'active' join firms f on f.id = m.firm_id
      left join profiles pr on pr.person_id = p.id and pr.firm_id = f.id
     where f.environment = 'demo' order by f.name, p.display_name`);
}
