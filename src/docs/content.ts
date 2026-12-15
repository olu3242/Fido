// Documentation center content registry. Source of truth: Markdown files with front matter under
// docs/center/<category>/ and the screenshot register docs/center/screenshots/register.json. Files are read
// from the server's own bundle (never a public static directory) and every request is filtered here by the
// viewer: anonymous, firm staff (with their roles) or platform administrator.
//
// Visibility rules (server-side, see canSee):
//   approved + public   → everyone
//   approved + staff    → signed-in firm staff (optionally only listed roles) and platform administrators
//   platform            → platform administrators only
//   draft               → never anonymous: a public draft is a staff preview, labelled "Draft"; a draft
//                          release note (it carries evidence) is platform-only until a human approves it.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { render, type Rendered, type ShotRenderer } from './markdown.ts';

export const CATEGORIES = ['product', 'guides', 'releases', 'sop', 'agents'] as const;
export type Category = typeof CATEGORIES[number];
export const VISIBILITIES = ['public', 'staff', 'platform'] as const;
export type Visibility = typeof VISIBILITIES[number];
export const STATUSES = ['draft', 'approved'] as const;
export type Status = typeof STATUSES[number];
/** Release deployment states that can be supported by evidence. "certified" is deliberately absent. */
export const DEPLOY_STATES = ['merged-to-main', 'production-deployed-gated', 'preview-only', 'not-deployed'] as const;
export const DECISIONS = ['NO-GO', 'GO'] as const;
export const ROLES = ['owner', 'manager', 'lawyer', 'intake', 'paralegal', 'finance'] as const;

/** `publicSite`: anonymous reader on an instance that serves only the public site (no sign-in available). */
export type Viewer = { kind: 'anon'; publicSite?: boolean } | { kind: 'staff'; roles: string[] } | { kind: 'platform' };
export type Release = { date: string; merge: string; pr: string; deploy: string; decision: string; migrations: string[]; tests: string[]; evidence: string[] };
export type Doc = {
  id: string; slug: string; category: Category; title: string; summary: string; owner: string; version: string;
  last_reviewed: string; visibility: Visibility; status: Status; approved_by: string; approved_on: string;
  audience: string[]; roles: string[]; sources: string[]; related: string[]; requirements: string[]; screenshots: string[];
  revisions: string[]; order: number; file: string; body: string; release: Release | null;
};
export type Shot = { id: string; file: string; title: string; alt: string; route: string; role: string; captured_on: string; commit: string; viewport: string; visibility: Visibility };
export type Center = { root: string; docs: Doc[]; shots: Shot[] };

export const CATEGORY_INFO: Record<Category | 'readiness', { title: string; blurb: string }> = {
  product: { title: 'Product overview', blurb: 'Capabilities, personas and architecture' },
  guides: { title: 'User guides', blurb: 'Step-by-step workflows with screenshots' },
  releases: { title: 'Product releases', blurb: 'Versions, changes, test evidence and limitations' },
  sop: { title: 'Standard operating procedures', blurb: 'Operational runbooks and controls' },
  agents: { title: 'AI agents and governance', blurb: 'Agent roles, approvals and recovery' },
  readiness: { title: 'Go-live readiness', blurb: 'Live integration and certification status' },
};

/** Front matter: `key: value`, `key: [a, b]` and `key:` followed by `- item` lines. */
export function frontMatter(src: string): { meta: Record<string, string | string[]>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(src.replace(/\r\n/g, '\n'));
  if (!m) return { meta: {}, body: src };
  const meta: Record<string, string | string[]> = {};
  let list: string | null = null;
  for (const line of m[1].split('\n')) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && list) { (meta[list] as string[]).push(unq(item[1])); continue; }
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, k, v] = kv;
    if (v === '') { meta[k] = []; list = k; continue; }
    list = null;
    meta[k] = /^\[.*\]$/.test(v) ? v.slice(1, -1).split(',').map(s => unq(s.trim())).filter(Boolean) : unq(v);
  }
  return { meta, body: src.slice(m[0].length) };
}
const unq = (s: string) => s.replace(/^["']|["']$/g, '');
const str = (v: unknown) => Array.isArray(v) ? v.join(', ') : String(v ?? '');
const arr = (v: unknown) => Array.isArray(v) ? v.map(String) : v ? [String(v)] : [];

export function loadCenter(root: string): Center {
  const docs: Doc[] = [];
  for (const cat of CATEGORIES) {
    const dir = join(root, cat);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter(f => f.endsWith('.md')).sort()) {
      const { meta, body } = frontMatter(readFileSync(join(dir, f), 'utf8'));
      const slug = str(meta.slug) || f.replace(/\.md$/, '');
      docs.push({
        id: str(meta.id) || `${cat}/${slug}`, slug, category: cat, title: str(meta.title), summary: str(meta.summary),
        owner: str(meta.owner), version: str(meta.version), last_reviewed: str(meta.last_reviewed),
        visibility: str(meta.visibility) as Visibility, status: (str(meta.status) || 'draft') as Status,
        approved_by: str(meta.approved_by), approved_on: str(meta.approved_on),
        audience: arr(meta.audience), roles: arr(meta.roles), sources: arr(meta.sources), related: arr(meta.related),
        requirements: arr(meta.requirements), screenshots: arr(meta.screenshots), revisions: arr(meta.revisions),
        order: Number(str(meta.order) || 100), file: `${cat}/${f}`, body,
        release: cat === 'releases' ? { date: str(meta.date), merge: str(meta.merge), pr: str(meta.pr), deploy: str(meta.deploy), decision: str(meta.decision),
          migrations: arr(meta.migrations), tests: arr(meta.tests), evidence: arr(meta.evidence) } : null,
      });
    }
  }
  const reg = join(root, 'screenshots/register.json');
  const shots: Shot[] = existsSync(reg) ? JSON.parse(readFileSync(reg, 'utf8')).screenshots : [];
  docs.sort((a, b) => a.category === 'releases' && b.category === 'releases'
    ? (b.release!.date.localeCompare(a.release!.date) || b.order - a.order) : a.order - b.order || a.title.localeCompare(b.title));
  return { root, docs, shots };
}

/** Effective visibility after the draft rule. */
export function effective(d: Pick<Doc, 'visibility' | 'status' | 'category'>): Visibility {
  if (d.status === 'approved') return d.visibility;
  if (d.category === 'releases') return 'platform';
  return d.visibility === 'public' ? 'staff' : d.visibility;
}

export function canSee(d: Pick<Doc, 'visibility' | 'status' | 'category' | 'roles'>, v: Viewer): boolean {
  if (v.kind === 'platform') return true;
  const e = effective(d);
  if (e === 'public') return true;
  if (v.kind !== 'staff' || e === 'platform') return false;
  return !d.roles.length || d.roles.some(r => v.roles.includes(r));
}
export const canSeeShot = (s: Shot, v: Viewer) => v.kind === 'platform' || s.visibility === 'public' || (s.visibility === 'staff' && v.kind === 'staff');

export const visible = (c: Center, v: Viewer) => c.docs.filter(d => canSee(d, v));
export const find = (c: Center, v: Viewer, cat: Category, slug: string) => c.docs.find(d => d.category === cat && d.slug === slug && canSee(d, v)) ?? null;

const cache = new Map<string, Rendered>();
export function rendered(c: Center, d: Doc, shot: ShotRenderer): Rendered {
  // Shot markup depends on the viewer (a hidden screenshot renders as unavailable), so cache per root+doc only
  // for the text index; the page render is cheap and done per request.
  return render(d.body, shot);
}
export function plainText(c: Center, d: Doc): string {
  const k = c.root + '|' + d.id;
  if (!cache.has(k)) cache.set(k, render(d.body));
  return cache.get(k)!.text;
}

export type Hit = { doc: Doc; score: number; snippet: string };
/** Search over the viewer's visible documents only. Every term must match title, summary or body. */
export function search(c: Center, v: Viewer, q: string, cat?: string): Hit[] {
  const terms = q.toLowerCase().split(/\s+/).filter(t => t.length > 1).slice(0, 8);
  if (!terms.length) return [];
  const hits: Hit[] = [];
  for (const d of visible(c, v)) {
    if (cat && d.category !== cat) continue;
    const title = d.title.toLowerCase(), summary = d.summary.toLowerCase(), body = plainText(c, d), lower = body.toLowerCase();
    if (!terms.every(t => title.includes(t) || summary.includes(t) || lower.includes(t))) continue;
    const score = terms.reduce((s, t) => s + (title.includes(t) ? 10 : 0) + (summary.includes(t) ? 4 : 0) + Math.min(5, lower.split(t).length - 1), 0);
    const at = lower.indexOf(terms[0]);
    const snippet = at < 0 ? d.summary : (at > 60 ? '…' : '') + body.slice(Math.max(0, at - 60), at + 140).trim() + '…';
    hits.push({ doc: d, score, snippet });
  }
  return hits.sort((a, b) => b.score - a.score || a.doc.title.localeCompare(b.doc.title)).slice(0, 30);
}
