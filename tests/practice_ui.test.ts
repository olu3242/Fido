// B23/B24: real SSR routes and isolated synthetic browser checks for the metadata UI.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp, csrfFor } from '../src/http/server.ts';
import { parsePracticeFields } from '../src/http/practice_routes.ts';
import { practiceFields, practicePanel } from '../src/http/views_practice.ts';
import { searchView } from '../src/http/views.ts';
import { migrateView } from '../src/http/views_migrate.ts';
import { templatesView } from '../src/http/views_templates.ts';
import { STARTERS, installStarterDrafts } from '../src/practice/starters.ts';
import * as PD from '../src/practice/data.ts';
import * as WT from '../src/workflow/templates.ts';
import { world, person, firm, type World } from './helpers.ts';
import { runAs } from './practice_test_helpers.ts';
import { audit } from './layout.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
let w: World, server: Server, base: string;
let rows: Awaited<ReturnType<typeof installStarterDrafts>>;
let adminDraftId: string;
const evidence = join(import.meta.dirname, '../dist/b23-b24/practice-ui');
const layouts: unknown[] = [];
before(async () => {
  w = await world();
  rows = await runAs(w, 'priya', (q, a) => installStarterDrafts(q, a));
  for (const row of rows) await runAs(w, 'dana', async (q, a) => { await PD.setEnabled(q, a, row.key, true); await WT.review(q, a, row.id, row.hash); await WT.publish(q, a, row.id, row.hash); });
  server = createApp(w.db, w.blobs);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  mkdirSync(evidence, { recursive: true });
});
after(async () => { server?.close(); await w?.db.close(); writeFileSync(join(evidence, 'layout.json'), JSON.stringify({ scope: 'Local isolated synthetic SSR browser; no hosted authorization claim', layouts }, null, 2)); });
async function signIn(p: string) {
  const response = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual', headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ person: person(p), firm: firm('juniper') }) });
  assert.equal(response.status, 303); return response.headers.get('set-cookie')!.split(';')[0];
}
const get = (path: string, cookie: string) => fetch(base + path, { headers: { cookie }, redirect: 'manual' });
const post = (path: string, cookie: string, fields: Record<string, string>) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { cookie, origin: base, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrfFor(cookie.split('=')[1].split('.')[0]), ...fields }) });
const row = (key: string) => rows.find(x => x.key === key)!;
const selected = (key: string) => ({ workflow_template_id: row(key).id, expected_template_hash: row(key).hash });

test('strict typed form decoding refuses unknown, duplicate and malformed fields; object-shaped data stays escaped', () => {
  const fields = STARTERS.civil_litigation.practice!.fields;
  assert.equal(parsePracticeFields(new URLSearchParams({ 'practice.case_filed': 'false' }), fields).case_filed, false);
  assert.throws(() => parsePracticeFields(new URLSearchParams({ 'practice.case_filed': 'yes' }), fields), /Yes or No/);
  assert.throws(() => parsePracticeFields(new URLSearchParams({ 'practice.invented': 'x' }), fields), /Unknown practice field/);
  assert.throws(() => parsePracticeFields(new URLSearchParams('practice.case_filed=true&practice.case_filed=false'), fields), /Duplicate/);
  const money = STARTERS.estate_flat_fee.practice!.objects.find(o => o.key === 'assets')!.fields;
  assert.throws(() => parsePracticeFields(new URLSearchParams({ 'record.value_cents': '1.00000000000000001' }), money, 'record.'), /safe whole number/);
  assert.throws(() => parsePracticeFields(new URLSearchParams({ 'record.value_cents': '9007199254740992' }), money, 'record.'), /safe whole number/);
  const text = practiceFields(fields, { plaintiff: { __html: '<img src=x onerror=alert(1)>' } }, { roles: ['intake'] }).__html;
  assert.doesNotMatch(text, /<img\b/i); assert.match(text, /&lt;img/); assert.doesNotMatch(text, /strategy_notes/);
  for (const [title, image] of [['<script>title</script>', '<img src=x>'], ['<SCRIPT>title</SCRIPT>', '<IMG SRC=x>']]) {
    const search = searchView('synthetic', { matters: [], documents: [], practiceFields: [{ matterId: 'synthetic', number: 'M-synthetic', title, practice: 'Synthetic practice', version: 1, label: 'Synthetic label', value: { __html: image } }] }).__html;
    assert.match(search, /Practice information/); assert.doesNotMatch(search, /<(?:script|img)\b/i);
    assert.ok(search.includes(title.replaceAll('<', '&lt;').replaceAll('>', '&gt;')), 'the original tag text is escaped');
  }
  const migration = migrateView({ profiles: [], projects: [{ id: 'synthetic', name: 'Synthetic migration', status: 'draft', staged: 0 }], practiceChoices: [{ id: 'synthetic', name: 'Synthetic practice', version: 1, hash: 'a'.repeat(64) }] }, { id: 'synthetic', roles: ['manager'] }, 'synthetic-csrf').__html;
  assert.match(migration, /name="workflow_template_id" required/); assert.match(migration, /name="template_hash"/); assert.match(migration, /name="practice_values"/); assert.doesNotMatch(migration, /<option[^>]*\sselected(?:\s|>|=)/);
  const advanced = templatesView([{ id: 'synthetic', key: 'synthetic', version: 1, name: 'Synthetic draft', status: 'draft', created_by: 'synthetic', definition_hash: 'b'.repeat(64), definition: STARTERS.estate_flat_fee }], { id: 'synthetic', owner: false }, [], {}, 'synthetic-csrf').__html;
  assert.match(advanced, new RegExp(`name="expected_hash" value="${'b'.repeat(64)}"`));
});

test('readonly conditional controllers survive progressive enhancement; inactive readonly values are omitted', async () => {
  const fields = STARTERS.civil_litigation.practice!.fields.filter(f => ['case_filed', 'court'].includes(f.key)).map(f => ({ ...f, writeRoles: ['lawyer'] }));
  const active = practiceFields(fields, { case_filed: true, court: 'Synthetic read-only court' }, { roles: ['intake'] }).__html;
  const inactive = practiceFields(fields, { case_filed: false, court: 'Synthetic inactive court' }, { roles: ['intake'] }).__html;
  assert.doesNotMatch(inactive, /Synthetic inactive court/);
  const browser = await chromium.launch(process.env.FIDO_TEST_CHROMIUM_PATH ? { executablePath: process.env.FIDO_TEST_CHROMIUM_PATH } : {});
  try {
    const page = await browser.newPage(); await page.setContent('<main>' + active + '</main>');
    await page.addScriptTag({ content: readFileSync(join(import.meta.dirname, '../app/practice.js'), 'utf8') });
    assert.equal(await page.getByText('Synthetic read-only court', { exact: true }).isVisible(), true);
    const matterId = '11111111-1111-4111-8111-111111111111', personId = '22222222-2222-4222-8222-222222222222', assetId = '33333333-3333-4333-8333-333333333333';
    await page.setContent('<main>' + practicePanel({ matterId, templateId: matterId, version: 3, stage: 'active', practice: STARTERS.estate_flat_fee.practice, values: { testator: 'Synthetic Testator', planning_goal: 'estate_plan' }, records: [{ id: personId, objectKey: 'beneficiaries', values: { name: 'Synthetic Beneficiary' } }, { id: assetId, objectKey: 'assets', values: { name: 'Synthetic Asset' } }], relationships: [{ key: 'beneficiary_assets', fromId: personId, toId: assetId }], tasks: [{ template_task_key: 'collect_information', title: 'Collect information', status: 'done' }, { template_task_key: 'draft_work', title: 'Draft work', status: 'done' }, { template_task_key: 'lawyer_review', title: 'Review work', status: 'open' }] }, 'synthetic-csrf', { roles: ['lawyer'] }).__html + '</main>');
    const text = await page.locator('main').textContent();
    assert.match(text, /Configuration version 3/); assert.match(text, /Beneficiaries: Synthetic Beneficiary/); assert.match(text, /Assets: Synthetic Asset/);
    assert.match(text, /Tasks complete/); assert.match(text, /Current work/); assert.match(text, /Pending work/);
    for (const internal of [matterId, personId, assetId, 'Lifecycle gate', 'collect_information', 'beneficiary_assets']) assert.ok(!text.includes(internal), `product text omits ${internal}`);
  } finally { await browser.close(); }
});

test('intake requires an explicit published selection and rejects forged fields while preserving entered core data', async () => {
  const cookie = await signIn('jordan'), response = await get('/app/intake/new', cookie), page = await response.text();
  assert.equal(response.status, 200); assert.match(page, /No practice is selected automatically/);
  assert.doesNotMatch(page, /data-hash='[^']+' selected/);
  const invalid = await post('/app/intake', cookie, { ...selected('estate_flat_fee'), request_key: 'ui-forged-0001', client: 'Retained synthetic client', notes: 'Entered synthetic notes', 'practice.testator': 'Synthetic Testator', 'practice.planning_goal': 'estate_plan', 'practice.invented': 'forged' });
  assert.equal(invalid.status, 400); const body = await invalid.text(); assert.match(body, /Retained synthetic client/); assert.match(body, /Entered synthetic notes/); assert.match(body, /Unknown practice field/);
  assert.equal(Number((await w.db.admin.query(`select count(*) n from intake_requests where request_key='ui-forged-0001'`))[0].n), 0);
  assert.equal((await get('/app/intake/new', await signIn('lee'))).status, 403);
  assert.equal((await get(`/app/practices/intake-fields?template_id=${row('estate_flat_fee').id}&template_hash=stale`, cookie)).status, 409);
});

test('no-JavaScript practice selection preserves core and per-practice values without a confidential query string', async () => {
  const cookie = await signIn('jordan');
  const response = await post('/app/intake/choose-practice', cookie, { ...selected('immigration'), previous_template_id: row('estate_flat_fee').id, client: 'SSR synthetic client', notes: 'Retained SSR note', 'practice.testator': 'SSR synthetic testator', practice_cache: JSON.stringify({ [row('immigration').id]: { petitioner: 'SSR synthetic petitioner' } }) });
  assert.equal(response.status, 200); const body = await response.text();
  assert.match(body, /SSR synthetic client/); assert.match(body, /SSR synthetic petitioner/); assert.match(body, /SSR synthetic testator/); assert.match(body, /action='\/app\/intake'/);
});

test('public queue handoff keeps the staged request, explicit practice and typed fields through selection and acceptance', async () => {
  const [submission] = await w.db.admin.query(`insert into public_intake_submissions(firm_id,name,email,email_norm,summary,consent_version) values($1,'Staged synthetic client','staged-ui@example.test','staged-ui@example.test','Synthetic unverified request for human review.','synthetic-test') returning id`, [firm('juniper')]);
  const [other] = await w.db.admin.query(`insert into public_intake_submissions(firm_id,name,email,email_norm,summary,consent_version) values($1,'Other firm synthetic client','other-ui@example.test','other-ui@example.test','Other firm synthetic request for human review.','synthetic-test') returning id`, [firm('cedar')]);
  const cookie = await signIn('jordan');
  const initial = await get('/app/intake/new?public_submission=' + submission.id, cookie); assert.equal(initial.status, 200);
  const initialBody = await initial.text(); assert.match(initialBody, /Staged synthetic client/); assert.match(initialBody, /reference only/); assert.match(initialBody, /name='public_submission'/);
  assert.equal((await get('/app/intake/new?public_submission=' + other.id, cookie)).status, 403);
  const chosen = await post('/app/intake/choose-practice', cookie, { ...selected('estate_flat_fee'), public_submission: submission.id, client: 'Forged replacement', notes: 'Forged replacement notes' });
  assert.equal(chosen.status, 200); const chosenBody = await chosen.text(); assert.match(chosenBody, /Staged synthetic client/); assert.doesNotMatch(chosenBody, /Forged replacement/); assert.match(chosenBody, new RegExp(`name='public_submission' value='${submission.id}'`));
  const rejected = await post('/app/intake', cookie, { ...selected('estate_flat_fee'), public_submission: submission.id, 'practice.planning_goal': 'estate_plan' });
  assert.equal(rejected.status, 400); assert.match(await rejected.text(), new RegExp(`name='public_submission' value='${submission.id}'`));
  const accepted = await post('/app/intake', cookie, { ...selected('estate_flat_fee'), public_submission: submission.id, client: 'Forged replacement', notes: 'Forged replacement notes', request_key: 'x', 'practice.testator': 'Staged synthetic testator', 'practice.planning_goal': 'estate_plan' });
  assert.equal(accepted.status, 303); assert.match(accepted.headers.get('location')!, /^\/app\/matters\//);
  const [saved] = await w.db.admin.query(`select s.status,c.name,m.workflow_template_id from public_intake_submissions s join matters m on m.id=s.matter_id join clients c on c.id=m.client_id where s.id=$1`, [submission.id]);
  assert.equal(saved.status, 'accepted'); assert.equal(saved.name, 'Staged synthetic client'); assert.equal(saved.workflow_template_id, row('estate_flat_fee').id);
});

test('visual administrator field edit uses exact-hash CAS, validates, and marks independent review pending', async () => {
  const draft = await runAs(w, 'priya', (q, a) => WT.newVersionFrom(q, a, row('estate_flat_fee').id));
  adminDraftId = draft.id;
  const cookie = await signIn('priya');
  const response = await post('/app/admin/practices/field', cookie, { template_id: draft.id, expected_hash: draft.hash, key: 'ui_amount', label: 'Synthetic amount', type: 'decimal', sensitivity: 'standard', default: '', read_roles: 'manager', write_roles: 'manager' });
  assert.equal(response.status, 303); assert.doesNotMatch(response.headers.get('location')!, /err=/);
  const current = await runAs(w, 'priya', async q => (await WT.overview(q)).find(x => x.id === draft.id)!);
  assert.equal(current.definition.practice.fields.find((f: any) => f.key === 'ui_amount').type, 'decimal');
  const stale = await post('/app/admin/practices/identity', cookie, { template_id: draft.id, expected_hash: draft.hash, practice_name: 'Stale name', description: 'Synthetic stale edit' });
  assert.match(stale.headers.get('location')!, /err=/);
  const page = await (await get('/app/admin/practices?template=' + draft.id, cookie)).text();
  for (const label of ['Add a field', 'Add related object', 'Edit Planning details', 'Add workflow item', 'Independent review: Pending', 'Version comparison']) assert.ok(page.includes(label), label);
  assert.equal((await get('/app/admin/practices', await signIn('jordan'))).status, 403);
});

for (const [label, viewport] of [['desktop', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`dynamic selector, conditions, preserved values and responsive forms (${label})`, async () => {
    const browser = await chromium.launch(process.env.FIDO_TEST_CHROMIUM_PATH ? { executablePath: process.env.FIDO_TEST_CHROMIUM_PATH } : {});
    try {
      const [name, value] = (await signIn('jordan')).split('=');
      const context = await browser.newContext({ viewport }); await context.addCookies([{ name, value, url: base }]);
      const page = await context.newPage(); assert.equal((await page.goto(base + '/app/intake/new')).status(), 200);
      await page.locator('[name=client]').fill('Browser synthetic client');
      await page.locator('[data-practice-select]').selectOption(row('estate_flat_fee').id);
      await page.locator('[name="practice.testator"]').fill('Browser synthetic testator');
      await page.locator('[data-practice-select]').selectOption(row('immigration').id);
      await page.locator('[name="practice.petitioner"]').fill('Browser synthetic petitioner');
      await page.locator('[name="practice.petition_type"]').selectOption('employment');
      assert.equal(await page.locator('[name="practice.employer"]').isVisible(), true);
      await page.locator('[name="practice.employer"]').fill('Synthetic employer');
      await page.locator('[data-practice-select]').selectOption(row('civil_litigation').id);
      await page.locator('[name="practice.plaintiff"]').waitFor();
      assert.equal(await page.locator('[name="practice.court"]').isVisible(), false);
      await page.locator('[name="practice.case_filed"]').selectOption('true');
      assert.equal(await page.locator('[name="practice.court"]').isVisible(), true);
      assert.equal(await page.locator('[name="practice.court"]').getAttribute('required'), '');
      for (const key of ['family_law','criminal_defense','personal_injury','corporate','real_estate']) {
        await page.locator('[data-practice-select]').selectOption(row(key).id);
        const fields = STARTERS[key].practice!.fields;
        await page.locator('[name="practice.' + fields[0].key + '"]').waitFor();
        assert.equal(await page.locator('[name="practice.' + fields[0].key + '"]').isVisible(), true);
        await page.locator('[name="practice.' + fields[1].key + '"]').selectOption(String((fields[2].requiredWhen as {equals:string}).equals));
        assert.equal(await page.locator('[name="practice.' + fields[2].key + '"]').isVisible(), true);
        assert.equal(await page.locator('[name="practice.' + fields[2].key + '"]').getAttribute('required'), '');
      }
      await page.locator('[data-practice-select]').selectOption(row('estate_flat_fee').id);
      await page.locator('[name="practice.testator"]').waitFor();
      assert.equal(await page.locator('[name="practice.testator"]').inputValue(), 'Browser synthetic testator');
      assert.equal(await page.locator('[name=client]').inputValue(), 'Browser synthetic client');
      assert.equal(await page.locator('[name=request_key]').evaluate((input: HTMLInputElement) => input.checkValidity()), true, 'generated request key satisfies native browser validation');
      const layout = await audit(page); layouts.push({ page: 'intake', viewport: label, ...layout });
      assert.deepEqual(layout.overlaps, []); assert.deepEqual(layout.slivers, []); assert.equal(layout.overflow, false);
      await page.screenshot({ path: join(evidence, `${label}-intake.png`), fullPage: true });
      await Promise.all([page.waitForURL(/\/app\/matters\/[0-9a-f-]{36}/), page.getByRole('button', { name: 'Record inquiry', exact: true }).click()]);
      assert.match(await page.locator('main').textContent(), /Browser synthetic client/);
      const [adminName, adminValue] = (await signIn('priya')).split('='); await context.addCookies([{ name: adminName, value: adminValue, url: base }]);
      await page.goto(base + '/app/admin/practices?template=' + adminDraftId);
      await page.getByText('Add a field', { exact: true }).click();
      const adminLayout = await audit(page); layouts.push({ page: 'admin', viewport: label, ...adminLayout });
      assert.deepEqual(adminLayout.overlaps, []); assert.deepEqual(adminLayout.slivers, []); assert.equal(adminLayout.overflow, false);
      await page.screenshot({ path: join(evidence, `${label}-admin.png`), fullPage: true });
      await page.locator('summary').filter({ hasText: /^Intake agent/ }).click();
      assert.equal(await page.getByText('Human approval remains required.', { exact: true }).first().isVisible(), true);
      await context.close();
    } finally { await browser.close(); }
  });
}
