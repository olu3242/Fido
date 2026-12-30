// B11 (G28): configurable, versioned practice-area workflow templates. Drafts are validated
// strictly; a firm owner other than the author publishes; published versions are immutable
// (database guard) and each matter keeps the version it started on. Stage application runs in
// the database (014_workflow_templates.sql) whichever command moves the stage.
import { isWorkflowJurisdiction, validTimezone } from '../domain/reference_data.ts';
import type { Q } from '../db/client.ts';
import { canonical, sha256 } from '../core/ids.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { Conflict, Invalid, Stale, audit } from './commands.ts';
import { AGENTS } from '../agents/registry.ts';
import { validatePractice, type PracticeDefinition } from '../practice/definition.ts';

export const APPLIED_STAGES = ['conflict_review', 'engagement', 'active', 'closing'] as const;
export const TEMPLATE_ROLES = ['responsible_lawyer', 'reviewing_lawyer', 'paralegal', 'intake', 'manager', 'finance'] as const;
const EXCEPTION_ROLES = ['owner', 'manager', 'lawyer'];
const KEY = /^[a-z][a-z0-9_]{1,40}$/;

export type TemplateTask = { key: string; title: string; role?: string; due_days?: number; depends_on?: string[]; required?: boolean };
export type TemplateStage = { stage: string; tasks?: TemplateTask[]; documents?: { key: string; title: string; role?: string; due_days?: number; required?: boolean }[];
  deadlines?: { key: string; title: string; days: number }[] };
export type TemplateDefinition = {
  stages: TemplateStage[];
  timezone: string;
  billing: { type: 'flat' | 'hourly'; flat_cents?: number };
  approvals?: { invoice_owner_over_cents?: number };
  ai_agents?: string[];
  exceptions?: { key: string; title: string; roles: string[] }[];
  jurisdiction_policy: { legal_review: 'not_reviewed' | 'reviewed'; note: string };
  practice?: PracticeDefinition;
};

const fail = (m: string): never => { throw new Invalid(`Template: ${m}`); };
const str = (v: unknown, what: string, min = 3, max = 200) => (typeof v === 'string' && v.trim().length >= min && v.length <= max) ? v.trim() : fail(`${what} must be ${min}–${max} characters`);
const int = (v: unknown, what: string, lo: number, hi: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi) ? v as number : fail(`${what} must be a whole number ${lo}–${hi}`);
const only = (o: object, keys: string[], what: string) => { for (const k of Object.keys(o)) if (!keys.includes(k)) fail(`unknown field "${k}" in ${what}`); };

/** Strict validation: unknown fields, unknown roles or agents, bad references and dependency cycles are refused. */
export function validateDefinition(d: any): TemplateDefinition {
  if (!d || typeof d !== 'object' || Array.isArray(d)) fail('definition must be an object');
  only(d, ['stages', 'timezone', 'billing', 'approvals', 'ai_agents', 'exceptions', 'jurisdiction_policy', 'practice'], 'definition');
  if (!validTimezone(d.timezone)) fail('timezone must be an IANA name such as America/Chicago');
  if (!Array.isArray(d.stages) || !d.stages.length) fail('at least one stage');
  const keys = new Set<string>(), seenStages = new Set<string>();
  for (const s of d.stages) {
    only(s, ['stage', 'tasks', 'documents', 'deadlines'], 'stage');
    if (!APPLIED_STAGES.includes(s.stage)) fail(`stage must be one of ${APPLIED_STAGES.join(', ')}`);
    if (seenStages.has(s.stage)) fail(`stage ${s.stage} appears twice`);
    seenStages.add(s.stage);
    const local = new Map<string, string[]>();
    for (const t of s.tasks ?? []) {
      only(t, ['key', 'title', 'role', 'due_days', 'depends_on', 'required'], 'task');
      if (!KEY.test(t.key ?? '') || keys.has(t.key)) fail(`task key "${t.key}" must be unique, lowercase`);
      keys.add(t.key); str(t.title, `task ${t.key} title`);
      if (t.role != null && !TEMPLATE_ROLES.includes(t.role)) fail(`task ${t.key} role must be one of ${TEMPLATE_ROLES.join(', ')}`);
      if (t.due_days != null) int(t.due_days, `task ${t.key} due_days`, 0, 365);
      if (t.required != null && typeof t.required !== 'boolean') fail(`task ${t.key} required must be true or false`);
      if (t.depends_on != null && (!Array.isArray(t.depends_on) || t.depends_on.length > 10)) fail(`task ${t.key} depends_on must be a list`);
      local.set(t.key, t.depends_on ?? []);
    }
    for (const [k, deps] of local) for (const dep of deps) if (!local.has(dep)) fail(`task ${k} depends on "${dep}", which is not a task in the same stage`);
    const state = new Map<string, number>();
    const visit = (k: string): void => { if (state.get(k) === 1) fail(`dependency cycle through "${k}"`); if (state.get(k) === 2) return; state.set(k, 1); for (const d2 of local.get(k)!) visit(d2); state.set(k, 2); };
    for (const k of local.keys()) visit(k);
    for (const doc of s.documents ?? []) {
      only(doc, ['key', 'title', 'role', 'due_days', 'required'], 'document');
      if (!KEY.test(doc.key ?? '') || keys.has('doc_' + doc.key)) fail(`document key "${doc.key}" must be unique`);
      keys.add('doc_' + doc.key); str(doc.title, `document ${doc.key} title`);
      if (doc.role != null && !TEMPLATE_ROLES.includes(doc.role)) fail(`document ${doc.key} role is not known`);
      if (doc.due_days != null) int(doc.due_days, `document ${doc.key} due_days`, 0, 365);
    }
    for (const dl of s.deadlines ?? []) {
      only(dl, ['key', 'title', 'days'], 'deadline');
      if (!KEY.test(dl.key ?? '')) fail(`deadline key "${dl.key}"`);
      str(dl.title, `deadline ${dl.key} title`); int(dl.days, `deadline ${dl.key} days`, 1, 3650);
    }
  }
  if (!d.billing || typeof d.billing !== 'object') fail('billing is required');
  only(d.billing, ['type', 'flat_cents'], 'billing');
  if (!['flat', 'hourly'].includes(d.billing.type)) fail('billing type must be flat or hourly');
  if (d.billing.type === 'flat') int(d.billing.flat_cents, 'billing flat_cents', 1, 100_000_000);
  else if (d.billing.flat_cents != null) fail('flat_cents applies to flat billing only');
  if (d.approvals != null) { only(d.approvals, ['invoice_owner_over_cents'], 'approvals'); if (d.approvals.invoice_owner_over_cents != null) int(d.approvals.invoice_owner_over_cents, 'invoice_owner_over_cents', 1, 100_000_000); }
  if (d.ai_agents != null) {
    if (!Array.isArray(d.ai_agents)) fail('ai_agents must be a list');
    for (const k of d.ai_agents) if (!AGENTS.some(a => a.key === k)) fail(`unknown agent "${k}"`);
  }
  for (const e of d.exceptions ?? []) {
    only(e, ['key', 'title', 'roles'], 'exception');
    if (!KEY.test(e.key ?? '')) fail(`exception key "${e.key}"`);
    str(e.title, `exception ${e.key} title`);
    if (!Array.isArray(e.roles) || !e.roles.length || e.roles.some((r: string) => !EXCEPTION_ROLES.includes(r))) fail(`exception ${e.key} roles must be from ${EXCEPTION_ROLES.join(', ')}`);
  }
  if (!d.jurisdiction_policy) fail('jurisdiction_policy is required');
  only(d.jurisdiction_policy, ['legal_review', 'note'], 'jurisdiction_policy');
  if (!['not_reviewed', 'reviewed'].includes(d.jurisdiction_policy.legal_review)) fail('jurisdiction_policy.legal_review must be not_reviewed or reviewed');
  str(d.jurisdiction_policy.note, 'jurisdiction_policy.note', d.jurisdiction_policy.legal_review === 'reviewed' ? 20 : 3, 500);
  if (d.practice != null) {
    d = { ...d, practice: validatePractice(d.practice) };
    for (const p of d.practice.phases) for (const k of p.taskKeys ?? []) {
      if (!d.stages.some((s: TemplateStage) => s.stage === p.stage && s.tasks?.some(t => t.key === k))) fail(`phase ${p.key} references a task outside its canonical stage`);
    }
    for (const a of d.practice.agents ?? []) if (a.enabled && d.ai_agents && !d.ai_agents.includes(a.key)) fail(`practice agent ${a.key} is outside ai_agents`);
  }
  return d as TemplateDefinition;
}
// Bind reviews to the exact JSON value persisted in jsonb. Optional undefined
// properties are omitted by JSON.stringify; hashing them before serialization
// creates an unrecoverable mismatch on the next read. Existing JSON hashes stay stable.
export const definitionHash = (d: unknown) => sha256(canonical(JSON.parse(JSON.stringify(d))));

const admin = (a: Actor) => { if (!a.roles.some(r => r === 'owner' || r === 'manager')) throw new Forbidden('Owners and practice managers edit workflow templates.'); };

export async function createDraft(q: Q, a: Actor, v: { key: string; name: string; practiceArea: string; jurisdiction: string; definition: unknown }) {
  admin(a);
  if (!KEY.test(v.key) || v.key.length < 3) throw new Invalid('Template key: lowercase letters, digits and _ (3–41).');
  const def = validateDefinition(v.definition);
  if (!isWorkflowJurisdiction(v.jurisdiction)) throw new Invalid('Choose a listed U.S. jurisdiction or nationwide scope.');
  const [pa] = def.practice
    ? await q.query(`select 1 from practice_catalog where key = $1 and status = 'active'`, [v.practiceArea])
    : await q.query(`select 1 from practice_templates where key = $1 and status = 'pilot'`, [v.practiceArea]);
  if (!pa) throw new Invalid('Practice area must be an enabled pilot practice area.');
  if (def.practice && def.practice.key !== v.practiceArea) throw new Invalid('Practice key must match the catalog binding.');
  await q.query(`select pg_advisory_xact_lock(hashtextextended('fido:workflow:' || app_firm()::text || ':' || $1, 0))`, [v.key]);
  const [{ n }] = await q.query(`select coalesce(max(version), 0) + 1 n from workflow_templates where key = $1`, [v.key]);
  const [t] = await q.query(`insert into workflow_templates(firm_id, key, version, name, practice_area, jurisdiction, definition, definition_hash, created_by)
    values (app_firm(), $1, $2, $3, $4, $5, $6, $7, $8) returning id`, [v.key, n, str(v.name, 'name', 3, 120), v.practiceArea, v.jurisdiction, JSON.stringify(def), definitionHash(def), a.id]);
  await audit(q, a, 'workflow.draft_created', 'workflow_template', t.id, null, { key: v.key, version: n });
  return { id: t.id as string, version: Number(n), hash: definitionHash(def) };
}

/** New draft from an existing version (published or not): the way to change a published workflow. */
export async function newVersionFrom(q: Q, a: Actor, templateId: string) {
  const [t] = await q.query(`select * from workflow_templates where id = $1`, [templateId]);
  if (!t) throw new Forbidden('Template not available.');
  return createDraft(q, a, { key: t.key, name: t.name, practiceArea: t.practice_area, jurisdiction: t.jurisdiction, definition: t.definition });
}

export async function updateDraft(q: Q, a: Actor, id: string, definition: unknown, name?: string, expectedHash?: string) {
  admin(a);
  const [t] = await q.query(`select * from workflow_templates where id = $1 for update`, [id]);
  if (!t) throw new Forbidden('Template not available.');
  if (t.status !== 'draft') throw new Conflict('Published versions are immutable. Create a new version.');
  const def = validateDefinition(definition);
  if (def.practice && def.practice.key !== t.practice_area) throw new Invalid('Practice key must match the immutable catalog binding.');
  if (t.definition.practice && !def.practice) throw new Invalid('A practice configuration cannot remove its practice metadata.');
  if ((t.definition.practice || def.practice || expectedHash != null) && expectedHash !== t.definition_hash) throw new Stale('The draft changed since you opened it. Reload and compare before saving.');
  await q.query(`update workflow_templates set definition = $2, definition_hash = $3, name = $4 where id = $1`, [id, JSON.stringify(def), definitionHash(def), name ? str(name, 'name', 3, 120) : t.name]);
  await audit(q, a, 'workflow.draft_updated', 'workflow_template', id, null, { hash: definitionHash(def) });
  return definitionHash(def);
}

/** A review is a separate exact-hash action, invalidated by every edit. */
export async function review(q: Q, a: Actor, id: string, expectedHash: string) {
  if (!a.roles.includes('owner')) throw new Forbidden('An independent firm owner reviews practice configurations.');
  const [t] = await q.query(`select * from workflow_templates where id=$1 for update`, [id]);
  if (!t) throw new Forbidden('Template not available.');
  if (t.status !== 'draft') throw new Conflict('Only drafts are reviewed.');
  if ((t.editors ?? [t.created_by]).includes(a.id)) throw new Forbidden('An author or editor cannot independently review their own work.');
  if (expectedHash !== t.definition_hash || definitionHash(t.definition) !== t.definition_hash) throw new Stale('The draft changed since you reviewed it.');
  validateDefinition(t.definition);
  await q.query(`update workflow_templates set reviewed_hash=$2,reviewed_by=$3,reviewed_at=now() where id=$1`, [id,expectedHash,a.id]);
  await audit(q,a,'workflow.reviewed','workflow_template',id,null,{hash:expectedHash});
}

/** A firm owner other than the author publishes the exact reviewed definition; the previous published version is retired. */
export async function publish(q: Q, a: Actor, id: string, expectedHash: string) {
  if (!a.roles.includes('owner')) throw new Forbidden('A firm owner publishes workflow templates.');
  const [identity] = await q.query(`select key from workflow_templates where id=$1`,[id]);
  if (!identity) throw new Forbidden('Template not available.');
  await q.query(`select pg_advisory_xact_lock(hashtextextended('fido:workflow:' || app_firm()::text || ':' || $1, 0))`, [identity.key]);
  const [t] = await q.query(`select * from workflow_templates where id = $1 for update`, [id]);
  if (!t) throw new Forbidden('Template not available.');
  if (t.status !== 'draft') throw new Conflict('Only drafts are published.');
  if ((t.editors ?? [t.created_by]).includes(a.id)) throw new Forbidden('The author or any editor cannot publish their own template; another owner reviews it.');
  if (expectedHash !== t.definition_hash || definitionHash(t.definition) !== t.definition_hash) throw new Stale('The draft changed since you reviewed it.');
  validateDefinition(t.definition);
  if (t.definition.practice && (t.reviewed_hash !== expectedHash || t.reviewed_by !== a.id)) throw new Stale('Independently review this exact configuration before publishing.');
  if (t.definition.practice) await q.query(`select pg_advisory_xact_lock(hashtextextended('fido:practice:' || app_firm()::text || ':' || $1, 0))`, [t.practice_area]);
  if (t.definition.practice) await q.query(`update workflow_templates set status='retired',retired_at=now() where practice_area=$1 and status='published' and definition ? 'practice'`,[t.practice_area]);
  const retired = await q.query(`update workflow_templates set status = 'retired', retired_at = now() where key = $1 and status = 'published' returning version`, [t.key]);
  await q.query(`update workflow_templates set status = 'published', published_by = $2, published_at = now() where id = $1`, [id, a.id]);
  await audit(q, a, 'workflow.published', 'workflow_template', id, null, { key: t.key, version: t.version, hash: t.definition_hash, retired: retired.map(r => r.version) });
}

export async function retire(q: Q, a: Actor, id: string) {
  if (!a.roles.includes('owner')) throw new Forbidden('A firm owner retires workflow templates.');
  const r = await q.query(`update workflow_templates set status = 'retired', retired_at = now() where id = $1 and status = 'published' returning key, version`, [id]);
  if (!r.length) throw new Conflict('Only the published version is retired.');
  await audit(q, a, 'workflow.retired', 'workflow_template', id, null, r[0]);
}

/** The published template new matters in this practice area start on (null: none configured). */
export async function publishedFor(q: Q, practiceArea: string): Promise<string | null> {
  const [t] = await q.query(`select id from workflow_templates where practice_area = $1 and status = 'published' order by published_at desc limit 1`, [practiceArea]);
  return t?.id ?? null;
}

export async function templateOfMatter(q: Q, matterId: string): Promise<{ id: string; key: string; version: number; definition: TemplateDefinition } | null> {
  const [t] = await q.query(`select t.id, t.key, t.version, t.definition from matters m join workflow_templates t on t.id = m.workflow_template_id where m.id = $1`, [matterId]);
  return (t as any) ?? null;
}

/** Waive a required template task through one of the template's exceptions, by a permitted role, with a reason. */
export async function waiveTask(q: Q, a: Actor, taskId: string, exceptionKey: string, reason: string) {
  const [t] = await q.query(`select * from tasks where id = $1 for update`, [taskId]);
  if (!t) throw new Forbidden('Task not available.');
  if (t.status !== 'open') throw new Conflict('Task is not open.');
  if (!t.required) throw new Conflict('Only required workflow tasks need an exception.');
  const tpl = await templateOfMatter(q, t.matter_id);
  const ex = tpl?.definition.exceptions?.find(e => e.key === exceptionKey);
  if (!ex) throw new Invalid('That exception is not defined in this matter\'s workflow version.');
  if (!ex.roles.some(r => a.roles.includes(r as any))) throw new Forbidden(`This exception needs one of: ${ex.roles.join(', ')}.`);
  if (ex.roles.includes('lawyer') && a.roles.includes('lawyer') && !a.roles.some(r => r === 'owner' || r === 'manager')) {
    const [on] = await q.query(`select 1 from matter_assignments where matter_id = $1 and person_id = $2 and ended_at is null`, [t.matter_id, a.id]);
    if (!on) throw new Forbidden('Only a lawyer on the matter records this exception.');
  }
  const why = reason.trim();
  if (why.length < 10) throw new Invalid('Explain the exception (at least 10 characters).');
  await q.query(`insert into workflow_exceptions(firm_id, matter_id, task_id, exception_key, reason, approved_by) values (app_firm(), $1, $2, $3, $4, $5)`, [t.matter_id, taskId, exceptionKey, why.slice(0, 500), a.id]);
  await q.query(`update tasks set status = 'cancelled', is_next = false where id = $1`, [taskId]);
  if (t.is_next) {
    const [n] = await q.query(`select id from tasks where matter_id = $1 and status = 'open' order by due_on nulls last, created_at limit 1`, [t.matter_id]);
    if (n) await q.query(`update tasks set is_next = true where id = $1`, [n.id]);
  }
  await audit(q, a, 'workflow.exception', 'task', taskId, t.matter_id, { exception: exceptionKey, reason: why.slice(0, 500), template: tpl!.key, version: tpl!.version });
}

export async function overview(q: Q) {
  return q.query(`select t.id, t.key, t.version, t.name, t.practice_area, t.jurisdiction, t.status, t.definition, t.definition_hash, t.created_by, t.editors, t.reviewed_hash, t.reviewed_by, t.reviewed_at, t.published_by, t.published_at,
      (select count(*)::int from matters m where m.workflow_template_id = t.id) matters,
      (select coalesce(fa.enabled,false) from practice_catalog p left join firm_practice_areas fa on fa.firm_id=p.firm_id and fa.key=p.area_key where p.firm_id=t.firm_id and p.key=t.practice_area) enabled
    from workflow_templates t order by t.key, t.version desc`);
}

/** A starting point for firms: illustrative, not legal advice, jurisdiction rules not reviewed. */
export const STARTER: TemplateDefinition = {
  timezone: 'America/Chicago',
  billing: { type: 'flat', flat_cents: 150000 },
  approvals: { invoice_owner_over_cents: 500000 },
  ai_agents: ['intake', 'conflict', 'engagement', 'deadline', 'billing'],
  exceptions: [{ key: 'client_declined_step', title: 'Client declined this step in writing', roles: ['owner', 'lawyer'] }],
  jurisdiction_policy: { legal_review: 'not_reviewed', note: 'Sample workflow; jurisdiction rules not reviewed by counsel.' },
  stages: [
    { stage: 'engagement', documents: [{ key: 'engagement_letter', title: 'Engagement letter', required: true, due_days: 3 }] },
    { stage: 'active', tasks: [
      { key: 'questionnaire', title: 'Collect client questionnaire', role: 'paralegal', due_days: 7, required: true },
      { key: 'draft_documents', title: 'Draft estate documents', role: 'responsible_lawyer', due_days: 14, depends_on: ['questionnaire'], required: true },
      { key: 'signing_meeting', title: 'Hold signing meeting', role: 'responsible_lawyer', due_days: 21, depends_on: ['draft_documents'] }],
      deadlines: [{ key: 'review_window', title: 'Client review window ends (sample)', days: 30 }] },
    { stage: 'closing', tasks: [{ key: 'deliver_originals', title: 'Deliver signed originals', role: 'paralegal', due_days: 5, required: true }] },
  ],
};
