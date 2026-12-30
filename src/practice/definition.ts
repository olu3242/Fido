// Practice metadata narrows the existing workflow and authorization model. It is data,
// never executable code, SQL, HTML, or an alternate source of membership or authority.
import { AGENTS } from '../agents/registry.ts';
import { isJurisdiction, US_JURISDICTIONS } from '../domain/reference_data.ts';

export const PRACTICE_ROLES = ['owner', 'manager', 'lawyer', 'intake', 'paralegal', 'finance'] as const;
export type PracticeRole = typeof PRACTICE_ROLES[number];
export type Scalar = string | number | boolean | null;
export type Condition = { field: string; equals: Scalar } | { field: string; present: boolean } | { all: Condition[] } | { any: Condition[] } | { not: Condition };
export type PracticeField = { key: string; label: string; type: 'text' | 'longtext' | 'email' | 'integer' | 'decimal' | 'money' | 'boolean' | 'date' | 'enum';
  required?: boolean; requiredWhen?: Condition; visibleWhen?: Condition; default?: Scalar; options?: string[]; min?: number; max?: number; maxLength?: number;
  sensitivity: 'standard' | 'confidential' | 'restricted'; readRoles: PracticeRole[]; writeRoles: PracticeRole[]; portal?: boolean; searchable?: boolean };
export type PracticeObject = { key: string; label: string; fields: PracticeField[]; readRoles: PracticeRole[]; writeRoles: PracticeRole[] };
export type PracticeRelationship = { key: string; label: string; from: string; to: string; maxFrom?: number; maxTo?: number };
export type PracticeLayout = { key: string; label: string; kind: 'tab' | 'section' | 'card' | 'related_list'; fields?: string[]; objects?: string[]; roles?: PracticeRole[]; when?: Condition };
export type PracticeDefinition = { schema: 1; key: string; name: string; description: string; fields: PracticeField[]; objects: PracticeObject[]; relationships: PracticeRelationship[];
  layouts: PracticeLayout[]; phases: { key: string; label: string; stage: string; taskKeys?: string[] }[]; terminology?: Record<string, string>;
  commercial?: { reportingDimensions?: string[]; feeNote?: string };
  agents?: { key: string; enabled: boolean; triggers: string[]; tools: string[]; requireEvidence?: boolean; requiredEvidence?: string[]; humanApproval: true }[] };
export class PracticeInvalid extends Error { status = 400; }
export class PracticeForbidden extends Error { status = 403; }
const fail = (s: string): never => { throw new PracticeInvalid(`Practice: ${s}`); };
const key = (s: unknown) => typeof s === 'string' && /^[a-z][a-z0-9_]{1,40}$/.test(s) && !['__proto__', 'prototype', 'constructor'].includes(s);
const obj = (v: any, keys: string[], label: string) => { if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`${label} must be an object`); for (const k of Object.keys(v)) if (!keys.includes(k)) fail(`unknown ${label} property ${k}`); };
const text = (v: unknown, label: string, max = 200) => { if (typeof v !== 'string' || !v.trim() || v.length > max) fail(`${label} needs 1–${max} characters`); };
const list = (v: any, label: string, max: number) => { if (!Array.isArray(v) || v.length > max) fail(`${label} must be a list of at most ${max}`); return v as any[]; };
const roles = (v: any, label: string) => { if (!list(v, label, 6).length || v.some((r: any) => !PRACTICE_ROLES.includes(r)) || new Set(v).size !== v.length) fail(`${label} needs unique staff roles`); };
const scalar = (v: any): v is Scalar => v === null || ['string', 'boolean'].includes(typeof v) || (typeof v === 'number' && Number.isFinite(v));
const empty = (v: any) => v == null || v === '';
export function conditionMatches(c: Condition | undefined, values: Record<string, Scalar>): boolean {
  if (!c) return true;
  if ('all' in c) return c.all.every(x => conditionMatches(x, values));
  if ('any' in c) return c.any.some(x => conditionMatches(x, values));
  if ('not' in c) return !conditionMatches(c.not, values);
  if ('equals' in c) return values[c.field] === c.equals;
  return (!empty(values[c.field])) === c.present;
}
function condition(c: any, fields: Set<string>, depth = 0): void {
  if (depth > 5) fail('conditional nesting exceeds five');
  if (!c || typeof c !== 'object' || Array.isArray(c)) fail('condition must be an object');
  if ('all' in (c ?? {}) || 'any' in (c ?? {})) { const k = 'all' in c ? 'all' : 'any'; obj(c, [k], 'condition'); const xs = list(c[k], 'conditions', 12); if (!xs.length) fail('empty condition'); xs.forEach(x => condition(x, fields, depth + 1)); }
  else if ('not' in (c ?? {})) { obj(c, ['not'], 'condition'); condition(c.not, fields, depth + 1); }
  else { obj(c, ['field', 'equals', 'present'], 'condition'); if (!fields.has(c.field) || (('equals' in c) === ('present' in c))) fail('condition must reference one known field and one test'); if ('equals' in c && !scalar(c.equals)) fail('condition equals must be scalar'); if ('present' in c && typeof c.present !== 'boolean') fail('condition present must be boolean'); }
}
function value(f: PracticeField, v: any): Scalar {
  if (empty(v)) return v === '' ? '' : null;
  if (!scalar(v)) fail(`${f.label} must be scalar`);
  if (['text', 'longtext', 'email', 'date', 'enum'].includes(f.type)) {
    if (typeof v !== 'string' || v.length > (f.maxLength ?? (f.type === 'longtext' ? 8000 : 500))) fail(`${f.label} has invalid text length`);
    if (f.type === 'email' && !/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(v)) fail(`${f.label} needs an email address`);
    if (f.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v)) fail(`${f.label} needs a calendar date`);
    if (f.type === 'enum' && !f.options!.includes(v)) fail(`${f.label} needs a listed option`);
  } else if (f.type === 'boolean') { if (typeof v !== 'boolean') fail(`${f.label} must be true or false`); }
  else { if (typeof v !== 'number' || !Number.isFinite(v) || (['integer', 'money'].includes(f.type) && !Number.isSafeInteger(v))) fail(`${f.label} needs ${f.type === 'decimal' ? 'a number' : 'a whole number'}`); if (f.min != null && v < f.min || f.max != null && v > f.max) fail(`${f.label} is outside its bounds`); }
  return v;
}
function fields(xs: any): PracticeField[] {
  list(xs, 'fields', 80); const keys = new Set<string>();
  for (const f of xs) {
    obj(f, ['key', 'label', 'type', 'required', 'requiredWhen', 'visibleWhen', 'default', 'options', 'min', 'max', 'maxLength', 'sensitivity', 'readRoles', 'writeRoles', 'portal', 'searchable'], 'field');
    if (!key(f.key) || keys.has(f.key)) fail('field keys must be unique stable keys'); keys.add(f.key); text(f.label, 'field label', 120);
    if (!['text', 'longtext', 'email', 'integer', 'decimal', 'money', 'boolean', 'date', 'enum'].includes(f.type)) fail('unknown field type');
    roles(f.readRoles, 'field readRoles'); roles(f.writeRoles, 'field writeRoles'); if (f.writeRoles.some((r: string) => !f.readRoles.includes(r))) fail('writeRoles must also read the field');
    if (!['standard', 'confidential', 'restricted'].includes(f.sensitivity)) fail('unknown sensitivity');
    for (const b of ['required', 'portal', 'searchable']) if (f[b] != null && typeof f[b] !== 'boolean') fail(`${b} must be boolean`);
    if ((f.portal || f.searchable) && f.sensitivity !== 'standard') fail('confidential or restricted fields cannot enter portal/search');
    if (f.maxLength != null && (!Number.isInteger(f.maxLength) || f.maxLength < 1 || f.maxLength > 8000)) fail('maxLength must be 1–8000');
    for (const b of ['min', 'max']) if (f[b] != null && (typeof f[b] !== 'number' || !Number.isFinite(f[b]))) fail('numeric bounds must be finite');
    if ((f.min != null || f.max != null) && !['integer','decimal','money'].includes(f.type)) fail('numeric bounds require a numeric field');
    if (f.min != null && f.max != null && f.min > f.max) fail('minimum exceeds maximum');
    if (f.type === 'enum') {
      // Only canonical jurisdiction lists can exceed the ordinary configurable enum cap.
      const jurisdictionCount = Object.keys(US_JURISDICTIONS).length;
      const max = Array.isArray(f.options) && f.options.length <= jurisdictionCount && f.options.every(isJurisdiction) ? jurisdictionCount : 40;
      if (!list(f.options, 'enum options', max).length || new Set(f.options).size !== f.options.length) fail('enum options must be unique'); f.options.forEach((x: any) => text(x, 'option', 100)); } else if (f.options != null) fail('options only apply to enum');
    if ('default' in f) value(f, f.default);
  }
  for (const f of xs) for (const c of [f.requiredWhen, f.visibleWhen]) if (c != null) condition(c, keys);
  // A reader must also be allowed to read every input controlling visibility/requiredness.
  const refs = (c: any): string[] => !c ? [] : c.field ? [c.field] : c.not ? refs(c.not) : (c.all ?? c.any).flatMap(refs);
  for (const f of xs) for (const k of [...refs(f.requiredWhen), ...refs(f.visibleWhen)]) { const dep = xs.find((x: any) => x.key === k); if (f.readRoles.some((r: string) => !dep.readRoles.includes(r)) || f.portal && !dep.portal) fail('conditional fields cannot disclose hidden inputs'); }
  return xs;
}
export function validatePractice(input: unknown): PracticeDefinition {
  try { if (JSON.stringify(input).length > 200000) fail('definition too large'); } catch (e) { if (e instanceof PracticeInvalid) throw e; fail('definition must be bounded JSON'); }
  const p: any = input; obj(p, ['schema', 'key', 'name', 'description', 'fields', 'objects', 'relationships', 'layouts', 'phases', 'terminology', 'commercial', 'agents'], 'definition');
  if (p.schema !== 1 || !key(p.key)) fail('schema 1 and stable practice key required'); text(p.name, 'name', 120); text(p.description, 'description', 2000);
  fields(p.fields); const fs = new Set<string>(p.fields.map((f: any) => f.key)), os = new Set<string>();
  for (const o of list(p.objects, 'objects', 30)) { obj(o, ['key', 'label', 'fields', 'readRoles', 'writeRoles'], 'object'); if (!key(o.key) || os.has(o.key)) fail('object keys must be unique'); os.add(o.key); text(o.label, 'object label', 120); roles(o.readRoles, 'object readRoles'); roles(o.writeRoles, 'object writeRoles'); if (o.writeRoles.some((r: string) => !o.readRoles.includes(r))) fail('object writers must also read'); fields(o.fields); }
  const rs = new Set<string>(); for (const r of list(p.relationships, 'relationships', 40)) { obj(r, ['key', 'label', 'from', 'to', 'maxFrom', 'maxTo'], 'relationship'); if (!key(r.key) || rs.has(r.key) || !os.has(r.from) || !os.has(r.to)) fail('relationship key/endpoints invalid'); rs.add(r.key); text(r.label, 'relationship label', 120); for (const b of ['maxFrom', 'maxTo']) if (r[b] != null && (!Number.isInteger(r[b]) || r[b] < 1 || r[b] > 100)) fail('cardinality must be 1–100'); }
  const ls = new Set<string>(); for (const l of list(p.layouts, 'layouts', 40)) { obj(l, ['key', 'label', 'kind', 'fields', 'objects', 'roles', 'when'], 'layout'); if (!key(l.key) || ls.has(l.key)) fail('layout key must be unique'); ls.add(l.key); text(l.label, 'layout label', 120); if (!['tab', 'section', 'card', 'related_list'].includes(l.kind)) fail('unknown layout kind'); if (l.fields != null && list(l.fields, 'layout fields', 80).some(x => !fs.has(x))) fail('layout references unknown field'); if (l.objects != null && list(l.objects, 'layout objects', 30).some(x => !os.has(x))) fail('layout references unknown object'); if (l.roles != null) roles(l.roles, 'layout roles'); if (l.when != null) condition(l.when, fs); }
  const ps = new Set<string>(); for (const s of list(p.phases, 'phases', 30)) { obj(s, ['key', 'label', 'stage', 'taskKeys'], 'phase'); if (!key(s.key) || ps.has(s.key)) fail('phase key must be unique'); ps.add(s.key); text(s.label, 'phase label', 120); if (!['inquiry', 'conflict_review', 'engagement', 'active', 'closing'].includes(s.stage)) fail('phase must map to a governed canonical stage'); if (s.taskKeys != null && list(s.taskKeys, 'phase tasks', 80).some(x => !key(x))) fail('invalid phase task key'); }
  if (p.terminology != null) { if (typeof p.terminology!=='object'||Array.isArray(p.terminology)||Object.keys(p.terminology).length > 30) fail('terminology must be a bounded object'); for (const [k, v] of Object.entries(p.terminology)) { if (!key(k)) fail('invalid terminology key'); text(v, 'terminology', 120); } }
  if (p.commercial != null) { obj(p.commercial, ['reportingDimensions', 'feeNote'], 'commercial'); if (p.commercial.feeNote != null) text(p.commercial.feeNote, 'fee note', 1000); if (p.commercial.reportingDimensions != null && list(p.commercial.reportingDimensions, 'reporting dimensions', 20).some(k => !fs.has(k) || !p.fields.find((f: any) => f.key === k).searchable)) fail('reporting dimensions require searchable standard fields'); }
  const agents = new Set<string>(); for (const a of p.agents == null ? [] : list(p.agents, 'agents', 13)) { obj(a, ['key', 'enabled', 'triggers', 'tools', 'requireEvidence', 'requiredEvidence', 'humanApproval'], 'agent policy'); const reg = AGENTS.find(x => x.key === a.key); if (!reg || agents.has(a.key) || typeof a.enabled !== 'boolean' || a.humanApproval !== true || a.requireEvidence != null && typeof a.requireEvidence !== 'boolean') fail('agent policy must be unique, registered and human authorized'); agents.add(a.key); if (list(a.triggers, 'agent triggers', 20).some(x => !reg!.triggers.includes(x)) || list(a.tools, 'agent tools', 20).some(x => !reg!.tools.includes(x))) fail('practice policy may only narrow registered triggers/tools'); if (a.requiredEvidence != null) list(a.requiredEvidence, 'required evidence', 20).forEach(x => text(x, 'evidence requirement', 120)); }
  if (JSON.stringify(p).length > 200000) fail('definition too large');
  return structuredClone(p) as PracticeDefinition;
}
export const initialValues = (fs: PracticeField[]) => Object.fromEntries(fs.filter(f => 'default' in f).map(f => [f.key, f.default!])) as Record<string, Scalar>;
export const mayRead = (f: { readRoles: PracticeRole[] }, a: { roles: readonly string[] }) => f.readRoles.some(r => a.roles.includes(r));
export const mayWrite = (f: { writeRoles: PracticeRole[] }, a: { roles: readonly string[] }) => f.writeRoles.some(r => a.roles.includes(r));
export function validateValues(fs: PracticeField[], input: unknown, a: { roles: readonly string[] }, o: { existing?: Record<string, Scalar>; partial?: boolean } = {}): Record<string, Scalar> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('values must be an object');
  const out: Record<string, Scalar> = { ...initialValues(fs), ...o.existing };
  for (const [k, v] of Object.entries(input as object)) { const f = fs.find(f => f.key === k); if (!f) return fail(`unknown field ${k}`); if (!mayWrite(f, a)) throw new PracticeForbidden('Field is not writable by this role.'); out[k] = value(f, v); }
  for (const f of fs) { if (!mayRead(f, a) || !mayWrite(f, a)) continue; if (f.visibleWhen && !conditionMatches(f.visibleWhen, out)) { if (Object.hasOwn(input as object, f.key) && !empty(out[f.key])) fail(`${f.label} is not currently available`); continue; } if ((f.required || f.requiredWhen && conditionMatches(f.requiredWhen, out)) && empty(out[f.key])) fail(`${f.label} is required`); }
  return out;
}
/** Migration projects are shared by owners and managers. Their common JSON storage
 * must never hold a private field merely because the selecting actor can read it. */
export function validateSharedMigrationValues(fs: PracticeField[],input: unknown,a:{roles:readonly string[]}) {
  const safe=(f:PracticeField)=>f.sensitivity==='standard'&&['owner','manager'].every(r=>f.readRoles.includes(r as PracticeRole)&&f.writeRoles.includes(r as PracticeRole));
  if(fs.some(f=>!safe(f)&&Object.hasOwn(f,'default'))) throw new PracticeInvalid('Shared migration configuration cannot contain private or role-limited defaults.');
  if(!input||typeof input!=='object'||Array.isArray(input)) throw new PracticeInvalid('Shared migration values must be an object.');
  const fields=fs.filter(safe);
  if(Object.keys(input).some(k=>!fields.some(f=>f.key===k))) throw new PracticeForbidden('Shared migration values require standard fields readable and writable by both owners and managers.');
  return validateValues(fields,input,a);
}
