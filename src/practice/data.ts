import type { Q } from '../db/client.ts';
import type { Actor } from '../workspaces/read.ts';
import { Forbidden } from '../workspaces/read.ts';
import { Conflict, Invalid, Stale, audit, invalidateFor } from '../workflow/commands.ts';
import { definitionHash, type TemplateDefinition } from '../workflow/templates.ts';
import { conditionMatches, mayRead, mayWrite, validatePractice, validateValues, type PracticeDefinition, type Scalar } from './definition.ts';

type Values = Record<string, Scalar>;
export type PracticeRecord = { id: string; objectKey: string; revision: number; values: Values };
export type InitialRecord = { objectKey: string; values: Record<string, unknown> };
export async function catalog(q: Q, _a?: Actor) {
  return q.query(`select t.id,t.key,t.name,t.version,t.definition_hash hash,t.definition_hash,t.practice_area,t.jurisdiction,t.definition,
    p.description,fa.enabled from workflow_templates t join practice_catalog p on p.firm_id=t.firm_id and p.key=t.practice_area
    join firm_practice_areas fa on fa.firm_id=p.firm_id and fa.key=p.area_key
    where t.status='published' and p.status='active' and fa.enabled order by p.name,t.name,t.version desc`);
}
export async function setEnabled(q: Q, a: Actor, key: string, enabled: boolean) {
  if (!a.roles.includes('owner')) throw new Forbidden('Only an owner enables practice configurations.');
  if (typeof enabled !== 'boolean') throw new Invalid('Enablement must be boolean.');
  const [p] = await q.query(`select area_key from practice_catalog where key=$1 and status='active' for share`,[key]);
  if (!p) throw new Forbidden('Practice configuration not available.');
  await q.query(`insert into firm_practice_areas(firm_id,key,enabled,set_by) values(app_firm(),$1,$2,$3)
    on conflict(firm_id,key) do update set enabled=excluded.enabled,set_by=excluded.set_by,set_at=now()`,[p.area_key,enabled,a.id]);
  if(!enabled) {
    const jobs=await q.query(`update jobs set status='cancelled',last_error='Practice configuration disabled',locked_until=null,lease_owner=null,updated_at=now()
      where kind='agent' and status in ('queued','running') and matter_id in(select m.id from matters m join workflow_templates t on t.id=m.workflow_template_id where t.practice_area=$1) returning id`,[key]);
    const proposals=await q.query(`update agent_proposals set status='invalidated',status_reason='Practice configuration disabled'
      where status in ('proposed','approved') and matter_id in(select m.id from matters m join workflow_templates t on t.id=m.workflow_template_id where t.practice_area=$1) returning id`,[key]);
    for(const j of jobs) await audit(q,a,'practice.job_cancelled','job',j.id,null,{practiceKey:key});
    for(const proposal of proposals) await audit(q,a,'practice.proposal_invalidated','agent_proposal',proposal.id,null,{practiceKey:key});
  }
  await audit(q,a,'practice.enabled','practice_configuration',key,null,{enabled});
}
export async function selected(q: Q, _a: Actor, templateId: string, hash: string) {
  if (!/^[0-9a-f-]{36}$/i.test(templateId)) throw new Invalid('Select a published practice configuration.');
  const [t] = await q.query(`select * from workflow_templates where id=$1`,[templateId]);
  if (!t) throw new Forbidden('Practice configuration not available.');
  // Refuse a known draft before taking version locks. In particular an import
  // project must not wait on a publisher's draft while holding its project row.
  if(t.status!=='published')throw new Conflict('Select a published practice configuration.');
  const [{allowed}] = await q.query(`select practice_lock_selection($1,$2) allowed`,[templateId,hash]);
  if (!allowed || t.status !== 'published') throw new Conflict('This practice configuration is disabled, stale or no longer published.');
  if (hash !== t.definition_hash || definitionHash(t.definition) !== hash) throw new Stale('The practice configuration changed. Review the selected published version.');
  const [legacy] = await q.query(`select key,version from practice_templates where key=$1 order by version desc limit 1`,[t.practice_area]);
  if (!legacy) throw new Conflict('The compatibility template is unavailable.');
  return { id:t.id as string,key:t.key as string,name:t.name as string,version:Number(t.version),hash:t.definition_hash as string,
    definition:t.definition as TemplateDefinition,legacyTemplateKey:legacy.key as string,legacyTemplateVersion:Number(legacy.version) };
}
async function bound(q: Q,matterId: string, lock = false) {
  const [m] = await q.query(`select id,workflow_template_id from matters where id=$1${lock ? ' for no key update' : ''}`,[matterId]);
  if (!m) throw new Forbidden('Matter not available.');
  if (!m.workflow_template_id) return null;
  const [t] = await q.query(`select id,key,name,version,definition,definition_hash from workflow_templates where id=$1`,[m.workflow_template_id]);
  if (!t?.definition.practice) return null;
  return {templateId:t.id as string,key:t.key as string,name:t.name as string,version:Number(t.version),hash:t.definition_hash as string,practice:validatePractice(t.definition.practice)};
}
const valuesOf = (rows: any[]) => Object.fromEntries(rows.map(x=>[x.field_key,x.value])) as Values;
async function fieldValues(q: Q,matterId: string,recordId: string|null=null) {
  return valuesOf(await q.query(`select field_key,value from practice_field_values where matter_id=$1 and record_id is not distinct from $2::uuid`,[matterId,recordId]));
}
async function writeValues(q: Q,matterId: string,templateId: string,values: Values,recordId: string|null=null) {
  for(const [key,value] of Object.entries(values)) {
    const [row] = await q.query(`select id from practice_field_values where matter_id=$1 and record_id is not distinct from $2::uuid and field_key=$3`,[matterId,recordId,key]);
    if(row) await q.query(`update practice_field_values set value=$2::jsonb where id=$1`,[row.id,JSON.stringify(value)]);
    else await q.query(`insert into practice_field_values(firm_id,matter_id,template_id,record_id,field_key,value) values(app_firm(),$1,$2,$3,$4,$5::jsonb)`,[matterId,templateId,recordId,key,JSON.stringify(value)]);
  }
}
export async function snapshot(q: Q,matterId: string) {
  const [s]=await q.query(`select m.workflow_template_id "templateId",t.definition_hash hash,coalesce(d.revision,0)::int revision from matters m left join workflow_templates t on t.id=m.workflow_template_id left join matter_practice_data d on d.matter_id=m.id where m.id=$1`,[matterId]); return s??null;
}
async function changed(q: Q,a: Actor,matterId: string) {
  await q.query(`update matter_practice_data set revision=revision+1 where matter_id=$1`,[matterId]);
  await invalidateFor(q,matterId,'Practice data changed after submission',()=>true);
  const proposals=await q.query(`update agent_proposals set status='invalidated',status_reason='Practice data changed after submission' where matter_id=$1 and status in ('proposed','approved') returning id`,[matterId]);
  for(const p of proposals) await audit(q,a,'agent.proposal_invalidated','agent_proposal',p.id,matterId,{reason:'Practice data changed after submission'});
}
export async function persistInitial(q: Q,a: Actor,matterId: string,values: unknown,records: InitialRecord[] = []) {
  const b=await bound(q,matterId,true);
  if(!b) { if(Object.keys((values ?? {}) as object).length || records.length) throw new Invalid('This legacy workflow has no practice extension fields.'); return; }
  if(!Array.isArray(records)||records.length>100) throw new Invalid('At most 100 initial related records.');
  const checked=validateValues(b.practice.fields,values,a);
  const [existing]=await q.query(`select matter_id from matter_practice_data where matter_id=$1`,[matterId]);
  if(existing) throw new Conflict('Practice data is already initialized.');
  await q.query(`insert into matter_practice_data(firm_id,matter_id,template_id) values(app_firm(),$1,$2)`,[matterId,b.templateId]);
  await writeValues(q,matterId,b.templateId,Object.fromEntries(Object.entries(checked).filter(([k])=>mayWrite(b.practice.fields.find(f=>f.key===k)!,a))));
  for(const r of records) { if(!r||Object.keys(r).some(k=>!['objectKey','values'].includes(k))) throw new Invalid('Unknown initial record property.'); await createRecord(q,a,matterId,r.objectKey,r.values); }
  await audit(q,a,'practice.initialized','matter',matterId,matterId,{templateId:b.templateId,hash:b.hash,fields:Object.keys(checked),records:records.length});
}
function visiblePractice(p: PracticeDefinition,a: Actor,values: Values) {
  // Keep readable conditional schema so a controller change can reveal its dependent input.
  // Current inactive values remain redacted separately below.
  const fs=p.fields.filter(f=>mayRead(f,a)); const os=p.objects.filter(o=>mayRead(o,a));
  const keys=new Set(fs.map(f=>f.key)), objects=new Set(os.map(o=>o.key));
  return {...p,fields:fs,objects:os.map(o=>({...o,fields:o.fields.filter(f=>mayRead(f,a))})),relationships:p.relationships.filter(r=>objects.has(r.from)&&objects.has(r.to)),
    layouts:p.layouts.filter(l=>(!l.roles||l.roles.some(r=>a.roles.includes(r)))&&conditionMatches(l.when,values)).map(l=>({...l,fields:l.fields?.filter(k=>keys.has(k)),objects:l.objects?.filter(k=>objects.has(k))}))};
}
export async function read(q: Q,a: Actor,matterId: string) {
  const [visibleMatter]=await q.query(`select id from matters where id=$1`,[matterId]); if(!visibleMatter) return null;
  const b=await bound(q,matterId); if(!b) return null;
  const [state]=await q.query(`select revision from matter_practice_data where matter_id=$1`,[matterId]);
  const values=await fieldValues(q,matterId), practice=visiblePractice(b.practice,a,values);
  const visible=new Set(practice.fields.filter(f=>conditionMatches(f.visibleWhen,values)).map(f=>f.key));
  const records:PracticeRecord[]=[];
  for(const r of await q.query(`select id,object_key,revision from practice_records where matter_id=$1 order by created_at,id`,[matterId])) {
    const o=practice.objects.find(o=>o.key===r.object_key); if(!o) continue; const rv=await fieldValues(q,matterId,r.id);
    records.push({id:r.id,objectKey:r.object_key,revision:Number(r.revision),values:Object.fromEntries(o.fields.filter(f=>conditionMatches(f.visibleWhen,rv)).filter(f=>Object.hasOwn(rv,f.key)).map(f=>[f.key,rv[f.key]]))});
  }
  const relationships=(await q.query(`select key,from_id,to_id from practice_relationships where matter_id=$1`,[matterId])).filter(r=>records.some(x=>x.id===r.from_id)&&records.some(x=>x.id===r.to_id)).map(r=>({key:r.key as string,fromId:r.from_id as string,toId:r.to_id as string}));
  return {...b,matterId,practice,revision:Number(state?.revision??1),values:Object.fromEntries(Object.entries(values).filter(([k])=>visible.has(k))) as Values,records,relationships};
}
/** The SQL function checks the current active portal grant and emits only explicit standard portal fields. */
export async function readPortal(q: Q,matterId: string) {
  const [r]=await q.query(`select portal_practice_data($1) data`,[matterId]); return r?.data??null;
}
export async function updateValues(q: Q,a: Actor,matterId: string,expectedRevision: number,input: unknown) {
  const b=await bound(q,matterId,true); if(!b) throw new Conflict('Legacy matter has no practice fields.');
  const [s]=await q.query(`select revision from matter_practice_data where matter_id=$1 for update`,[matterId]);
  if(!s||Number(s.revision)!==expectedRevision) throw new Stale('Practice data changed. Reload before saving.');
  const existing=await fieldValues(q,matterId),v=validateValues(b.practice.fields,input,a,{existing,partial:true});
  const patch=Object.fromEntries(Object.keys(input as object).map(k=>[k,v[k]])); await writeValues(q,matterId,b.templateId,patch);
  await changed(q,a,matterId);
  await audit(q,a,'practice.values_updated','matter',matterId,matterId,{fields:Object.keys(patch),revision:expectedRevision+1,templateId:b.templateId}); return expectedRevision+1;
}
async function objectContext(q: Q,a: Actor,matterId: string,key: string) {
  const b=await bound(q,matterId,true); if(!b) throw new Conflict('Legacy matter has no practice objects.');
  const o=b.practice.objects.find(o=>o.key===key); if(!o||!mayWrite(o,a)) throw new Forbidden('Object not writable by this role.'); return {...b,object:o};
}
export async function createRecord(q: Q,a: Actor,matterId: string,objectKey: string,input: unknown) {
  const b=await objectContext(q,a,matterId,objectKey),values=validateValues(b.object.fields,input,a);
  const [{n}]=await q.query(`select count(*)::int n from practice_records where matter_id=$1`,[matterId]); if(n>=500) throw new Conflict('Related record limit reached.');
  const [r]=await q.query(`insert into practice_records(firm_id,matter_id,template_id,object_key,created_by) values(app_firm(),$1,$2,$3,$4) returning id,revision`,[matterId,b.templateId,objectKey,a.id]);
  await writeValues(q,matterId,b.templateId,Object.fromEntries(Object.entries(values).filter(([k])=>mayWrite(b.object.fields.find(f=>f.key===k)!,a))),r.id);
  await changed(q,a,matterId);
  await audit(q,a,'practice.record_created','practice_record',r.id,matterId,{objectKey,fields:Object.keys(values),templateId:b.templateId}); return {id:r.id as string,revision:Number(r.revision),objectKey,values};
}
async function record(q: Q,matterId: string,id: string) { const [r]=await q.query(`select * from practice_records where id=$1 and matter_id=$2`,[id,matterId]); if(!r) throw new Forbidden('Record not available.'); return r; }
export async function updateRecord(q: Q,a: Actor,matterId: string,id: string,expectedRevision: number,input: unknown) {
  // Matter before record is the common order for all extension mutations and relationship cardinality.
  await bound(q,matterId,true); const r=await record(q,matterId,id),b=await objectContext(q,a,matterId,r.object_key);
  if(Number(r.revision)!==expectedRevision) throw new Stale('Related record changed. Reload before saving.');
  const v=validateValues(b.object.fields,input,a,{existing:await fieldValues(q,matterId,id),partial:true}); const patch=Object.fromEntries(Object.keys(input as object).map(k=>[k,v[k]]));
  await writeValues(q,matterId,b.templateId,patch,id); await q.query(`update practice_records set revision=revision+1 where id=$1`,[id]);
  await changed(q,a,matterId);
  await audit(q,a,'practice.record_updated','practice_record',id,matterId,{fields:Object.keys(patch),revision:expectedRevision+1}); return expectedRevision+1;
}
export async function deleteRecord(q: Q,a: Actor,matterId: string,id: string,expectedRevision: number) {
  await bound(q,matterId,true); const r=await record(q,matterId,id); await objectContext(q,a,matterId,r.object_key);
  if(Number(r.revision)!==expectedRevision) throw new Stale('Related record changed. Reload before deleting.');
  await q.query(`delete from practice_records where id=$1`,[id]); await changed(q,a,matterId); await audit(q,a,'practice.record_deleted','practice_record',id,matterId,{objectKey:r.object_key,revision:expectedRevision});
}
export async function linkRecords(q: Q,a: Actor,matterId: string,key: string,fromId: string,toId: string) {
  const b=await bound(q,matterId,true); if(!b) throw new Conflict('No practice relationships.');
  const rel=b.practice.relationships.find(r=>r.key===key); if(!rel) throw new Invalid('Unknown relationship.');
  await objectContext(q,a,matterId,rel.from); await objectContext(q,a,matterId,rel.to);
  const from=await record(q,matterId,fromId),to=await record(q,matterId,toId); if(from.object_key!==rel.from||to.object_key!==rel.to) throw new Invalid('Relationship endpoints have the wrong record types.');
  const [old]=await q.query(`select 1 from practice_relationships where matter_id=$1 and key=$2 and from_id=$3 and to_id=$4`,[matterId,key,fromId,toId]); if(old) return {duplicate:true};
  const [{nf,nt}]=await q.query(`select count(*) filter(where from_id=$3)::int nf,count(*) filter(where to_id=$4)::int nt from practice_relationships where matter_id=$1 and key=$2`,[matterId,key,fromId,toId]);
  if(rel.maxFrom!=null&&nf>=rel.maxFrom||rel.maxTo!=null&&nt>=rel.maxTo) throw new Conflict('Relationship cardinality exceeded.');
  await q.query(`insert into practice_relationships(firm_id,matter_id,template_id,key,from_id,to_id) values(app_firm(),$1,$2,$3,$4,$5)`,[matterId,b.templateId,key,fromId,toId]); await changed(q,a,matterId); await audit(q,a,'practice.relationship_linked','matter',matterId,matterId,{key,fromId,toId}); return {duplicate:false};
}
export async function unlinkRecords(q: Q,a: Actor,matterId: string,key: string,fromId: string,toId: string) {
  const b=await bound(q,matterId,true); const rel=b?.practice.relationships.find(r=>r.key===key); if(!rel) throw new Invalid('Unknown relationship.'); await objectContext(q,a,matterId,rel.from); await objectContext(q,a,matterId,rel.to);
  const rows=await q.query(`delete from practice_relationships where matter_id=$1 and key=$2 and from_id=$3 and to_id=$4 returning key`,[matterId,key,fromId,toId]); if(rows.length) { await changed(q,a,matterId); await audit(q,a,'practice.relationship_unlinked','matter',matterId,matterId,{key,fromId,toId}); }
}

/** Search reuses the role/condition projection; a hidden match produces no result or count. */
export async function search(q: Q,a: Actor,term: string,matterId?: string) {
  const text=term.trim(); if(text.length<2||text.length>120) return [];
  const like='%'+text.replace(/[\\%_]/g,c=>'\\'+c)+'%';
  const candidates=await q.query(`select distinct m.id,m.number,m.title from practice_field_values v join matters m on m.id=v.matter_id
    where ($2::uuid is null or m.id=$2) and (v.value#>>'{}') ilike $1 order by m.number,m.id limit 200`,[like,matterId??null]);
  const matches:{matterId:string;recordId:string|null;objectKey:string|null;fieldKey:string;label:string;value:Scalar;number:string;title:string;practice:string;version:number}[]=[];
  for(const m of candidates) {
    const model=await read(q,a,m.id); if(!model) continue;
    const add=(fs: typeof model.practice.fields,values:Values,recordId:string|null,objectKey:string|null)=>{
      for(const f of fs) if(f.searchable&&f.sensitivity==='standard'&&Object.hasOwn(values,f.key)&&String(values[f.key]??'').toLocaleLowerCase().includes(text.toLocaleLowerCase())&&matches.length<50)
        matches.push({matterId:m.id,recordId,objectKey,fieldKey:f.key,label:f.label,value:values[f.key],number:m.number,title:m.title,practice:model.practice.name,version:model.version});
    };
    add(model.practice.fields,model.values,null,null);
    for(const r of model.records) {const o=model.practice.objects.find(o=>o.key===r.objectKey);if(o)add(o.fields,r.values,r.id,r.objectKey);}
    if(matches.length>=50) break;
  }
  return matches;
}
/** Fixed report rows, not user-supplied SQL or arbitrary JSON paths. */
export async function dimensions(q: Q,a: Actor) {
  const rows:{matter:string;practice:string;version:number;dimension:string;value:string}[]=[];
  const matters=await q.query(`select m.id,m.number from matters m join workflow_templates t on t.id=m.workflow_template_id
    where t.definition->'practice'->'commercial'->'reportingDimensions' is not null order by m.number limit 5000`);
  for(const m of matters) {
    const model=await read(q,a,m.id); if(!model)continue;
    for(const k of model.practice.commercial?.reportingDimensions??[]) {
      const f=model.practice.fields.find(f=>f.key===k);
      if(f?.searchable&&f.sensitivity==='standard'&&Object.hasOwn(model.values,k)&&model.values[k]!=null&&model.values[k]!=='')
        rows.push({matter:m.number,practice:model.practice.name,version:model.version,dimension:f.label,value:String(model.values[k])});
      if(rows.length>=5000)return rows;
    }
  }
  return rows;
}
