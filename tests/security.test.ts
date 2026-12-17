// B15: security sweeps over the whole running app, not single routes.
// 1. Crawl every page each persona can reach: no 5xx, restricted, cross-firm and platform walls hold on every page.
// 2. Direct-object sweep: every matter, document revision and invoice ID, requested by every persona.
// 3. CSRF sweep: every form the crawl found refuses cross-origin and token-less posts.
// 4. Hostile input: traversal, injection, reflected markup, oversized bodies, header injection.
// 5. Concurrency: simultaneous duplicate public intake submissions leave one record.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/http/server.ts';
import { firm, person, world, type World } from './helpers.ts';
import { matters, clients } from '../fixtures/workspaces.ts';
import * as PI from '../src/workflow/public_intake.ts';

let w: World, server: Server, base: string;
before(async () => {
  w = await world();
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { server.close(); await w.db.close(); });

async function signIn(p: string, f: string | null = 'juniper'): Promise<string> {
  const r = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base }, body: new URLSearchParams({ person: person(p), firm: f ? firm(f) : '' }) });
  assert.equal(r.status, 303, `sign-in ${p}`);
  return r.headers.get('set-cookie')!.split(';')[0];
}
const get = async (path: string, cookie?: string) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fetch(base + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause;
      if (cause?.code !== 'ECONNRESET' || attempt === 1) throw e;
    }
  }
  throw new Error('unreachable');
};
// Attribute values are decoded once, matching the browser rather than interpreting nested entities.
const unescape = (s: string) => s.replace(/&(?:amp|quot|#39);/g, entity =>
  entity === '&amp;' ? '&' : entity === '&quot;' ? '"' : "'");

test('security crawl fixtures decode attributes once and preserve nested encodings', () => {
  assert.equal(unescape('/app/search?q=&amp;quot;&quot;&amp;#39;&#39;&amp;amp;'),
    '/app/search?q=&quot;"&#39;\'&amp;');
});

type Crawl = { pages: Map<string, { status: number; body: string }>; forms: Set<string> };
const crawls = new Map<string, Crawl>();
async function crawl(cookie: string, limit = 260): Promise<Crawl> {
  const pages = new Map<string, { status: number; body: string }>(), forms = new Set<string>();
  const queue = ['/app'];
  while (queue.length && pages.size < limit) {
    const path = queue.shift()!;
    if (pages.has(path)) continue;
    const r = await get(path, cookie);
    const loc = r.headers.get('location');
    const body = (r.headers.get('content-type') ?? '').startsWith('text/html') ? await r.text() : (await r.arrayBuffer(), '');
    pages.set(path, { status: r.status, body });
    if (loc?.startsWith('/app') && !pages.has(loc)) queue.push(loc);
    for (const [, href] of body.matchAll(/href="(\/app[^"#]*)"/g)) {
      const u = unescape(href);
      if (/^\/app\/(sign-out|firm|mfa)/.test(u) || pages.has(u) || queue.includes(u)) continue;
      queue.push(u);
    }
    for (const [, action] of body.matchAll(/<form[^>]*method="post"[^>]*action="(\/app[^"]*)"/gi)) forms.add(unescape(action));
    for (const [, action] of body.matchAll(/<form[^>]*action="(\/app[^"]*)"[^>]*method="post"/gi)) forms.add(unescape(action));
  }
  return { pages, forms };
}

const clientName = (k: string) => clients.find(c => c.key === k)!.name.replace(/ \(.*$/, '');
const juniperTitles = matters.filter(m => m.firm === 'juniper' && !m.restricted).map(m => m.title);
const cedarTitles = matters.filter(m => m.firm === 'cedar').map(m => m.title);
const RESTRICTED = ['Whitaker', 'Confidential family memo'];
const CEDAR = ['Carla Rivera', ...cedarTitles, 'C-2001'];
const JUNIPER = ['Juniper Row', 'Dana Whitfield', ...juniperTitles, ...RESTRICTED];

const personas: [string, string | null, { see: string[]; never: string[] }][] = [
  ['dana', 'juniper', { see: ['Alvarez estate plan'], never: [...RESTRICTED, ...CEDAR] }],
  ['priya', 'juniper', { see: ['Alvarez estate plan'], never: [...RESTRICTED, ...CEDAR] }],
  ['ortega', 'juniper', { see: [], never: [...RESTRICTED, ...CEDAR] }],
  ['lee', 'juniper', { see: [], never: [...RESTRICTED, ...CEDAR] }],
  ['jordan', 'juniper', { see: [], never: [...RESTRICTED, ...CEDAR] }],
  ['rosa', 'juniper', { see: [], never: [...RESTRICTED, ...CEDAR] }],
  ['sam', 'juniper', { see: ['Whitaker'], never: CEDAR }],
  ['ava', 'juniper', { see: ['Whitaker'], never: CEDAR }],
  ['hank', 'cedar', { see: ['Carla Rivera'], never: JUNIPER }],
  ['morgan', null, { see: [], never: [...RESTRICTED, ...juniperTitles, ...cedarTitles, clientName('alvarez'), 'Carla Rivera'] }],
];

test('crawl: every reachable page for every persona; no server errors; walls hold on every page', async () => {
  let total = 0;
  for (const [p, f, rule] of personas) {
    const c = await crawl(await signIn(p, f));
    crawls.set(p, c);
    total += c.pages.size;
    assert.ok(c.pages.size >= 3, `${p} reached ${c.pages.size} pages`);
    for (const [path, { status, body }] of c.pages) {
      assert.ok(status < 500, `${p} ${path} → ${status}`);
      for (const s of rule.never) assert.ok(!body.includes(s), `${p} saw "${s}" on ${path}`);
    }
    const all = [...c.pages.values()].map(v => v.body).join('\n');
    for (const s of rule.see) assert.ok(all.includes(s), `${p} should see "${s}" somewhere (sweep would be vacuous otherwise)`);
  }
  assert.ok(total >= 200, `crawled ${total} pages`);
});

test('direct-object sweep: every matter, document revision and invoice ID, by every persona', async () => {
  const ms = await w.db.admin.query<{ id: string; firm: string; restricted: boolean; number: string }>(`select id, case when firm_id = $1 then 'juniper' else 'cedar' end firm, restricted, number from matters`, [firm('juniper')]);
  const docs = await w.db.admin.query<{ id: string; matter_id: string }>(`select id, matter_id from documents`);
  const team = new Set((await w.db.admin.query<{ k: string }>(`select matter_id || ':' || person_id k from matter_assignments where ended_at is null`)).map(r => r.k));
  assert.ok(ms.length >= 9 && docs.length >= 3);
  for (const [p, f] of personas) {
    const cookie = await signIn(p, f);
    for (const m of ms) {
      const r = await get(`/app/matters/${m.id}`, cookie);
      const body = await r.text();
      assert.ok(r.status < 500, `${p} ${m.number} → ${r.status}`);
      const mustHide = (f ?? 'platform') !== m.firm || (m.restricted && !team.has(`${m.id}:${person(p)}`));
      if (mustHide) { assert.equal(r.status, 404, `${p} opened ${m.number}`); assert.ok(!body.includes('Whitaker') && !body.includes('Carla')); }
    }
    for (const d of docs) {
      const m = ms.find(x => x.id === d.matter_id)!;
      const mustHide = (f ?? 'platform') !== m.firm || (m.restricted && !team.has(`${m.id}:${person(p)}`));
      const r = await get(`/app/documents/${d.id}/1`, cookie);
      await r.arrayBuffer();
      if (mustHide) assert.equal(r.status, 404, `${p} downloaded a document of ${m.number}`);
      assert.ok(r.status < 500);
    }
  }
  // Non-UUID and unknown IDs are 404, never 500.
  const c = await signIn('dana');
  for (const path of ['/app/matters/00000000-0000-0000-0000-000000000000', '/app/documents/00000000-0000-0000-0000-000000000000/1', '/app/matters/not-a-uuid', '/app/documents/x/1'])
    assert.ok([404, 303].includes((await get(path, c)).status), path);
});

test('CSRF sweep: every form found by the crawl refuses cross-origin and token-less posts, and changes nothing', async () => {
  const forms = new Set<string>();
  for (const c of crawls.values()) for (const f of c.forms) forms.add(f);
  assert.ok(forms.size >= 20, `found ${forms.size} forms`);
  const cookie = await signIn('dana');
  const before = (await w.db.admin.query<{ n: number }>(`select count(*)::int n from audit_events`))[0].n;
  for (const action of forms) {
    const cross = await fetch(base + action, { method: 'POST', redirect: 'manual', headers: { cookie, origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 'x=1' });
    assert.equal(cross.status, 403, `cross-origin ${action}`);
    if (action === '/app/sign-out') continue; // same-origin sign-out needs no token; checked below that a cross-origin one keeps the session
    const noToken = await fetch(base + action, { method: 'POST', redirect: 'manual', headers: { cookie, origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: 'x=1' });
    assert.equal(noToken.status, 403, `no token ${action}`);
    const noOrigin = await fetch(base + action, { method: 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: '_csrf=forged' });
    assert.equal(noOrigin.status, 403, `no origin ${action}`);
  }
  assert.equal((await get('/app/w/owner', cookie)).status, 200, 'a cross-origin sign-out did not end the session');
  const afterN = (await w.db.admin.query<{ n: number }>(`select count(*)::int n from audit_events`))[0].n;
  assert.equal(afterN, before, 'refused posts wrote nothing');
});

test('hostile input: traversal, injection, reflected markup, oversized bodies, header injection', async () => {
  for (const p of ['/assets/..%2f..%2fpackage.json', '/assets/%2e%2e/%2e%2e/package.json', '/assets/....//package.json', '/app/../package.json', '/landing/../.env', '/%2e%2e/db/migrations/001_core.sql'])
    { const r = await get(p); const b = await r.text(); assert.ok([400, 403, 404, 303].includes(r.status), `${p} → ${r.status}`); assert.ok(!b.includes('"dependencies"') && !b.includes('create table'), p); }
  const c = await signIn('dana');
  assert.equal((await get('/app/search?q=a%00b', c)).status, 400, 'NUL refused at the edge, not a database error');
  const nulForm = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base }, body: 'person=a%00&firm=b' });
  assert.equal(nulForm.status, 400);
  for (const q of [`' or 1=1 --`, `%' union select * from persons --`, '"><script>alert(1)</script>', '\u2028\ud83d\ude00', 'Whitaker', 'a'.repeat(5000)]) {
    const r = await get('/app/search?q=' + encodeURIComponent(q), c);
    const b = await r.text();
    assert.equal(r.status, 200, `search ${JSON.stringify(q.slice(0, 20))}`);
    assert.ok(!b.includes('<script>alert(1)</script>'), 'reflected markup is escaped');
    assert.ok(!b.includes('Confidential family memo') && !b.includes('Carla Rivera'), 'search respects walls under injection');
  }
  const big = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base }, body: 'person=' + 'a'.repeat(300_000) });
  assert.equal(big.status, 413, 'oversized form body');
  const bigHook = await fetch(base + '/webhooks/providers/stripe', { method: 'POST', body: 'x'.repeat(300_000) });
  assert.equal(bigHook.status, 413, 'oversized webhook body');
  assert.equal((await get('/healthz')).status, 200, 'the next request after a 413 still works');
  const rid = await fetch(base + '/healthz', { headers: { 'x-request-id': 'abc\r\nset-cookie: x=1'.replace(/\r\n/g, ' ') } });
  assert.ok(!rid.headers.get('set-cookie'));
  assert.notEqual(rid.headers.get('x-request-id'), 'abc set-cookie: x=1', 'malformed request ids are replaced');
  const hook = await fetch(base + '/webhooks/providers/stripe', { method: 'POST', headers: { 'stripe-signature': 't=1,v1=00' }, body: '{}' });
  assert.equal(hook.status, 400, 'unsigned provider webhook refused');
});

test('concurrency: simultaneous duplicate public intake submissions leave exactly one open record', async () => {
  const { setIntakePolicy } = await import('../src/admin/firm.ts');
  const { as } = await import('./helpers.ts');
  const token = (await as(w, 'dana', (q, a) => setIntakePolicy(q, a, true)))!;
  const v = { name: 'Sample Concurrent', email: 'Concurrent.Sample@client.example', phone: '', area: 'estate planning', summary: 'SAMPLE concurrent submission (fictional).' };
  const results = await Promise.all(Array.from({ length: 8 }, () => PI.submit(w.db, token, v).catch(e => 'error: ' + (e as Error).message)));
  assert.equal(results.filter(r => r === 'received').length, 1, JSON.stringify(results));
  assert.ok(results.every(r => r === 'received' || r === 'duplicate'), JSON.stringify(results));
  const rows = await w.db.admin.query<{ n: number }>(`select count(*)::int n from public_intake_submissions where email_norm = 'concurrent.sample@client.example' and status = 'new'`);
  assert.equal(rows[0].n, 1, JSON.stringify(results));
});
