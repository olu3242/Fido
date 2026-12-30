// Eight synthetic specialty lifecycles through the application services and SSR
// record routes. Local provider simulations are never hosted/provider evidence.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp, csrfFor } from '../src/http/server.ts';
import * as W from '../src/workflow/commands.ts';
import * as O from '../src/workflow/ops.ts';
import * as WT from '../src/workflow/templates.ts';
import { taskControls } from '../src/workflow/command_tasks.ts';
import { performCommand } from '../src/http/command_actions.ts';
import * as PD from '../src/practice/data.ts';
import { installStarterDrafts } from '../src/practice/starters.ts';
import * as A from '../src/admin/firm.ts';
import * as P from '../src/portal/portal.ts';
import * as B from '../src/billing/billing.ts';
import * as AR from '../src/agents/runtime.ts';
import * as R from '../src/workspaces/read.ts';
import { signWebhook } from '../src/billing/provider.ts';
import { verifyIntegrity } from '../src/ops/health.ts';
import { openPg } from '../src/db/client.ts';
import { localEncryptedStore } from '../src/storage/blob.ts';
import { firm, freshUrl, matter, person, world, type World } from './helpers.ts';
import { assertLegacyPreserved, completeAvailableTasks, one, removeTemporaryDirectory, runAs, snapshotLegacy, writePracticeEvidence } from './practice_test_helpers.ts';

type Scenario = {
  key: string; values: Record<string, unknown>; conditional: string; secret: string;
  records: { objectKey: string; values: Record<string, unknown> }[];
  relationship: string; endpoints: [string, string];
};
const SCENARIOS: Scenario[] = [
  { key: 'estate_flat_fee', values: { testator: 'Avery Estate (sample)', planning_goal: 'probate', probate_court: 'Fictional Probate Court' }, conditional: 'probate_court', secret: 'family_notes',
    records: [
      { objectKey: 'beneficiaries', values: { name: 'Sample Beneficiary', relationship: 'Sample family member' } },
      { objectKey: 'assets', values: { name: 'Synthetic asset', value_cents: 400000, asset_type: 'financial' } },
      { objectKey: 'fiduciaries', values: { name: 'Sample Executor', capacity: 'executor' } },
      { objectKey: 'wills_trusts', values: { name: 'Sample will record', document_type: 'will' } },
      { objectKey: 'probate_records', values: { name: 'Sample estate record', filed_on: '2026-12-19' } },
    ], relationship: 'beneficiary_assets', endpoints: ['beneficiaries', 'assets'] },
  { key: 'immigration', values: { petitioner: 'Sample Petitioner', beneficiary: 'Sample Beneficiary', petition_type: 'employment', employer: 'Fictional Employer' }, conditional: 'employer', secret: 'immigration_notes',
    records: [
      { objectKey: 'immigration_history', values: { name: 'Sample history event', event_date: '2026-01-10' } },
      { objectKey: 'petitions', values: { name: 'Sample petition', form_type: 'SYNTHETIC-FORM' } },
      { objectKey: 'filings', values: { name: 'Sample filing', filed_on: '2026-12-19' } },
      { objectKey: 'receipts', values: { name: 'Sample receipt', receipt_number: 'SAMPLE-RECEIPT' } },
      { objectKey: 'notices', values: { name: 'Sample agency notice', received_on: '2026-12-19' } },
      { objectKey: 'evidence', values: { name: 'Sample supporting evidence', description: 'Fictional evidence; no eligibility finding.' } },
    ], relationship: 'petition_filings', endpoints: ['petitions', 'filings'] },
  { key: 'civil_litigation', values: { plaintiff: 'Sample Plaintiff', defendant: 'Sample Defendant', case_filed: true, court: 'Fictional Civil Court' }, conditional: 'court', secret: 'strategy_notes',
    records: [
      { objectKey: 'parties', values: { name: 'Sample Plaintiff', side: 'plaintiff' } },
      { objectKey: 'claims', values: { name: 'Sample claim', description: 'Fictional disputed claim; no legal conclusion.' } },
      { objectKey: 'pleadings', values: { name: 'Sample pleading', filed_on: '2026-12-19' } },
      { objectKey: 'discovery', values: { name: 'Sample discovery', discovery_type: 'request' } },
      { objectKey: 'hearings', values: { name: 'Sample hearing', hearing_on: '2027-01-20' } },
      { objectKey: 'orders', values: { name: 'Sample order', entered_on: '2026-12-19' } },
    ], relationship: 'party_claims', endpoints: ['parties', 'claims'] },
  { key: 'family_law', values: { client_role:'Sample parent', matter_type:'custody', custody_context:'Sample custody issue' }, conditional:'custody_context', secret:'family_strategy',
    records:[{objectKey:'family_parties',values:{name:'Sample party',relationship:'Sample parent'}},{objectKey:'court_orders',values:{name:'Sample order',entered_on:'2026-12-19'}},{objectKey:'disclosures',values:{name:'Sample disclosure',received_on:'2026-12-19'}},{objectKey:'hearings',values:{name:'Sample hearing',hearing_on:'2027-01-20'}}],
    relationship:'party_orders', endpoints:['family_parties','court_orders'] },
  { key: 'criminal_defense', values: { accused:'Sample accused',case_status:'charged',court_reference:'Sample docket' }, conditional:'court_reference', secret:'defense_strategy',
    records:[{objectKey:'charges',values:{name:'Sample charge',charge_reference:'SAMPLE'}},{objectKey:'case_evidence',values:{name:'Sample evidence',received_on:'2026-12-19'}},{objectKey:'court_events',values:{name:'Sample event',event_on:'2027-01-20'}},{objectKey:'dispositions',values:{name:'Sample disposition',recorded_on:'2026-12-19'}}],
    relationship:'charge_evidence', endpoints:['charges','case_evidence'] },
  { key: 'personal_injury', values: { claimant:'Sample claimant',claim_type:'vehicle',incident_reference:'Sample incident' }, conditional:'incident_reference', secret:'injury_strategy',
    records:[{objectKey:'incidents',values:{name:'Sample incident',incident_on:'2026-12-19'}},{objectKey:'medical_records',values:{name:'Sample record reference',received_on:'2026-12-19'}},{objectKey:'insurers',values:{name:'Sample insurer',claim_reference:'SAMPLE'}},{objectKey:'claim_resolution',values:{name:'Sample resolution',recorded_on:'2026-12-19'}}],
    relationship:'incident_records', endpoints:['incidents','medical_records'] },
  { key: 'corporate', values: {entity_name:'Sample company',transaction_type:'formation',formation_jurisdiction:'US-TX'}, conditional:'formation_jurisdiction',secret:'corporate_strategy',
    records:[{objectKey:'entities',values:{name:'Sample entity',jurisdiction:'US-TX'}},{objectKey:'governance_records',values:{name:'Sample resolution',approved_on:'2026-12-19'}},{objectKey:'agreements',values:{name:'Sample agreement',revision_reference:'SAMPLE'}},{objectKey:'filings',values:{name:'Sample filing',filed_on:'2026-12-19'}}],
    relationship:'entity_agreements',endpoints:['entities','agreements'] },
  { key: 'real_estate', values: {property_reference:'Sample property',transaction_type:'purchase',counterparty:'Sample counterparty'},conditional:'counterparty',secret:'transaction_strategy',
    records:[{objectKey:'properties',values:{name:'Sample property',parcel_reference:'SAMPLE'}},{objectKey:'title_records',values:{name:'Sample title record',received_on:'2026-12-19'}},{objectKey:'contracts',values:{name:'Sample contract',revision_reference:'SAMPLE'}},{objectKey:'closing_records',values:{name:'Sample closing record',recorded_on:'2026-12-19'}}],
    relationship:'property_title',endpoints:['properties','title_records'] },

];

let w: World, server: Server, base: string;
const templates = new Map<string, { id: string; hash: string; version: number }>();
const evidence: Record<string, unknown>[] = [];
before(async () => {
  w = await world();
  const drafts = await runAs(w, 'priya', (q, a) => installStarterDrafts(q, a));
  for (const draft of drafts) {
    await runAs(w, 'dana', (q, a) => WT.review(q, a, draft.id, draft.hash));
    await runAs(w, 'dana', (q, a) => WT.publish(q, a, draft.id, draft.hash));
    await runAs(w, 'dana', (q, a) => PD.setEnabled(q, a, draft.key, true));
    templates.set(draft.key, draft);
    const key='sample_'+draft.key;
    const version=await runAs(w,'priya',(q,a)=>O.saveClause(q,a,{key,title:'Synthetic '+draft.key,body:'SAMPLE ONLY. Reference {{matter.number}}.',condition:{practice_area:draft.key,jurisdiction:'US'}}));
    const row=await one(w.db,'select content_hash from document_clauses where key=$1 and version=$2',[key,version]);
    await runAs(w,'ortega',(q,a)=>O.reviewClause(q,a,key,version,row.content_hash));
    await runAs(w,'priya',(q,a)=>O.publishClause(q,a,key,version,row.content_hash));

  }
  assert.deepEqual([...templates.keys()].sort(), SCENARIOS.map(s => s.key).sort());
  server = createApp(w.db, w.blobs);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  if (w) writePracticeEvidence('lifecycles-' + w.db.kind, { scope: 'local synthetic services and SSR routes; no authenticated hosted or provider certification', engine: w.db.kind, practices: evidence });
  await new Promise<void>(r => server?.close(() => r()) ?? r());
  await w?.db.close();
  if (w) removeTemporaryDirectory(w.storageDir);
});

async function signIn(p: string) {
  const response = await fetch(base + '/app/sign-in', { method: 'POST', redirect: 'manual',
    headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ person: person(p), firm: firm('juniper') }) });
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const sid = cookie.slice(cookie.indexOf('=') + 1).split('.')[0];
  return { cookie, csrf: csrfFor(sid) };
}
async function postRecord(matterId: string, auth: Awaited<ReturnType<typeof signIn>>, record: Scenario['records'][number], idem = randomUUID()) {
  const fields = new URLSearchParams({ _csrf: auth.csrf, _idem: idem, object_key: record.objectKey });
  for (const [key, value] of Object.entries(record.values)) fields.set('record.' + key, String(value));
  return fetch(base + `/app/matters/${matterId}/practice/records/create`, { method: 'POST', redirect: 'manual',
    headers: { origin: base, cookie: auth.cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: fields });
}
const isStatus = (status: number) => (error: any) => error?.status === status;

for (const scenario of SCENARIOS) test(`practice lifecycle: ${scenario.key} — conditional intake through typed objects, governed work, portal, billing and retention`, async () => {
  const template = templates.get(scenario.key)!;
  const input: W.InquiryInput = { requestKey: `b23-lifecycle:${scenario.key}`, clientName: `${scenario.key} client (sample)`, clientEmail: `${scenario.key}@example.test`,
    parties: [`${scenario.key} client (sample)`], adverse: [], notes: 'SYNTHETIC practice certification; no legal advice.',
    workflowTemplateId: template.id, expectedTemplateHash: template.hash, practiceValues: scenario.values };
  const missing = { ...scenario.values }; delete missing[scenario.conditional];
  const countBefore = Number((await one(w.db, 'select count(*) n from matters')).n);
  await assert.rejects(runAs(w, 'jordan', (q, a) => W.createInquiry(q, w.blobs, a, { ...input, practiceValues: missing })), isStatus(400));
  assert.equal(Number((await one(w.db, 'select count(*) n from matters')).n), countBefore, 'conditional validation rolls back the entire inquiry');
  const { matterId: id } = await runAs(w, 'jordan', (q, a) => W.createInquiry(q, w.blobs, a, input));
  assert.equal((await runAs(w, 'jordan', (q, a) => W.createInquiry(q, w.blobs, a, input))).matterId, id, 'exact intake replay is one matter');
  const bound = await one(w.db, 'select workflow_template_id,template_key from matters where id=$1', [id]);
  assert.equal(bound.workflow_template_id, template.id); assert.equal(bound.template_key, scenario.key);
  const intakeData = await runAs(w, 'jordan', (q, a) => PD.read(q, a, id));
  assert.ok(intakeData); assert.equal(intakeData.hash, template.hash);
  for (const [key, value] of Object.entries(scenario.values)) assert.equal(intakeData.values[key], value);
  assert.ok(intakeData.practice.fields.some(field => field.key === scenario.conditional));

  await runAs(w, 'priya', (q, a) => W.routeInquiry(q, a, id, person('ortega'), person('sam')));
  // Corporate deliberately opens before staffing, matching the hosted pilot cohort.
  if (scenario.key !== 'corporate') await runAs(w, 'priya', (q, a) => A.assignMatter(q, a, id, person('ava'), 'team'));
  const applicable=await runAs(w,'ortega',(q,a)=>O.applicableClauses(q,a,id));
  assert.deepEqual(applicable.rows.map(c=>c.key),['sample_'+scenario.key]);
  const clause=applicable.rows[0];
  const assembled=await runAs(w,'ortega',(q,a)=>O.assembleDocument(q,w.blobs,a,id,{title:'Synthetic clause preview',selections:[O.clauseRef({key:clause.key,version:clause.version,content_hash:clause.content_hash})]}));
  assert.deepEqual(assembled.included,['sample_'+scenario.key+' v1']);

  const conflict = await one(w.db, 'select id,party_hash from conflict_checks where matter_id=$1', [id]);
  await runAs(w, 'ortega', (q, a) => W.decideConflict(q, a, conflict.id, 'cleared', 'Synthetic party list reviewed; no hits (sample).', conflict.party_hash));
  await runAs(w, 'ortega', (q, a) => W.reviseEngagement(q, w.blobs, a, id, 'SAMPLE ENGAGEMENT: fictional scope reviewed by a person.', 'Draft'));
  const envelope = await runAs(w, 'ortega', (q, a) => W.sendForSignature(q, a, id, [input.clientName]));
  await runAs(w, 'ortega', (q, a) => W.completeEnvelopeMock(q, a, envelope));
  const opening = await runAs(w, 'ortega', (q, a) => W.submitOpening(q, a, id));
  const action = await one(w.db, 'select evidence_hash from actions where id=$1', [opening]);
  await assert.rejects(runAs(w, 'ortega', (q, a) => W.decideAction(q, a, opening, 'approve', action.evidence_hash, 'Self-review denied.')), isStatus(403));
  await runAs(w, 'sam', (q, a) => W.decideAction(q, a, opening, 'approve', action.evidence_hash, 'Independent synthetic evidence review.'));
  await runAs(w, 'ortega', (q, a) => W.executeOpening(q, a, opening));

  if (scenario.key === 'corporate') {
    const collection = await one(w.db, "select id,assignee_id,required from tasks where matter_id=$1 and template_task_key='collect_information'", [id]);
    const draft = await one(w.db, "select id,assignee_id from tasks where matter_id=$1 and template_task_key='draft_work'", [id]);
    assert.equal(collection.assignee_id, person('ortega'), 'the existing fallback belongs to the responsible lawyer');
    assert.equal(collection.required, true);
    const controls = async (p: string, taskId: string) => (await runAs(w,p,(q,a)=>taskControls(q,a,[taskId])))[0];
    const assign = (p:string,taskId:string,version:string,to:string) => runAs(w,p,(q,a)=>performCommand(q,a,new URLSearchParams({id:taskId,version,intent:'assign',assignee:person(to),_idem:randomUUID()})));
    const before = await controls('priya',collection.id);
    assert.deepEqual(before.assignable,[], 'a paralegal outside the matter team is not eligible');
    await assert.rejects(assign('priya',collection.id,before.version,'ava'),isStatus(400));
    const managerAuth = await signIn('priya'), lawyerAuth = await signIn('ortega'), avaAuth = await signIn('ava');
    const path = '/app/matters/'+id;
    async function formPost(auth:Awaited<ReturnType<typeof signIn>>, route:string, data:Record<string,string>, token=randomUUID()) {
      const r=await fetch(base+route,{method:'POST',redirect:'manual',headers:{origin:base,cookie:auth.cookie,'content-type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({_csrf:auth.csrf,_idem:token,...data})});
      assert.equal(r.status,303);
      return new URL(r.headers.get('location')!,base).searchParams;
    }
    const page = await (await fetch(base+path,{headers:{cookie:managerAuth.cookie}})).text();
    assert.match(page,/Add a paralegal to the matter team/);
    assert.match(page,/confirm_access/);
    assert.match(page,/Staff a different active paralegal/);
    const avail = await runAs(w,'priya',(q,a)=>A.preparationStaffingOptions(q,a,id));
    assert.deepEqual(avail.map(p=>p.id),[person('ava')]);
    const staffRoute=path+'/team/paralegal', selection={person:person('ava'),confirm_access:'yes'};
    assert.ok((await formPost(lawyerAuth,staffRoute,selection)).get('err'),'lawyers do not add team members');
    assert.ok((await formPost(managerAuth,staffRoute,{person:person('ava')})).get('err'),'explicit access acknowledgement required');
    assert.ok((await formPost(managerAuth,staffRoute,{...selection,person:person('hank')})).get('err'),'cross-firm recipient denied');
    assert.ok((await formPost(managerAuth,'/app/matters/'+matter('m1007')+'/team/paralegal',selection)).get('err'),'restricted matter staffing is blocked');
    const staffToken=randomUUID();
    assert.equal((await formPost(managerAuth,staffRoute,selection,staffToken)).get('err'),null);
    assert.equal((await formPost(managerAuth,staffRoute,selection,staffToken)).get('err'),null,'staffing replay creates no duplicate');
    assert.equal(Number((await one(w.db,"select count(*) n from matter_assignments where matter_id=$1 and person_id=$2 and kind='team' and ended_at is null",[id,person('ava')])).n),1);
    const after = await controls('priya',collection.id);
    assert.deepEqual(after.assignable.map(p=>p.id),[person('ava')]);
    await assert.rejects(assign('priya',collection.id,after.version,'sam'),isStatus(400));
    await assert.rejects(assign('ava',collection.id,after.version,'ava'),isStatus(403));
    await assert.rejects(assign('priya',draft.id,(await controls('priya',draft.id)).version,'ava'),isStatus(403));
    assert.match((await controls('priya',draft.id)).assignReason!,/workflow determines/);
    await runAs(w,'priya',(q,a)=>A.endAssignment(q,a,id,person('ava'),'team','Synthetic staffing change'));
    await assert.rejects(assign('priya',collection.id,after.version,'ava'),isStatus(400),'fresh recipient authorization is checked at action time');
    await runAs(w,'priya',(q,a)=>A.assignMatter(q,a,id,person('ava'),'team'));
    const eligible = await controls('priya',collection.id);
    const handoffPage=await (await fetch(base+path,{headers:{cookie:lawyerAuth.cookie}})).text();
    assert.match(handoffPage,/Hand off preparation task/);
    const handoffRoute=path+'/task/handoff', handoffFields={id:collection.id,version:eligible.version,assignee:person('ava')};
    assert.ok((await formPost(avaAuth,handoffRoute,handoffFields)).get('err'),'paralegal cannot self-assign preparation');
    assert.ok((await formPost(managerAuth,handoffRoute,{...handoffFields,id:draft.id,version:(await controls('priya',draft.id)).version})).get('err'),'attorney-owned task denied');
    assert.ok((await formPost(managerAuth,'/app/matters/'+matter('m1004')+'/task/handoff',handoffFields)).get('err'),'wrong matter binding denied');
    const handoffToken=randomUUID();
    assert.equal((await formPost(lawyerAuth,handoffRoute,handoffFields,handoffToken)).get('err'),null);
    assert.equal((await formPost(lawyerAuth,handoffRoute,handoffFields,handoffToken)).get('err'),null,'handoff idempotent replay');
    await assert.rejects(assign('priya',collection.id,eligible.version,'sam'),isStatus(409));
    const handoff = await one(w.db, 'select assignee_id,required,status from tasks where id=$1',[collection.id]);
    assert.deepEqual(handoff,{assignee_id:person('ava'),required:true,status:'open'});
    assert.equal((await one(w.db,'select assignee_id from tasks where id=$1',[draft.id])).assignee_id,person('ortega'));
    assert.equal(Number((await one(w.db,'select count(*) n from task_dependencies where task_id=$1 and depends_on=$2',[draft.id,collection.id])).n),1);
    assert.equal(Number((await one(w.db,"select count(*) n from audit_events where action='task.assigned' and subject_id=$1",[collection.id])).n),1);
    assert.equal(Number((await one(w.db,"select count(*) n from notifications where recipient_id=$1 and matter_id=$2 and body='A task was assigned to you.'",[person('ava'),id])).n),1);
    assert.match((await controls('ortega',draft.id)).completeReason!,/prerequisite/);
  }

  // Exercise the real form route and idempotency boundary, then the shared services
  // for the remaining specialty object types. Every record has typed stored values.
  const auth = await signIn('ava'), first = scenario.records[0], idem = randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await postRecord(id, auth, first, idem);
    assert.equal(response.status, 303);
    const location = new URL(response.headers.get('location')!, base);
    assert.equal(location.searchParams.get('err'), null, 'the authorized record route accepted the typed fields');
  }
  let data = await runAs(w, 'ortega', (q, a) => PD.read(q, a, id)); assert.ok(data);
  assert.equal(data.records.filter(record => record.objectKey === first.objectKey).length, 1, 'duplicate HTTP delivery does not duplicate a record');
  for (const record of scenario.records.slice(1)) await runAs(w, 'ava', (q, a) => PD.createRecord(q, a, id, record.objectKey, record.values));
  data = await runAs(w, 'ortega', (q, a) => PD.read(q, a, id)); assert.ok(data);
  assert.deepEqual(data.records.map(record => record.objectKey).sort(), scenario.records.map(record => record.objectKey).sort());
  for (const expected of scenario.records) {
    const actual: PD.PracticeRecord = data.records.find(record => record.objectKey === expected.objectKey)!;
    for (const [key, value] of Object.entries(expected.values)) assert.equal(actual.values[key], value);
  }
  const from = data.records.find(record => record.objectKey === scenario.endpoints[0])!;
  const to = data.records.find(record => record.objectKey === scenario.endpoints[1])!;
  await runAs(w, 'ava', (q, a) => PD.linkRecords(q, a, id, scenario.relationship, from.id, to.id));
  assert.equal((await runAs(w, 'ava', (q, a) => PD.linkRecords(q, a, id, scenario.relationship, from.id, to.id))).duplicate, true);
  const countRecords = data.records.length;
  const denied = await postRecord(id, await signIn('rosa'), first);
  assert.ok([303, 403].includes(denied.status));
  if (denied.status === 303) assert.ok(new URL(denied.headers.get('location')!, base).searchParams.get('err'));
  assert.equal(Number((await one(w.db, 'select count(*) n from practice_records where matter_id=$1', [id])).n), countRecords, 'finance cannot add legal practice objects');
  data = await runAs(w, 'ortega', (q, a) => PD.read(q, a, id)); assert.ok(data);
  await runAs(w, 'ortega', (q, a) => PD.updateValues(q, a, id, data!.revision, { [scenario.secret]: 'SAMPLE confidential analysis' }));
  const financeData = await runAs(w, 'rosa', (q, a) => PD.read(q, a, id)); assert.ok(financeData);
  assert.equal(Object.hasOwn(financeData.values, scenario.secret), false);
  assert.equal(await w.db.tx({ firmId: null, personId: person('morgan') }, q => R.matterWorkspace(q, id)), null, 'platform administration alone grants no matter authority');

  const sourceText = `SAMPLE ${scenario.key} notice: a human-reviewed fictional response is due 2027-01-20.`;
  const document = await runAs(w, 'ava', (q, a) => O.uploadDocument(q, w.blobs, a, id,
    { filename: 'source-sample.txt', contentType: 'text/plain', bytes: Buffer.from(sourceText) }, { title: 'Synthetic source notice', kind: 'correspondence' }));
  const deadline = await runAs(w, 'ortega', (q, a) => O.proposeDeadline(q, a, id, { title: 'Synthetic source response', dueOn: '2027-01-20',
    documentId: document.documentId, revision: document.revision, location: 'p. 1', excerpt: 'fictional response is due 2027-01-20' }));
  await assert.rejects(runAs(w, 'ava', (q, a) => W.confirmDeadline(q, a, deadline, 'verified', document.revision)), isStatus(403));
  await runAs(w, 'ortega', (q, a) => W.confirmDeadline(q, a, deadline, 'verified', document.revision));
  const collectionTask = await one(w.db, `select id,assignee_id from tasks where matter_id=$1 and template_task_key='collect_information'`, [id]);
  assert.equal(collectionTask.assignee_id, person('ava'));
  await runAs(w, 'ava', (q, a) => W.completeTask(q, a, collectionTask.id));
  await completeAvailableTasks(w, id);

  const invitation = await runAs(w, 'ortega', (q, a) => P.inviteClient(q, a, id,
    { email: input.clientEmail!, scopes: ['progress', 'documents', 'messages', 'tasks', 'invoices'] }, base));
  const token = invitation.message.text.match(/token=([\w-]+)/)?.[1]; assert.ok(token);
  const accepted = await P.acceptToken(w.db, token, true); assert.equal(typeof accepted, 'object');
  if (typeof accepted !== 'object') throw new Error('The synthetic scoped portal invitation was not accepted');
  const portal = await P.loadSession(w.db, accepted.sid); assert.ok(portal);
  assert.deepEqual((await P.inPortal(w.db, portal, q => P.home(q))).matters.map(matter => matter.id), [id]);
  const share = await runAs(w, 'ortega', (q, a) => P.shareDocument(q, a, id, invitation.accountId, document.documentId));
  const shared = await P.inPortal(w.db, portal, q => P.documentBlob(q, share)); assert.ok(shared);
  assert.equal((await w.blobs.get(portal.firmId, shared.storage_key)).toString('utf8'), sourceText);
  const clientTask = await runAs(w, 'ortega', (q, a) => P.addClientTask(q, a, id, invitation.accountId, 'Confirm the synthetic source receipt', null));
  await P.inPortal(w.db, portal, q => P.clientCompleteTask(q, clientTask));
  await P.inPortal(w.db, portal, q => P.clientMessage(q, id, 'SAMPLE: received and reviewed the shared file.'));
  await runAs(w, 'ortega', (q, a) => P.markClientRead(q, a, id));

  const hourly = !['estate_flat_fee','immigration'].includes(scenario.key);
  let flatTime: string | undefined;
  let hourlyTime: string | undefined;
  if (!hourly) {
    await runAs(w,'rosa',(q,a)=>B.setRate(q,a,{personId:person('ortega'),matterId:id,rateCents:10000,effectiveFrom:'2026-01-01'}));
    flatTime=await runAs(w,'ortega',(q,a)=>B.recordTime(q,a,id,{workDate:'2026-12-19',minutes:30,description:'Synthetic evidence review within fixed fee'}));
  }
  if (hourly) {
    if (scenario.key === 'civil_litigation') await runAs(w, 'rosa', (q, a) => B.setRate(q, a, { rateCents: 30000, effectiveFrom: '2026-01-01' }));
    hourlyTime=await runAs(w, 'ortega', (q, a) => B.recordTime(q, a, id, { workDate: '2026-12-19', minutes: 60, description: 'Synthetic case review' }));
  }
  await assert.rejects(runAs(w,'rosa',(q,a)=>B.draftInvoice(q,a,id,{type:hourly?'flat':'hourly',...(hourly?{flatCents:10000}:{})})),isStatus(409));
  if(scenario.key==='civil_litigation'){
    // Actual dispatch/approval boundary, not only a fixture-level agent evaluation.
    await runAs(w,'ortega',(q,a)=>B.recordTime(q,a,id,{workDate:'2026-12-19',minutes:180,description:'Synthetic additional billable work'}));
    await AR.evaluateAll(w.db);
    for(let i=0;i<8;i++){await AR.runOnce(w.db,w.blobs,{noBackoff:true});if((await w.db.admin.query("select id from agent_proposals where matter_id=$1 and kind='draft_invoice' and status='proposed'",[id])).length)break;}
    const [proposal]=await w.db.admin.query("select * from agent_proposals where matter_id=$1 and kind='draft_invoice' and status='proposed' order by created_at desc",[id]);
    assert.ok(proposal,'hourly threshold dispatch produces a governed proposal');
    assert.equal(proposal.payload.unbilled_cents,120000);
    const sys=await w.db.tx({firmId:firm('juniper'),system:true},q=>B.billingSnapshot(q,id));
    assert.equal(sys?.snapshotHash,proposal.payload.snapshotHash);
    await runAs(w,'ortega',(q,a)=>B.recordTime(q,a,id,{workDate:'2026-12-19',minutes:60,description:'New billable work after proposal'}));
    await assert.rejects(runAs(w,'rosa',(q,a)=>AR.decide(q,a,w.blobs,proposal.id,'approve',proposal.proposal_hash)),isStatus(409));
  }
  const snapshot=await runAs(w,'rosa',q=>B.billingSnapshot(q,id));
  assert.equal(snapshot?.type,hourly?'hourly':'flat');
  const invoice = await runAs(w, 'rosa', (q, a) => B.draftInvoice(q, a, id, hourly?{expectedSnapshot:snapshot!.snapshotHash}:{}));
  if(!hourly){
    assert.ok(flatTime);
    await assert.rejects(runAs(w,'rosa',(q,a)=>B.includeFlatFeeTime(q,a,flatTime!,invoice.id,invoice.hash,'Synthetic fixed fee inclusion')),isStatus(409),'draft invoice cannot cover time');
    await assert.rejects(runAs(w,'rosa',(q,a)=>B.draftInvoice(q,a,id,{})),isStatus(409));
    await assert.rejects(runAs(w,'rosa',(q,a)=>B.reviseInvoice(q,a,invoice.id,10000)),isStatus(409));
  }else{
    await assert.rejects(runAs(w,'rosa',(q,a)=>B.draftInvoice(q,a,id,{expectedSnapshot:snapshot!.snapshotHash})),isStatus(409));
  }
  assert.equal(invoice.totalCents, hourly ? (scenario.key==='civil_litigation'?150000:30000) : 150000, 'billing uses this exact published specialty version');
  await assert.rejects(runAs(w, 'rosa', (q, a) => B.approveInvoice(q, a, invoice.id, invoice.hash)), isStatus(403));
  await runAs(w, 'ortega', (q, a) => B.approveInvoice(q, a, invoice.id, invoice.hash));
  assert.match((await runAs(w, 'rosa', (q, a) => B.sendInvoice(q, a, invoice.id, '2027-02-01')))!.text, /mock email/);
  assert.deepEqual((await P.inPortal(w.db, portal, q => P.matterView(q, id))).invoices.map(invoice => invoice.id), [invoice.id]);
  const intent = await runAs(w, 'rosa', (q, a) => B.createIntent(q, a, invoice.id, invoice.totalCents, `b23:${scenario.key}`));
  const paymentRef = `mock_py_b23_${scenario.key}`;
  const body = JSON.stringify({ id: `evt_b23_${scenario.key}`, type: 'payment.succeeded', data: { intent_ref: intent.providerRef, payment_ref: paymentRef, amount_cents: invoice.totalCents, currency: 'usd' } });
  await B.handleWebhook(w.db, body, signWebhook(body));
  const payment = await one(w.db, 'select id from payments where external_ref=$1', [paymentRef]);
  await runAs(w, 'rosa', (q, a) => B.verifyPayment(q, a, payment.id));
  assert.equal((await one(w.db, 'select status from invoices where id=$1', [invoice.id])).status, 'paid_simulated');

  if (hourly) {
    const stillOpen=await runAs(w,'ortega',(q,a)=>B.recordTime(q,a,id,{workDate:'2026-12-20',minutes:15,description:'Synthetic hourly follow-up',billable:false}));
    await assert.rejects(runAs(w,'rosa',(q,a)=>B.includeFlatFeeTime(q,a,stillOpen,invoice.id,invoice.hash,'Synthetic hourly rejection')),isStatus(409));
    await assert.rejects(runAs(w,'rosa',(q,a)=>B.includeFlatFeeTime(q,a,hourlyTime!,invoice.id,invoice.hash,'Synthetic hourly invoice rejection')),isStatus(409));
  }
  if (!hourly) {
    const reason='Synthetic time included in the reviewed fixed fee';
    const afterTime=await runAs(w,'ortega',(q,a)=>B.recordTime(q,a,id,{workDate:'2026-12-20',minutes:15,description:'Synthetic follow-up within fixed fee'}));
    const nonBillable=await runAs(w,'ortega',(q,a)=>B.recordTime(q,a,id,{workDate:'2026-12-20',minutes:10,description:'Synthetic non-billable administration',billable:false}));
    await assert.rejects(runAs(w,'rosa',(q,a)=>B.includeFlatFeeTime(q,a,nonBillable,invoice.id,invoice.hash,reason)),isStatus(409));
    const [first]=await w.db.admin.query('select status,minutes,rate_cents,amount_cents from time_entries where id=$1',[flatTime]);
    assert.equal(first.status,'unbilled'); assert.equal(Number(first.amount_cents),5000);
    assert.ok((await runAs(w,'ortega',q=>W.closeoutBlockers(q,id))).includes('2 unbilled time or expense entries'));
    await assert.rejects(runAs(w,'ortega',(q,a)=>B.includeFlatFeeTime(q,a,flatTime!,invoice.id,invoice.hash,reason)),isStatus(403));
    await assert.rejects(runAs(w,'hank',(q,a)=>B.includeFlatFeeTime(q,a,flatTime!,invoice.id,invoice.hash,reason),'cedar'),isStatus(403));
    await assert.rejects(runAs(w,'rosa',(q,a)=>B.includeFlatFeeTime(q,a,flatTime!,randomUUID(),invoice.hash,reason)),isStatus(403));
    await assert.rejects(runAs(w,'rosa',(q,a)=>B.includeFlatFeeTime(q,a,flatTime!,invoice.id,'f'.repeat(64),reason)),isStatus(409));
    await assert.rejects(runAs(w,'ortega',q=>q.query("update time_entries set status='included_flat_fee',invoice_id=$2,included_reason=$3,included_invoice_hash=$4 where id=$1",[flatTime,invoice.id,reason,invoice.hash])),/authorized finance or owner/);
    const invBefore=await one(w.db,'select * from invoices where id=$1',[invoice.id]);
    const linesBefore=await w.db.admin.query('select * from invoice_lines where invoice_id=$1 order by id',[invoice.id]);
    assert.equal(linesBefore.some(l=>l.kind==='time'),false,'fixed fee does not charge hourly tracked work');
    const financeAuth=await signIn('rosa'), counselAuth=await signIn('ortega');
    const financePage=await (await fetch(base+'/app/billing',{headers:{cookie:financeAuth.cookie}})).text();
    const counselPage=await (await fetch(base+'/app/billing',{headers:{cookie:counselAuth.cookie}})).text();
    assert.match(financePage,/Include in flat fee/);
    assert.match(financePage,/Non-billable · no client charge/);
    assert.doesNotMatch(counselPage,/action="\/app\/billing\/time\/include-flat"/);
    const http=await fetch(base+'/app/billing/time/include-flat',{method:'POST',redirect:'manual',
      headers:{origin:base,cookie:financeAuth.cookie,'content-type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({_csrf:financeAuth.csrf,_idem:randomUUID(),time:flatTime!,invoice:invoice.id,hash:invoice.hash,reason})});
    assert.equal(http.status,303);
    assert.match(new URL(http.headers.get('location')!,base).searchParams.get('ok')??'',/No additional charge/);
    const rpt=await runAs(w,'rosa',(q,a)=>B.includeFlatFeeTime(q,a,afterTime,invoice.id,invoice.hash,reason));assert.equal(rpt.duplicate,false);
    const retry=await runAs(w,'rosa',(q,a)=>B.includeFlatFeeTime(q,a,afterTime,invoice.id,invoice.hash,reason));assert.equal(retry.duplicate,true);
    const included=await one(w.db,'select * from time_entries where id=$1',[flatTime]);
    assert.equal(included.status,'included_flat_fee');
    assert.equal(included.invoice_id,invoice.id); assert.equal(included.included_invoice_version,1);
    assert.equal(included.included_invoice_hash,invoice.hash);assert.equal(included.included_by,person('rosa'));
    assert.equal(included.included_reason,reason);assert.equal(included.minutes,first.minutes);
    assert.equal(Number(included.rate_cents),Number(first.rate_cents));assert.equal(Number(included.amount_cents),Number(first.amount_cents));
    assert.deepEqual(await one(w.db,'select * from invoices where id=$1',[invoice.id]),invBefore);
    assert.deepEqual(await w.db.admin.query('select * from invoice_lines where invoice_id=$1 order by id',[invoice.id]),linesBefore);
    assert.equal(Number((await one(w.db,"select count(*) n from audit_events where matter_id=$1 and action='billing.time_included_flat_fee'",[id])).n),2);
    await assert.rejects(runAs(w,'rosa',q=>q.query('update time_entries set minutes=1 where id=$1',[flatTime])),/history is immutable/);
    assert.ok(!(await runAs(w,'ortega',q=>W.closeoutBlockers(q,id))).some(b=>b.includes('unbilled')));
    assert.match(await (await fetch(base+'/app/billing',{headers:{cookie:financeAuth.cookie}})).text(),/Time included in flat fees/);
  }

  await runAs(w, 'ortega', (q, a) => W.beginClosing(q, a, id));
  await assert.rejects(runAs(w, 'ortega', (q, a) => W.closeMatter(q, a, id, 'Synthetic closeout')), isStatus(409));
  await runAs(w, 'ortega', (q, a) => W.completeDeadline(q, a, deadline, document.revision, 'SAMPLE fictional response completed and reviewed by counsel.'));
  await completeAvailableTasks(w, id);
  assert.deepEqual(await runAs(w, 'ortega', q => W.closeoutBlockers(q, id)), []);
  await runAs(w, 'ortega', (q, a) => W.closeMatter(q, a, id, 'Synthetic matter completed; final records delivered.'));
  await runAs(w, 'ortega', (q, a) => W.toRetention(q, a, id));
  assert.equal((await one(w.db, 'select stage from matters where id=$1', [id])).stage, 'retention');
  assert.ok(await runAs(w, 'ortega', async (q, a) => R.documentRevisionForDownload(q, a, document.documentId, document.revision)), 'retention preserves authorized historical document access');
  await runAs(w, 'ortega', (q, a) => P.revokeGrant(q, a, invitation.grantId));
  assert.equal(await P.inPortal(w.db, portal, q => P.documentBlob(q, share)), null);
  assert.equal((await one(w.db, 'select workflow_template_id from matters where id=$1', [id])).workflow_template_id, template.id);
  const audit = new Set((await w.db.admin.query('select action from audit_events where matter_id=$1', [id])).map(row => row.action));
  for (const action of ['inquiry.created', 'practice.initialized', 'practice.record_created', 'practice.relationship_linked', 'matter.opened', 'deadline.verified', 'deadline.completed', 'portal.granted', 'invoice.approved', 'matter.closed', 'matter.retention']) assert.ok(audit.has(action), action);
  assert.deepEqual((await verifyIntegrity(w.db, w.blobs)).failures, []);
  evidence.push({ practice: scenario.key, exactPublishedVersionBound: true, conditionalFailureAtomic: true, relatedObjectTypes: scenario.records.map(record => record.objectKey),
    relatedRecords: countRecords, relationship: scenario.relationship, duplicateHttpRecordPrevented: true, financeLegalObjectDenied: true,
    verifiedSourceDeadlineCompleted: true, scopedPortalAndRevocation: true, invoiceStatus: 'paid_simulated', finalStage: 'retention', historicalDocumentPreserved: true });
});

test('practice recovery: shipped scripts preserve all eight completed configurations, typed records, links, versions and encrypted documents', async t => {
  const admin = process.env.FIDO_TEST_PG_ADMIN_URL;
  if (!admin || spawnSync('pg_dump', ['--version']).status !== 0) { t.skip('requires the isolated real PostgreSQL harness and client tools'); return; }
  const bash = process.platform === 'win32' ? join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/bin/bash.exe') : 'bash';
  if (spawnSync(bash, ['--version']).status !== 0) { t.skip('requires Bash for the shipped recovery scripts'); return; }
  assert.equal(evidence.length, SCENARIOS.length, 'recovery includes eight actually completed specialty lifecycles');
  const checkpoint = mkdtempSync(join(tmpdir(), 'fido-practice-current-backup-'));
  const restoredStorage = mkdtempSync(join(tmpdir(), 'fido-practice-current-restore-'));
  let restored: Awaited<ReturnType<typeof openPg>> | undefined;
  try {
    const snapshot = await snapshotLegacy(w.db, w.blobs, ['workflow_templates', 'practice_catalog', 'firm_practice_areas', 'matters',
      'matter_practice_data', 'practice_records', 'practice_field_values', 'practice_relationships', 'workflow_stage_runs', 'time_entries', 'invoices', 'invoice_lines', 'audit_events']);
    const source = new URL(admin);
    source.pathname = '/' + (await one(w.db, 'select current_database() name')).name;
    const env = { ...process.env, DATABASE_URL: source.toString(), DATABASE_APP_URL: '', FIDO_STORAGE: 'local', FIDO_STORAGE_DIR: w.storageDir };
    const backup = spawnSync(bash, ['scripts/backup.sh', checkpoint], { env, encoding: 'utf8' });
    assert.equal(backup.status, 0, 'the shipped backup accepted the completed synthetic practice data');
    const targetUrl = await freshUrl(); assert.ok(targetUrl);
    const started = performance.now();
    const recovery = spawnSync(bash, ['scripts/restore.sh', backup.stdout.trim()], {
      env: { ...env, DATABASE_URL: targetUrl, FIDO_STORAGE_DIR: restoredStorage }, encoding: 'utf8',
    });
    assert.equal(recovery.status, 0, 'the shipped restore and integrity verification succeeded in the new empty target');
    const report = JSON.parse(recovery.stdout.slice(recovery.stdout.indexOf('{')));
    assert.equal(report.ok, true); assert.equal(report.storage_checked, true);
    restored = await openPg(targetUrl);
    await assertLegacyPreserved(restored, localEncryptedStore(restoredStorage), snapshot);
    for (const scenario of SCENARIOS) {
      const row = await one(restored, 'select matter_id from intake_requests where request_key=$1', [`b23-lifecycle:${scenario.key}`]);
      const practice: Awaited<ReturnType<typeof PD.read>> = await runAs({ db: restored }, 'ortega', (q, a) => PD.read(q, a, row.matter_id));
      assert.ok(practice); assert.equal(practice.templateId, templates.get(scenario.key)!.id);
      assert.equal(practice.records.length, scenario.records.length); assert.equal(practice.relationships.length, 1);
      assert.equal((await one(restored, 'select stage from matters where id=$1', [row.matter_id])).stage, 'retention');
      assert.equal(await restored.tx({ firmId: null, personId: person('morgan') }, q => R.matterWorkspace(q, row.matter_id)), null);
    }
    writePracticeEvidence('current-practice-recovery-pg', {
      scope: 'local synthetic shipped-script recovery; no hosted RTO/RPO claim', practicesRestored: SCENARIOS.map(s => s.key),
      typedRelatedRecordsRestored: SCENARIOS.reduce((n, s) => n + s.records.length, 0), relationshipsRestored: SCENARIOS.length,
      documentRevisionsChecked: report.documents_checked, publishedVersionBindingsPreserved: true, platformMatterDenialPreserved: true,
      restoreAndComparisonSeconds: Number(((performance.now() - started) / 1000).toFixed(3)),
    });
  } finally {
    await restored?.close();
    removeTemporaryDirectory(checkpoint);
    removeTemporaryDirectory(restoredStorage);
  }
});
