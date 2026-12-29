// One opaque navigation handle per browser tab/flow. This never grants tenant, role or resource access:
// the application must run its ordinary session, membership and resource checks at the destination.
import type { Db } from '../db/client.ts';
import { hashToken, token } from '../core/secrets.ts';
import { loadSession, needsMfa } from './session.ts';
import { BUCKETS } from '../workspaces/tasks.ts';

export const CONTINUATION_COOKIE_PREFIX = 'fido_continue_';
export const CONTINUATION_TTL_SECONDS = 3600;
export const MAX_CONTINUATIONS = 8;
const ID = /^[A-Za-z0-9_-]{24}$/, PROOF = /^[A-Za-z0-9_-]{43}$/;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_VALUE = new RegExp('^' + UUID + '$');
const PRACTICES = '/app/admin/practices';
// Enumerate existing GET destinations. Auth, MFA, logout and command endpoints cannot become loops.
const FIXED = new Set(['/app', '/app/command', '/app/tasks', '/app/notifications', '/app/matters', '/app/search',
  '/app/admin', PRACTICES, '/app/admin/workflows', '/app/admin/plan', '/app/admin/policies', '/app/admin/clauses',
  '/app/platform/personas', '/app/platform/demo-agent', '/app/platform/waitlist', '/app/platform/ops', '/app/platform/readiness',
  '/app/platform/tenants', '/app/portal', '/app/trust', '/app/trust/export.csv', '/app/billing',
  '/app/agents', '/app/migrate', '/app/workload', '/app/calendar.ics', '/app/documents',
  '/app/intake', '/app/intake/new', '/app/intake/public', '/app/reports', '/app/reports/export.csv']);
const RESOURCE = new RegExp('^/app/(?:matters/' + UUID + '(?:/assemble)?|documents/' + UUID +
  '/[0-9]{1,4}|trust/(?:recon|matter)/' + UUID + '|platform/waitlist/' + UUID + ')$');
const WORKSPACE = /^\/app\/w\/(?:owner|manager|lawyer|paralegal|intake|finance)$/;
const PERSONAS = new Set(['platform', 'owner', 'manager', 'lawyer', 'paralegal', 'intake', 'finance',
  'client', 'lawyer-ortega', 'lawyer-lee', 'cedar-owner', 'cedar-lawyer']);

/** Accept a canonical application GET path, preserving only reviewed navigation query keys. */
export function safeDestination(value: unknown): string | null {
  if (typeof value !== 'string' || value.length < 4 || value.length > 2048 ||
    /[\u0000-\u0020\u007f\\#]/.test(value) || /%(?![0-9a-f]{2})/i.test(value)) return null;
  const split = value.indexOf('?'), pathname = split < 0 ? value : value.slice(0, split);
  // Percent-encoded paths, dot segments and duplicate slashes have no legitimate use in these routes.
  if (!pathname.startsWith('/app') || /%|\/\/|\/\.|\.\//.test(pathname)) return null;
  const path = pathname === '/app/' ? '/app' : pathname;
  if (!FIXED.has(path) && !RESOURCE.test(path) && !WORKSPACE.test(path)) return null;
  const params = new URLSearchParams(split < 0 ? '' : value.slice(split + 1)), canonical = new URLSearchParams();
  for (const [key, val] of params) {
    if (canonical.has(key) || /[\u0000-\u001f\u007f\\]/.test(val)) return null;
    if (path === '/app/command') {
      if (!(key === 'days' && ['7', '14', '30'].includes(val) || key === 'view' && ['alerts', 'activity'].includes(val))) return null;
      canonical.set(key, val);
    }
    else if (path === PRACTICES) {
      if (!['template', 'compare'].includes(key) || !UUID_VALUE.test(val)) return null;
      canonical.set(key, val);
    }
    else if (path === '/app/tasks' && key === 'scope' && val === 'mine') canonical.set(key, val);
    else if (path === '/app/tasks' && key === 'bucket' && BUCKETS.some(b => b.key === val)) canonical.set(key, val);
    else if (path === '/app/tasks' && key === 'assignee' && (!val || UUID_VALUE.test(val))) canonical.set(key, val);
    else if (key === 'q' && val.length <= 200) canonical.set(key, val);
    else if (key === 'account' && /^[A-Za-z0-9_-]{1,64}$/.test(val)) canonical.set(key, val);
    else if (key === 'status' && /^[a-z_]{1,40}$/.test(val)) canonical.set(key, val);
    else if (key === 'persona' && path === '/app/platform/personas' && PERSONAS.has(val)) canonical.set(key, val);
    else return null;
  }
  if (path === PRACTICES && canonical.has('compare') && !canonical.has('template')) return null;
  return path + (canonical.size ? '?' + canonical.toString() : '');
}

export type ContinuationRow = {
  id: string; destination: string; person_id: string | null; initial_session_id: string | null; expires_at: string;
};

/** Duplicate named cookies are rejected rather than depending on proxy/browser ordering. */
function browserProof(header: string | undefined, id: unknown): string | null {
  if (typeof id !== 'string' || !ID.test(id) || !header || header.length > 16_384) return null;
  const name = CONTINUATION_COOKIE_PREFIX + id, values = header.split(';').map(p => p.trim())
    .filter(p => p.startsWith(name + '=')).map(p => p.slice(name.length + 1));
  return values.length === 1 && PROOF.test(values[0]) ? hashToken('continue:' + id + ':' + values[0]) : null;
}
function cookieNames(header: string | undefined): string[] {
  if (!header || header.length > 16_384) return [];
  return [...new Set(header.split(';').map(p => p.trim().split('=')[0])
    .filter(n => n.startsWith(CONTINUATION_COOKIE_PREFIX) && ID.test(n.slice(CONTINUATION_COOKIE_PREFIX.length))))];
}
function cookie(id: string, value: string, secure: boolean, maxAge: number): string {
  return `${CONTINUATION_COOKIE_PREFIX}${id}=${value}; Path=/app; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
export function clearContinuationCookie(id: string, secure: boolean): string {
  if (!ID.test(id)) return '';
  return cookie(id, '', secure, 0);
}

export async function startContinuation(db: Db, destination: string, cookieHeader: string | undefined, secure: boolean): Promise<{ id: string; cookie: string } | null> {
  const target = safeDestination(destination);
  if (!target || (cookieHeader?.length ?? 0) > 16_384 || cookieNames(cookieHeader).length >= MAX_CONTINUATIONS) return null;
  // Bounded lifetime, owner-only storage and opportunistic cleanup prevent a reusable state archive.
  await db.admin.query('delete from auth_continuations where expires_at <= now() or consumed_at is not null');
  const id = token(18), proof = token();
  await db.admin.query(`insert into auth_continuations(id, browser_hash, destination) values ($1,$2,$3)`,
    [id, hashToken('continue:' + id + ':' + proof), target]);
  return { id, cookie: cookie(id, proof, secure, CONTINUATION_TTL_SECONDS) };
}

export async function inspectContinuation(db: Db, id: unknown, cookieHeader: string | undefined, sessionValue?: string): Promise<ContinuationRow | null> {
  const hash = browserProof(cookieHeader, id);
  if (!hash) return null;
  const [row] = await db.admin.query<ContinuationRow>(`select id, destination, person_id, initial_session_id, expires_at
    from auth_continuations where id = $1 and browser_hash = $2 and consumed_at is null and expires_at > now()`, [id, hash]);
  if (!row || safeDestination(row.destination) !== row.destination) return null;
  if (sessionValue !== undefined) {
    const session = await loadSession(db, sessionValue);
    if (!session || (row.person_id !== null && row.person_id !== session.person_id)) return null;
  }
  return row;
}

/** Bind only after authoritative identity verification and creation of a fresh Fido session. */
export async function bindContinuation(db: Db, id: unknown, cookieHeader: string | undefined, sessionValue: string): Promise<boolean> {
  const hash = browserProof(cookieHeader, id);
  if (!hash) return false;
  const session = await loadSession(db, sessionValue);
  if (!session) return false;
  const [row] = await db.admin.query(`update auth_continuations set person_id = $3,
    initial_session_id = coalesce(initial_session_id, $4)
    where id = $1 and browser_hash = $2 and consumed_at is null and expires_at > now()
      and (person_id is null or person_id = $3)
      and exists (select 1 from auth_sessions s where s.id = $4 and s.token_hash = $5
        and s.person_id = $3 and s.revoked_at is null and s.expires_at > now())
    returning id`, [id, hash, session.person_id, session.id, hashToken(sessionValue.split('.')[1])]);
  return !!row;
}

/** Same browser and bound person may finish after session rotation; only one request consumes it. */
export async function consumeContinuation(db: Db, id: unknown, cookieHeader: string | undefined, sessionValue: string): Promise<string | null> {
  const row = await inspectContinuation(db, id, cookieHeader, sessionValue);
  if (!row || !row.person_id) return null;
  const session = await loadSession(db, sessionValue);
  if (!session || needsMfa(session) || session.person_id !== row.person_id) return null;
  const hash = browserProof(cookieHeader, id);
  const [used] = await db.admin.query<{ destination: string }>(`update auth_continuations set consumed_at = now()
    where id = $1 and browser_hash = $2 and person_id = $3 and consumed_at is null and expires_at > now()
      and exists (select 1 from auth_sessions s where s.id = $4 and s.token_hash = $5
        and s.person_id = $3 and s.revoked_at is null and s.expires_at > now()
        and (s.method = 'demo' or s.mfa_verified_at is not null))
    returning destination`, [id, hash, session.person_id, session.id, hashToken(sessionValue.split('.')[1])]);
  return used ? safeDestination(used.destination) : null;
}

/** Logout/cancellation can only retire state whose browser proof is present in this request. */
export async function cancelContinuations(db: Db, cookieHeader: string | undefined, secure: boolean): Promise<string[]> {
  const clear: string[] = [];
  for (const name of cookieNames(cookieHeader)) {
    const id = name.slice(CONTINUATION_COOKIE_PREFIX.length), hash = browserProof(cookieHeader, id);
    if (!hash) continue;
    await db.admin.query(`update auth_continuations set consumed_at = now()
      where id = $1 and browser_hash = $2 and consumed_at is null`, [id, hash]);
    clear.push(clearContinuationCookie(id, secure));
  }
  return clear;
}
