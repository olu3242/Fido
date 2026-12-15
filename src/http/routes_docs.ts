// /docs: the documentation center. GET only. The viewer comes from the existing session (authenticate in
// server.ts): anonymous, firm staff with their roles, or platform administrator. Hidden articles, sections
// and screenshots answer 404 so their existence is not revealed.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { html, type Html } from './html.ts';
import * as VD from './views_docs.ts';
import { CATEGORIES, CATEGORY_INFO, find, loadCenter, search, visible, canSeeShot, type Category, type Center, type Viewer } from '../docs/content.ts';
import { AGENTS, EXECUTABLE } from '../agents/registry.ts';
import { goLive } from '../ops/golive.ts';
import type { Ctx } from './server.ts';

let root = join(import.meta.dirname, '../../docs/center');
let center: Center | null = null;
/** Tests point the center at a fixture directory. */
export function setDocsRoot(dir: string) { root = dir; center = null; }
export const docsCenter = () => (center ??= loadCenter(root));

type Page = (title: string, body: Html, status?: number) => void;
type Send = (status: number, body: string | Buffer, type?: string, extra?: Record<string, string>) => void;

export async function docsRoutes(c: Ctx, v: Viewer, page: Page, send: Send): Promise<void> {
  const path = c.url.pathname.replace(/\/+$/, '') || '/docs';
  const C = docsCenter();
  const nf = () => page('Not found', VD.notFound(C, v), 404);
  if (path === '/docs') {
    const q = (c.url.searchParams.get('q') ?? '').trim().slice(0, 200), cat = c.url.searchParams.get('category') ?? '';
    if (q) return page('Search', VD.searchResults(C, v, q, cat, search(C, v, q, CATEGORIES.includes(cat as Category) ? cat : undefined)));
    if (cat && CATEGORIES.includes(cat as Category)) { c.res.writeHead(303, { location: `/docs/${cat}` }); c.res.end(); return; }
    return page('Documentation', VD.home(C, v));
  }
  const media = /^\/docs\/media\/([a-z0-9-]+\.(webp|png))$/.exec(path);
  if (media) {
    const s = C.shots.find(x => x.file === media[1]);
    if (!s || !canSeeShot(s, v)) return send(404, 'Not found', 'text/plain');
    try {
      const data = await readFile(join(C.root, 'screenshots', s.file));
      return send(200, data, media[2] === 'webp' ? 'image/webp' : 'image/png', { 'cache-control': s.visibility === 'public' ? 'public, max-age=3600' : 'private, max-age=600' });
    } catch { return send(404, 'Not found', 'text/plain'); }
  }
  if (path === '/docs/readiness') return v.kind === 'platform' ? page('Go-live readiness', VD.readiness(C, v, goLive())) : nf();
  if (path === '/docs/screenshots') return v.kind === 'anon' ? nf() : page('Screenshot register', VD.screenshots(C, v));
  if (path === '/docs/releases/go') {
    const d = find(C, v, 'releases', c.url.searchParams.get('v') ?? '');
    if (!d) return nf();
    c.res.writeHead(303, { location: `/docs/releases/${d.slug}` }); c.res.end(); return;
  }
  if (path === '/docs/agents') {
    const d = find(C, v, 'agents', 'workforce');
    if (!d && v.kind === 'anon') return nf(); // the registry is internal until its article is approved for the public
    return page('AI agents and governance', VD.agents(C, v, d, AGENTS, EXECUTABLE));
  }
  const m = /^\/docs\/([a-z]+)(?:\/([a-z0-9-]+)(\.md)?)?$/.exec(path);
  if (!m || !CATEGORIES.includes(m[1] as Category)) return nf();
  const cat = m[1] as Category;
  if (!m[2]) return page(CATEGORY_INFO[cat].title, cat === 'releases' ? VD.releases(C, v) : VD.list(C, v, cat));
  const d = find(C, v, cat, m[2]);
  if (!d) return nf();
  if (m[3]) {
    // Raw source download: approved articles only (drafts are never distributed as files).
    if (d.status !== 'approved') return nf();
    return send(200, `# ${d.title}\n\n${d.body}`, 'text/markdown; charset=utf-8', { 'content-disposition': `attachment; filename="${d.slug}.md"` });
  }
  const vis = visible(C, v);
  const related = d.related.map(id => vis.find(x => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
  const r = VD.article(C, v, d, related);
  return page(r.title, r.body);
}

/** Topbar for an instance that is not ready (public site only): no staff sign-in, since the app is not serving. */
export const docsTopbarPublic = html`<header class="dc-top"><a class="dc-brand" href="/"><img src="/assets/fido-mark.png" alt="" width="28" height="28">Fido</a>
  <span class="dc-top-t">Documentation</span></header>`;
export const docsTopbar = html`<header class="dc-top"><a class="dc-brand" href="/"><img src="/assets/fido-mark.png" alt="" width="28" height="28">Fido</a>
  <span class="dc-top-t">Documentation</span><a class="dc-top-s" href="/app/sign-in">Staff sign-in</a></header>`;
