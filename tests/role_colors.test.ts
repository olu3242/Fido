// Role colour key: each role and the workspace it opens has its own accent; colour follows the workspace
// being viewed; other pages retain the actor's default persona palette. Labels accompany colour.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { handler } from '../src/http/server.ts';
import { world, person, firm, type World } from './helpers.ts';

const ROLES = ['owner', 'manager', 'lawyer', 'intake', 'paralegal', 'finance', 'platform'];
let w: World, srv: Server, base = '';
before(async () => {
  w = await world();
  srv = createServer(handler(w.db, w.blobs));
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
after(async () => { await new Promise(r => srv.close(r)); await w.db.close(); });

async function signIn(p: string, f = 'juniper') {
  const res = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
    body: new URLSearchParams({ person: person(p), firm: firm(f) }) });
  assert.equal(res.status, 303);
  return res.headers.get('set-cookie')!.split(';')[0];
}
const get = async (path: string, cookie?: string) => (await fetch(base + path, { headers: cookie ? { cookie } : {} })).text();
const bodyClass = (h: string) => /<body class="([^"]*)"/.exec(h)![1];

test('every role has a palette whose text passes WCAG AA on its tint, and the hues are distinct', () => {
  const css = readFileSync(new URL('../app/app.css', import.meta.url), 'utf8');
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const seen = new Set<string>();
  for (const r of ROLES) {
    const m = new RegExp(`\\.r-${r}\\{--rc:(#[0-9A-Fa-f]{6});--rc-soft:(#[0-9A-Fa-f]{6});--rc-ink:(#[0-9A-Fa-f]{6})\\}`).exec(css);
    assert.ok(m, `palette for ${r}`);
    assert.ok(ratio(m[3], m[2]) >= 4.5, `${r}: label text on its tint is ${ratio(m[3], m[2]).toFixed(2)}:1`);
    assert.ok(!seen.has(m[1].toUpperCase()), `${r} reuses another role's accent`);
    seen.add(m[1].toUpperCase());
  }
});

test('sign-in: every persona chip is colour-keyed and labelled; a two-role card shows both colours', async () => {
  const h = await get('/app/sign-in');
  const dana = h.slice(h.indexOf(person('dana')), h.indexOf('</li>', h.indexOf(person('dana'))));
  assert.match(dana, /<span class="stripe" aria-hidden="true"><i class="r-(lawyer|owner)"><\/i><i class="r-(lawyer|owner)"><\/i><\/span>/);
  assert.match(dana, /class="chip r-owner"><i aria-hidden="true"><\/i>Owner/);
  assert.match(dana, /class="chip r-lawyer"><i aria-hidden="true"><\/i>Lawyer/);
  assert.match(h, /class="chip r-platform"><i aria-hidden="true"><\/i>Platform admin/);
  assert.ok(!/<span class="chip">/.test(h), 'no unkeyed chips remain');
});

test('colour follows the open workspace, not the person (one person, two roles, two colours)', async () => {
  const dana = await signIn('dana');
  const owner = await get('/app/w/owner', dana);
  assert.match(bodyClass(owner), /\bws r-owner\b/);
  assert.match(owner, /<p class="wsbar"><i aria-hidden="true"><\/i>Owner dashboard<span>Viewing as Owner<\/span><\/p>/);
  const lawyer = await get('/app/w/lawyer', dana);
  assert.match(bodyClass(lawyer), /\bws r-lawyer\b/);
  assert.match(lawyer, /Viewing as Lawyer/);
  assert.match(lawyer, /<a class="wsl r-lawyer" href="\/app\/w\/lawyer" aria-current="page">/);
  assert.match(lawyer, /<a class="wsl r-owner" href="\/app\/w\/owner" >/);
  const matters = await get('/app/matters', dana);
  assert.match(bodyClass(matters), /\bws r-owner\b/, 'other pages retain the default persona theme');
  assert.doesNotMatch(matters, /class="wsbar"/);
});

test('each single-role persona lands in its own colour', async () => {
  for (const [p, ws] of [['priya', 'manager'], ['jordan', 'intake'], ['ava', 'paralegal'], ['rosa', 'finance'], ['sam', 'lawyer']]) {
    const h = await get(`/app/w/${ws}`, await signIn(p));
    assert.match(bodyClass(h), new RegExp(`\\bws r-${ws}\\b`), p);
  }
});
