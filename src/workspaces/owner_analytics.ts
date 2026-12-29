// Owner intelligence: approved vocabulary, RLS-only queries and personal, versioned layouts.
import type { Q } from '../db/client.ts';
import { Invalid, Conflict, audit, requireOwner } from '../admin/firm.ts';
import { OPEN_STAGES } from '../domain/policy.ts';
import { matterSummaries, br1Violations, waitingOn, waitingTotal, type Actor } from './read.ts';

export const PRACTICES: Record<string,string> = {estate_flat_fee:'Estate planning & probate',immigration:'Immigration',civil_litigation:'Civil litigation',family_law:'Family law',criminal_defense:'Criminal defense',personal_injury:'Personal injury',corporate:'Corporate',real_estate:'Real estate',other:'Other / legacy'};
export const STAGES: Record<string,string> = {inquiry:'Inquiry',triage:'Triage',conflict_review:'Conflict review',engagement:'Engagement',opening:'Opening',active:'Active work',closing:'Closing',reopened:'Reopened',closed:'Closed',retention:'Retention',declined:'Declined'};
export const PERIODS = [30,90,365] as const;
export type Filters = {practice:string;stage:string;period:30|90|365};
export function filters(p: URLSearchParams): Filters {
  const practice=p.get('practice')??'all', stage=p.get('stage')??'all', period=Number(p.get('period')??90);
  if (!['practice','stage','period'].every(k=>p.getAll(k).length<=1) || !(practice==='all'||Object.hasOwn(PRACTICES,practice)) || !(stage==='all'||Object.hasOwn(STAGES,stage)) || !PERIODS.includes(period as any)) throw new Invalid('Choose a valid practice, stage and reporting period.');
  return {practice,stage,period:period as Filters['period']};
}
export function dashboardUrl(f:Filters,path='/app/w/owner'){return path+'?'+new URLSearchParams({practice:f.practice,stage:f.stage,period:String(f.period)});}
const labelPractice=(key:string)=>Object.hasOwn(PRACTICES,key)?key:'other';
export const WIDGETS={
  performance:{title:'Performance overview',formats:['kpi'],width:'wide'},
  activity:{title:'Matter activity',formats:['columns','table'],width:'wide'},
  pipeline:{title:'Matter pipeline',formats:['bars','donut','table'],width:'half'},
  practice:{title:'Practice mix',formats:['donut','bars','table'],width:'half'},
  workload:{title:'Task workload',formats:['bars','table'],width:'half'},
  financial:{title:'Financial performance',formats:['kpi','table'],width:'wide'},
  coverage:{title:'Responsible lawyer coverage',formats:['bars','table'],width:'half'},
  governance:{title:'AI & governance',formats:['kpi','table'],width:'half'},
  exceptions:{title:'Blocked matters',formats:['table'],width:'wide'},
  clients:{title:'Clients waiting',formats:['table'],width:'half'},
} as const;
export type WidgetId=keyof typeof WIDGETS;
export type Widget={id:WidgetId; format:string; width:'half'|'wide'};
export type Layout={version:1;widgets:Widget[]};
const widget=(id:WidgetId):Widget=>({id,format:WIDGETS[id].formats[0],width:WIDGETS[id].width});
export const PRESET_IDS={executive:['performance','activity','pipeline','practice','financial','workload','governance','exceptions','clients','coverage'],operations:['performance','workload','pipeline','coverage','exceptions','clients','activity'],financial:['financial','performance','activity','practice','pipeline'],governance:['governance','exceptions','performance','clients','workload']} as const satisfies Record<string,readonly WidgetId[]>;
export const defaultLayout=(preset:keyof typeof PRESET_IDS='executive'):Layout=>({version:1,widgets:PRESET_IDS[preset].map(widget)});
export function validateLayout(value:unknown): Layout {
  if (!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['version','widgets'].includes(k))) throw new Invalid('Invalid dashboard layout.');
  const l=value as {version:unknown;widgets:unknown};
  if(l.version!==1||!Array.isArray(l.widgets)||l.widgets.length<1||l.widgets.length>Object.keys(WIDGETS).length) throw new Invalid('Select at least one valid widget.');
  const used=new Set<string>();
  const widgets=l.widgets.map((x:unknown):Widget=>{
    if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==3) throw new Invalid('Invalid dashboard widget.');
    const w=x as Widget;
    if(typeof w.id!=='string'||!Object.hasOwn(WIDGETS,w.id)||used.has(w.id)||!(WIDGETS[w.id].formats as readonly string[]).includes(w.format)||!['half','wide'].includes(w.width)) throw new Invalid('Unknown or duplicate widget, format or size.');
    used.add(w.id);return {id:w.id,format:w.format,width:w.width};
  });return {version:1,widgets};
}
export async function preference(q:Q,a:Actor):Promise<{layout:Layout;revision:number}> {
  requireOwner(a);
  const [r]=await q.query(`select layout,revision from owner_dashboard_preferences where firm_id=app_firm() and person_id=app_person()`);
  if(!r)return {layout:defaultLayout(),revision:0};
  // Schema evolution or a corrupt direct database value must never prevent access to the dashboard.
  let layout:Layout;try{layout=validateLayout(r.layout);}catch{layout=defaultLayout();}
  return {layout,revision:Number(r.revision)};
}
export async function savePreference(q:Q,a:Actor,raw:unknown,revision:number) {
  requireOwner(a);const layout=validateLayout(raw);
  if(!Number.isSafeInteger(revision)||revision<0||revision>2147483646)throw new Invalid('Invalid layout revision.');
  const rows=revision===0?await q.query(`insert into owner_dashboard_preferences(firm_id,person_id,layout) values(app_firm(),app_person(),$1::jsonb) on conflict do nothing returning revision`,[JSON.stringify(layout)]):await q.query(`update owner_dashboard_preferences set layout=$1::jsonb,revision=revision+1,updated_at=now() where firm_id=app_firm() and person_id=app_person() and revision=$2 returning revision`,[JSON.stringify(layout),revision]);
  if(!rows.length)throw new Conflict('Your layout changed in another session. Reload and customize again.');
  await audit(q,a,'owner_dashboard.layout_saved','owner_dashboard',a.id,{revision:Number(rows[0].revision),widgets:layout.widgets.map(w=>w.id)});
  return Number(rows[0].revision);
}
const day=(d:Date)=>d.toISOString().slice(0,10);
const plusDays=(d:Date,n:number)=>new Date(d.valueOf()+86400000*n);
const numeric=(v:unknown)=>Number(v??0);
export type Measure={label:string;n:number;key?:string};
export type Activity={start:string;end:string;created:number;opened:number;closed:number};
const tally=(rows:{key:string}[], labels:Record<string,string>):Measure[]=>Object.entries(labels).map(([key,label])=>({key,label,n:rows.filter(r=>r.key===key).length}));
export async function ownerAnalytics(q:Q,a:Actor,f:Filters,now=new Date()) {
  requireOwner(a);
  const end=new Date(day(now)+'T00:00:00Z'), start=plusDays(end,1-f.period), tomorrow=plusDays(end,1), date=[day(start),day(tomorrow),day(end)];
  // Strict full-access scope; owner+finance billing-only visibility does not broaden legal analytics.
  const candidates=await q.query<{id:string;stage:string;practice:string;created:string;opened:string|null;closed:string|null}>(`select m.id,m.stage,coalesce(w.practice_area,m.template_key) practice,
    (m.created_at at time zone 'UTC')::date::text created,(m.opened_at at time zone 'UTC')::date::text opened,(m.closed_at at time zone 'UTC')::date::text closed
    from matters m left join workflow_templates w on w.id=m.workflow_template_id and w.firm_id=m.firm_id
    where m.firm_id=app_firm() and can_see_matter(m.id)`);
  const scoped=candidates.map(x=>({...x,practice:labelPractice(x.practice)})).filter(x=>(f.practice==='all'||x.practice===f.practice)&&(f.stage==='all'||x.stage===f.stage));
  const open=scoped.filter(m=>OPEN_STAGES.includes(m.stage)), ids=scoped.map(m=>m.id), openIds=open.map(m=>m.id);
  const summaries=(await matterSummaries(q,{ids:openIds})).filter(m=>m.access==='full');
  const blocked=summaries.filter(m=>m.blockers.some(b=>b.severity==='block')), clients=waitingOn(summaries), br1=br1Violations(summaries);
  const starts=Array.from({length:6},(_,i)=>plusDays(start,Math.floor(i*f.period/6)));
  const activity:Activity[]=starts.map((s,i)=>{const e=starts[i+1]??tomorrow,lo=day(s),hi=day(e);const count=(k:'created'|'opened'|'closed')=>scoped.filter(x=>x[k]&&x[k]!>=lo&&x[k]!<hi).length;return {start:lo,end:day(plusDays(e,-1)),created:count('created'),opened:count('opened'),closed:count('closed')};});
  const [tasks]=await q.query(`select count(*) filter(where status='open')::int open,
    count(*) filter(where status='open' and due_on<$1::date)::int overdue,
    count(*) filter(where status='open' and due_on between $1::date and $1::date+6)::int due_soon,
    count(*) filter(where status='open' and due_on>$1::date+6)::int later,
    count(*) filter(where status='open' and due_on is null)::int unscheduled
    from tasks where matter_id=any($2::uuid[])`,[date[2],openIds]);
  const [{n:completed}]=await q.query(`select count(*)::int n from tasks where matter_id=any($1::uuid[]) and status='done' and completed_at >= ($2::date::timestamp at time zone 'UTC') and completed_at < ($3::date::timestamp at time zone 'UTC')`,[ids,date[0],date[1]]);
  const [money]=await q.query(`with invoice_scope as (select i.* from invoices i where i.matter_id=any($1::uuid[])),
    balance as (select i.id,i.status,i.currency,i.sent_at,i.amount_cents,
    i.amount_cents-coalesce((select sum(c.amount_cents) from credit_notes c where c.invoice_id=i.id and c.status='approved'),0)
    -coalesce((select sum(case p.kind when 'refund' then -p.amount_cents else p.amount_cents end) from payments p where p.invoice_id=i.id and p.status in ('verified','simulated')),0) due
    from invoice_scope i)
    select coalesce(sum(amount_cents) filter(where currency='USD' and status<>'void' and sent_at >= ($2::date::timestamp at time zone 'UTC') and sent_at < ($3::date::timestamp at time zone 'UTC')),0)::bigint issued,
      coalesce(sum(greatest(due,0)) filter(where currency='USD' and status in ('sent','partially_paid','disputed')),0)::bigint outstanding,
      count(*) filter(where currency<>'USD')::int non_usd,
      count(*) filter(where currency='USD' and status in ('sent','partially_paid','disputed') and due>0)::int outstanding_count from balance`,[ids,date[0],date[1]]);
  const [pay]=await q.query(`select
    coalesce(sum(case p.kind when 'refund' then -p.amount_cents else p.amount_cents end) filter(where p.status='verified' and p.mode='live'),0)::bigint verified,
    coalesce(sum(case p.kind when 'refund' then -p.amount_cents else p.amount_cents end) filter(where p.status='simulated' and p.mode='mock'),0)::bigint simulated
    from payments p join invoices i on i.id=p.invoice_id where i.matter_id=any($1::uuid[]) and i.currency='USD' and p.currency='USD'
    and p.verified_at >= ($2::date::timestamp at time zone 'UTC') and p.verified_at < ($3::date::timestamp at time zone 'UTC')`,[ids,date[0],date[1]]);
  const [governance]=await q.query(`select count(*) filter(where status='proposed' and proposed_by_agent is not null)::int agent_proposals,
    count(*) filter(where status='proposed')::int pending_reviews,
    (select count(*)::int from approvals p join actions a on a.id=p.action_id where a.matter_id=any($1::uuid[]) and p.superseded_at >= ($2::date::timestamp at time zone 'UTC') and p.superseded_at < ($3::date::timestamp at time zone 'UTC')) stale,
    (select count(*)::int from deadlines d where d.matter_id=any($1::uuid[]) and d.status='candidate') candidates
    from actions where matter_id=any($1::uuid[])`,[ids,date[0],date[1]]);
  const [{n:restrictedHidden}]=await q.query<{n:number}>('select restricted_hidden_count() n');
  const owners=new Map<string,Measure>();for(const m of summaries){const key=m.owner?.kind==='responsible'?m.owner.id:'unassigned';const label=m.owner?.kind==='responsible'?m.owner.name:'No responsible lawyer';const x=owners.get(key);if(x)x.n++;else owners.set(key,{label,n:1});}
  const coverage=[...owners.values()].sort((a,b)=>b.n-a.n||a.label.localeCompare(b.label));
  return {filters:f,from:date[0],through:date[2],scopeCount:scoped.length,open:open.length,blocked,br1,clients,clientItems:clients.reduce((n,m)=>n+waitingTotal(m.portal),0),
    restrictedHidden:numeric(restrictedHidden),agentsPaused:a.agentsPaused,pipeline:tally(open.map(m=>({key:m.stage})),STAGES).filter(m=>OPEN_STAGES.includes(m.key!)),practice:tally(open.map(m=>({key:m.practice})),PRACTICES),activity,
    tasks:{open:numeric(tasks.open),overdue:numeric(tasks.overdue),dueSoon:numeric(tasks.due_soon),later:numeric(tasks.later),unscheduled:numeric(tasks.unscheduled),completed:numeric(completed)},
    billing:{issued:numeric(money.issued),outstanding:numeric(money.outstanding),outstandingCount:numeric(money.outstanding_count),nonUsd:numeric(money.non_usd),verified:numeric(pay.verified),simulated:numeric(pay.simulated)},
    governance:{proposals:numeric(governance.agent_proposals),reviews:numeric(governance.pending_reviews),stale:numeric(governance.stale),candidateDeadlines:numeric(governance.candidates)},coverage};
}
export type Analytics=Awaited<ReturnType<typeof ownerAnalytics>>;

// Export the filtered aggregate dataset, never client/matter identifiers or hidden matter detail.
export async function analyticsCsv(q:Q,a:Actor,f:Filters){
  const d=await ownerAnalytics(q,a,f);
  const rows:(string|number)[][]=[['section','measure','value','unit','from_utc','through_utc','practice_filter','stage_filter']];
  const add=(section:string,measure:string,value:number,unit='count',from=d.from,through=d.through)=>rows.push([section,measure,value,unit,from,through,f.practice,f.stage]);
  for(const x of d.activity)for(const k of ['created','opened','closed'] as const)add('activity',k,x[k],'count',x.start,x.end);
  for(const x of d.pipeline)add('current pipeline',x.label,x.n,'count',d.through,d.through);
  for(const x of d.practice)add('current practice',x.label,x.n,'count',d.through,d.through);
  for(const [k,n] of Object.entries(d.tasks))add('tasks',k,n,'count',k==='completed'?d.from:d.through,d.through);
  for(const [k,n] of Object.entries(d.billing))add('billing',k,n,['issued','outstanding','verified','simulated'].includes(k)?'USD cents':'count',['issued','verified','simulated'].includes(k)?d.from:d.through,d.through);
  for(const [k,n] of Object.entries(d.governance))add('governance',k,n,'count',k==='stale'?d.from:d.through,d.through);
  add('current performance','open matters',d.open,'count',d.through,d.through);add('current performance','blocked matters',d.blocked.length,'count',d.through,d.through);add('current performance','client items waiting',d.clientItems,'count',d.through,d.through);
  await audit(q,a,'owner_dashboard.exported','owner_dashboard',a.id,{filters:f,rows:rows.length-1});
  const cell=(v:string|number)=>typeof v==='number'?String(v):'"'+(/^[\s]*[=+\-@\t\r]/.test(v)?"'":'')+v.replaceAll('"','""')+'"';
  return rows.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n';
}
