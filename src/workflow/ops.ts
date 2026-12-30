// B04 matter operations: uploads and versioning, templates, search, task dependencies and
// recurrence, workload, internal notes, source-linked deadlines and reminders, calendar export,
// legal holds, retention and purge. Runs in the caller's RLS transaction; audited.
import { randomUUID } from 'node:crypto';
import type { Q } from '../db/client.ts';
import type { BlobStore } from '../storage/blob.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { Conflict, Invalid, Stale, audit, assignments, invalidateFor, matterRow, roleMap } from './commands.ts';

import { isWorkflowJurisdiction } from '../domain/reference_data.ts';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const has = (a: Actor, r: string) => a.roles.includes(r as any);
/** Anyone currently assigned to the matter (any kind), or an owner/manager who can see it. */
async function onTeam(q: Q, a: Actor, matterId: string) {
  const m = await matterRow(q, matterId);
  const mine = (await assignments(q, matterId)).some(x => !x.ended_at && x.person_id === a.id);
  if (!mine && !has(a, 'owner') && !has(a, 'manager')) throw new Forbidden('Only the matter team works on this matter.');
  return m;
}

// ---------- documents ----------
export const UPLOAD_MAX = 5 * 1024 * 1024;
const TYPES: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': b => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/png': b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': b => b[0] === 0x50 && b[1] === 0x4b,
  'text/plain': b => !b.includes(0),
};
export type Upload = { filename: string; contentType: string; bytes: Buffer };
/** Allowed type, size and content signature; returns the normalized content type. */
export function checkUpload(f: Upload) {
  const type = f.contentType.split(';')[0].trim().toLowerCase();
  if (!TYPES[type]) throw new Invalid('Allowed types: PDF, Word (.docx), PNG, JPEG, plain text.');
  if (!f.bytes.length || f.bytes.length > UPLOAD_MAX) throw new Invalid('Files must be between 1 byte and 5 MB.');
  if (!TYPES[type](f.bytes)) throw new Invalid('The file content does not match its type.');
  return type;
}

/** New document or a new revision of one. A new revision invalidates actions bound to older revisions. */
export async function uploadDocument(q: Q, blobs: BlobStore, a: Actor, matterId: string, f: Upload, o: { documentId?: string | null; title?: string; kind?: string; note?: string }) {
  const m = await onTeam(q, a, matterId);
  if (['closed', 'retention', 'declined'].includes(m.stage)) throw new Conflict('Reopen the matter to add documents.');
  const type = checkUpload(f);
  let d: any;
  if (o.documentId) {
    [d] = await q.query(`select id, kind, current_revision, purged_at from documents where id = $1 and matter_id = $2 for update`, [o.documentId, matterId]);
    if (!d) throw new Forbidden('Document not available.');
    if (d.purged_at) throw new Conflict('This document was purged.');
    if (d.kind === 'engagement_agreement') throw new Conflict('Revise the engagement agreement from the engagement step.');
  } else {
    const title = (o.title ?? f.filename).trim().slice(0, 160);
    if (title.length < 2) throw new Invalid('Give the document a title.');
    const kind = (o.kind ?? 'work_product').trim();
    if (!/^[a-z_]{3,40}$/.test(kind) || kind === 'engagement_agreement') throw new Invalid('Unknown document kind.');
    d = { id: randomUUID(), kind, current_revision: 0 };
    await q.query(`insert into documents(id, firm_id, matter_id, kind, title, current_revision, created_by) values ($1, app_firm(), $2, $3, $4, 0, $5)`, [d.id, matterId, kind, title, a.id]);
  }
  const rev = d.current_revision + 1;
  const stored = await blobs.put(a.firmId, `doc/${d.id}/r${rev}`, f.bytes);
  await q.query(`insert into document_revisions(firm_id, document_id, revision, storage_key, sha256, size_bytes, content_type, note, created_by) values (app_firm(), $1, $2, $3, $4, $5, $6, $7, $8)`,
    [d.id, rev, stored.storageKey, stored.sha256, stored.size, type, (o.note ?? f.filename).slice(0, 300), a.id]);
  await q.query(`update documents set current_revision = $2 where id = $1`, [d.id, rev]);
  const invalidated = rev > 1 ? await invalidateFor(q, matterId, `Evidence changed: ${d.kind} revision ${rev} replaced revision ${rev - 1}`, ev => ev.some(e => e.document_id === d.id && e.revision < rev)) : 0;
  if (rev > 1) await q.query(`update deadlines set status = 'invalidated' where source_document_id = $1 and source_revision < $2 and status = 'candidate'`, [d.id, rev]);
  await audit(q, a, 'document.uploaded', 'document', d.id, matterId, { revision: rev, sha256: stored.sha256, size: stored.size, type });
  return { documentId: d.id as string, revision: rev, invalidated };
}

/** Title/kind search over documents the caller may see (RLS applies). */
export async function searchDocuments(q: Q, text: string) {
  const t = text.trim().slice(0, 100);
  if (t.length < 2) return [];
  return q.query(`select d.id, d.title, d.kind, d.current_revision, m.number, m.id matter_id from documents d join matters m on m.id = d.matter_id
    where d.purged_at is null and (d.title ilike $1 or d.kind ilike $1) order by m.number, d.title limit 50`, ['%' + t.replace(/[%_\\]/g, '\\$&') + '%']);
}

export async function saveTemplate(q: Q, a: Actor, key: string, title: string, kind: string, body: string) {
  if (!has(a, 'owner') && !has(a, 'manager')) throw new Forbidden('Owners and managers maintain templates.');
  if (!/^[a-z0-9_]{3,40}$/.test(key)) throw new Invalid('Template key: 3–40 lowercase letters, digits or _.');
  for (const [, f] of body.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) if (!FIELDS.includes(f)) throw new Invalid(`Unknown merge field {{${f}}}. Allowed: ${FIELDS.join(', ')}.`);
  const [{ v }] = await q.query(`select coalesce(max(version), 0) + 1 v from document_templates where key = $1`, [key]);
  await q.query(`update document_templates set status = 'retired' where key = $1 and status = 'active'`, [key]);
  await q.query(`insert into document_templates(firm_id, key, version, title, kind, body, status, created_by) values (app_firm(), $1, $2, $3, $4, $5, 'active', $6)`, [key, v, title.slice(0, 160), kind, body.slice(0, 100_000), a.id]);
  await audit(q, a, 'template.saved', 'template', key, null, { version: v });
  return v as number;
}
const FIELDS = ['client.name', 'matter.number', 'matter.title', 'matter.parties', 'firm.name', 'today'];
/** Merge fields are plain substitutions of the matter's own data; nothing else is evaluated. */
export async function instantiateTemplate(q: Q, blobs: BlobStore, a: Actor, matterId: string, key: string) {
  const m = await onTeam(q, a, matterId);
  const [t] = await q.query(`select * from document_templates where key = $1 and status = 'active'`, [key]);
  if (!t) throw new Invalid('No active template with that key.');
  const text = merge(String(t.body), await mergeValues(q, a, m));
  return uploadDocument(q, blobs, a, matterId, { filename: `${t.title}.txt`, contentType: 'text/plain', bytes: Buffer.from(text, 'utf8') },
    { title: `${t.title} (template ${t.key} v${t.version})`, kind: t.kind === 'engagement_agreement' ? 'draft' : t.kind, note: `From template ${t.key} v${t.version}` });
}

async function mergeValues(q: Q, a: Actor, m: any): Promise<Record<string, string>> {
  const [c] = await q.query(`select name from clients where id = $1`, [m.client_id]);
  return { 'client.name': c?.name ?? '', 'matter.number': m.number, 'matter.title': m.title, 'matter.parties': m.parties.join(', '), 'firm.name': a.firmName, today: new Date().toISOString().slice(0, 10) };
}
const merge = (body: string, values: Record<string, string>) => body.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, f) => values[f] ?? '');

// ---------- B37: governed, version-pinned reusable clauses ----------
export const CLAUSE_PRACTICES={estate_flat_fee:'Estate planning & probate',immigration:'Immigration',civil_litigation:'Civil litigation',family_law:'Family law',criminal_defense:'Criminal defense',personal_injury:'Personal injury',corporate:'Corporate',real_estate:'Real estate'} as const;
export type ClauseCondition={practice_area?:string;has_adverse_parties?:boolean;jurisdiction?:string};
type ClauseRef={key:string;version:number;hash:string};
const KEY=/^[a-z0-9_]{3,40}$/;
const HASH=/^[a-f0-9]{64}$/;
const staff=(a:Actor)=>a.roles.some(r=>['owner','manager','lawyer','paralegal'].includes(r));
const maintainer=(a:Actor)=>has(a,'owner')||has(a,'manager');
const authorize=(a:Actor)=>{if(!staff(a))throw new Forbidden('The clause library is for legal staff.');};
const manage=(a:Actor)=>{if(!maintainer(a))throw new Forbidden('Owners and managers maintain the clause library.');};
function checkCondition(c:unknown):ClauseCondition|null {
  if(c==null)return null;
  if(typeof c!=='object'||Array.isArray(c))throw new Invalid('Condition must be an object.');
  const o=c as Record<string,unknown>;if(!Object.keys(o).length)return null;
  if(Object.keys(o).some(k=>!['practice_area','has_adverse_parties','jurisdiction'].includes(k)))throw new Invalid('Choose supported practice, jurisdiction and adverse-party conditions.');
  if('practice_area' in o&&(typeof o.practice_area!=='string'||!Object.hasOwn(CLAUSE_PRACTICES,o.practice_area)))throw new Invalid('Choose a standard practice area.');
  if('has_adverse_parties' in o&&typeof o.has_adverse_parties!=='boolean')throw new Invalid('Adverse parties must be true or false.');
  if('jurisdiction' in o&&!isWorkflowJurisdiction(o.jurisdiction))throw new Invalid('Choose a supported jurisdiction.');
  return o as ClauseCondition;
}
async function lockClause(q:Q,key:string){await q.query("select pg_advisory_xact_lock(hashtextextended(app_firm()::text || ':clause:' || $1,0))",[key]);}
function ref(key:string,version:number,hash:string):ClauseRef {
  if(!KEY.test(key)||!Number.isSafeInteger(version)||version<1||version>2147483647||!HASH.test(hash))throw new Invalid('Invalid clause version reference.');
  return {key,version,hash};
}
function decodeRef(v:string):ClauseRef {const [key,version,hash,...rest]=v.split(':');if(rest.length||!version||!/^\d+$/.test(version))throw new Invalid('Select an exact clause version.');return ref(key,Number(version),hash);}
export const clauseRef=(r:{key:string;version:number;content_hash:string})=>r.key+':'+r.version+':'+r.content_hash;
const approved=(r:any)=>r.status==='active'&&r.reviewed_by&&r.reviewed_hash===r.content_hash&&r.published_by;
async function clauseVersion(q:Q,v:ClauseRef){const [c]=await q.query('select * from document_clauses where key=$1 and version=$2 and firm_id=app_firm()',[v.key,v.version]);if(!c)throw new Forbidden('Clause version not available.');if(c.content_hash!==v.hash)throw new Stale('The clause version changed. Refresh before continuing.');return c;}
function checkClauseText(body:string){
  for(const [,f] of body.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g))if(!FIELDS.includes(f))throw new Invalid(`Unknown merge field {{${f}}}. Allowed: ${FIELDS.join(', ')}.`);
  // Every token must be well formed; no evaluation, nested expression or silent erasure.
  if(/\{\{|\}\}/.test(body.replace(/\{\{\s*([^}]+?)\s*\}\}/g,'')))throw new Invalid('Incomplete or nested merge field.');
}
export async function saveClause(q:Q,a:Actor,v:{key:string;title:string;body:string;condition?:unknown}) {
  manage(a);
  if(!KEY.test(v.key))throw new Invalid('Clause key: 3–40 lowercase letters, digits or _.');
  const title=v.title.trim(),body=v.body;
  if(title.length<3||title.length>160||!body.trim()||body.length>20000)throw new Invalid('Title 3–160 characters and text 1–20,000 characters.');
  checkClauseText(body);
  const condition=checkCondition(v.condition);await lockClause(q,v.key);
  const [{n}]=await q.query('select coalesce(max(version),0)+1 n from document_clauses where key=$1',[v.key]);
  const [created]=await q.query(`insert into document_clauses(firm_id,key,version,title,body,condition,status,created_by) values(app_firm(),$1,$2,$3,$4,$5,'draft',$6) returning content_hash`,[v.key,n,title,body,condition?JSON.stringify(condition):null,a.id]);
  await audit(q,a,'clause.drafted','clause',v.key,null,{version:n,hash:created.content_hash,condition});return Number(n);
}
export async function reviewClause(q:Q,a:Actor,key:string,version:number,hash:string){
  if(!has(a,'lawyer'))throw new Forbidden('Only an active attorney reviews a clause.');
  const v=ref(key,version,hash);await lockClause(q,key);const c=await clauseVersion(q,v);
  checkCondition(c.condition);checkClauseText(c.body);
  if(c.status!=='draft'||c.reviewed_by)throw new Conflict('Only an unreviewed draft can be reviewed.');
  if(c.created_by===a.id)throw new Forbidden('An attorney other than the author must independently review this draft.');
  await q.query(`update document_clauses set reviewed_by=app_person(),reviewed_at=now(),reviewed_hash=content_hash where key=$1 and version=$2`,[key,version]);
  await audit(q,a,'clause.reviewed','clause',key,null,{version,hash});
}
export async function publishClause(q:Q,a:Actor,key:string,version:number,hash:string){
  manage(a);const v=ref(key,version,hash);await lockClause(q,key);const c=await clauseVersion(q,v);
  if(c.status!=='draft'||!c.reviewed_by||c.reviewed_by===c.created_by||c.reviewed_hash!==c.content_hash||!(await roleMap(q)).get(c.reviewed_by)?.includes('lawyer'))throw new Conflict('Independent review by a current attorney of this exact draft is required.');
  const [{n}]=await q.query('select max(version) n from document_clauses where key=$1',[key]);if(Number(n)!==version)throw new Conflict('A newer draft exists; review that version instead.');
  await q.query(`update document_clauses set status='retired' where key=$1 and status='active'`,[key]);
  await q.query(`update document_clauses set status='active',published_by=app_person(),published_at=now() where key=$1 and version=$2`,[key,version]);
  await audit(q,a,'clause.published','clause',key,null,{version,hash,reviewedBy:c.reviewed_by});
}
export async function retireClause(q:Q,a:Actor,key:string,version:number,hash:string){
  manage(a);const v=ref(key,version,hash);await lockClause(q,key);const c=await clauseVersion(q,v);
  if(c.status==='retired')throw new Conflict('This version is already retired.');
  await q.query("update document_clauses set status='retired' where key=$1 and version=$2",[key,version]);
  await audit(q,a,'clause.retired','clause',key,null,{version,hash});
}
export async function clauses(q:Q,a:Actor){authorize(a);return q.query(`select key,version,title,body,condition,status,content_hash,created_by,reviewed_by,reviewed_at,reviewed_hash,published_by,published_at from document_clauses order by key,version desc limit 500`);}
async function scope(q:Q,a:Actor,matterId:string){
  authorize(a);const m=await onTeam(q,a,matterId);
  if(['closed','retention','declined'].includes(m.stage))throw new Conflict('Reopen the matter before assembling a document.');
  const [w]=m.workflow_template_id?await q.query(`select id,practice_area,jurisdiction,version,definition_hash from workflow_templates where id=$1 and firm_id=app_firm()`,[m.workflow_template_id]):[];
  if(m.workflow_template_id&&!w)throw new Conflict('The bound practice configuration is unavailable.');
  return {m,practice:w?.practice_area??m.template_key,jurisdiction:w?.jurisdiction??null,workflow:w??null};
}
function holds(c:ClauseCondition|null,s:Awaited<ReturnType<typeof scope>>) {
  return !c||((!c.practice_area||c.practice_area===s.practice)&&(!c.jurisdiction||c.jurisdiction==='US'||c.jurisdiction===s.jurisdiction)&&(c.has_adverse_parties==null||c.has_adverse_parties===(s.m.adverse_parties.length>0)));
}
export async function applicableClauses(q:Q,a:Actor,matterId:string) {
  const s=await scope(q,a,matterId);
  const rows=(await clauses(q,a)).filter(c=>approved(c)&&holds(c.condition,s));
  return {matter:{id:s.m.id,number:s.m.number,practice:s.practice,jurisdiction:s.jurisdiction},rows};
}
export async function assembleDocument(q:Q,blobs:BlobStore,a:Actor,matterId:string,v:{title:string;selections:string[]}) {
  const s=await scope(q,a,matterId);
  if(!Array.isArray(v.selections)||!v.selections.length||v.selections.length>50)throw new Invalid('Choose 1–50 reviewed clause versions.');
  const refs=v.selections.map(decodeRef);
  if(new Set(refs.map(r=>r.key)).size!==refs.length)throw new Invalid('Choose each clause once.');
  const title=v.title.trim();if(title.length<3||title.length>160)throw new Invalid('Document title: 3–160 characters.');
  // All commands and previews use the bound practice; serialize catalogue changes while assembling.
  for(const key of refs.map(r=>r.key).sort())await lockClause(q,key);
  const selected=[];for(const r of refs){const c=await clauseVersion(q,r);if(!approved(c)||!holds(c.condition,s))throw new Stale('A selected clause is no longer published, reviewed or applicable. Refresh the list.');checkCondition(c.condition);checkClauseText(c.body);selected.push(c);}
  const values=await mergeValues(q,a,s.m);
  const included=selected.map(c=>c.key+' v'+c.version),provenance=selected.map(c=>({key:c.key,version:c.version,hash:c.content_hash,reviewedBy:c.reviewed_by}));
  const text=`${title}

${selected.map((c,i)=>`${i+1}. ${c.title}

${merge(String(c.body),values)}`).join('\n\n')}

---
Assembled from clauses: ${included.join(', ')}. Draft for lawyer review.
`;
  const r=await uploadDocument(q,blobs,a,matterId,{filename:title+'.txt',contentType:'text/plain',bytes:Buffer.from(text,'utf8')},{title:title+' (assembled draft)',kind:'draft',note:'Clause assembly: '+included.join(', ')});
  await audit(q,a,'document.assembled','document',r.documentId,matterId,{revision:r.revision,included,provenance,practice:s.practice,workflow:s.workflow?{id:s.workflow.id,version:s.workflow.version,hash:s.workflow.definition_hash}:null});
  return {...r,included,skipped:[] as string[]};
}

// ---------- tasks ----------
export async function addDependency(q: Q, a: Actor, taskId: string, dependsOn: string) {
  const [t] = await q.query(`select matter_id from tasks where id = $1`, [taskId]);
  if (!t) throw new Forbidden('Task not available.');
  await onTeam(q, a, t.matter_id);
  try { await q.query(`insert into task_dependencies(firm_id, task_id, depends_on, created_by) values (app_firm(), $1, $2, $3)`, [taskId, dependsOn, a.id]); }
  catch (e) { const m = /tasks: (.*)/.exec((e as Error).message); if (m) throw new Conflict(m[1]); throw e; }
  await audit(q, a, 'task.dependency_added', 'task', taskId, t.matter_id, { depends_on: dependsOn });
}
export async function setRecurrence(q: Q, a: Actor, taskId: string, recurrence: string | null) {
  if (recurrence && !['weekly', 'monthly', 'quarterly'].includes(recurrence)) throw new Invalid('Recurrence is weekly, monthly or quarterly.');
  const [t] = await q.query(`select matter_id, due_on from tasks where id = $1`, [taskId]);
  if (!t) throw new Forbidden('Task not available.');
  await onTeam(q, a, t.matter_id);
  if (recurrence && !t.due_on) throw new Invalid('A recurring task needs a due date.');
  await q.query(`update tasks set recurrence = $2 where id = $1`, [taskId, recurrence]);
}

/** Open work per person for managers (visible matters only). */
export async function workload(q: Q, a: Actor) {
  if (!has(a, 'owner') && !has(a, 'manager')) throw new Forbidden('Workload is for owners and practice managers.');
  return q.query(`select p.id, p.display_name name, count(t.id)::int open_tasks, count(t.id) filter (where t.due_on < current_date)::int overdue,
      (select count(*)::int from matter_assignments ma join matters mm on mm.id = ma.matter_id where ma.person_id = p.id and ma.kind = 'responsible' and ma.ended_at is null and mm.stage in ('active','closing','reopened','engagement','conflict_review')) responsible_matters
    from persons p join memberships ms on ms.person_id = p.id and ms.status = 'active' and ms.firm_id = app_firm()
    left join tasks t on t.assignee_id = p.id and t.status = 'open'
    group by p.id, p.display_name order by overdue desc, open_tasks desc, name`);
}

// ---------- notes ----------
export async function addNote(q: Q, a: Actor, matterId: string, body: string) {
  await onTeam(q, a, matterId);
  const b = body.trim();
  if (!b || b.length > 20000) throw new Invalid('Write a note (up to 20,000 characters).');
  const id = randomUUID();
  await q.query(`insert into matter_notes(id, firm_id, matter_id, body, created_by) values ($1, app_firm(), $2, $3, $4)`, [id, matterId, b, a.id]);
  await audit(q, a, 'note.added', 'note', id, matterId, { length: b.length });
  return id;
}

// ---------- deadlines ----------
/** A person records a candidate deadline citing the exact document revision and location. */
export async function proposeDeadline(q: Q, a: Actor, matterId: string, d: { title: string; dueOn: string; timezone?: string; documentId: string; revision: number; location: string; excerpt: string }) {
  await onTeam(q, a, matterId);
  if (!DATE.test(d.dueOn)) throw new Invalid('Due date must be YYYY-MM-DD.');
  if (d.title.trim().length < 3 || !d.location.trim() || !d.excerpt.trim()) throw new Invalid('Title, source location and excerpt are required.');
  const [doc] = await q.query(`select current_revision from documents where id = $1 and matter_id = $2`, [d.documentId, matterId]);
  if (!doc || d.revision !== doc.current_revision) throw new Invalid('Cite the current revision of a document on this matter.');
  const id = randomUUID();
  await q.query(`insert into deadlines(id, firm_id, matter_id, title, due_on, timezone, status, source, source_document_id, source_revision, source_location, evidence_excerpt, created_by)
    values ($1, app_firm(), $2, $3, $4, $5, 'candidate', 'manual', $6, $7, $8, $9, $10)`,
    [id, matterId, d.title.trim().slice(0, 200), d.dueOn, d.timezone || 'America/Chicago', d.documentId, d.revision, d.location.trim().slice(0, 120), d.excerpt.trim().slice(0, 1000), a.id]);
  await audit(q, a, 'deadline.proposed', 'deadline', id, matterId, { due_on: d.dueOn, source: { document: d.documentId, revision: d.revision, location: d.location } });
  return id;
}
/** Reminders at 7 and 1 days before, for the matter's responsible and confirming lawyers. */
export async function scheduleReminders(q: Q, deadlineId: string) {
  const [d] = await q.query(`select id, matter_id, due_on::text due_on, verified_by from deadlines where id = $1 and status = 'verified'`, [deadlineId]);
  if (!d) return 0;
  const people = new Set<string>([d.verified_by, ...(await assignments(q, d.matter_id)).filter(x => !x.ended_at && x.kind === 'responsible').map(x => x.person_id)].filter(Boolean));
  let n = 0;
  for (const p of people) for (const days of [7, 1]) {
    const r = await q.query(`insert into deadline_reminders(id, firm_id, deadline_id, matter_id, recipient_id, remind_on) select gen_random_uuid(), app_firm(), $1, $2, $3, $4::date - $5::int
      where $4::date - $5::int >= current_date on conflict do nothing returning id`, [d.id, d.matter_id, p, d.due_on, days]);
    n += r.length;
  }
  return n;
}
/** Worker step: due reminders become notifications, once. */
export async function sendDueReminders(q: Q, today?: string) {
  const due = await q.query(`update deadline_reminders r set status = 'sent', sent_at = now() from deadlines d
      where d.id = r.deadline_id and r.status = 'scheduled' and r.remind_on <= coalesce($1::date, current_date) and d.status = 'verified'
      returning r.id, r.recipient_id, r.matter_id, d.title, d.due_on::text due_on`, [today ?? null]);
  for (const r of due) await q.query(`insert into notifications(id, firm_id, recipient_id, matter_id, urgent, body) values (gen_random_uuid(), app_firm(), $1, $2, false, $3)`,
    [r.recipient_id, r.matter_id, `Reminder: "${r.title}" is due ${r.due_on}.`]);
  await q.query(`update deadline_reminders r set status = 'cancelled' from deadlines d where d.id = r.deadline_id and r.status = 'scheduled' and d.status <> 'verified'`);
  return due.length;
}
const icsText = (s: string) => s.replace(/[\\;,]/g, m => '\\' + m).replace(/\r?\n/g, '\\n');
/** Verified deadlines on matters the caller can see, as an iCalendar feed (no provider). */
export async function calendarIcs(q: Q, a: Actor) {
  const rows = await q.query(`select d.id, d.title, d.due_on::text due_on, m.number from deadlines d join matters m on m.id = d.matter_id where d.status = 'verified' order by d.due_on`);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const ev = rows.map(r => ['BEGIN:VEVENT', `UID:${r.id}@fido`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${r.due_on.replace(/-/g, '')}`, `SUMMARY:${icsText(`${r.number}: ${r.title}`)}`, 'END:VEVENT'].join('\r\n'));
  await audit(q, a, 'calendar.exported', 'person', a.id, null, { events: rows.length });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Fido//Deadlines (synthetic)//EN', ...ev, 'END:VCALENDAR'].join('\r\n') + '\r\n';
}

// ---------- legal holds, retention ----------
export async function placeHold(q: Q, a: Actor, matterId: string, reason: string) {
  await onTeam(q, a, matterId);
  if (!has(a, 'lawyer') && !has(a, 'owner')) throw new Forbidden('A lawyer or owner places legal holds.');
  if (reason.trim().length < 5) throw new Invalid('Give the reason for the hold.');
  try { await q.query(`insert into legal_holds(id, firm_id, matter_id, reason, placed_by) values (gen_random_uuid(), app_firm(), $1, $2, $3)`, [matterId, reason.trim().slice(0, 500), a.id]); }
  catch (e) { if (/one_active_hold/.test((e as Error).message)) throw new Conflict('A legal hold is already active.'); throw e; }
  await audit(q, a, 'hold.placed', 'matter', matterId, matterId, { reason: reason.trim().slice(0, 300) });
}
export async function releaseHold(q: Q, a: Actor, matterId: string, reason: string) {
  await onTeam(q, a, matterId);
  if (!has(a, 'lawyer') && !has(a, 'owner')) throw new Forbidden('A lawyer or owner releases legal holds.');
  if (reason.trim().length < 5) throw new Invalid('Give the reason for the release.');
  const r = await q.query(`update legal_holds set released_by = $2, released_at = now(), release_reason = $3 where matter_id = $1 and released_at is null returning id`, [matterId, a.id, reason.trim().slice(0, 500)]);
  if (!r.length) throw new Conflict('No active hold.');
  await audit(q, a, 'hold.released', 'matter', matterId, matterId, { reason: reason.trim().slice(0, 300) });
}
/** Default retention: 7 years after closing, configurable per firm; not a statement of any jurisdiction's rule. */
export const DEFAULT_RETENTION_YEARS = 7;
export async function purgeMatter(q: Q, blobs: BlobStore, a: Actor, matterId: string) {
  if (!has(a, 'owner')) throw new Forbidden('Only a firm owner purges retained matters.');
  let keys: string[];
  try { keys = (await q.query<{ matter_purge: string }>(`select matter_purge($1)`, [matterId])).map(r => r.matter_purge); }
  catch (e) { const m = /retention: (.*)/.exec((e as Error).message); if (m) throw new Conflict(m[1]); throw e; }
  await audit(q, a, 'matter.purged', 'matter', matterId, matterId, { revisions: keys.length });
  return keys;
}
export async function removeBlobs(blobs: BlobStore, firmId: string, keys: string[]) { for (const k of keys) await blobs.remove(firmId, k); }
