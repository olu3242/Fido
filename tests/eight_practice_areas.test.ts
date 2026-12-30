import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../src/admin/firm.ts';
import * as PD from '../src/practice/data.ts';
import * as WT from '../src/workflow/templates.ts';
import { STARTERS, PRACTICE_AREA_KEYS, installStarterDrafts } from '../src/practice/starters.ts';
import { US_JURISDICTIONS } from "../src/domain/reference_data.ts";
import { validateValues } from "../src/practice/definition.ts";
import { practiceFields } from "../src/http/views_practice.ts";
import { createApp, csrfFor } from '../src/http/server.ts';
import type { AddressInfo } from 'node:net';
import { person, firm, world, type World } from './helpers.ts';
import { adminView } from '../src/http/views_admin.ts';
import { runAs, one, removeTemporaryDirectory } from './practice_test_helpers.ts';
let w:World;
before(async()=>{w=await world()});
after(async()=>{await w?.db.close();if(w)removeTemporaryDirectory(w.storageDir)});
test('all eight selections provision only their own drafts; owner review is independent, selection is tenant-scoped and disablement preserves version',async()=>{
  assert.equal(Object.keys(STARTERS).length,8);
  let installed=0;
  for(const [area,key] of Object.entries(PRACTICE_AREA_KEYS)){
    assert.equal(WT.validateDefinition(STARTERS[key]).practice?.key,key);
    await runAs(w,'hank',(q,a)=>A.setPracticeArea(q,a,area,true),'cedar');
    const [draft]=await runAs(w,'hank',(q)=>q.query('select id,definition_hash hash,status from workflow_templates where practice_area=$1 and definition ? \'practice\'',[key]),'cedar');
    assert.equal(draft.status,'draft');
    await assert.rejects(runAs(w,'hank',(q,a)=>WT.review(q,a,draft.id,draft.hash),'cedar'),{status:403});
    assert.equal((await runAs(w,'hank',(q,a)=>PD.catalog(q,a),'cedar')).some(t=>t.id===draft.id),false);
    await runAs(w,'hank',(q,a)=>A.setPracticeArea(q,a,area,true),'cedar');
    assert.equal(Number((await one(w.db,'select count(*) n from workflow_templates where firm_id=$1 and definition ? \'practice\'',[firm('cedar')])).n),++installed);
  }
  const overview=await runAs(w,'hank',(q,a)=>A.overview(q,a),'cedar');
  for(const area of Object.keys(PRACTICE_AREA_KEYS)) assert.equal(overview.practiceTemplates[area],'draft');
  const page=adminView(overview,{id:'test',owner:true},'test').__html;
  assert.doesNotMatch(page,/no workflow template yet/);
  assert.equal((page.match(/draft · review required/g)||[]).length,8);
  // Juniper's manager prepares the library; its owner independently reviews and publishes.
  const drafts=await runAs(w,'priya',(q,a)=>installStarterDrafts(q,a));
  assert.equal(drafts.length,8);
  for(const d of drafts){
    const v=d;
    await runAs(w,'dana',async(q,a)=>{await WT.review(q,a,v.id,v.hash);await WT.publish(q,a,v.id,v.hash);await PD.setEnabled(q,a,d.key,true)});
    const selected=await runAs(w,'jordan',(q,a)=>PD.selected(q,a,v.id,v.hash));
    assert.equal(selected.definition.practice?.key,d.key);
    await assert.rejects(runAs(w,'hank',(q,a)=>PD.selected(q,a,v.id,v.hash),'cedar'),{status:403});
  }
  const ready=await runAs(w,'jordan',(q,a)=>PD.catalog(q,a));
  assert.equal(ready.length,8);
  await runAs(w,'dana',(q,a)=>A.setPracticeArea(q,a,'family',false));
  assert.equal((await runAs(w,'jordan',(q,a)=>PD.catalog(q,a))).some(t=>t.practice_area==='family_law'),false);
  assert.equal((await runAs(w,'dana',(q,a)=>A.overview(q,a))).practiceTemplates.family,'published');
  await runAs(w,'dana',(q,a)=>A.setPracticeArea(q,a,'family',true));
  assert.equal((await runAs(w,'jordan',(q,a)=>PD.catalog(q,a))).find(t=>t.practice_area==='family_law')?.id,ready.find(t=>t.practice_area==='family_law')?.id);
});

test('SSR intake selection presents eight distinct field sets and rejects stale hashes',async()=>{
  const server=createApp(w.db,w.blobs);
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  try{
    const login=await fetch(base+'/app/sign-in',{method:'POST',redirect:'manual',headers:{origin:base,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({person:person('jordan'),firm:firm('juniper')})});
    const cookie=login.headers.get('set-cookie')?.split(';')[0];assert.ok(cookie);
    const csrf=csrfFor(cookie.slice(cookie.indexOf('=')+1).split('.')[0]);
    const catalog=await runAs(w,'jordan',(q,a)=>PD.catalog(q,a));
    const initial=await fetch(base+'/app/intake/new',{headers:{cookie}});
    assert.equal(initial.status,200);
    const page=await initial.text();
    for(const row of catalog){
      assert.ok(page.includes(row.id));
      const response: Response=await fetch(base+'/app/intake/choose-practice',{method:'POST',redirect:'manual',headers:{origin:base,cookie,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({_csrf:csrf,workflow_template_id:row.id,expected_template_hash:row.hash,client:'Synthetic retained client'})});
      assert.equal(response.status,200);
      const body=await response.text();
      const fieldKey=STARTERS[row.practice_area].practice!.fields[0].key;
      assert.ok(body.includes('practice.'+fieldKey),fieldKey);
      assert.match(body,/Synthetic retained client/);
      assert.equal((await fetch(base+'/app/practices/intake-fields?template_id='+row.id+'&template_hash=stale',{headers:{cookie}})).status,409);
    }
  }finally{await new Promise<void>(r=>server.close(()=>r()))}
});

test('corporate jurisdiction picklists share the complete canonical catalog and retain conditional validation', () => {
  const jsonDefinition = structuredClone(STARTERS.corporate);
  const optional = jsonDefinition.practice!.objects.find(o => o.key === 'entities')!.fields.find(f => f.key === 'jurisdiction')!;
  const originalHash = WT.definitionHash(jsonDefinition);
  optional.visibleWhen = undefined;
  optional.requiredWhen = undefined;
  assert.equal(WT.definitionHash(jsonDefinition),originalHash,'only persisted JSON participates in review hashes');
  const definition = WT.validateDefinition(STARTERS.corporate).practice!;
  const fields = definition.fields;
  const formation = fields.find(f => f.key === 'formation_jurisdiction')!;
  const entity = definition.objects.find(o => o.key === 'entities')!;
  const codes = Object.keys(US_JURISDICTIONS);
  assert.deepEqual(formation.options, codes);
  assert.deepEqual(entity.fields.find(f => f.key === 'jurisdiction')?.options, codes);
  assert.equal(formation.type,'enum');
  const actor = {roles:['owner']};
  const input = {entity_name:'Fictional LLC',transaction_type:'formation'};
  assert.throws(() => validateValues(fields,input,actor),/required/);
  assert.throws(() => validateValues(fields,{...input,formation_jurisdiction:'Texas'},actor),/listed|option|choice|allowed/i);
  assert.equal(validateValues(fields,{...input,formation_jurisdiction:'US-TX'},actor).formation_jurisdiction,'US-TX');
  assert.doesNotThrow(() => validateValues(fields,{...input,transaction_type:'governance'},actor));
  assert.throws(() => validateValues(fields,{...input,transaction_type:'governance',formation_jurisdiction:'US-TX'},actor),/not currently available/);
  assert.throws(() => validateValues(entity.fields,{name:'Fictional entity',jurisdiction:'US-XX'},actor),/listed|option|choice|allowed/i);
  const page = practiceFields(fields,{...input,formation_jurisdiction:'US-TX'},actor).__html;
  assert.match(page,/<select name=['"]practice\.formation_jurisdiction['"]/);
  assert.match(page,/value=['"]US-TX['"]\s+selected>Texas \(TX\)/);
  const ordinary = structuredClone(STARTERS.corporate);
  ordinary.practice!.fields.find(f => f.key === 'transaction_type')!.options = Array.from({length:41},(_,i)=>'option_'+i);
  assert.throws(() => WT.validateDefinition(ordinary),/at most 40/);
  const mixed = structuredClone(STARTERS.corporate);
  mixed.practice!.fields.find(f => f.key === 'formation_jurisdiction')!.options![0] = 'US-ZZ';
  assert.throws(() => WT.validateDefinition(mixed),/at most 40/);
});

test('visual Corporate jurisdiction edits hash the persisted definition and permit separate review and publication', async () => {
  const published = (await runAs(w, 'jordan', (q,a) => PD.catalog(q,a))).find(t => t.practice_area === 'corporate')!;
  const draft = await runAs(w,'priya',(q,a)=>WT.newVersionFrom(q,a,published.id));
  const server = createApp(w.db,w.blobs);
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const signIn=async (who:string)=>{
    const login=await fetch(base+'/app/sign-in',{method:'POST',redirect:'manual',headers:{origin:base,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({person:person(who),firm:firm('juniper')})});
    assert.equal(login.status,303);
    const cookie=login.headers.get('set-cookie')!.split(';')[0];
    return {cookie,csrf:csrfFor(cookie.slice(cookie.indexOf('=')+1).split('.')[0])};
  };
  const post=async (who:Awaited<ReturnType<typeof signIn>>,action:string,data:URLSearchParams)=>{
    data.set('_csrf',who.csrf);
    return fetch(base+'/app/admin/practices/'+action,{method:'POST',redirect:'manual',headers:{origin:base,cookie:who.cookie,'content-type':'application/x-www-form-urlencoded'},body:data});
  };
  const row=async()=>one(w.db,'select definition,definition_hash,reviewed_hash,status from workflow_templates where id=$1',[draft.id]);
  const editForm=(hash:string,key:string,label:string,objectKey:string)=>{
    const data=new URLSearchParams({template_id:draft.id,expected_hash:hash,key,label,original_key:key,object_key:objectKey,type:'enum',sensitivity:'standard',options:Object.keys(US_JURISDICTIONS).join('\n'),default:''});
    for(const role of ['owner','manager','lawyer','intake','paralegal']){data.append('read_roles',role);data.append('write_roles',role)}
    return data;
  };
  try {
    const manager=await signIn('priya'), owner=await signIn('dana');
    let res=await post(manager,'field',editForm(draft.hash,'formation_jurisdiction','Proposed formation jurisdiction',''));
    assert.equal(res.status,303);assert.doesNotMatch(res.headers.get('location')!,/err=/);
    let current=await row();
    let formation=current.definition.practice.fields.find((f:any)=>f.key==='formation_jurisdiction');
    assert.deepEqual(formation.visibleWhen,{field:'transaction_type',equals:'formation'});
    assert.deepEqual(formation.requiredWhen,{field:'transaction_type',equals:'formation'});
    assert.equal(current.definition_hash,WT.definitionHash(current.definition));
    res=await post(manager,'field',editForm(current.definition_hash,'jurisdiction','Jurisdiction','entities'));
    assert.equal(res.status,303);assert.doesNotMatch(res.headers.get('location')!,/err=/);
    current=await row();
    const jurisdiction=current.definition.practice.objects.find((o:any)=>o.key==='entities').fields.find((f:any)=>f.key==='jurisdiction');
    assert.deepEqual(jurisdiction.options,Object.keys(US_JURISDICTIONS));
    assert.equal(Object.hasOwn(jurisdiction,'visibleWhen'),false);
    assert.equal(Object.hasOwn(jurisdiction,'requiredWhen'),false);
    assert.equal(current.definition_hash,WT.definitionHash(current.definition),'visual edit must hash exactly the stored JSON');
    const identity=()=>new URLSearchParams({template_id:draft.id,expected_hash:current.definition_hash});
    res=await post(manager,'review',identity());assert.match(res.headers.get('location')!,/err=/);
    res=await post(owner,'publish',identity());assert.match(res.headers.get('location')!,/err=/);
    res=await post(owner,'review',identity());assert.equal(res.status,303);assert.doesNotMatch(res.headers.get('location')!,/err=/);
    assert.equal((await row()).reviewed_hash,current.definition_hash);
    res=await post(owner,'publish',identity());assert.equal(res.status,303);assert.doesNotMatch(res.headers.get('location')!,/err=/);
    assert.equal((await row()).status,'published');
    const [prior]=await w.db.admin.query('select definition_hash,status from workflow_templates where id=$1',[published.id]);
    assert.equal(prior.definition_hash,published.hash);assert.equal(prior.status,'retired');
    assert.equal((await runAs(w,'jordan',(q,a)=>PD.selected(q,a,draft.id,current.definition_hash))).id,draft.id);
  } finally {await new Promise<void>(r=>server.close(()=>r()))}
});
