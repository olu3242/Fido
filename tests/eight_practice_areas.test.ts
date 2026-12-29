import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../src/admin/firm.ts';
import * as PD from '../src/practice/data.ts';
import * as WT from '../src/workflow/templates.ts';
import { STARTERS, PRACTICE_AREA_KEYS, installStarterDrafts } from '../src/practice/starters.ts';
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
