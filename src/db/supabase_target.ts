// Optional explicit provider/identity pin for a dedicated Supabase deployment.
// Parse only nonsecret URL components; never include a URL or a password in an error.
export function supabaseTargetProblems(env: NodeJS.ProcessEnv): string[] {
  const ref = env.FIDO_SUPABASE_DB_REF ?? '';
  if (!ref) return [];
  if (!/^[a-z0-9]{20}$/.test(ref)) return ['FIDO_SUPABASE_DB_REF must be a Supabase project reference'];
  function role(url: string | undefined): string | null {
    if (!url) return null;
    try {
      const v = new URL(url);
      if (!['postgres:', 'postgresql:'].includes(v.protocol) || v.pathname !== '/postgres' || !v.password) return null;
      const username = decodeURIComponent(v.username);
      if (v.hostname === 'db.' + ref + '.supabase.co') return username;
      if (v.hostname.endsWith('.pooler.supabase.com') && username.endsWith('.' + ref))
        return username.slice(0,-ref.length-1);
      return null;
    } catch { return null; }
  }
  const owner = role(env.DATABASE_URL), app = role(env.DATABASE_APP_URL);
  const p: string[] = [];
  if (!owner) p.push('DATABASE_URL must connect to the pinned Supabase PostgreSQL project');
  if (!app || app === owner || app === 'postgres' || app === 'supabase_admin') p.push('DATABASE_APP_URL must connect to the pinned Supabase project as a distinct restricted login');
  return p;
}
