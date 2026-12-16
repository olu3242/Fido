// Documentation center views. Inherits the app's tokens and components (app/app.css: cards, .tg state pills,
// .kpis, .tbl/.rt tables, role chips); the docs-specific rules in app.css only lay these out.
import { html, raw, type Html } from './html.ts';
import { tag, facts, head } from './ui.ts';
import { roleChip } from './views.ts';
import { CATEGORY_INFO, CATEGORIES, canSeeShot, effective, visible, type Category, type Center, type Doc, type Hit, type Shot, type Viewer } from '../docs/content.ts';
import { render, type Heading } from '../docs/markdown.ts';
import type { AgentDef } from '../agents/registry.ts';
import type { GoLiveItem } from '../ops/golive.ts';

export type Section = Category | 'home' | 'readiness' | 'screenshots' | 'search';
const DEMO = 'Demo build · synthetic data';

const statusTag = (d: Doc) => d.status === 'approved' ? tag('Approved', 'ok') : tag('Draft · pending approval', 'warn');
const visTag = (d: Doc) => ({ public: tag('Public', 'info'), staff: tag('Staff only', 'mute'), platform: tag('Platform admins', 'mute') })[effective(d)];
const href = (d: Doc) => `/docs/${d.category}/${d.slug}`;
const shotUrl = (s: Shot) => `/docs/media/${s.file}`;

/** A screenshot from the register; unavailable (not hidden content) when the viewer may not see it. */
export function figure(c: Center, v: Viewer, id: string, alt?: string): string | null {
  const s = c.shots.find(x => x.id === id);
  if (!s) return null;
  // A restricted screenshot in an article the reader may see: say so, without the image or its record.
  if (!canSeeShot(s, v)) return html`<p class="dc-missing dc-restricted">Screenshot available to signed-in staff.</p>`.__html;
  const [w, h] = s.viewport.split('x').map(Number);
  return html`<figure class="dc-fig"><a href="${shotUrl(s)}"><img src="${shotUrl(s)}" alt="${alt || s.alt}" width="${w}" height="${h}" loading="lazy" decoding="async"></a>
    <figcaption>${tag(DEMO, 'info')} <span>${s.title}</span><small>${s.route} · ${s.role} · captured ${s.captured_on} · commit <code>${s.commit.slice(0, 7)}</code></small></figcaption></figure>`.__html;
}

/** Categories offered in navigation. Signed-out readers only see categories with published articles, so no link leads to an empty or 404 section. */
export function navCategories(c: Center, v: Viewer): Category[] {
  if (v.kind !== 'anon') return [...CATEGORIES];
  const vis = visible(c, v);
  return CATEGORIES.filter(cat => vis.some(d => d.category === cat));
}

export function shell(c: Center, v: Viewer, active: Section, inner: Html, toc: Heading[] = []): Html {
  const counts = (cat: Category) => visible(c, v).filter(d => d.category === cat).length;
  const items: [string, string, Section][] = [['/docs', 'Documentation home', 'home'],
    ...navCategories(c, v).map(cat => [`/docs/${cat}`, CATEGORY_INFO[cat].title, cat] as [string, string, Section]),
    ...(v.kind === 'platform' ? [['/docs/readiness', CATEGORY_INFO.readiness.title, 'readiness'] as [string, string, Section]] : []),
    ...(v.kind !== 'anon' ? [['/docs/screenshots', 'Screenshot register', 'screenshots'] as [string, string, Section]] : [])];
  return html`<div class="dc${toc.length ? ' dc-has-toc' : ''}">
  <nav class="dc-nav" aria-label="Documentation sections"><ul>${items.map(([h, l, k]) => html`<li><a href="${h}" ${active === k ? raw('aria-current="page"') : ''}>${l}${CATEGORIES.includes(k as Category) ? html` <span class="dc-n">${counts(k as Category)}</span>` : ''}</a></li>`)}</ul></nav>
  <div class="dc-body">${inner}</div>
  ${toc.length ? html`<aside class="dc-toc" aria-label="On this page"><p class="dc-toc-h">On this page</p><ol>${toc.map(h => html`<li class="l${h.level}"><a href="#${h.id}">${h.text}</a></li>`)}</ol></aside>` : ''}
</div>`;
}

const searchForm = (cats: readonly Category[], q = '', cat = '') => html`<form class="dc-search" role="search" action="/docs" method="get">
  <label for="dcq" class="sr">Search the documentation</label><input id="dcq" name="q" type="search" value="${q}" placeholder="Search guides, procedures and releases">
  <label for="dcc" class="sr">Category</label><select id="dcc" name="category"><option value="">All categories</option>${cats.map(k => html`<option value="${k}" ${k === cat ? raw('selected') : ''}>${CATEGORY_INFO[k].title}</option>`)}</select>
  <button class="btn">Search</button></form>`;

function card(d: Doc): Html {
  return html`<li class="dc-card dc-rv"><a href="${href(d)}"><h3>${d.title}</h3></a><p>${d.summary}</p>
    <p class="dc-meta">${statusTag(d)}${visTag(d)}${d.audience.filter(a => a !== 'all').slice(0, 4).map(a => a === 'platform' || a === 'client' ? tag(a === 'platform' ? 'Platform admin' : 'Client', 'mute') : roleChip(a, ' lite'))}</p>
    <small>Owner: ${d.owner || '—'} · Last reviewed ${d.last_reviewed || '—'}</small></li>`;
}

export function home(c: Center, v: Viewer): Html {
  const vis = visible(c, v);
  const drafts = vis.filter(d => d.status === 'draft').length;
  const recent = [...vis].filter(d => d.category !== 'releases').sort((a, b) => b.last_reviewed.localeCompare(a.last_reviewed)).slice(0, 6);
  const cats: (Category | 'readiness')[] = [...navCategories(c, v), ...(v.kind === 'platform' ? ['readiness' as const] : [])];
  return shell(c, v, 'home', html`<header class="ph dc-hero"><p class="dc-kick">Fido Documentation Center</p><h1>Product, procedures and releases</h1>
    <p>Guides for each role, standard operating procedures, the AI agent workforce and the release record, built from the repository and checked on every change.</p></header>
    ${searchForm(navCategories(c, v))}
    ${v.kind === 'anon' ? html`<aside class="dc-note"><p><strong>Published documentation appears here once a reviewer approves it.</strong> ${vis.length ? '' : 'Nothing has been approved for public release yet.'} ${v.publicSite ? '' : html`Staff can <a href="/app/sign-in">sign in</a> to read drafts and internal procedures their role allows.`}</p></aside>`
      : drafts ? html`<aside class="dc-note"><p><strong>${drafts} draft${drafts === 1 ? '' : 's'} visible to you.</strong> Drafts are generated from the repository and have not been approved for publication; anonymous visitors cannot see them.</p></aside>` : ''}
    <ul class="dc-cats">${cats.map(k => html`<li class="dc-rv"><a href="/docs/${k}"><h2>${CATEGORY_INFO[k].title}</h2><p>${CATEGORY_INFO[k].blurb}</p>
      <small>${k === 'readiness' ? 'Live status · platform admins' : `${vis.filter(d => d.category === k).length} article${vis.filter(d => d.category === k).length === 1 ? '' : 's'}`}</small></a></li>`)}</ul>
    ${recent.length ? html`<section class="card">${head('Recently reviewed')}<ul class="dc-list">${recent.map(d => html`<li><a href="${href(d)}">${d.title}</a> <small>${CATEGORY_INFO[d.category].title} · ${d.last_reviewed}</small></li>`)}</ul></section>` : ''}`);
}

export function list(c: Center, v: Viewer, cat: Category, extra?: Html): Html {
  const docs = visible(c, v).filter(d => d.category === cat);
  return shell(c, v, cat, html`<header class="ph"><h1>${CATEGORY_INFO[cat].title}</h1><p>${CATEGORY_INFO[cat].blurb}</p></header>
    ${searchForm(navCategories(c, v), '', cat)}${extra ?? ''}
    ${docs.length ? html`<ul class="dc-grid">${docs.map(card)}</ul>` : html`<p class="empty">No articles in this section are available to you${v.kind === 'anon' ? ' yet. Published articles appear here once approved' : ''}.</p>`}`);
}

export function releases(c: Center, v: Viewer): Html {
  const docs = visible(c, v).filter(d => d.category === 'releases');
  if (!docs.length) return list(c, v, 'releases');
  return shell(c, v, 'releases', html`<header class="ph"><h1>${CATEGORY_INFO.releases.title}</h1><p>Every entry is derived from a commit or merged pull request on <code>main</code>, with the evidence that exists for it. No semantic version tags exist; identifiers are the build batches and pull requests used in the repository.</p></header>
    <form class="dc-ver" action="/docs/releases/go" method="get"><label for="dcv">Version</label><select id="dcv" name="v">${docs.map(d => html`<option value="${d.slug}">${d.title}</option>`)}</select><button class="btn">Open</button></form>
    <ol class="dc-tl">${docs.map(d => html`<li class="dc-rv"><time>${d.release!.date}</time><div><a href="${href(d)}"><b>${d.title}</b></a> ${statusTag(d)} ${decisionTag(d.release!.decision)}<p>${d.summary}</p>
      <small>${d.release!.pr ? `${d.release!.pr} · ` : ''}merge <code>${d.release!.merge.slice(0, 7)}</code> · ${deployLabel(d.release!.deploy)}</small></div></li>`)}</ol>`);
}
const decisionTag = (d: string) => d === 'GO' ? tag('GO', 'ok') : tag('NO-GO for production', 'bad');
const deployLabel = (s: string) => ({ 'merged-to-main': 'merged to main', 'production-deployed-gated': 'deployed to production; release gate closed', 'preview-only': 'preview only', 'not-deployed': 'not deployed' } as Record<string, string>)[s] ?? s;

export function article(c: Center, v: Viewer, d: Doc, related: Doc[], extra?: Html): { body: Html; title: string } {
  const r = render(d.body, (id, alt) => figure(c, v, id, alt));
  const rel = d.release;
  const ghLink = (sha: string) => html`<a href="https://github.com/olu3242/Fido/commit/${sha}" rel="noopener noreferrer"><code>${sha.slice(0, 7)}</code></a>`;
  const body = shell(c, v, d.category, html`<p class="dc-crumb"><a href="/docs">Documentation</a> / <a href="/docs/${d.category}">${CATEGORY_INFO[d.category].title}</a></p>
    <header class="ph"><h1>${d.title}</h1><p>${d.summary}</p><p class="dc-meta">${statusTag(d)}${visTag(d)}${d.audience.filter(a => !['all', 'platform', 'client'].includes(a)).map(a => roleChip(a, ' lite'))}</p></header>
    ${d.status === 'draft' ? html`<aside class="dc-note dc-draft"><p><strong>Draft, not approved for publication.</strong> Written from the repository sources listed below. A named reviewer must approve it (front matter <code>approved_by</code> and <code>approved_on</code>) before it can be published.</p></aside>` : ''}
    <section class="card dc-facts">${facts([['Owner', d.owner || '—'], ['Last reviewed', d.last_reviewed || '—'], ['Applies to', d.version || '—'],
      ...(d.status === 'approved' ? [['Approved', `${d.approved_by} · ${d.approved_on}`] as [string, string]] : []),
      ...(rel ? [['Date', rel.date], ['Merge commit', ghLink(rel.merge)], ['Pull request', rel.pr ? html`<a href="https://github.com/olu3242/Fido/pull/${rel.pr.replace(/\D/g, '')}" rel="noopener noreferrer">${rel.pr}</a>` : 'Direct commit to main'],
        ['Deployment', deployLabel(rel.deploy)], ['Decision', decisionTag(rel.decision)]] as [string, Html | string][] : [])])}
      <p class="dc-actions"><button class="btn sm" type="button" onclick="window.print()">Print</button>${d.status === 'approved' ? html` <a class="btn sm" href="${href(d)}.md" download>Download (Markdown)</a>` : ''}</p></section>
    ${extra ?? ''}
    <article class="card dc-art">${raw(r.html)}</article>
    ${rel ? html`<section class="card">${head('Release evidence')}${facts([
      ['Migrations', rel.migrations.length ? html`${rel.migrations.map(m => html`<code>${m}</code> `)}` : 'None'],
      ['Tests', rel.tests.length ? html`<ul class="dc-list">${rel.tests.map(t => html`<li>${t}</li>`)}</ul>` : 'No recorded run'],
      ['Evidence', rel.evidence.length ? html`<ul class="dc-list">${rel.evidence.map(e => /^https:\/\//.test(e) ? html`<li><a href="${e}" rel="noopener noreferrer">${e.replace('https://github.com/olu3242/Fido/', '')}</a></li>` : html`<li>${e}</li>`)}</ul>` : 'None recorded']])}</section>` : ''}
    ${related.length ? html`<section class="card">${head('Related articles')}<ul class="dc-list">${related.map(x => html`<li><a href="${href(x)}">${x.title}</a> <small>${CATEGORY_INFO[x.category].title}</small></li>`)}</ul></section>` : ''}
    <section class="card dc-hist">${head('Sources and revision history')}${facts([
      ...(v.kind === 'anon' ? [] : [['Sources', d.sources.length ? html`${d.sources.map(s => html`<code>${s}</code> `)}` : '—']] as [string, Html | string][]),
      ['Requirements', d.requirements.length ? d.requirements.join(', ') : '—'],
      ['Revisions', d.revisions.length ? html`<ol class="dc-list">${d.revisions.map(x => html`<li>${x}</li>`)}</ol>` : '—']])}</section>`, r.headings);
  return { body, title: d.title };
}

export function searchResults(c: Center, v: Viewer, q: string, cat: string, hits: Hit[]): Html {
  return shell(c, v, 'search', html`<header class="ph"><h1>Search</h1><p>${hits.length} result${hits.length === 1 ? '' : 's'} for “${q}”${cat ? ` in ${CATEGORY_INFO[cat as Category]?.title ?? cat}` : ''}. Only articles you are allowed to read are searched.</p></header>
    ${searchForm(navCategories(c, v), q, cat)}
    ${hits.length ? html`<ol class="dc-hits">${hits.map(h => html`<li class="dc-rv"><a href="${href(h.doc)}"><b>${h.doc.title}</b></a> <small>${CATEGORY_INFO[h.doc.category].title}</small> ${statusTag(h.doc)}<p>${h.snippet}</p></li>`)}</ol>` : html`<p class="empty">No matching articles.</p>`}`);
}

export function agents(c: Center, v: Viewer, d: Doc | null, defs: AgentDef[], executable: string[]): Html {
  const table = html`<section class="card">${head('Agent registry (live from the code)', html`<span class="hint">${defs.length} agents</span>`)}
    <p class="hint">Read from <code>src/agents/registry.ts</code> at request time, so it cannot drift from what runs. Agents only propose; the kinds marked “executes after approval” run as commands only after a person with a reviewer role approves the exact proposal and evidence revision.</p>
    <table class="tbl rt"><thead><tr><th>Agent</th><th>Purpose</th><th>Triggers</th><th>Tools (scoped)</th><th>Proposals</th></tr></thead><tbody>
    ${defs.map(a => html`<tr><td data-label="Agent"><b>${a.name}</b><small><code>${a.key}</code> · v${a.version}</small></td><td data-label="Purpose">${a.purpose}</td>
      <td data-label="Triggers">${a.triggers.map(t => html`<code>${t}</code> `)}</td><td data-label="Tools">${a.tools.map(t => html`<code>${t}</code> `)}</td>
      <td data-label="Proposals">${a.kinds.map(k => html`<span class="dc-kind"><code>${k}</code> ${executable.includes(k) ? tag('executes after approval', 'info') : tag('information only', 'mute')}</span>`)}</td></tr>`)}
    </tbody></table></section>`;
  if (!d) return shell(c, v, 'agents', html`<header class="ph"><h1>${CATEGORY_INFO.agents.title}</h1></header>${table}`);
  return article(c, v, d, [], table).body;
}

const GROUPS: [GoLiveItem['status'], string, 'warn' | 'bad' | 'info'][] = [['missing_settings', 'Missing settings', 'warn'], ['ready_to_probe', 'Settings present, awaiting contract probe', 'info'],
  ['decision_needed', 'Decisions needed', 'warn'], ['legal_review', 'Legal review', 'warn'], ['certification_required', 'Certification', 'bad']];
export function readiness(c: Center, v: Viewer, items: GoLiveItem[]): Html {
  return shell(c, v, 'readiness', html`<header class="ph"><h1>${CATEGORY_INFO.readiness.title}</h1><p>Live status from <code>src/ops/golive.ts</code> for this deployment: ${items.length} blocked items. Settings are shown by name with whether they are set; values are never read into this page. Nothing here changes a mode or approves anything.</p></header>
    <p class="dc-meta">${GROUPS.map(([s, l, t]) => { const n = items.filter(i => i.status === s).length; return n ? tag(`${n} ${l.toLowerCase()}`, t) : ''; })}</p>
    <p><a class="btn sm" href="/app/platform/readiness">Open the operator view</a></p>
    ${GROUPS.map(([s, label, tone]) => { const g = items.filter(i => i.status === s); return g.length ? html`<section class="card dc-rv">${head(label, tag(String(g.length), tone))}
      <table class="tbl rt"><thead><tr><th>Gap</th><th>Item</th><th>Needs</th><th>Settings</th></tr></thead><tbody>${g.map(i => html`<tr><td data-label="Gap">${i.gap}</td><td data-label="Item"><b>${i.title}</b><small>Mode: ${i.mode}</small></td>
        <td data-label="Needs">${i.needs}<small>${i.who}</small></td><td data-label="Settings">${i.settings.length ? html`<ul class="gl-set">${i.settings.map(s => html`<li><code>${s.name}</code> ${s.set ? tag('set', 'ok') : tag('missing', 'mute')}</li>`)}</ul>` : html`<span class="muted">No setting unblocks this</span>`}</td></tr>`)}</tbody></table></section>` : ''; })}`);
}

export function screenshots(c: Center, v: Viewer): Html {
  const shots = c.shots.filter(s => canSeeShot(s, v));
  return shell(c, v, 'screenshots', html`<header class="ph"><h1>Screenshot register</h1><p>Every screenshot is captured from the demo application on synthetic data by <code>scripts/docs_screenshots.ts</code>. Each record names the route, the persona's role, the capture date and the commit it was captured from.</p></header>
    <div class="dc-gallery">${shots.map(s => raw(figure(c, v, s.id)!))}</div>`);
}

export const notFound = (c: Center, v: Viewer) => shell(c, v, 'home', html`<header class="ph"><h1>Not found</h1><p>This page does not exist or is not available to you.</p></header><p><a href="/docs">Documentation home</a></p>`);
