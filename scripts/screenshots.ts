// Captures real screenshots of the demo build (synthetic data) for the landing page.
// Boots the app on embedded PostgreSQL, signs in as seeded personas, writes PNG masters to
// assets/fido/screens/. Then run scripts/build_assets.py to produce the WebP variants.
//   node scripts/screenshots.ts
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { openPglite, migrate } from '../src/db/client.ts';
import { localEncryptedStore } from '../src/storage/blob.ts';
import { seed, ids } from '../src/seed/seed.ts';
import { createApp } from '../src/http/server.ts';

const OUT = join(import.meta.dirname, '../assets/fido/screens');
const SHOTS: [file: string, persona: string, path: string][] = [
  ['screen-intake-queue', 'jordan', '/app/w/intake'],
  ['screen-conflict-review', 'dana', `/app/matters/${ids.matter('m1002')}`],
  ['screen-engagement-review', 'sam', `/app/matters/${ids.matter('m1003')}`],
  ['screen-candidate-deadline', 'dana', `/app/matters/${ids.matter('m1004')}`],
  ['screen-finance-verification', 'rosa', '/app/w/finance'],
  ['screen-owner-dashboard', 'dana', '/app/w/owner'],
  ['screen-review-queue', 'sam', '/app/w/lawyer'],
];

const db = await openPglite();
await migrate(db);
const blobs = localEncryptedStore(mkdtempSync(join(tmpdir(), 'fido-shots-')));
await seed(db, blobs);
const server = createApp(db, blobs).listen(0);
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
mkdirSync(OUT, { recursive: true });
try {
  for (const [file, persona, path] of SHOTS) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(base + '/app/sign-in');
    await page.click(`form:has(input[name=person][value="${ids.person(persona)}"]) button`);
    await page.goto(base + path);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(OUT, file + '.png') });
    console.log('captured', file);
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
  await db.close();
}
