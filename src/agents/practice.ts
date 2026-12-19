// Published practice policy only narrows the registry. No extension values enter model tools.
import type { Q } from '../db/client.ts';
import { AGENTS } from './registry.ts';
import type { PracticeDefinition } from '../practice/definition.ts';
import { canonical, sha256 } from '../core/ids.ts';

type Policy = { allowed: boolean; tools: string[]; requireEvidence: boolean };
export type PracticeSnapshot = { templateId: string; hash: string; revision: number };
export type GlobalPracticeSnapshot = { scope: 'firm_practices'; hash: string };
export async function snapshot(q: Q, matterId: string | null, agentKey?: string, topic?: string,subjectId?:string): Promise<PracticeSnapshot | GlobalPracticeSnapshot | null> {
  if (!matterId) {
    if (!agentKey) return null;
    // Legacy-only firms retain their existing proposal format. Once a firm publishes
    // practice metadata, its global proposals bind the exact enabled catalog generation.
    const [{n}]=await q.query(`select count(*)::int n from workflow_templates where definition ? 'practice' and published_at is not null`);
    if(!Number(n)) return null;
    const rows=await q.query(`select t.id,t.definition_hash,c.key,c.status,coalesce(fa.enabled,false) enabled,fa.set_at::text set_at from workflow_templates t
      join practice_catalog c on c.firm_id=t.firm_id and c.key=t.practice_area left join firm_practice_areas fa on fa.firm_id=c.firm_id and fa.key=c.area_key
      where t.status='published' order by c.key,t.id`);
    const [project]=agentKey==='migration'&&subjectId?await q.query(`select id,workflow_template_id,configuration_hash from migration_projects where id=$1`,[subjectId]):[];
    return {scope:'firm_practices',hash:sha256(canonical({agentKey,topic:topic??null,configurations:rows,project:project??null}))};
  }
  const [r] = await q.query(`select t.id,t.definition_hash,d.revision from matters m
    join workflow_templates t on t.id=m.workflow_template_id and t.firm_id=m.firm_id
    left join matter_practice_data d on d.matter_id=m.id
    where m.id=$1 and t.definition ? 'practice'`, [matterId]);
  return r ? { templateId: r.id, hash: r.definition_hash, revision: Number(r.revision ?? 0) } : null;
}

/** A global migration event still belongs to one explicitly selected project. */
export async function projectPolicy(q:Q,projectId:string,topic?:string,lock=false):Promise<Policy> {
  const registry=AGENTS.find(a=>a.key==='migration')!,denied:Policy={allowed:false,tools:[],requireEvidence:false};
  if(typeof projectId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId))return denied;
  const [row]=await q.query(`select p.workflow_template_id,p.configuration_hash,t.definition,t.definition_hash,t.status,
    c.key catalog_key,c.status catalog_status,fa.enabled from migration_projects p left join workflow_templates t on t.id=p.workflow_template_id and t.firm_id=p.firm_id
    left join practice_catalog c on c.firm_id=p.firm_id and c.key=t.practice_area left join firm_practice_areas fa on fa.firm_id=c.firm_id and fa.key=c.area_key
    where p.id=$1${lock?' for share of p':''}`,[projectId]);
  if(!row)return denied;
  if(!row.workflow_template_id){const [{n}]=await q.query(`select count(*)::int n from workflow_templates where definition ? 'practice' and published_at is not null`);return Number(n)?denied:{allowed:true,tools:[...registry.tools],requireEvidence:false};}
  if(row.status!=='published'||row.configuration_hash!==row.definition_hash||row.catalog_key&&(!row.enabled||row.catalog_status!=='active'))return denied;
  if(Array.isArray(row.definition.ai_agents)&&!row.definition.ai_agents.includes('migration'))return denied;
  const practice:PracticeDefinition|undefined=row.definition.practice;if(!practice)return {allowed:true,tools:[...registry.tools],requireEvidence:false};
  const p=practice.agents?.find(p=>p.key==='migration'&&p.enabled&&p.humanApproval===true);if(!p||topic&&!p.triggers.includes(topic))return denied;
  return {allowed:true,tools:p.tools.filter(t=>registry.tools.includes(t)),requireEvidence:p.requireEvidence===true};
}
export const sameSnapshot = (a: PracticeSnapshot | GlobalPracticeSnapshot | null, b: PracticeSnapshot | GlobalPracticeSnapshot | null) => canonical(a)===canonical(b);

export async function policy(q: Q, key: string, matterId: string | null, topic?: string, lock = false): Promise<Policy> {
  const registry = AGENTS.find(a => a.key === key);
  const denied: Policy = { allowed: false, tools: [], requireEvidence: false };
  if (!registry || topic && !registry.triggers.includes(topic)) return denied;
  if (lock) await q.query(`select practice_lock_policy($1)`, [matterId]);
  let rows: any[];
  if (matterId) {
    rows = await q.query(`select t.definition, c.key catalog_key, c.status catalog_status, fa.enabled from matters m
      left join workflow_templates t on t.id=m.workflow_template_id and t.firm_id=m.firm_id
      left join practice_catalog c on c.firm_id=m.firm_id and c.key=coalesce(t.practice_area,m.template_key)
      left join firm_practice_areas fa on fa.firm_id=c.firm_id and fa.key=c.area_key where m.id=$1`, [matterId]);
    if (!rows.length) return denied;
  } else {
    rows = await q.query(`select t.definition,c.status catalog_status,fa.enabled from workflow_templates t
      join practice_catalog c on c.firm_id=t.firm_id and c.key=t.practice_area
      join firm_practice_areas fa on fa.firm_id=c.firm_id and fa.key=c.area_key
      where t.status='published' and c.status='active' and fa.enabled`);
    if (!rows.length) {
      const [{ n }] = await q.query(`select count(*)::int n from workflow_templates where published_at is not null`);
      return Number(n) ? denied : { allowed: true, tools: [...registry.tools], requireEvidence: false };
    }
  }
  const allowed = rows.flatMap(row => {
    if (row.catalog_key && (!row.enabled || row.catalog_status !== 'active')) return [];
    if (Array.isArray(row.definition?.ai_agents) && !row.definition.ai_agents.includes(key)) return [];
    const practice: PracticeDefinition | undefined = row.definition?.practice;
    if (!practice) return [{ tools: registry.tools, requireEvidence: false }];
    if (!row.enabled || row.catalog_status !== 'active') return [];
    const p = practice.agents?.find(p => p.key === key && p.enabled && p.humanApproval === true);
    if (!p || topic && !p.triggers.includes(topic)) return [];
    return [{ tools: p.tools.filter(t => registry.tools.includes(t)), requireEvidence: p.requireEvidence === true }];
  });
  return allowed.length ? { allowed: true, tools: [...new Set(allowed.flatMap(p => p.tools))],
    requireEvidence: allowed.some(p => p.requireEvidence) } : denied;
}

/** Aggregates include only nonrestricted matters whose own bound policy authorizes this
 * tool. One enabled practice cannot grant an agent visibility into another practice. */
export async function workload(q: Q,agentKey: string,topic?: string) {
  return q.query(`with eligible as (
    select m.id from matters m left join workflow_templates w on w.id=m.workflow_template_id and w.firm_id=m.firm_id
      left join practice_catalog c on c.firm_id=m.firm_id and c.key=coalesce(w.practice_area,m.template_key)
      left join firm_practice_areas fa on fa.firm_id=c.firm_id and fa.key=c.area_key
    where not m.restricted and (c.key is null or(c.status='active' and fa.enabled))
      and (w.definition->'ai_agents' is null or w.definition->'ai_agents' ? $1)
      and (not(coalesce(w.definition,'{}'::jsonb) ? 'practice') or exists(
        select 1 from jsonb_array_elements(w.definition->'practice'->'agents') ap where ap->>'key'=$1
          and ap->>'enabled'='true' and ap->>'humanApproval'='true' and ap->'tools' ? 'workload.read'
          and ($2::text is null or ap->'triggers' ? $2)))
  ) select p.id,p.display_name name,
    (select count(*)::int from tasks x join eligible e on e.id=x.matter_id where x.assignee_id=p.id and x.status='open') open_tasks,
    (select count(*)::int from tasks x join eligible e on e.id=x.matter_id where x.assignee_id=p.id and x.status='open' and x.due_on<current_date) overdue
    from role_grants r join persons p on p.id=r.person_id join memberships ms on ms.person_id=p.id and ms.firm_id=r.firm_id and ms.status='active'
    where r.role='lawyer' and r.revoked_at is null order by p.display_name`,[agentKey,topic??null]);
}
