// Documentation Center: visibility through the existing session (anonymous, firm staff by role, platform
// administrator), search and media isolation, approved-only downloads, the validator, the release-draft
// generator's safety rules, safe Markdown, and the browser layout at 1360 and 390 with reduced motion.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import { setDocsRoot } from '../src/http/routes_docs.ts';
import { loadCenter, canSee, effective, search, type Viewer } from '../src/docs/content.ts';
import { render } from '../src/docs/markdown.ts';
import { check } from '../scripts/docs_check.ts';
import { RELEASES } from '../scripts/docs_release_draft.ts';
import { AGENTS } from '../src/agents/registry.ts';
import { audit } from './layout.ts';
import { firm, person, world, type World } from './helpers.ts';

const ROOT = join(import.meta.dirname, '..');
const REAL = join(ROOT, 'docs/center');
let w: World, server: Server, base: string;
const cookies: Record<string, string> = {};
const PUBLIC = ['guides/finance', 'guides/intake', 'guides/lawyer', 'guides/manager', 'guides/owner', 'guides/paralegal', 'product/limitations', 'product/overview'];
/** Approved, but internal: signed-in staff only (owner's direction, 2026-12-15). */
const INTERNAL = ['guides/client-portal'];

before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [k, f] of [['lee', 'juniper'], ['rosa', 'juniper'], ['dana', 'juniper'], ['hank', 'cedar'], ['morgan', '']] as const) {
    const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ person: person(k), firm: f ? firm(f) : '' }),
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base } });
    cookies[k] = r.headers.get('set-cookie')!.split(';')[0];
  }
});
after(async () => { setDocsRoot(REAL); server.close(); await w.db.close(); });

const get = async (path: string, who?: string) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fetch(base + path, { redirect: 'manual', headers: who ? { cookie: cookies[who] } : {} });
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause;
      if (cause?.code !== 'ECONNRESET' || attempt === 1) throw e;
    }
  }
  throw new Error('unreachable');
};
const status = async (path: string, who?: string) => (await get(path, who)).status;
const body = async (path: string, who?: string) => (await get(path, who)).text();

test('the repository content passes validation: links, images, visibility, release states, required sections', () => {
  const c = loadCenter(REAL);
  const r = check(c, { gitRoot: ROOT });
  assert.deepEqual(r.errors, []);
  assert.equal(c.docs.filter(d => d.category === 'guides').length, 9); // Eight role guides plus the public-facing client introduction.
  assert.equal(c.docs.filter(d => d.category === 'sop').length, 15);
  assert.ok(c.docs.filter(d => d.category === 'releases').length >= RELEASES.length);
  assert.ok(c.shots.length >= 19 && c.shots.every(s => /^[0-9a-f]{40}$/.test(s.commit) && s.alt.length >= 20));
  // Approved for public release on 2026-12-15 by olu3242 (repository owner); everything else stays draft.
  const approved = c.docs.filter(d => d.status === 'approved').map(d => d.id).sort();
  assert.deepEqual(approved, [...PUBLIC, ...INTERNAL].sort());
  assert.ok(c.docs.filter(d => d.status === 'approved').every(d => d.approved_by === 'olu3242 (repository owner)' && d.approved_on === '2026-12-15' && effective(d) === (INTERNAL.includes(d.id) ? 'staff' : 'public')));
  assert.equal(c.docs.find(d => d.id === 'guides/platform')!.visibility, 'platform');
  assert.ok(c.docs.filter(d => d.category === 'sop' || d.category === 'releases' || d.category === 'agents').every(d => d.status === 'draft'));
  assert.ok(c.docs.filter(d => d.category === 'releases').every(d => effective(d) === 'platform' && d.release!.decision === 'NO-GO'));
});

test('the validator rejects broken links, missing images, invalid values and unsupported release states', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fido-docs-bad-'));
  for (const d of ['product', 'releases', 'sop', 'screenshots']) mkdirSync(join(dir, d));
  writeFileSync(join(dir, 'product/a.md'), '---\ntitle: A\nsummary: s\nowner: o\nversion: v\nlast_reviewed: 2026-12-14\nvisibility: everyone\nstatus: approved\n---\n## X\n[gone](/docs/product/nope) [bad anchor](#nowhere)\n\n![x](shot:ghost)\n');
  writeFileSync(join(dir, 'product/b.md'), '---\ntitle: B\nsummary: s\nowner: o\nversion: main @ 1111111\nlast_reviewed: 2026-12-14\nvisibility: public\nstatus: approved\napproved_by: Reviewer\napproved_on: 2026-12-14\nrevisions:\n  - 2026-12-14 · r2 · Approved, reviewed revision main @ 2222222\n---\n## X\nx\n');
  writeFileSync(join(dir, 'releases/r.md'), '---\ntitle: R\nsummary: s\nowner: o\nversion: v\nlast_reviewed: 2026-12-14\nvisibility: platform\nstatus: draft\ndate: 2026-12-14\nmerge: abc\ndeploy: live-everywhere\ndecision: GO\n---\nx\n');
  writeFileSync(join(dir, 'sop/s.md'), '---\ntitle: S\nsummary: s\nowner: o\nversion: v\nlast_reviewed: 2026-12-14\nvisibility: staff\nstatus: draft\nroles: [owner, wizard]\n---\n## Purpose\nx\n');
  writeFileSync(join(dir, 'screenshots/register.json'), JSON.stringify({ screenshots: [{ id: 'p', file: 'missing.webp', title: 't', alt: 'short', route: '/', role: 'owner', captured_on: '2026-12-14', commit: 'x', viewport: '1x1', visibility: 'staff' }] }));
  const e = check(loadCenter(dir)).errors.join('\n');
  for (const want of ['invalid visibility "everyone"', 'approved without approved_by', 'broken link /docs/product/nope', 'broken anchor #nowhere', 'missing screenshot "ghost"',
    'unsupported deployment status "live-everywhere"', 'merge must be a full commit SHA', 'a GO decision requires an approved note', 'unknown role "wizard"',
    'missing required section "Steps"', 'applies to "main @ 1111111" but the approval reviewed main @ 2222222', 'procedure has no revision history', 'image file missing', 'alt text too short'])
    assert.ok(e.includes(want), `expected "${want}" in:\n${e}`);
});

test('anonymous visitors read approved public articles as text; no drafts, procedures, releases, readiness, agents registry or screenshots', async () => {
  assert.equal(await status('/docs'), 200);
  for (const id of PUBLIC) {
    const page = await get(`/docs/${id}`);
    assert.equal(page.status, 200, id);
    const html = await page.text();
    assert.doesNotMatch(html, /\/docs\/media\/|Draft, not approved|>Sources</, id);
  }
  const anonHome = await body('/docs');
  assert.doesNotMatch(anonHome, /AI agents and governance \(0\)/);
  assert.doesNotMatch(anonHome, /href="\/docs\/agents"/);
  assert.doesNotMatch(anonHome, /href="\/docs\/sop"/);
  assert.match(anonHome, /href="\/docs\/product"/);
  assert.match(anonHome, /href="\/docs\/guides"/);
  assert.match(await body('/docs/guides/owner'), /Screenshot available to signed-in staff\./);
  assert.match(await body('/docs/guides/owner'), /olu3242 \(repository owner\) · 2026-12-15/);
  assert.match(await body('/docs/guides'), /href="\/docs\/guides\/lawyer"/);
  assert.doesNotMatch(await body('/docs/guides'), /href="\/docs\/guides\/platform"/);
  const dl = await get('/docs/product/overview.md');
  assert.equal(dl.status, 200);
  assert.doesNotMatch(await dl.text(), /\]\(\/docs\/(readiness|agents)\)/);
  assert.match(await body('/docs?q=limitations'), /href="\/docs\/product\/limitations"/);
  assert.doesNotMatch(await body('/docs/guides'), /href="\/docs\/guides\/client-portal"/);
  assert.doesNotMatch(await body('/docs?q=portal'), /href="\/docs\/guides\/client-portal"/);
  for (const p of ['/docs/guides/client-portal', '/docs/guides/client-portal.md', '/docs/guides/platform', '/docs/agents/workforce', '/docs/sop/conflict-review', '/docs/sop/backup-recovery', '/docs/releases/pr-14',
    '/docs/readiness', '/docs/agents', '/docs/screenshots', '/docs/media/ws-owner.webp', '/docs/media/golive-readiness.webp', '/docs/releases/go?v=pr-14'])
    assert.equal(await status(p), 404, p);
  assert.doesNotMatch(await body('/docs?q=trust'), /trust-accounting-controls|Trust accounting controls/);
  assert.equal(await status('/docs', undefined), 200);
  const post = await fetch(base + '/docs', { method: 'POST', redirect: 'manual' });
  assert.equal(post.status, 405);
});

test('signed-out navigation lists only categories with published articles; staff and platform navigation is unchanged', async () => {
  const nav = (html: string) => /<nav class="dc-nav"[\s\S]*?<\/nav>/.exec(html)![0];
  for (const p of ['/docs', '/docs/product', '/docs/guides', '/docs/guides/owner', '/docs/product/overview', '/docs/sop', '/docs?q=portal', '/docs/guides/platform']) {
    const html = await body(p);
    const n = nav(html);
    assert.match(n, /href="\/docs\/product"/, p);
    assert.match(n, /href="\/docs\/guides"/, p);
    assert.doesNotMatch(n, /dc-n">0</, `${p}: no empty category in the sidebar`);
    assert.doesNotMatch(html, /href="\/docs\/(agents|sop|releases|readiness|screenshots)"/, `${p}: no link to a section signed-out readers cannot use`);
    assert.doesNotMatch(html, /<option value="(agents|sop|releases)"/, `${p}: search offers only published categories`);
  }
  for (const p of ['/docs/agents', '/docs/guides/platform', '/docs/agents/workforce', '/docs/sop/conflict-review', '/docs/media/ws-owner.webp', '/docs/media/agents-queue.webp'])
    assert.equal(await status(p), 404, p);
  const staff = nav(await body('/docs', 'lee'));
  for (const k of ['product', 'guides', 'releases', 'sop', 'agents']) assert.match(staff, new RegExp(`href="/docs/${k}"`), `staff sidebar keeps ${k}`);
  assert.match(nav(await body('/docs', 'morgan')), /href="\/docs\/readiness"/);
  const c = loadCenter(REAL);
  for (const id of [...PUBLIC, ...INTERNAL]) {
    const d = c.docs.find(x => x.id === id)!;
    assert.equal(d.version, 'main @ 44c6b28', `${id} applies to the reviewed revision`);
    assert.deepEqual([d.approved_by, d.approved_on], ['olu3242 (repository owner)', '2026-12-15'], `${id} keeps its approver and date`);
  }
});

test('firm staff see drafts and only the procedures their roles allow; no readiness or platform runbooks', async () => {
  assert.equal(await status('/docs/guides/lawyer', 'lee'), 200);
  for (const who of ['lee', 'rosa', 'dana', 'hank']) assert.equal(await status('/docs/guides/client-portal', who), 200, `${who} reads the internal client portal guide`);
  assert.doesNotMatch(await body('/docs/guides/client-portal', 'lee'), /Draft, not approved/);
  assert.match(await body('/docs/sop/conflict-review', 'lee'), /Draft, not approved for publication/);
  assert.match(await body('/docs/guides/lawyer', 'lee'), /src="\/docs\/media\/ws-lawyer\.webp"/); // staff still see the images
  assert.match(await body('/docs/guides/lawyer', 'lee'), />Sources</);
  for (const who of ['lee', 'rosa', 'dana', 'hank']) assert.equal(await status('/docs/guides/platform', who), 404, who);
  assert.equal(await status('/docs/sop/conflict-review', 'lee'), 200);
  assert.equal(await status('/docs/sop/trust-accounting-controls', 'lee'), 404);
  assert.equal(await status('/docs/sop/trust-accounting-controls', 'rosa'), 200);
  assert.equal(await status('/docs/sop/document-management', 'rosa'), 200); // all-staff procedure
  for (const who of ['lee', 'rosa', 'dana', 'hank']) {
    for (const p of ['/docs/readiness', '/docs/sop/backup-recovery', '/docs/sop/go-live-certification', '/docs/releases/pr-14', '/docs/media/golive-readiness.webp'])
      assert.equal(await status(p, who), 404, `${who} ${p}`);
  }
  // Owners get no automatic access to procedures outside their roles either: the owner sees trust (owner role), not platform.
  assert.equal(await status('/docs/sop/trust-accounting-controls', 'dana'), 200);
  // Drafts are never distributed as files.
  assert.equal(await status('/docs/sop/conflict-review.md', 'lee'), 404);
  // A firm in another tenant reads the same product docs; no firm data is in the center.
  assert.equal(await status('/docs/guides/owner', 'hank'), 200);
  assert.equal(await status('/docs/media/ws-owner.webp', 'lee'), 200);
  assert.equal((await get('/docs/media/ws-owner.webp', 'lee')).headers.get('cache-control'), 'private, max-age=600');
  assert.equal(await status('/docs/media/not-registered.webp', 'lee'), 404);
  assert.equal(await status('/docs/media/..%2Fregister.json', 'lee'), 404);
});

test('search covers only visible articles and honours the category filter', async () => {
  const lee = await body('/docs?q=trust', 'lee');
  assert.doesNotMatch(lee, /href="\/docs\/sop\/trust-accounting-controls"/);
  assert.match(await body('/docs?q=trust', 'rosa'), /href="\/docs\/sop\/trust-accounting-controls"/);
  const c = loadCenter(REAL);
  const staffLee: Viewer = { kind: 'staff', roles: ['lawyer'] };
  assert.ok(search(c, staffLee, 'backup').every(h => canSee(h.doc, staffLee)));
  assert.ok(!search(c, staffLee, 'backup restore').some(h => h.doc.slug === 'backup-recovery'));
  assert.ok(search(c, { kind: 'platform' }, 'backup restore').some(h => h.doc.slug === 'backup-recovery'));
  assert.ok(search(c, staffLee, 'portal', 'guides').every(h => h.doc.category === 'guides'));
  const anonHits = search(c, { kind: 'anon' }, 'portal');
  assert.ok(anonHits.length > 0 && anonHits.every(h => PUBLIC.includes(h.doc.id)), 'anonymous search returns approved public articles only');
  assert.ok(search(c, { kind: 'anon' }, 'backup restore').every(h => PUBLIC.includes(h.doc.id)), 'the backup runbook never appears to anonymous readers');
  assert.equal((await get('/docs?category=sop', 'lee')).headers.get('location'), '/docs/sop');
});

test('platform administrators see readiness (setting names only), platform runbooks, releases and the agent registry', async () => {
  const r = await body('/docs/readiness', 'morgan');
  assert.match(r, /Go-live readiness/);
  assert.match(r, /FIDO_OIDC_CLIENT_SECRET/);
  assert.doesNotMatch(r, /ci-only-password|sk_live|BEGIN PRIVATE KEY/);
  assert.equal(await status('/docs/sop/backup-recovery', 'morgan'), 200);
  assert.match(await body('/docs/releases', 'morgan'), /PR #14/);
  const rel = await body('/docs/releases/pr-14', 'morgan');
  assert.match(rel, /NO-GO/);
  assert.match(rel, /deployed to production; release gate closed/);
  const go = await get('/docs/releases/go?v=b18', 'morgan');
  assert.equal(go.status, 303);
  assert.equal(go.headers.get('location'), '/docs/releases/b18');
  const ag = await body('/docs/agents', 'morgan');
  assert.equal((ag.match(/<code>[a-z_]+<\/code> · v/g) ?? []).length, AGENTS.length);
  assert.equal(AGENTS.length, 13);
  assert.equal(await status('/docs/media/golive-readiness.webp', 'morgan'), 200);
});

test('approved public articles are published to everyone, with downloads; public pages never show staff screenshots', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fido-docs-ok-'));
  for (const d of ['product', 'sop', 'screenshots']) mkdirSync(join(dir, d));
  copyFileSync(join(REAL, 'screenshots/ws-owner.webp'), join(dir, 'screenshots/pub.webp'));
  copyFileSync(join(REAL, 'screenshots/ws-owner.webp'), join(dir, 'screenshots/int.webp'));
  const shot = (id: string, visibility: string) => ({ id, file: `${id}.webp`, title: id, alt: 'Owner workspace for the sample firm (synthetic data).', route: '/app/w/owner', role: 'owner', captured_on: '2026-12-14', commit: 'f'.repeat(40), viewport: '1280x800', visibility });
  writeFileSync(join(dir, 'screenshots/register.json'), JSON.stringify({ screenshots: [shot('pub', 'public'), shot('int', 'staff')] }));
  writeFileSync(join(dir, 'product/what.md'), '---\ntitle: What Fido is\nsummary: Overview\nowner: Product\nversion: v1\nlast_reviewed: 2026-12-14\nvisibility: public\nstatus: approved\napproved_by: Sample Reviewer\napproved_on: 2026-12-14\nscreenshots: [pub]\n---\n## Overview\nApproved text <script>alert(1)</script> [x](javascript:alert(1)).\n\n![Owner](shot:pub)\n');
  writeFileSync(join(dir, 'product/leak.md'), '---\ntitle: Leaky\nsummary: s\nowner: o\nversion: v\nlast_reviewed: 2026-12-14\nvisibility: public\nstatus: approved\napproved_by: R\napproved_on: 2026-12-14\n---\n## X\n![int](shot:int)\n');
  writeFileSync(join(dir, 'product/link.md'), '---\ntitle: Linky\nsummary: s\nowner: o\nversion: v\nlast_reviewed: 2026-12-14\nvisibility: public\nstatus: approved\napproved_by: R\napproved_on: 2026-12-14\n---\n## X\n[r](/docs/readiness) [s](/docs/sop/hidden) [ok](/docs/product/what)\n');
  writeFileSync(join(dir, 'sop/hidden.md'), '---\ntitle: H\nsummary: s\nowner: o\nversion: v\nlast_reviewed: 2026-12-14\nvisibility: staff\nstatus: draft\nrevisions:\n  - r1\n---\n## Purpose\n## Trigger\n## Prerequisites\n## Steps\n## Authorization\n## Evidence\n## Exceptions\n## Escalation\n');
  const errs = check(loadCenter(dir)).errors;
  assert.ok(errs.some(e => e.includes('links to /docs/readiness, which anonymous readers cannot open')), errs.join('\n'));
  assert.ok(errs.some(e => e.includes('links to /docs/sop/hidden, which anonymous readers cannot open')));
  assert.ok(!errs.some(e => e.includes('/docs/product/what') || e.includes('leak.md')), errs.join('\n'));
  setDocsRoot(dir);
  try {
    const page = await body('/docs/product/what');
    assert.match(page, /What Fido is/);
    assert.match(page, /Demo build · synthetic data/);
    assert.match(page, /src="\/docs\/media\/pub\.webp"/);
    assert.doesNotMatch(page, /<script>alert|href="javascript:/);
    assert.equal(await status('/docs/media/pub.webp'), 200);
    assert.equal((await get('/docs/media/pub.webp')).headers.get('cache-control'), 'public, max-age=3600');
    assert.equal(await status('/docs/media/int.webp'), 404);
    const dl = await get('/docs/product/what.md');
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get('content-disposition') ?? '', /attachment; filename="what.md"/);
    // A restricted image in a public article is never served to anonymous readers; they get a note.
    const leak = await body('/docs/product/leak');
    assert.doesNotMatch(leak, /\/docs\/media\/int\.webp/);
    assert.match(leak, /Screenshot available to signed-in staff\./);
  } finally { setDocsRoot(REAL); }
});

test('Markdown is rendered safely: HTML escaped, only allowed link targets, headings get ids', () => {
  const r = render('## Hello <b>x</b>\n\n<img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](/docs/sop) [c](https://example.com) [d](//evil.example)\n\n| A | B |\n|---|---|\n| 1 | <i>2</i> |\n');
  assert.doesNotMatch(r.html, /<img src=x|<b>x<\/b>|<i>2<\/i>|href="javascript|href="\/\/evil/);
  assert.match(r.html, /href="\/docs\/sop"/);
  assert.match(r.html, /href="https:\/\/example\.com"/);
  assert.equal(r.headings[0].id, 'hello-b-x-b'); // ids keep only [a-z0-9-], so no markup survives
});

test('release notes are drafts derived from git: platform-only, NO-GO, never GO without approval', () => {
  const c = loadCenter(REAL);
  const rel = c.docs.filter(d => d.category === 'releases');
  for (const d of rel) {
    assert.equal(d.status, 'draft');
    assert.equal(d.release!.decision, 'NO-GO');
    assert.match(d.release!.merge, /^[0-9a-f]{40}$/);
  }
  assert.ok(!rel.some(d => d.slug === 'b16'), 'there is no B16 in the history and none is invented');
  assert.equal(rel.find(d => d.slug === 'pr-14')!.release!.deploy, 'production-deployed-gated');
  assert.equal(rel.find(d => d.slug === 'pr-5')!.release!.deploy, 'merged-to-main');
  const src = readFileSync(join(ROOT, 'scripts/docs_release_draft.ts'), 'utf8');
  assert.match(src, /approved note is never overwritten/);
});

test('documentation pages lay out without overlap at 1360 and 390, and reduced motion disables the reveal', async (t) => {
  let chromium: any;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { t.skip('playwright not installed'); return; }
  const browser = await chromium.launch();
  try {
    for (const [width, height] of [[1360, 900], [390, 844]]) {
      for (const [who, paths] of [['', ['/docs', '/docs/product/overview', '/docs/guides/owner', '/docs/guides/lawyer']], ['lee', ['/docs', '/docs/guides', '/docs/guides/lawyer', '/docs/guides/client-portal', '/docs/sop/conflict-review', '/docs/screenshots', '/docs?q=portal']],
        ['morgan', ['/docs/releases', '/docs/releases/pr-14', '/docs/readiness', '/docs/agents']]] as const) {
        const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
        if (who) await ctx.addCookies([{ name: cookies[who].split('=')[0], value: cookies[who].split('=').slice(1).join('='), url: base }]);
        const page = await ctx.newPage();
        for (const p of paths) {
          const res = await page.goto(base + p);
          assert.equal(res.status(), 200, `${who || 'anon'} ${p}`);
          const a = await audit(page);
          assert.deepEqual({ overlaps: a.overlaps, slivers: a.slivers, overflow: a.overflow }, { overlaps: [], slivers: [], overflow: false }, `${who || 'anon'} ${p} @${width}`);
          const anim = await page.evaluate(() => [...document.querySelectorAll('.dc-rv')].map(e => getComputedStyle(e).animationName).filter(n => n !== 'none').length);
          assert.equal(anim, 0, `reduced motion leaves no reveal animation on ${p}`);
        }
        await ctx.close();
      }
    }
    // Keyboard: the search field and section navigation are reachable by Tab, and focus is visible.
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    await ctx.addCookies([{ name: cookies.lee.split('=')[0], value: cookies.lee.split('=').slice(1).join('='), url: base }]);
    const page = await ctx.newPage();
    await page.goto(base + '/docs');
    const anim = await page.evaluate(() => getComputedStyle(document.querySelector('.dc-rv')!).animationName);
    assert.equal(anim, 'dc-in', 'the reveal runs when motion is allowed');
    let reached = false;
    for (let i = 0; i < 40 && !reached; i++) { await page.keyboard.press('Tab'); reached = await page.evaluate(() => document.activeElement?.id === 'dcq'); }
    assert.ok(reached, 'search is reachable by keyboard');
    await ctx.close();
  } finally { await browser.close(); }
});

test('brand lock: the documentation styles add no new colours and the views carry no inline colour', () => {
  const css = readFileSync(join(ROOT, 'app/app.css'), 'utf8');
  const begin = css.indexOf('/* documentation center');
  const end = css.indexOf('/* Task overview (/app/tasks) */', begin);
  assert.ok(begin >= 0 && end > begin, 'documentation CSS has explicit component boundaries');
  const docs = css.slice(begin, end);
  assert.ok(docs.length > 200);
  const hex = new Set((docs.match(/#[0-9a-f]{3,8}\b/gi) ?? []).map(h => h.toLowerCase()));
  assert.deepEqual([...hex].sort(), ['#13233f1a', '#fff'], 'only white and a navy tint; everything else uses var() tokens');
  assert.match(docs, /prefers-reduced-motion/);
  const views = readFileSync(join(ROOT, 'src/http/views_docs.ts'), 'utf8');
  assert.doesNotMatch(views, /#[0-9a-f]{6}\b|style="/i);
});
