// Practice policy only narrows registered capabilities; providers remain synthetic.
import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as AR from '../src/agents/runtime.ts';
import * as AP from '../src/agents/practice.ts';
import { AGENTS,agentByKey,OPENING_CHECKLIST,type Proposal } from '../src/agents/registry.ts';
import { mockModel,type Model } from '../src/agents/model.ts';
import * as PD from '../src/practice/data.ts';
import { STARTERS,installStarterDrafts } from '../src/practice/starters.ts';
import * as WT from '../src/workflow/templates.ts';
import * as W from '../src/workflow/commands.ts';
import * as O from '../src/workflow/ops.ts';
import * as M from '../src/migrate/service.ts';
import { runAs,one } from './practice_test_helpers.ts';
import { world,firm,person,matter,type World } from './helpers.ts';
import type { Db,Q } from '../src/db/client.ts';
let w:World,n=0;const installed=new Map<string,{id:string;hash:string}>();
before(async()=>{
 w=await world();await AR.evaluateAll(w.db);
 const drafts=await runAs(w,'priya',(q,a)=>installStarterDrafts(q,a));
 for(const d of drafts) {await runAs(w,'dana',async(q,a)=>{await WT.review(q,a,d.id,d.hash);await WT.publish(q,a,d.id,d.hash);await PD.setEnabled(q,a,d.key,true);});installed.set(d.key,d);}
});
after(async()=>{await w?.db.close();});
const status=(n:number)=>(e:any)=>e?.status===n;
const system=<T>(fn:Parameters<World['db']['tx']>[1])=>w.db.tx({firmId:firm('juniper'),system:true},fn) as Promise<T>;
async function configured(key:string,change:(d:WT.TemplateDefinition)=>void=()=>{}) {
 const definition=structuredClone(STARTERS[key]);change(definition);
 const d=await runAs(w,'priya',(q,a)=>WT.createDraft(q,a,{key:`agent_practice_${++n}`,name:'Agent practice fixture',practiceArea:key,jurisdiction:'US',definition}));
 await runAs(w,'dana',async(q,a)=>{await WT.review(q,a,d.id,d.hash);await WT.publish(q,a,d.id,d.hash);await PD.setEnabled(q,a,key,true);});return d;
}
async function inquiry(key='estate_flat_fee',d=installed.get(key)!) {
 const samples:Record<string,Record<string,unknown>>={
   estate_flat_fee:{testator:'Synthetic Testator',planning_goal:'estate_plan'},immigration:{petitioner:'Synthetic Petitioner',beneficiary:'Synthetic Beneficiary',petition_type:'family'},civil_litigation:{plaintiff:'Synthetic Plaintiff',defendant:'Synthetic Defendant',case_filed:false},
   family_law:{client_role:'Synthetic client',matter_type:'divorce'},criminal_defense:{accused:'Synthetic client',case_status:'precharge'},personal_injury:{claimant:'Synthetic claimant',claim_type:'premises'},corporate:{entity_name:'Synthetic entity',transaction_type:'governance'},real_estate:{property_reference:'Synthetic property',transaction_type:'lease'}};
 const practiceValues=samples[key];
 return (await runAs(w,'jordan',(q,a)=>W.createInquiry(q,w.blobs,a,{workflowTemplateId:d.id,expectedTemplateHash:d.hash,practiceValues,requestKey:`practice-agent-${++n}`,clientName:'Synthetic Agent Client',parties:[],adverse:[],notes:'Synthetic practice agent inquiry.'}))).matterId;
}
async function leased(agent:string,id:string|null,subjectId:string,topic:string) {
 await AR.dispatch(w.db);
 const found=await one(w.db,`select id from jobs where agent_key=$1 and matter_id is not distinct from $2::uuid and payload->'event'->>'subjectId'=$3 order by created_at desc limit 1`,[agent,id,subjectId]);
 assert.ok(found,`${agent} job dispatched for ${topic}`);
 return one(w.db,`update jobs set status='running',attempts=attempts+1,lease_owner='practice-agent-test',locked_until=now()+interval '5 minutes' where id=$1 returning *`,[found.id]);
}
async function docJob(id:string,text='Synthetic source memo.') {
 const doc=await runAs(w,'dana',(q,a)=>O.uploadDocument(q,w.blobs,a,id,{filename:'source.txt',contentType:'text/plain',bytes:Buffer.from(text)},{title:'Synthetic source memo'}));
 return {doc,job:await leased('document',id,doc.documentId,'document.uploaded')};
}
const proposalCount=async(job:any)=>Number((await one(w.db,`select count(*)::int n from agent_proposals where job_id=$1`,[job.id])).n);
function blockedModel(){let started!:()=>void,release!:()=>void;const began=new Promise<void>(r=>started=r),wait=new Promise<void>(r=>release=r);const model:Model={...mockModel,async complete(task,data){started();await wait;return mockModel.complete(task,data);}};return {model,began,release};}
async function boundary(b:ReturnType<typeof blockedModel>,running:Promise<unknown>){await Promise.race([b.began,running.then(()=>{throw new Error('Model boundary was not reached');})]);}

test('all thirteen agents inherit only their bound published registry capabilities across eight practices',async()=>{
 assert.equal(AGENTS.length,13);
 for(const key of Object.keys(STARTERS)) {
   const id=await inquiry(key);
   const human=await runAs(w,'dana',(q,a)=>PD.read(q,a,id)),worker=await system<any>(q=>AP.snapshot(q,id));assert.equal(worker.revision,human!.revision,'worker sees the exact generation without field-value authority');
   for(const a of AGENTS) {const p=await system<Awaited<ReturnType<typeof AP.policy>>>(q=>AP.policy(q,a.key,id,a.triggers[0]));assert.equal(p.allowed,true,`${key}:${a.key}`);assert.deepEqual(p.tools,[...a.tools]);}
 }
});
test('configured trigger, tool and evidence requirements are enforced before publication',async()=>{
 const d=await configured('estate_flat_fee',def=>{const p=def.practice!.agents!.find(p=>p.key==='document')!;p.triggers=['document.uploaded'];p.tools=['document.read'];});
 const id=await inquiry('estate_flat_fee',d);
 assert.equal((await system<any>(q=>AP.policy(q,'document',id,'document.revised'))).allowed,false);
 const {job}=await docJob(id);let calls=0;await AR.runJob(w.db,w.blobs,job,{model:{...mockModel,async complete(t,v){calls++;return mockModel.complete(t,v);}}});
 assert.equal(calls,0);assert.equal(await proposalCount(job),0);assert.equal((await one(w.db,`select dead_reason from jobs where id=$1`,[job.id])).dead_reason,'refused');
 assert.equal(Number((await one(w.db,`select count(*)::int n from agent_tool_calls c join agent_runs r on r.id=c.run_id where r.job_id=$1 and c.tool='model' and not c.allowed`,[job.id])).n),1);
 const evidence=await configured('estate_flat_fee',def=>{def.practice!.agents!.find(p=>p.key==='intake')!.requireEvidence=true;});
 const eid=await inquiry('estate_flat_fee',evidence),ej=await leased('intake',eid,eid,'inquiry.created');await AR.runJob(w.db,w.blobs,ej,{model:mockModel});
 assert.equal(await proposalCount(ej),0);assert.match((await one(w.db,`select last_error from jobs where id=$1`,[ej.id])).last_error,/requires source evidence/);
});
test('configured work suppresses the estate fallback; legacy fallback excludes existing checklist tasks',async()=>{
 const a=agentByKey('matter')!;
 const event={id:'synthetic',firmId:firm('juniper'),matterId:randomUUID(),subjectId:'synthetic',topic:'matter.opened',data:{}};
 const run=(record:any)=>a.run({event,tools:{'matter.read':async()=>record},model:mockModel});
 assert.deepEqual(await run({stage:'active',workflow:{managed:true,name:'Immigration'}}),[]);
 const partial=await run({stage:'active',workflow:{managed:false},existing_task_titles:[OPENING_CHECKLIST[0]]});assert.equal(partial[0].payload.titles.length,OPENING_CHECKLIST.length-1);assert.ok(!partial[0].payload.titles.includes(OPENING_CHECKLIST[0]));
 const d=await configured('immigration'),id=await inquiry('immigration',d);
 await runAs(w,'priya',(q,a)=>W.routeInquiry(q,a,id,person('ortega'),person('sam')));const check=await one(w.db,`select id,party_hash from conflict_checks where matter_id=$1 order by created_at desc limit 1`,[id]);
 await runAs(w,'ortega',(q,a)=>W.decideConflict(q,a,check.id,'cleared','Synthetic no-conflict review.',check.party_hash));
 await runAs(w,'ortega',(q,a)=>W.reviseEngagement(q,w.blobs,a,id,'Synthetic engagement for human review.','Synthetic draft'));
 const env=await runAs(w,'ortega',(q,a)=>W.sendForSignature(q,a,id,['Synthetic Signer']));await runAs(w,'ortega',(q,a)=>W.completeEnvelopeMock(q,a,env));
 const action=await runAs(w,'ortega',(q,a)=>W.submitOpening(q,a,id));const proof=await one(w.db,`select evidence_hash from actions where id=$1`,[action]);await runAs(w,'sam',(q,a)=>W.decideAction(q,a,action,'approve',proof.evidence_hash,'Synthetic independent review.'));await runAs(w,'ortega',(q,a)=>W.executeOpening(q,a,action));
 const count=Number((await one(w.db,`select count(*)::int n from tasks where matter_id=$1`,[id])).n),job=await leased('matter',id,id,'matter.opened');await AR.runJob(w.db,w.blobs,job,{model:mockModel});
 assert.equal(await proposalCount(job),0);assert.equal(Number((await one(w.db,`select count(*)::int n from tasks where matter_id=$1`,[id])).n),count);assert.equal((await one(w.db,`select status from jobs where id=$1`,[job.id])).status,'succeeded');
});
test('workload excludes restricted and practice-ineligible tasks; global proofs detect off/on generations',async()=>{
 const d=await configured('estate_flat_fee'),id=await inquiry('estate_flat_fee',d);
 const workload=()=>system<any[]>(q=>AP.workload(q,'firm_intelligence','schedule.daily'));
 const before=await workload(),old=before.find(r=>r.id===person('ortega')).open_tasks;
 await runAs(w,'dana',(q,a)=>W.createTask(q,a,id,'Synthetic visible workload',person('ortega'),'2026-01-01',false));assert.equal((await workload()).find(r=>r.id===person('ortega')).open_tasks,old+1);
 const restricted=await inquiry('estate_flat_fee',d);await runAs(w,'dana',(q,a)=>W.createTask(q,a,restricted,'Synthetic restricted workload',person('ortega'),'2026-01-01',false));await w.db.admin.query(`update matters set restricted=true where id=$1`,[restricted]);
 assert.equal((await workload()).find(r=>r.id===person('ortega')).open_tasks,old+1);
 const denied=await configured('civil_litigation',def=>{def.practice!.agents!.find(p=>p.key==='firm_intelligence')!.enabled=false;});const deniedId=await inquiry('civil_litigation',denied);await runAs(w,'dana',(q,a)=>W.createTask(q,a,deniedId,'Synthetic excluded practice workload',person('ortega'),'2026-01-01',false));assert.equal((await workload()).find(r=>r.id===person('ortega')).open_tasks,old+1);
 const prior=await system<any>(q=>AP.snapshot(q,null,'firm_intelligence','schedule.daily'));await runAs(w,'dana',(q,a)=>PD.setEnabled(q,a,'estate_flat_fee',false));await runAs(w,'dana',(q,a)=>PD.setEnabled(q,a,'estate_flat_fee',true));const next=await system<any>(q=>AP.snapshot(q,null,'firm_intelligence','schedule.daily'));assert.equal(AP.sameSnapshot(prior,next),false);
});
test('changed practice data and disable/revoke during a model call refuse late publication while preserving usage',async()=>{
 for(const change of ['data','disable','revoke']) {
  const d=await configured('estate_flat_fee'),id=await inquiry('estate_flat_fee',d),{job}=await docJob(id),b=blockedModel();const running=AR.runJob(w.db,w.blobs,job,{model:b.model});
  try {await boundary(b,running);if(change==='data')await runAs(w,'dana',async(q,a)=>{const current=await PD.read(q,a,id);await PD.updateValues(q,a,id,current!.revision,{testator:'Updated Synthetic Testator'});});
    if(change==='disable'){await runAs(w,'dana',(q,a)=>PD.setEnabled(q,a,'estate_flat_fee',false));await runAs(w,'dana',(q,a)=>PD.setEnabled(q,a,'estate_flat_fee',true));}
    if(change==='revoke'){await runAs(w,'dana',(q,a)=>AR.revokeAgent(q,a,'document',true));await runAs(w,'dana',(q,a)=>AR.revokeAgent(q,a,'document',false));}
  }finally{b.release();await running;}
  assert.equal(await proposalCount(job),0,change);assert.equal((await one(w.db,`select status from jobs where id=$1`,[job.id])).status,'cancelled');const usage=await one(w.db,`select input_tokens,output_tokens from agent_runs where job_id=$1`,[job.id]);assert.ok(usage.input_tokens+usage.output_tokens>0);
 }
});
test('tool arguments and proposal matter boundaries reject cross-matter resources',async()=>{
 const d=await configured('estate_flat_fee'),id=await inquiry('estate_flat_fee',d),other=await inquiry('estate_flat_fee',d),otherDoc=await docJob(other),a=agentByKey('document')!,original=a.run;
 try {
  const first=await docJob(id);a.run=async({tools})=>{await tools['document.read'](otherDoc.doc.documentId);return [];};await AR.runJob(w.db,w.blobs,first.job,{model:mockModel});assert.equal(await proposalCount(first.job),0);assert.match((await one(w.db,`select last_error from jobs where id=$1`,[first.job.id])).last_error,/outside/);
  const second=await docJob(id);a.run=async()=>[{key:'forged',kind:'document_summary',matterId:other,payload:{summary:'Synthetic cross-matter attempt'},evidence:[],rationale:'Synthetic boundary test',reviewerRoles:['owner']}];await AR.runJob(w.db,w.blobs,second.job,{model:mockModel});assert.equal(await proposalCount(second.job),0);assert.match((await one(w.db,`select last_error from jobs where id=$1`,[second.job.id])).last_error,/outside its triggering matter/);
 }finally{a.run=original;}
});
test('human effects reject invalid decisions, stale configuration proofs and cross-matter evidence',async()=>{
 const d=await configured('estate_flat_fee'),id=await inquiry('estate_flat_fee',d),{job}=await docJob(id);await AR.runJob(w.db,w.blobs,job,{model:mockModel});const p=await one(w.db,`select * from agent_proposals where job_id=$1`,[job.id]);assert.ok(p);
 await assert.rejects(runAs(w,'dana',(q,a)=>AR.decide(q,a,w.blobs,p.id,'anything' as any,p.proposal_hash)),status(400));assert.equal((await one(w.db,`select status from agent_proposals where id=$1`,[p.id])).status,'proposed');
 await runAs(w,'dana',async(q,a)=>{const model=await PD.read(q,a,id);await PD.updateValues(q,a,id,model!.revision,{testator:'Later Synthetic Testator'});});assert.equal((await one(w.db,`select status from agent_proposals where id=$1`,[p.id])).status,'invalidated');
 const other=await inquiry('estate_flat_fee',d),otherSource=await docJob(other),context=await system<any>(q=>AP.snapshot(q,id));
 const forged:Proposal={key:'synthetic',kind:'document_summary',matterId:id,payload:{summary:'Synthetic wrong evidence',_practice_context:context},evidence:[{document_id:otherSource.doc.documentId,revision:1}],rationale:'Synthetic evidence boundary test',reviewerRoles:['owner']};const fid=randomUUID(),hash=AR.proposalHash('document',agentByKey('document')!.version,forged);
 await w.db.admin.query(`insert into agent_proposals(id,firm_id,agent_key,agent_version,job_id,matter_id,kind,payload,evidence,proposal_hash,rationale,reviewer_roles,idempotency_key)
 values($1,$2,'document',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[fid,firm('juniper'),agentByKey('document')!.version,job.id,id,forged.kind,JSON.stringify(forged.payload),JSON.stringify(forged.evidence),hash,forged.rationale,forged.reviewerRoles,fid]);
 await assert.rejects(runAs(w,'dana',(q,a)=>AR.decide(q,a,w.blobs,fid,'approve',hash)),status(409));assert.equal((await one(w.db,`select status from agent_proposals where id=$1`,[fid])).status,'invalidated');
});
test('PostgreSQL: a system practice policy lock serializes enablement through effect commit',async t=>{
 if(w.db.kind!=='pg'){t.skip('Requires independent real PostgreSQL transactions.');return;}
 const d=await configured('estate_flat_fee'),id=await inquiry('estate_flat_fee',d);let ready!:()=>void,release!:()=>void;const locked=new Promise<void>(r=>ready=r),wait=new Promise<void>(r=>release=r);
 const holding=system(q=>AP.policy(q,'document',id,'document.uploaded',true).then(async p=>{assert.equal(p.allowed,true);ready();await wait;}));
 await locked;try{await assert.rejects(runAs(w,'dana',async(q,a)=>{await q.query(`set local lock_timeout='250ms'`);await PD.setEnabled(q,a,'estate_flat_fee',false);}), (e:any)=>e.code==='55P03');}finally{release();await holding;}
 assert.equal((await system<any>(q=>AP.policy(q,'document',id,'document.uploaded'))).allowed,true);
});
test('one global practice cannot authorize migration assistance for a project bound to an excluded practice',async()=>{
 const allowed=await configured('estate_flat_fee'),denied=await configured('civil_litigation',d=>{d.practice!.agents!.find(p=>p.key==='migration')!.enabled=false;});
 const project=await runAs(w,'priya',(q,a)=>M.createProject(q,a,'Synthetic scoped project','universal_csv',{workflowTemplateId:denied.id,expectedTemplateHash:denied.hash,practiceValues:{plaintiff:'Synthetic Plaintiff',defendant:'Synthetic Defendant',case_filed:false}}));
 await runAs(w,'priya',(q,a)=>M.stage(q,a,project,'client','source_id,name,email\nscoped,,invalid-email\n'));
 assert.equal((await system<any>(q=>AP.policy(q,'migration',null,'migration.staged'))).allowed,true,'another current practice permits the global agent');assert.equal((await system<any>(q=>AP.projectPolicy(q,project,'migration.staged'))).allowed,false);
 await AR.dispatch(w.db);assert.equal(Number((await one(w.db,`select count(*)::int n from jobs where agent_key='migration' and payload->'event'->>'subjectId'=$1`,[project])).n),0);
 const positive=await runAs(w,'priya',(q,a)=>M.createProject(q,a,'Synthetic allowed project','universal_csv',{workflowTemplateId:allowed.id,expectedTemplateHash:allowed.hash,practiceValues:{testator:'Synthetic Person',planning_goal:'estate_plan'}}));
 await runAs(w,'priya',(q,a)=>M.stage(q,a,positive,'client','source_id,name,email\nallowed,,invalid-email\n'));const job=await leased('migration',null,positive,'migration.staged');await AR.runJob(w.db,w.blobs,job,{model:mockModel});const proposal=await one(w.db,`select * from agent_proposals where job_id=$1`,[job.id]);assert.ok(proposal);
 await runAs(w,'dana',(q,a)=>M.selectPractice(q,a,positive,denied.id,denied.hash,{plaintiff:'Synthetic Plaintiff',defendant:'Synthetic Defendant',case_filed:false}));
 await assert.rejects(runAs(w,'dana',(q,a)=>AR.decide(q,a,w.blobs,proposal.id,'approve',proposal.proposal_hash)),status(409));assert.equal((await one(w.db,`select status from agent_proposals where id=$1`,[proposal.id])).status,'invalidated');
});
test('revocation between the proxy check and actual document read exposes no blob text',async()=>{
 const d=await configured('estate_flat_fee'),id=await inquiry('estate_flat_fee',d),{job}=await docJob(id);let injected=false,reads=0,modelCalls=0;
 const wrapped:Db={...w.db,async tx(ctx,fn){
   const queries:string[]=[];const result=await w.db.tx(ctx,q=>fn({query:(async(sql:string,params?:unknown[])=>{queries.push(sql);return q.query(sql,params);}) as Q['query']}));
   // This is the proxy's standalone policy transaction, after its fast currentRun.
   // Withdraw permission after it commits, immediately before the real tool tx begins.
   if(!injected&&ctx.system&&queries.length===1&&queries[0].includes('select t.definition, c.key catalog_key')){injected=true;await runAs(w,'dana',(q,a)=>PD.setEnabled(q,a,'estate_flat_fee',false));}
   return result;
 }};
 try {await AR.runJob(wrapped,{...w.blobs,async get(f:string,k:string){reads++;return w.blobs.get(f,k);}},job,{model:{...mockModel,async complete(t,v){modelCalls++;return mockModel.complete(t,v);}}});}
 finally{await runAs(w,'dana',(q,a)=>PD.setEnabled(q,a,'estate_flat_fee',true));}
 assert.equal(injected,true);assert.equal(reads,0,'actual read rechecks locked authority before fetching plaintext');assert.equal(modelCalls,0);assert.equal(await proposalCount(job),0);
});
