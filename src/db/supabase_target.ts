// Optional explicit provider/identity pin for a dedicated Supabase deployment.
// Never include a URL or a credential in an error.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PoolConfig } from 'pg';

interface Target {
  role: string;
  user: string;
  password: string;
  host: string;
  port: number;
  database: 'postgres';
}

function pinnedTarget(url: string | undefined, ref: string): Target | null {
  if (!url || !/^[a-z0-9]{20}$/.test(ref)) return null;
  try {
    const v = new URL(url);
    if (!['postgres:', 'postgresql:'].includes(v.protocol) || v.pathname !== '/postgres' || !v.password || v.hash) return null;
    // Do not let pg-connection-string query values override the validated host,
    // user, port, TLS policy, or read an arbitrary SSL file. Only the documented
    // legacy require and strict verify-full modes are accepted; both become strict TLS.
    const params = [...v.searchParams.entries()];
    if (params.length > 1 || params.some(([k,x]) => k !== 'sslmode' || !['require','verify-full'].includes(x))) return null;
    const user = decodeURIComponent(v.username), password = decodeURIComponent(v.password);
    const port = v.port ? Number(v.port) : 5432;
    let role: string;
    if (v.hostname === 'db.' + ref + '.supabase.co' && port === 5432) role = user;
    else if (v.hostname.endsWith('.pooler.supabase.com') && user.endsWith('.' + ref) && [5432,6543].includes(port))
      role = user.slice(0,-ref.length-1);
    else return null;
    if (!/^[a-z_][a-z0-9_]*$/.test(role)) return null;
    return { role, user, password, host:v.hostname, port, database:'postgres' };
  } catch { return null; }
}

export function supabaseTargetProblems(env: NodeJS.ProcessEnv): string[] {
  const ref = env.FIDO_SUPABASE_DB_REF ?? '';
  if (!ref) return [];
  if (!/^[a-z0-9]{20}$/.test(ref)) return ['FIDO_SUPABASE_DB_REF must be a Supabase project reference'];
  const owner = pinnedTarget(env.DATABASE_URL, ref), app = pinnedTarget(env.DATABASE_APP_URL, ref);
  const p: string[] = [];
  if (!owner) p.push('DATABASE_URL must connect to the pinned Supabase PostgreSQL project with strict TLS');
  if (!app || app.role === owner?.role || app.role === 'postgres' || app.role === 'supabase_admin')
    p.push('DATABASE_APP_URL must connect to the pinned Supabase project as a distinct restricted login with strict TLS');
  return p;
}

/** Supply explicit pg options, not connectionString, so no URL parameter can
 * override the TLS object. Node verifies the server hostname and certificate
 * chain using Supabase's official production PostgreSQL root CA. */
export function pinnedPgConfig(url: string, ref: string): PoolConfig {
  const target = pinnedTarget(url, ref);
  if (!target) throw new Error('Invalid pinned Supabase PostgreSQL connection');
  const { role: _role, ...connection } = target;
  return { ...connection, ssl: {
    ca: readFileSync(join(import.meta.dirname, 'certs/supabase-prod-ca-2021.crt'), 'utf8'),
    rejectUnauthorized: true
  }};
}
