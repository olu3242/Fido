// Documentation validation: `npm run docs:check`. Fails (exit 1) on broken internal links, missing
// images or screenshot files, invalid visibility/status/role values, unsupported release states,
// approvals without a named approver, approved public pages that link to pages anonymous readers
// cannot open, and guides or procedures missing a required section. Restricted screenshots may appear
// in public articles: they are served only to viewers allowed to see them (anonymous readers get a note).
import { existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCenter, CATEGORIES, VISIBILITIES, STATUSES, DEPLOY_STATES, DECISIONS, ROLES, effective, type Center } from '../src/docs/content.ts';
import { render } from '../src/docs/markdown.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const REQUIRED: Record<string, string[]> = {
  guides: ['Purpose', 'Prerequisites', 'Navigation', 'Steps', 'Screenshots', 'Expected result', 'Exceptions', 'Troubleshooting'],
  sop: ['Purpose', 'Trigger', 'Prerequisites', 'Steps', 'Authorization', 'Evidence', 'Exceptions', 'Escalation'],
};
const FIXED = new Set(['/docs', '/docs/product', '/docs/guides', '/docs/releases', '/docs/sop', '/docs/agents', '/docs/readiness', '/docs/screenshots']);

export function check(c: Center, opts: { gitRoot?: string } = {}): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  const e = (f: string, m: string) => errors.push(`${f}: ${m}`);
  const ids = new Map<string, string>();
  const byPath = new Set(c.docs.map(d => `/docs/${d.category}/${d.slug}`));
  const shotIds = new Set(c.shots.map(s => s.id));

  for (const s of c.shots) {
    const where = `screenshots/register.json#${s.id}`;
    for (const k of ['id', 'file', 'title', 'alt', 'route', 'role', 'captured_on', 'commit', 'viewport'] as const) if (!s[k]) e(where, `missing ${k}`);
    if (!VISIBILITIES.includes(s.visibility)) e(where, `invalid visibility "${s.visibility}"`);
    if (s.captured_on && !DATE.test(s.captured_on)) e(where, 'captured_on must be YYYY-MM-DD');
    if (!/^\d+x\d+$/.test(s.viewport ?? '')) e(where, 'viewport must be WxH');
    if (!/^[a-z0-9-]+\.(webp|png)$/.test(s.file ?? '')) e(where, 'file must be a plain .webp or .png name');
    else if (!existsSync(join(c.root, 'screenshots', s.file))) e(where, `image file missing: screenshots/${s.file}`);
    if ((s.alt ?? '').length < 20) e(where, 'alt text too short to describe the image');
  }
  const dir = join(c.root, 'screenshots');
  if (existsSync(dir)) for (const f of readdirSync(dir).filter(f => /\.(webp|png)$/.test(f)))
    if (!c.shots.some(s => s.file === f)) warnings.push(`screenshots/${f}: not in the register (never served)`);

  for (const d of c.docs) {
    const f = d.file;
    if (ids.has(d.id)) e(f, `duplicate id ${d.id} (also ${ids.get(d.id)})`); ids.set(d.id, f);
    if (!CATEGORIES.includes(d.category)) e(f, `invalid category ${d.category}`);
    for (const k of ['title', 'summary', 'owner', 'version', 'last_reviewed'] as const) if (!d[k]) e(f, `missing ${k}`);
    if (d.last_reviewed && !DATE.test(d.last_reviewed)) e(f, 'last_reviewed must be YYYY-MM-DD');
    if (!VISIBILITIES.includes(d.visibility)) e(f, `invalid visibility "${d.visibility}"`);
    if (!STATUSES.includes(d.status)) e(f, `invalid status "${d.status}"`);
    if (d.status === 'approved') {
      if (!d.approved_by) e(f, 'approved without approved_by');
      if (!DATE.test(d.approved_on)) e(f, 'approved without a valid approved_on date');
      const reviewed = d.revisions.map(r => /reviewed revision (main @ [0-9a-f]{7,40})/.exec(r)?.[1]).filter(Boolean).pop();
      if (reviewed && d.version !== reviewed) e(f, `applies to "${d.version}" but the approval reviewed ${reviewed}`);
    }
    for (const r of d.roles) if (!(ROLES as readonly string[]).includes(r)) e(f, `unknown role "${r}"`);
    if (d.release) {
      const r = d.release;
      if (!DATE.test(r.date)) e(f, 'release date must be YYYY-MM-DD');
      if (!(DEPLOY_STATES as readonly string[]).includes(r.deploy)) e(f, `unsupported deployment status "${r.deploy}"`);
      if (!(DECISIONS as readonly string[]).includes(r.decision)) e(f, `unsupported decision "${r.decision}"`);
      if (!/^[0-9a-f]{40}$/.test(r.merge)) e(f, 'merge must be a full commit SHA');
      else if (opts.gitRoot) { try { execFileSync('git', ['cat-file', '-e', `${r.merge}^{commit}`], { cwd: opts.gitRoot, stdio: 'ignore' }); } catch { e(f, `merge commit ${r.merge.slice(0, 7)} not in this repository`); } }
      if (r.decision === 'GO' && d.status !== 'approved') e(f, 'a GO decision requires an approved note');
      if (r.pr && !/^#\d+$/.test(r.pr)) e(f, 'pr must look like #123');
    }
    const out = render(d.body, () => '<figure></figure>');
    const anchors = new Set(out.headings.map(h => h.id));
    for (const l of out.links) {
      if (l.startsWith('#')) { if (!anchors.has(l.slice(1))) e(f, `broken anchor ${l}`); continue; }
      if (!l.startsWith('/docs')) continue;
      const path = l.replace(/[?#].*$/, '').replace(/\/$/, '').replace(/\.md$/, '');
      if (!FIXED.has(path) && !byPath.has(path)) { e(f, `broken link ${l}`); continue; }
      if (d.status === 'approved' && effective(d) === 'public') {
        const target = path === '/docs/agents' ? c.docs.find(x => x.id === 'agents/workforce') : c.docs.find(x => `/docs/${x.category}/${x.slug}` === path);
        const open = ['/docs', '/docs/product', '/docs/guides', '/docs/releases', '/docs/sop'].includes(path) || (target && target.status === 'approved' && effective(target) === 'public');
        if (!open) e(f, `public page links to ${path}, which anonymous readers cannot open`);
      }
    }
    const used = new Set([...d.screenshots, ...out.shots]);
    for (const id of used) {
      if (!shotIds.has(id)) { e(f, `missing screenshot "${id}" (not in the register)`); continue; }
      const s = c.shots.find(x => x.id === id)!;
    }
    for (const rel of d.related) if (!c.docs.some(x => x.id === rel)) e(f, `related article "${rel}" does not exist`);
    const need = REQUIRED[d.category];
    if (need) { const hs = out.headings.filter(h => h.level === 2).map(h => h.text); for (const h of need) if (!hs.includes(h)) e(f, `missing required section "${h}"`); }
    if (d.category === 'sop' && !d.revisions.length) e(f, 'procedure has no revision history');
  }
  return { errors, warnings };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const c = loadCenter(join(ROOT, 'docs/center'));
  const { errors, warnings } = check(c, { gitRoot: ROOT });
  for (const w of warnings) console.log(`warn  ${w}`);
  for (const x of errors) console.log(`error ${x}`);
  console.log(`${c.docs.length} articles, ${c.shots.length} screenshots: ${errors.length} errors, ${warnings.length} warnings`);
  process.exit(errors.length ? 1 : 0);
}
