import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as W from '../src/workflow/commands.ts';
import * as WT from '../src/workflow/templates.ts';
import * as PD from '../src/practice/data.ts';
import * as P from '../src/practice/definition.ts';
import { STARTERS,installStarterDrafts } from '../src/practice/starters.ts';
import * as R from '../src/workspaces/read.ts';
import * as Portal from '../src/portal/portal.ts';
import * as AR from '../src/agents/runtime.ts';
import * as M from '../src/migrate/service.ts';
import type { Q } from '../src/db/client.ts';
import { world,sess,person,firm,type World } from './helpers.ts';
let w:World,n=0;
before(async()=>{w=await world();await AR.syncAgents(w.db);await run('priya',(q,a)=>installStarterDrafts(q,a));});
after(async()=>{await w?.db.close();});
const run=<T>(who:string,fn:(q:Q,a:R.Actor)=>Promise<T>)=>W.inCommand(w.db,sess(who),async q=>fn(q,(await R.loadActor(q,person(who)))!));
const clone=<T>(x:T):T=>structuredClone(x);
const status=(n:number)=>(e:any)=>e?.status===n;
async function draft(){const definition=clone(STARTERS.estate_flat_fee);const d=await run('priya',(q,a)=>WT.createDraft(q,a,{key:`practice_test_${++n}`,name:'Practice test sample',practiceArea:'estate_flat_fee',jurisdiction:'US',definition}));return {...d,definition};}
async function publish(){const d=await draft();await run('dana',async(q,a)=>{await WT.review(q,a,d.id,d.hash);await WT.publish(q,a,d.id,d.hash);await PD.setEnabled(q,a,'estate_flat_fee',true);});return d;}
async function inquiry(d:Awaited<ReturnType<typeof publish>>){return (await run('jordan',(q,a)=>W.createInquiry(q,w.blobs,a,{requestKey:`practice-config-${++n}`,clientName:'Synthetic Practice Client',notes:'Synthetic notes',parties:[],adverse:[],workflowTemplateId:d.id,expectedTemplateHash:d.hash,practiceValues:{testator:'Synthetic Testator',planning_goal:'estate_plan'}}))).matterId;}

test('strict practice metadata validates types, references, bounded conditions and narrows registry policy',()=>{
 for(const def of Object.values(STARTERS)) assert.ok(WT.validateDefinition(clone(def)).practice);
 const p=clone(STARTERS.estate_flat_fee.practice!);
 assert.throws(()=>P.validatePractice({...p,unrecognized:true}),/unknown/);
 const bad=clone(p);bad.fields[0].requiredWhen={field:'missing',present:true};assert.throws(()=>P.validatePractice(bad),/known field/);
 const hidden=clone(p);hidden.fields[0].visibleWhen={field:'family_notes',present:true};assert.throws(()=>P.validatePractice(hidden),/hidden inputs/);
 const malformed=clone(p);(malformed.fields[0] as any).visibleWhen='code';assert.throws(()=>P.validatePractice(malformed),status(400));
 const tool=clone(p);tool.agents![0].tools.push('finance.release_funds');assert.throws(()=>P.validatePractice(tool),/narrow/);
 assert.throws(()=>P.validateValues(p.fields,{testator:'Testator',planning_goal:'probate'},{roles:['intake']}),/Probate court is required/);
 assert.throws(()=>P.validateValues(p.fields,{testator:'Testator',planning_goal:'estate_plan',probate_court:'Hidden court'},{roles:['intake']}),/not currently available/);
 assert.throws(()=>P.validateValues(p.fields,{testator:'Testator',planning_goal:'estate_plan',family_notes:'Denied'},{roles:['intake']}),status(403));
 assert.throws(()=>P.validateValues(p.fields,{testator:{nested:'bad'}},{roles:['intake']}),/scalar/);
 const fs:P.PracticeField[]=[{key:'when',label:'When',type:'date',sensitivity:'standard',readRoles:['owner'],writeRoles:['owner']}];
 assert.throws(()=>P.validateValues(fs,{when:'2026-02-30'},{roles:['owner']}),/calendar date/);
});
test('new practice drafts require CAS, separate exact-hash review and independent editors at service and SQL boundaries',async()=>{
 const d=await draft(),changed=clone(d.definition);changed.practice!.description+=' Updated.';
 const wrong=clone(d.definition);wrong.practice!.key='immigration';await assert.rejects(run('priya',(q,a)=>WT.updateDraft(q,a,d.id,wrong,undefined,d.hash)),/catalog binding/);
 await assert.rejects(run('priya',q=>q.query(`update workflow_templates set definition=jsonb_set(definition,'{practice,key}','"immigration"') where id=$1`,[d.id])),/catalog binding/);
 await assert.rejects(run('priya',(q,a)=>WT.updateDraft(q,a,d.id,changed)),status(409));
 const h=await run('priya',(q,a)=>WT.updateDraft(q,a,d.id,changed,undefined,d.hash));
 await assert.rejects(run('priya',(q,a)=>WT.updateDraft(q,a,d.id,d.definition,undefined,d.hash)),status(409));
 await assert.rejects(run('dana',(q,a)=>WT.publish(q,a,d.id,h)),status(409));
 await run('dana',(q,a)=>WT.review(q,a,d.id,h));
 const second=clone(changed);second.practice!.description+=' Again.';const h2=await run('priya',(q,a)=>WT.updateDraft(q,a,d.id,second,undefined,h));
 const [row]=await w.db.admin.query(`select reviewed_hash from workflow_templates where id=$1`,[d.id]);assert.equal(row.reviewed_hash,null);
 await assert.rejects(run('dana',(q,a)=>WT.publish(q,a,d.id,h2)),status(409));
 await run('dana',(q,a)=>WT.updateDraft(q,a,d.id,changed,undefined,h2));
 await assert.rejects(run('dana',(q,a)=>WT.review(q,a,d.id,h)),status(403));
 await assert.rejects(run('dana',q=>q.query(`update workflow_templates set reviewed_hash=definition_hash,reviewed_by=app_person(),reviewed_at=now() where id=$1`,[d.id])),/independent/);
});
test('explicit selected version rejects disabled, stale and cross-firm configurations',async()=>{
 const d=await publish();await run('dana',(q,a)=>PD.setEnabled(q,a,'estate_flat_fee',false));
 await assert.rejects(run('jordan',(q,a)=>PD.selected(q,a,d.id,d.hash)),status(409));
 await run('dana',(q,a)=>PD.setEnabled(q,a,'estate_flat_fee',true));
 await assert.rejects(run('jordan',(q,a)=>PD.selected(q,a,d.id,'0'.repeat(64))),status(409));
 const selected=await run('jordan',(q,a)=>PD.selected(q,a,d.id,d.hash));assert.equal(selected.id,d.id);
 const unpublished=await draft();await assert.rejects(run('jordan',(q,a)=>PD.selected(q,a,unpublished.id,unpublished.hash)),status(409));
 const other=await w.db.tx({firmId:'00000000-0000-0000-0000-000000000001'},q=>q.query(`select id from workflow_templates where id=$1`,[d.id]));assert.deepEqual(other,[]);
});
test('typed values, role SQL filtering, record CAS, cardinality and bound UUID stay authoritative',async()=>{
 const d=await publish(),id=await inquiry(d);
 await run('dana',async(q,a)=>{const r=await PD.read(q,a,id);assert.equal(r!.values.testator,'Synthetic Testator');await PD.updateValues(q,a,id,r!.revision,{family_notes:'Synthetic confidential family fact'});});
 const intake=await run('jordan',(q,a)=>PD.read(q,a,id));assert.equal(intake!.values.family_notes,undefined);assert.ok(!intake!.practice.fields.some(f=>f.key==='family_notes'));
 const raw=await run('jordan',q=>q.query(`select value from practice_field_values where matter_id=$1 and field_key='family_notes'`,[id]));assert.deepEqual(raw,[]);
 await assert.rejects(run('jordan',q=>q.query(`insert into practice_field_values(firm_id,matter_id,template_id,field_key,value) values(app_firm(),$1,$2,'family_notes','"Denied"')`,[id,d.id])),/denied|row-level security/);
 await assert.rejects(run('dana',(q,a)=>PD.updateValues(q,a,id,1,{testator:'Stale update'})),status(409));
 const [one,two,estate]=await run('dana',async(q,a)=>[await PD.createRecord(q,a,id,'fiduciaries',{name:'Synthetic Fiduciary A'}),await PD.createRecord(q,a,id,'fiduciaries',{name:'Synthetic Fiduciary B'}),await PD.createRecord(q,a,id,'probate_records',{name:'Synthetic Estate'})]);
 assert.ok((await run('dana',(q,a)=>PD.search(q,a,'Fiduciary',id))).some(x=>x.recordId===one.id));
 assert.equal((await run('jordan',(q,a)=>PD.search(q,a,'confidential family',id))).length,0);
 assert.ok((await run('dana',(q,a)=>PD.dimensions(q,a))).some(x=>x.dimension==='Planning goal'&&x.value==='estate_plan'));
 const beforeLink=await run('dana',q=>PD.snapshot(q,id));
 await run('dana',(q,a)=>PD.linkRecords(q,a,id,'fiduciary_estate',one.id,estate.id));
 assert.equal((await run('dana',q=>PD.snapshot(q,id)))!.revision,beforeLink!.revision+1);
 await run('dana',(q,a)=>PD.linkRecords(q,a,id,'fiduciary_estate',one.id,estate.id));
 assert.equal((await run('dana',q=>PD.snapshot(q,id)))!.revision,beforeLink!.revision+1,'duplicate links do not advance evidence version');
 await run('dana',(q,a)=>PD.updateRecord(q,a,id,one.id,1,{name:'Updated synthetic fiduciary'}));
 await assert.rejects(run('dana',(q,a)=>PD.updateRecord(q,a,id,one.id,1,{name:'Lost update'})),status(409));
 await assert.rejects(run('dana',(q,a)=>PD.linkRecords(q,a,id,'beneficiary_assets',one.id,two.id)),status(400));
 const otherId=await inquiry(d),cross=await run('dana',(q,a)=>PD.createRecord(q,a,otherId,'probate_records',{name:'Other synthetic estate'}));
 await assert.rejects(run('dana',(q,a)=>PD.linkRecords(q,a,id,'fiduciary_estate',one.id,cross.id)),status(403));
 await assert.rejects(w.db.admin.query(`update matters set workflow_template_id=null where id=$1`,[id]),/keeps its bound/);
 await assert.rejects(w.db.admin.query(`update workflow_templates set definition='{}' where id=$1`,[d.id]),/immutable|cannot be removed/);
 await run('dana',(q,a)=>PD.deleteRecord(q,a,id,one.id,2));assert.ok(!(await run('dana',(q,a)=>PD.read(q,a,id)))!.relationships.some(x=>x.fromId===one.id));
});
test('portal practice projection requires the live exact progress grant and excludes private values and metadata',async()=>{
 const d=await publish(),id=await inquiry(d);
 await run('dana',async(q,a)=>{const r=await PD.read(q,a,id);await PD.updateValues(q,a,id,r!.revision,{family_notes:'SYNTHETIC PRIVATE FAMILY FACT'});});
 const inv=await run('dana',(q,a)=>Portal.inviteClient(q,a,id,{email:`practice-${++n}@example.test`,scopes:['progress']},'http://127.0.0.1'));
 await w.db.admin.query(`update portal_accounts set status='active' where id=$1`,[inv.accountId]);
 const view=()=>w.db.tx({firmId:firm('juniper'),portal:inv.accountId},q=>PD.readPortal(q,id));
 const result=await view();assert.equal(result.values.planning_goal,'estate_plan');
 assert.doesNotMatch(JSON.stringify(result),/FAMILY FACT|family_notes|Confidential family notes|testator|readRoles.*lawyer/);
 const raw=await w.db.tx({firmId:firm('juniper'),portal:inv.accountId},q=>q.query(`select value from practice_field_values where matter_id=$1`,[id]));assert.deepEqual(raw,[]);
 await run('dana',(q,a)=>Portal.revokeGrant(q,a,inv.grantId));assert.equal(await view(),null);
});
test('practice mutations invalidate pending proposals and disabling cancels owned pending leases permanently',async()=>{
 const d=await publish(),id=await inquiry(d),proposal=randomUUID(),job=randomUUID();
 const insertProposal=(pid:string)=>w.db.admin.query(`insert into agent_proposals(id,firm_id,agent_key,agent_version,matter_id,kind,payload,proposal_hash,rationale,reviewer_roles,idempotency_key)
   values($1,$2,'intake','1',$3,'route_inquiry','{}','synthetic-hash','Synthetic proposal',array['manager'],$4)`,[pid,firm('juniper'),id,pid]);
 await insertProposal(proposal);
 await run('dana',async(q,a)=>{const s=await PD.read(q,a,id);await PD.updateValues(q,a,id,s!.revision,{testator:'Updated Synthetic Testator'});});
 assert.equal((await w.db.admin.query(`select status from agent_proposals where id=$1`,[proposal]))[0].status,'invalidated');
 const pending=randomUUID();await insertProposal(pending);
 await w.db.admin.query(`insert into jobs(id,firm_id,kind,payload,idempotency_key,agent_key,matter_id,status,attempts,lease_owner,locked_until)
   values($1,$2,'agent','{}',$4,'intake',$3,'running',2,'synthetic-worker',now()+interval '5 minutes')`,[job,firm('juniper'),id,job]);
 await run('dana',(q,a)=>PD.setEnabled(q,a,'estate_flat_fee',false));
 const [stopped]=await w.db.admin.query(`select status,attempts,lease_owner,locked_until from jobs where id=$1`,[job]);
 assert.equal(stopped.status,'cancelled');assert.equal(stopped.attempts,2);assert.equal(stopped.lease_owner,null);assert.equal(stopped.locked_until,null);
 assert.equal((await w.db.admin.query(`select status from agent_proposals where id=$1`,[pending]))[0].status,'invalidated');
 await run('dana',(q,a)=>PD.setEnabled(q,a,'estate_flat_fee',true));
 assert.equal((await w.db.admin.query(`select status from jobs where id=$1`,[job]))[0].status,'cancelled');
});
test('shared migration configuration never stores owner-private values or role-limited defaults',async()=>{
 const d=await publish(),project=await run('priya',(q,a)=>M.createProject(q,a,'Synthetic shared migration','universal_csv'));
 await assert.rejects(run('dana',(q,a)=>M.selectPractice(q,a,project,d.id,d.hash,{testator:'Synthetic Person',planning_goal:'estate_plan',family_notes:'SYNTHETIC OWNER PRIVATE'})),status(403));
 await assert.rejects(run('dana',q=>q.query(`update migration_projects set workflow_template_id=$2,configuration_hash=$3,practice_values=$4 where id=$1`,[project,d.id,d.hash,JSON.stringify({family_notes:'SYNTHETIC OWNER PRIVATE'})])),/standard owner-and-manager/);
 await assert.rejects(run('dana',q=>q.query(`update migration_projects set workflow_template_id=$2,configuration_hash='wrong-hash' where id=$1`,[project,d.id])),/exact published tenant/);
 await run('dana',(q,a)=>M.selectPractice(q,a,project,d.id,d.hash,{testator:'Synthetic Shared Person',planning_goal:'estate_plan'}));
 const visible=await run('priya',q=>q.query(`select practice_values from migration_projects where id=$1`,[project]));assert.equal(visible[0].practice_values.testator,'Synthetic Shared Person');assert.doesNotMatch(JSON.stringify(visible),/PRIVATE|family_notes/);
 const privateDefault=structuredClone(STARTERS.estate_flat_fee);privateDefault.practice!.fields.find(f=>f.key==='family_notes')!.default='SYNTHETIC PRIVATE DEFAULT';
 const next=await run('priya',(q,a)=>WT.createDraft(q,a,{key:`shared_privacy_${++n}`,name:'Shared privacy fixture',practiceArea:'estate_flat_fee',jurisdiction:'US',definition:privateDefault}));await run('dana',async(q,a)=>{await WT.review(q,a,next.id,next.hash);await WT.publish(q,a,next.id,next.hash);});
 await assert.rejects(run('dana',(q,a)=>M.selectPractice(q,a,project,next.id,next.hash,{testator:'Synthetic Shared Person',planning_goal:'estate_plan'})),/private or role-limited defaults/);
 await assert.rejects(run('dana',q=>q.query(`update migration_projects set workflow_template_id=$2,configuration_hash=$3,practice_values='{}' where id=$1`,[project,next.id,next.hash])),/private or role-limited defaults/);
 assert.doesNotMatch(JSON.stringify(await run('priya',q=>q.query(`select practice_values from migration_projects where id=$1`,[project]))),/PRIVATE/);
});
