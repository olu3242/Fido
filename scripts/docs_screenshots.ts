// Captures the Documentation Center screenshots from the demo build (synthetic seed data only) and
// writes the screenshot register. Every image is a real capture of the app at the current commit:
// embedded PostgreSQL, seeded sample firms, demo personas, mock providers.
//   node scripts/docs_screenshots.ts            (needs Playwright's Chromium and python3 with Pillow)
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { openPglite, migrate } from '../src/db/client.ts';
import { localEncryptedStore } from '../src/storage/blob.ts';
import { seed, ids } from '../src/seed/seed.ts';
import { createApp } from '../src/http/server.ts';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'docs/center/screenshots');
const W = 1280, H = 800;
type Def = { id: string; persona: string; role: string; route: string; title: string; alt: string; visibility?: 'staff' | 'platform' };
const m = (k: string) => `/app/matters/${ids.matter(k)}`;
const DEFS: Def[] = [
  { id: 'ws-owner', persona: 'dana', role: 'owner', route: '/app/w/owner', title: 'Owner workspace', alt: 'Owner workspace for Juniper Row Law (sample) showing firm-wide counts, approvals waiting and matters needing attention.' },
  { id: 'ws-manager', persona: 'priya', role: 'manager', route: '/app/w/manager', title: 'Practice manager workspace', alt: 'Practice manager workspace with the routing queue, assignments and workload for the sample firm.' },
  { id: 'ws-lawyer', persona: 'lee', role: 'lawyer', route: '/app/w/lawyer', title: 'Lawyer workspace', alt: 'Lawyer workspace for Lee Tanaka listing assigned matters, reviews and candidate deadlines awaiting verification.' },
  { id: 'ws-intake', persona: 'jordan', role: 'intake', route: '/app/w/intake', title: 'Intake workspace', alt: 'Intake workspace showing new inquiries, duplicates and items waiting for routing.' },
  { id: 'ws-paralegal', persona: 'ava', role: 'paralegal', route: '/app/w/paralegal', title: 'Paralegal workspace', alt: 'Paralegal workspace with assigned tasks, document requests and client portal items.' },
  { id: 'ws-finance', persona: 'rosa', role: 'finance', route: '/app/w/finance', title: 'Finance workspace', alt: 'Finance workspace showing payments to verify, invoices to approve and trust items for the sample firm.' },
  { id: 'agents-queue', persona: 'dana', role: 'owner', route: '/app/agents', title: 'Agent proposals queue', alt: 'Agents page for the firm owner: the review queue (nothing waiting in this capture), firm controls with Pause all agents, dead letters and recent runs.' },
  { id: 'matter-workspace', persona: 'lee', role: 'lawyer', route: m('m1004'), title: 'Matter workspace (M-1004)', alt: 'Matter workspace for M-1004, Okoro will update (sample), with stage, tasks, deadlines, documents, client portal panel and timeline.' },
  { id: 'conflict-review', persona: 'dana', role: 'owner', route: m('m1002'), title: 'Conflict review on a matter (M-1002)', alt: 'Matter M-1002 at the conflict check stage, with the conflict results and the record decision form.' },
  { id: 'engagement-review', persona: 'sam', role: 'lawyer', route: m('m1003'), title: 'Engagement review on a matter (M-1003)', alt: 'Matter M-1003 at the engagement stage, with the engagement letter draft and its approval controls.' },
  { id: 'staff-portal', persona: 'lee', role: 'lawyer', route: '/app/portal', title: 'Client portal overview for staff', alt: 'Staff overview of the client portal after a sample client signed in and wrote to the firm: counts, items waiting on the firm and access by matter.' },
  { id: 'billing', persona: 'rosa', role: 'finance', route: '/app/billing', title: 'Billing', alt: 'Billing page with time entries, draft and approved invoice versions, payments to verify and refund requests.' },
  { id: 'trust-workspace', persona: 'rosa', role: 'finance', route: '/app/trust', title: 'Trust accounting (not yet configured)', alt: 'Trust accounting page for the sample firm in its seeded state: trust accounting is not configured, and only a firm owner can turn it on.' },
  { id: 'notifications', persona: 'lee', role: 'lawyer', route: '/app/notifications', title: 'Notifications', alt: 'Notifications inbox for Lee Tanaka after a sample client sent a message through the portal.' },
  { id: 'platform-tenants', persona: 'morgan', role: 'platform', route: '/app/platform/tenants', title: 'Platform tenants', alt: 'Platform administration list of tenant firms with plan, seats and lifecycle status.', visibility: 'platform' },
  { id: 'platform-ops', persona: 'morgan', role: 'platform', route: '/app/platform/ops', title: 'Platform operations', alt: 'Platform operations page with readiness probes, worker runs, dead letters and security events.', visibility: 'platform' },
  { id: 'golive-readiness', persona: 'morgan', role: 'platform', route: '/app/platform/readiness', title: 'Go-live readiness', alt: 'Go-live readiness page listing the open items by status, with setting names only and no credential values.', visibility: 'platform' },
];

const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
const today = new Date().toISOString().slice(0, 10);
const db = await openPglite();
await migrate(db);
const blobs = localEncryptedStore(mkdtempSync(join(tmpdir(), 'fido-docshots-')));
await seed(db, blobs);
const server = createApp(db, blobs).listen(0);
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tmp = mkdtempSync(join(tmpdir(), 'fido-docshots-png-'));
mkdirSync(OUT, { recursive: true });

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const register: any[] = [];
const save = async (page: any, d: Omit<Def, 'persona'>, route: string) => {
  await page.evaluate(() => document.fonts.ready);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const png = join(tmp, d.id + '.png');
  await page.screenshot({ path: png });
  execFileSync('python3', ['-c', 'import sys;from PIL import Image;Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2],"WEBP",quality=82,method=6)', png, join(OUT, d.id + '.webp')]);
  register.push({ id: d.id, file: d.id + '.webp', title: d.title, alt: d.alt, route, role: d.role, captured_on: today, commit, viewport: `${W}x${H}`, visibility: d.visibility ?? 'staff' });
  console.log('captured', d.id, route);
};
const signIn = async (persona: string) => {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(base + '/app/sign-in');
  await page.locator(`form:has(input[name=person][value="${ids.person(persona)}"]) button`).first().click();
  await page.waitForLoadState();
  return { ctx, page };
};
try {
  // Client side: Lee grants a sample client access on M-1004 and uses "Open as client (demo)".
  const { ctx, page } = await signIn('lee');
  await page.goto(base + m('m1004'));
  const panel = page.locator('section#portal');
  const det = panel.locator('details.pp-more', { hasText: 'Grant access' });
  if (await det.getAttribute('open') === null) await det.locator('summary').click();
  await det.locator('input[name=email]').fill('docs.client@client.example');
  await det.getByRole('button', { name: /Grant access and invite/ }).click();
  await page.waitForLoadState();
  const [tab] = await Promise.all([ctx.waitForEvent('page'), panel.getByRole('button', { name: 'Open as client (demo)' }).first().click()]);
  await tab.waitForLoadState();
  await tab.locator('input[name=consent]').check();
  await tab.getByRole('button', { name: 'Continue' }).click();
  await tab.waitForLoadState();
  if (new URL(tab.url()).pathname !== '/portal') throw new Error('client did not reach /portal: ' + tab.url());
  await tab.setViewportSize({ width: W, height: H });
  await save(tab, { id: 'client-home', role: 'client', route: '/portal', title: 'Client portal home', alt: 'Client portal home for a sample client of Juniper Row Law (sample): what needs the client and the matter they can see, with its progress.' }, '/portal');
  await tab.getByRole('link', { name: /M-1004/ }).first().click();
  await tab.waitForLoadState();
  await tab.locator('textarea').first().fill('Hello, could you tell me when the draft will be ready? (Synthetic demo message.)');
  await tab.getByRole('button', { name: 'Send message' }).click();
  await tab.waitForLoadState();
  await save(tab, { id: 'client-matter', role: 'client', route: '/portal/matters/:id', title: 'Client view of a matter', alt: 'Client portal view of matter M-1004 showing its progress steps and the message the client has just sent to the firm.' }, '/portal/matters/:id');
  await ctx.close();
  for (const d of DEFS) {
    const { ctx, page } = await signIn(d.persona);
    const res = await page.goto(base + d.route);
    if (!res || res.status() >= 400) throw new Error(`${d.id}: ${d.route} answered ${res?.status()}`);
    await save(page, d, d.route.replace(/[0-9a-f-]{36}/, ':id'));
    await ctx.close();
  }

} finally {
  await browser.close();
  server.close();
  await db.close();
  rmSync(tmp, { recursive: true, force: true });
}

register.sort((a, b) => a.id.localeCompare(b.id));
writeFileSync(join(OUT, 'register.json'), JSON.stringify({ note: 'Demo build · synthetic data. Generated by scripts/docs_screenshots.ts; do not edit by hand.', screenshots: register }, null, 2) + '\n');
const md = ['# Screenshot register', '', 'Every image is a real capture of the Fido demo build: seeded sample firms, synthetic data, mock providers.',
  `Generated by \`scripts/docs_screenshots.ts\` at commit \`${commit}\` on ${today}, viewport ${W}x${H}.`, '',
  '| ID | Title | Route | Role | Visibility | Captured | Commit |', '|---|---|---|---|---|---|---|',
  ...register.map(r => `| ${r.id} | ${r.title} | \`${r.route}\` | ${r.role} | ${r.visibility} | ${r.captured_on} | \`${r.commit.slice(0, 7)}\` |`), ''];
writeFileSync(join(OUT, 'SCREENSHOT_REGISTER.md'), md.join('\n'));
console.log(`${register.length} screenshots, register written`);
