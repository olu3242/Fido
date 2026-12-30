import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/http/server.ts';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {world,as,firm,person,type World} from './helpers.ts';
import * as OA from '../src/workspaces/owner_analytics.ts';

let w:World,server:Server,base:string;
before(async()=>{w=await world();server=createApp(w.db,w.blobs);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+(server.address() as AddressInfo).port;});
after(async()=>{server?.close();await w?.db.close();});
const f=OA.filters(new URLSearchParams());
test('allowlisted filters, widget formats, IDs and layout sizes',()=>{
  assert.equal(OA.defaultLayout().widgets.length,10);
  for(const p of Object.keys(OA.PRESET_IDS) as (keyof typeof OA.PRESET_IDS)[])assert.deepEqual(OA.validateLayout(OA.defaultLayout(p)),OA.defaultLayout(p));
  for(const layout of [{version:1,widgets:[]},{version:1,widgets:[{id:'pipeline',format:'sql',width:'half'}]},{version:1,widgets:[{id:'pipeline',format:'bars',width:'wide'},{id:'pipeline',format:'table',width:'half'}]}])assert.throws(()=>OA.validateLayout(layout));
  for(const q of ['practice=secret','stage=unknown','period=7','period=90&period=30'])assert.throws(()=>OA.filters(new URLSearchParams(q)));
});
test('owner analytics uses authorized data and reconciles snapshot/period measures',async()=>{
  await as(w,'dana',async(q,a)=>{
    const d=await OA.ownerAnalytics(q,a,f);
    const [{n}]=await q.query('select count(*)::int n from matters where can_see_matter(id) and firm_id=app_firm()');
    assert.equal(d.scopeCount,n);assert.equal(d.pipeline.reduce((s,x)=>s+x.n,0),d.open);assert.equal(d.practice.reduce((s,x)=>s+x.n,0),d.open);
    assert.equal(d.tasks.overdue+d.tasks.dueSoon+d.tasks.later+d.tasks.unscheduled,d.tasks.open);
    assert.ok(d.restrictedHidden>=1);assert.doesNotMatch(JSON.stringify(d),/Whitaker/);
    assert.equal(d.billing.verified,0);assert.ok(d.billing.simulated>0);
    const filtered=await OA.ownerAnalytics(q,a,{...f,practice:'immigration'});
    assert.equal(filtered.practice.filter(x=>x.key!=='immigration').reduce((s,x)=>s+x.n,0),0);
  });
  await assert.rejects(()=>as(w,'priya',(q,a)=>OA.ownerAnalytics(q,a,f)),/owner/i);
});
test('personal preference revision, stale write and RLS isolation',async()=>{
  const layout=OA.defaultLayout('operations');
  await as(w,'dana',async(q,a)=>{
    assert.equal((await OA.preference(q,a)).revision,0);
    assert.equal(await OA.savePreference(q,a,layout,0),1);
  });
  await as(w,'dana',async(q,a)=>assert.deepEqual(await OA.preference(q,a),{layout,revision:1}));
  await assert.rejects(()=>as(w,'dana',(q,a)=>OA.savePreference(q,a,OA.defaultLayout('financial'),0)),/another session/);
  await as(w,'priya',async q=>assert.equal((await q.query('select * from owner_dashboard_preferences')).length,0));
  await as(w,'hank',async(q,a)=>{assert.equal((await OA.preference(q,a)).revision,0);assert.equal((await q.query('select * from owner_dashboard_preferences')).length,0);assert.equal(await OA.savePreference(q,a,OA.defaultLayout('financial'),0),1);},'cedar');
  // Schema-owner recovery sees both layouts; the actual request role is still personal-only.
  assert.equal((await w.db.admin.query(`select row_security_active('public.owner_dashboard_preferences') active`))[0].active,false);
  const savedRows=await w.db.admin.query('select person_id,layout from owner_dashboard_preferences order by person_id');
  assert.equal(savedRows.length,2);
  assert.deepEqual(savedRows.find(r=>r.person_id===person('dana'))?.layout,layout);
  assert.deepEqual(savedRows.find(r=>r.person_id===person('hank'))?.layout,OA.defaultLayout('financial'));
  await as(w,'dana',async q=>{
    assert.equal((await q.query(`select row_security_active('public.owner_dashboard_preferences') active`))[0].active,true);
    assert.deepEqual((await q.query('select person_id from owner_dashboard_preferences')).map(r=>r.person_id),[person('dana')]);
  });
  await as(w,'dana',async(q,a)=>assert.deepEqual(await OA.preference(q,a),{layout,revision:1}));
  await assert.rejects(()=>as(w,'priya',(q,a)=>OA.savePreference(q,a,layout,0)),/owner/i);
  await assert.rejects(()=>as(w,'priya',q=>q.query('insert into owner_dashboard_preferences(firm_id,person_id,layout) values(app_firm(),app_person(),$1::jsonb)',[JSON.stringify(layout)])),/row-level security/i);
  await as(w,'dana',async(q,a)=>{
    const p=await OA.preference(q,a);assert.equal(await OA.savePreference(q,a,OA.defaultLayout('governance'),p.revision),2);
  });
});
async function signIn(p:string){const r=await fetch(base+'/app/sign-in',{method:'POST',headers:{origin:base,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({person:person(p),firm:firm('juniper')}),redirect:'manual'});assert.equal(r.status,303);return r.headers.get('set-cookie')!.split(';')[0];}
const get=(p:string,cookie:string)=>fetch(base+p,{headers:{cookie},redirect:'manual'});
test('HTTP filter, export, authorized save and CSRF controls',async()=>{
  const cookie=await signIn('dana'),manager=await signIn('priya');
  const page=await get('/app/w/owner?period=30',cookie);assert.equal(page.status,200);const body=await page.text();
  assert.match(body,/Owner dashboard/);assert.match(body,/Customize dashboard/);assert.match(body,/Verified live receipts/);assert.doesNotMatch(body,/Whitaker/);
  assert.equal((await get('/app/w/owner?stage=nope',cookie)).status,400);
  assert.equal((await get('/app/w/owner',manager)).status,403);
  assert.equal((await get('/app/w/owner/export.csv',manager)).status,403);
  const csv=await get('/app/w/owner/export.csv?period=30',cookie);assert.equal(csv.status,200);assert.match(csv.headers.get('content-disposition')!,/fido-owner-dashboard.csv/);assert.match(await csv.text(),/"billing","verified"/);
  const csrf=body.match(/name="_csrf" value="([^"]+)"/)![1],rev=body.match(/name="revision" value="([^"]+)"/)![1];
  const payload=new URLSearchParams({_csrf:csrf,layout:JSON.stringify(OA.defaultLayout('financial')),revision:rev,period:'30'});
  const post=(body:URLSearchParams,c=cookie)=>fetch(base+'/app/w/owner/layout',{method:'POST',headers:{cookie:c,origin:base,'content-type':'application/x-www-form-urlencoded'},body,redirect:'manual'});
  assert.equal((await post(new URLSearchParams({...Object.fromEntries(payload),_csrf:'bad'}))).status,403);
  const saved=await post(payload);assert.equal(saved.status,303);assert.match(saved.headers.get('location')!,/ok=/);
  const next=await (await get(saved.headers.get('location')!,cookie)).text();assert.match(next,/Personal layout saved/);
  const stale=await post(payload);assert.match(stale.headers.get('location')!,/err=/);
});
