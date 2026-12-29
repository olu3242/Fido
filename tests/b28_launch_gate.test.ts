// B28: guard public legal review source and build-output contracts.
// This checks static security invariants only, not hosted acceptance or counsel approval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

test('legal drafts cannot masquerade as an effective policy', () => {
  for (const path of ['landing/privacy.html', 'landing/terms.html']) {
    const source = read(path);
    assert.match(source, /<meta name="robots" content="noindex,nofollow">/);
    assert.match(source, /Not yet legally approved or effective\./);
    assert.match(source, /Draft for review/);
  }
  assert.match(read('src/platform/waitlist.ts'), /PRIVACY_VERSION = 'draft-[^']+\(not yet published\)'/);
});

test('all public legal pages are packaged with the function and cannot be silently omitted', () => {
  const build = read('scripts/vercel_build.mjs');
  assert.match(build, /const PUBLIC_HTML = \['index\.html', 'tour\.html', 'privacy\.html', 'terms\.html'\]/);
  assert.match(build, /missingPublicFiles/);
  assert.match(build, /static\/assets\/legal-review\.css/);
  const routes = read('src/http/server.ts');
  assert.match(routes, /path === '\/privacy' \|\| path === '\/terms'/);
  assert.match(routes, /Method not allowed/);
});

test('public demo collects only business fields and carries confidentiality guidance', () => {
  const view = read('src/http/views_demo.ts');
  assert.match(view, /confidential case details/);
  assert.match(view, /not consent to marketing/);
  assert.match(view, /href="\/privacy"/);
  assert.match(view, /href="\/terms"/);
  const lead = read('src/platform/waitlist.ts');
  assert.match(lead, /const email = s\('email'/);
  assert.match(lead, /if \(f\.get\('privacy'\) !== 'yes'\)/);
  assert.match(lead, /Only categorical business context is collected/);
});

test('release gates remain explicit and live deployment is not implied', () => {
  const gate = read('docs/FIDO_LAUNCH_PRIVACY_GATE.md');
  assert.match(gate, /production NO-GO/i);
  const privacy = read('landing/privacy.html');
  assert.doesNotMatch(privacy, /SOC 2 certified|ISO 27001 certified|generally available now/i);
});
