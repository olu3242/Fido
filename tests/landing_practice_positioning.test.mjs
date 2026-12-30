// Keep the browser-local public tour in sync with the governed starter catalog.
// This contract does not require a browser, a network connection or a database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STARTERS, PRACTICE_AREA_KEYS } from '../src/practice/starters.ts';

const tour = readFileSync(new URL('../landing/tour.html', import.meta.url), 'utf8');
const guide = readFileSync(new URL('../landing/assets/fido-guide.js', import.meta.url), 'utf8');

test('public practice selector, catalog and phase preview match all eight starter definitions', () => {
  const select = tour.match(/<select id="tpl">([\s\S]*?)<\/select>/)?.[1];
  assert.ok(select);
  const options = [...select.matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)];
  assert.deepEqual(options.map(m => m[1]), Object.keys(PRACTICE_AREA_KEYS));
  const mapping = JSON.parse(tour.match(/const T=(\{[^\n]+\});/)?.[1]);
  assert.deepEqual(Object.keys(mapping), Object.keys(PRACTICE_AREA_KEYS));
  for (const [area, key] of Object.entries(PRACTICE_AREA_KEYS)) {
    assert.equal(mapping[area].phases, STARTERS[key].practice.phases.map(p => p.label).join(' → '), key);
    assert.match(mapping[area].name, /\(illustrative\)$/);
  }
  const catalog = tour.match(/<section id="areas"[^>]*>[\s\S]*?<\/section>/)?.[0];
  assert.ok(catalog);
  assert.equal((catalog.match(/class="area\s/g) || []).length, 8);
  assert.equal((catalog.match(/>Starter draft</g) || []).length, 7);
  assert.match(catalog, /independent review and firm-controlled publication/);
  assert.match(catalog, /not jurisdiction-approved or production-certified/);
  assert.match(catalog, /one routine flat-fee workflow/);
  assert.doesNotMatch(catalog, />Roadmap</);
  assert.match(guide, /Eight illustrative starter templates cover estate planning, immigration, civil litigation, family law, criminal defense, personal injury, corporate and real estate/);
  assert.match(guide, /independent review and publication are required/);
});
