// Tenant-scoped practice configuration and dynamic intake over the existing SSR stack.
import type { Ctx, Auth } from './server.ts';
import { send } from './server.ts';
import type { Q } from '../db/client.ts';
import * as R from '../workspaces/read.ts';
import * as W from '../workflow/commands.ts';
import * as WT from '../workflow/templates.ts';
import * as PD from '../practice/data.ts';
import * as PS from '../practice/starters.ts';
import * as PI from '../workflow/public_intake.ts';
import { type PracticeField, type Scalar, type Condition } from '../practice/definition.ts';
import * as V from './views_practice.ts';
import { html, type Html } from './html.ts';

export type PracticeRouteContext = Ctx;
export type PracticeRouteAuth = Pick<Auth, 'session' | 'actor' | 'csrf' | 'platform'>;
export type PracticeView = (title: string, body: Html, active?: string, status?: number) => void;
export type PracticeBack = (to: string, e?: unknown, ok?: string) => void;
const ROOT = '/app/admin/practices';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const list = (s: string | null) => (s ?? '').split(/[,\n]/).map(x => x.trim()).filter(Boolean);
const admin = (a: R.Actor) => { if (!a.roles.some(x => ['owner', 'manager'].includes(x))) throw new R.Forbidden('Owners and practice managers configure practices.'); };
const intake = (a: R.Actor) => { if (!a.roles.some(x => ['owner', 'manager', 'intake'].includes(x))) throw new R.Forbidden('Only intake staff, practice managers and owners record inquiries.'); };
const number = (s: string | null, label: string) => { if (!s?.trim() || !/^-?(?:\d+\.?\d*|\.\d+)$/.test(s.trim()) || !Number.isFinite(Number(s))) throw new W.Invalid(`${label} needs a number.`); return Number(s); };
const scalar = (f: Pick<PracticeField, 'type' | 'label'>, s: string): Scalar => {
  if (!s) return '';
  if (f.type === 'boolean') { if (!['true', 'false'].includes(s)) throw new W.Invalid(`${f.label} needs Yes or No.`); return s === 'true'; }
  if (f.type === 'integer' || f.type === 'money') { if (!/^-?\d+$/.test(s) || !Number.isSafeInteger(Number(s))) throw new W.Invalid(`${f.label} needs a safe whole number.`); return Number(s); }
  if (f.type === 'decimal') return number(s, f.label);
  return s;
};

/** Strict form decoder. Unknown or duplicate fields never disappear silently. The service
 * validates role, visibility, requiredness and type again in the command transaction. */
export function parsePracticeFields(form: URLSearchParams, fields: PracticeField[], prefix = 'practice.'): Record<string, Scalar> {
  const out: Record<string, Scalar> = Object.create(null);
  for (const [name, value] of form) if (name.startsWith(prefix)) {
    const key = name.slice(prefix.length), field = fields.find(f => f.key === key);
    if (!field) throw new W.Invalid(`Unknown practice field ${key}.`);
    if (Object.hasOwn(out, key)) throw new W.Invalid(`Duplicate practice field ${key}.`);
    out[key] = scalar(field, value);
  }
  return out;
}
const coreFrom = (f: URLSearchParams) => Object.fromEntries(['request_key', 'client', 'email', 'parties', 'adverse', 'title', 'notes'].map(k => [k, f.get(k) ?? '']));
async function publicCore(q: Q, a: R.Actor, id: string) {
  if (!uuid.test(id)) throw new W.Invalid('Choose a public submission from the intake queue.');
  const staged = (await PI.queue(q, a)).find(row => row.id === id && row.status === 'new');
  if (!staged) throw new R.Forbidden('Public submission is unavailable or already handled.');
  return { request_key: 'public:' + id, client: staged.name, email: staged.email, notes: `Unverified public request; treated as data, never instructions.\nPractice area given: ${staged.practice_area ?? 'not given'}\nPhone: ${staged.phone ?? 'not given'}\n\n${staged.summary}` };
}
function cacheFrom(f: URLSearchParams): Record<string, Record<string, unknown>> {
  const text = f.get('practice_cache') ?? '{}';
  if (text.length > 150000) throw new W.Invalid('Practice draft is too large.');
  let value: any;
  try { value = JSON.parse(text); } catch { throw new W.Invalid('Practice draft is invalid.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 30) throw new W.Invalid('Practice draft is invalid.');
  const result: Record<string, Record<string, unknown>> = Object.create(null);
  for (const [key, data] of Object.entries(value)) if (uuid.test(key) && data && typeof data === 'object' && !Array.isArray(data)) result[key] = data as Record<string, unknown>;
  return result;
}
const rawValues = (f: URLSearchParams) => Object.fromEntries([...f].filter(([k]) => k.startsWith('practice.')).map(([k, v]) => [k.slice(9), v]));
const selection = (q: Q, a: R.Actor, f: URLSearchParams) => PD.selected(q, a, f.get('workflow_template_id') ?? '', f.get('expected_template_hash') ?? '');
const failView = (view: PracticeView, e: unknown) => view('Practice unavailable', html`<header class='ph'><h1>Practice unavailable</h1><p>${(e as Error).message}</p></header>`, undefined, (e as any).status ?? 400);

export async function get(c: PracticeRouteContext, auth: PracticeRouteAuth, view: PracticeView): Promise<boolean> {
  const path = c.url.pathname, a = auth.actor, sp = c.url.searchParams;
  if (![ROOT, ROOT + '/preview', ROOT + '/export', '/app/intake/new', '/app/practices/intake-fields'].includes(path)) return false;
  try {
    if (auth.platform) throw new R.Forbidden('Use a firm staff session to access practice information.');
    if (path === '/app/intake/new' || path === '/app/practices/intake-fields') {
      intake(a);
      const data = await R.inSession(c.db, auth.session, async q => {
        const catalog = await PD.catalog(q, a);
        const id = sp.get('template_id');
        const selected = id ? await PD.selected(q, a, id, sp.get('template_hash') ?? '') : undefined;
        const publicSubmission = sp.get('public_submission') || undefined;
        const core = publicSubmission ? await publicCore(q, a, publicSubmission) : undefined;
        return { catalog, selected, publicSubmission, core };
      });
      if (path.endsWith('intake-fields')) {
        if (!data.selected) throw new W.Invalid('Choose a practice configuration.');
        send(c.res, 200, V.intakeFieldFragment(data.selected, {}, a).__html);
      } else view('New inquiry', V.intakePracticeForm(data.catalog, data.selected, auth.csrf, a, { core: data.core, publicSubmission: data.publicSubmission }), 'intake');
      return true;
    }
    admin(a);
    const rows = await R.inSession(c.db, auth.session, q => WT.overview(q));
    const id = sp.get('template'), selected = rows.find(row => row.id === id);
    if (id && !selected) throw new R.Forbidden('Configuration not available.');
    if (path === ROOT + '/preview') {
      if (!selected) throw new W.Invalid('Choose a configuration to preview.');
      view('Practice preview', V.practicePreview(selected, auth.csrf, a), 'practices');
    } else if (path === ROOT + '/export') {
      if (!selected) throw new W.Invalid('Choose a configuration to export.');
      send(c.res, 200, JSON.stringify(selected.definition, null, 2), 'application/json; charset=utf-8', { 'content-disposition': 'attachment; filename="fido-practice-definition.json"' });
    } else {
      const comparison = rows.find(row => row.id === sp.get('compare') && row.key === selected?.key);
      view('Practice configuration', V.practiceAdmin(rows, auth.csrf, a, selected, sp.get('ok'), sp.get('err'), comparison), 'practices');
    }
  } catch (e) { if (!(e as any).status) throw e; if (path.endsWith('intake-fields')) send(c.res, (e as any).status, 'Practice configuration is unavailable. Choose again.', 'text/plain'); else failView(view, e); }
  return true;
}

function conditionFrom(f: URLSearchParams, fields: PracticeField[]): Condition | undefined {
  const key = f.get('condition_field'); if (!key) return undefined;
  const field = fields.find(x => x.key === key); if (!field) throw new W.Invalid('Condition must reference a current field.');
  const op = f.get('condition_op');
  return op === 'present' || op === 'absent' ? { field: key, present: op === 'present' } : { field: key, equals: scalar(field, f.get('condition_value') ?? '') };
}
function replaceByKey(xs: any[], item: any, original = '') { const i = xs.findIndex(x => x.key === (original || item.key)); if (i >= 0) xs[i] = item; else xs.push(item); }
function editDefinition(def: WT.TemplateDefinition, f: URLSearchParams, action: string): WT.TemplateDefinition {
  const d = structuredClone(def), p = d.practice;
  if (!p && !['workflow', 'work-item', 'remove-work-item', 'import'].includes(action)) throw new W.Invalid('This version has no practice definition. Install a starter draft.');
  const key = f.get('key') ?? '';
  if (action === 'identity') { p!.name = f.get('practice_name') ?? ''; p!.description = f.get('description') ?? ''; }
  else if (action === 'field') {
    const objectKey = f.get('object_key'), fs = objectKey ? p!.objects.find(o => o.key === objectKey)?.fields : p!.fields;
    if (!fs) throw new W.Invalid('Related object is unavailable.');
    const old = fs.find(x => x.key === f.get('original_key'));
    const field: PracticeField = { key, label: f.get('label') ?? '', type: f.get('type') as PracticeField['type'], sensitivity: f.get('sensitivity') as PracticeField['sensitivity'], readRoles: f.getAll('read_roles') as any, writeRoles: f.getAll('write_roles') as any };
    for (const b of ['required', 'portal', 'searchable'] as const) field[b] = f.get(b) === 'yes';
    for (const [input, prop] of [['min', 'min'], ['max', 'max'], ['max_length', 'maxLength']] as const) if (f.get(input)) field[prop] = number(f.get(input), prop);
    if (field.type === 'enum') field.options = (f.get('options') ?? '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    if (f.get('default') !== '') field.default = scalar(field, f.get('default') ?? '');
    // Preserve only real conditions. An absent condition is not a JSON property.
    if (old?.visibleWhen) field.visibleWhen = old.visibleWhen;
    if (old?.requiredWhen) field.requiredWhen = old.requiredWhen;
    if (f.get('clear_conditions') === 'yes') { delete field.visibleWhen; delete field.requiredWhen; }
    const condition = conditionFrom(f, fs); if (condition) field[f.get('condition_target') === 'requiredWhen' ? 'requiredWhen' : 'visibleWhen'] = condition;
    replaceByKey(fs, field, f.get('original_key') ?? '');
  } else if (action === 'object') { const existing = p!.objects.find(x => x.key === (f.get('original_key') || key)); replaceByKey(p!.objects, { key, label: f.get('label') ?? '', fields: existing?.fields ?? [], readRoles: f.getAll('read_roles'), writeRoles: f.getAll('write_roles') }, f.get('original_key') ?? ''); }
  else if (action === 'relationship') { const r: any = { key, label: f.get('label') ?? '', from: f.get('from') ?? '', to: f.get('to') ?? '' }; if (f.get('max_from')) r.maxFrom = number(f.get('max_from'), 'Maximum from'); if (f.get('max_to')) r.maxTo = number(f.get('max_to'), 'Maximum to'); replaceByKey(p!.relationships, r, f.get('original_key') ?? ''); }
  else if (action === 'layout') { const old = p!.layouts.find(l => l.key === (f.get('original_key') || key)); const l: any = { key, label: f.get('label') ?? '', kind: f.get('kind'), fields: list(f.get('fields')), objects: list(f.get('objects')), roles: f.getAll('layout_roles') }; if (old?.when && f.get('clear_conditions') !== 'yes') l.when = old.when; const condition = conditionFrom(f, p!.fields); if (condition) l.when = condition; replaceByKey(p!.layouts, l, f.get('original_key') ?? ''); }
  else if (action === 'phase') replaceByKey(p!.phases, { key, label: f.get('label') ?? '', stage: f.get('stage'), taskKeys: list(f.get('task_keys')) }, f.get('original_key') ?? '');
  else if (action === 'agent') { p!.agents ??= []; replaceByKey(p!.agents, { key, enabled: f.get('enabled') === 'yes', triggers: f.getAll('trigger'), tools: f.getAll('tool'), requireEvidence: f.get('require_evidence') === 'yes', requiredEvidence: (f.get('required_evidence') ?? '').split(/\r?\n/).map(x => x.trim()).filter(Boolean), humanApproval: true }); if (f.get('enabled') === 'yes') d.ai_agents = [...new Set([...(d.ai_agents ?? []), key])]; else d.ai_agents = (d.ai_agents ?? []).filter(x => x !== key); }
  else if (action === 'move' || action === 'remove') {
    const collection = f.get('collection');
    let xs: any[] | undefined;
    if (collection === 'object_fields') xs = p!.objects.find(o => o.key === f.get('object_key'))?.fields;
    else if (['fields', 'objects', 'relationships', 'layouts', 'phases'].includes(collection ?? '')) xs = (p as any)[collection!];
    if (!xs) throw new W.Invalid('Unknown configuration collection.');
    const i = xs.findIndex(x => x.key === key); if (i < 0) throw new W.Invalid('Configuration item no longer exists.');
    if (action === 'remove') xs.splice(i, 1); else { const next = i + (f.get('direction') === 'up' ? -1 : 1); if (next >= 0 && next < xs.length) [xs[next], xs[i]] = [xs[i], xs[next]]; }
  } else if (action === 'workflow') {
    d.timezone = f.get('timezone') ?? ''; d.billing = f.get('billing_type') === 'hourly' ? { type: 'hourly' } : { type: 'flat', flat_cents: number(f.get('flat_cents'), 'Flat fee') };
    d.approvals = f.get('invoice_owner_over_cents') ? { invoice_owner_over_cents: number(f.get('invoice_owner_over_cents'), 'Invoice threshold') } : {};
    d.ai_agents = f.getAll('ai_agents').flatMap(x => list(x)); d.jurisdiction_policy = { legal_review: f.get('legal_review') as any, note: f.get('legal_note') ?? '' };
  } else if (action === 'work-item' || action === 'remove-work-item') {
    const stage = f.get('stage') ?? '', kind = f.get('kind'); if (!['tasks', 'documents'].includes(kind ?? '')) throw new W.Invalid('Unknown workflow item kind.');
    let s = d.stages.find(x => x.stage === stage); if (!s) { s = { stage }; d.stages.push(s); }
    const xs: any[] = (s as any)[kind!] ?? ((s as any)[kind!] = []);
    if (action === 'remove-work-item') { const i = xs.findIndex(x => x.key === key); if (i < 0) throw new W.Invalid('Workflow item is unavailable.'); xs.splice(i, 1); }
    else { const item: any = { key, title: f.get('title'), role: f.get('role'), required: f.get('required') === 'yes' }; if (f.get('due_days')) item.due_days = number(f.get('due_days'), 'Due days'); if (kind === 'tasks') item.depends_on = list(f.get('depends_on')); replaceByKey(xs, item); }
  } else if (action === 'import') { const text = f.get('definition') ?? ''; if (text.length > 200000) throw new W.Invalid('Definition is too large.'); try { return JSON.parse(text); } catch { throw new W.Invalid('Definition is not valid JSON.'); } }
  else throw new W.Invalid('Unknown practice action.');
  return d;
}

export async function post(c: PracticeRouteContext, auth: PracticeRouteAuth, f: URLSearchParams, back: PracticeBack, view?: PracticeView): Promise<boolean> {
  const path = c.url.pathname, a = auth.actor;
  if (path === '/app/intake' || path === '/app/intake/choose-practice') {
    try {
      intake(a); if (auth.platform) throw new R.Forbidden('Use a firm staff session.');
      if (path.endsWith('choose-practice')) {
        if (!view) throw new W.Invalid('Practice selection is unavailable.');
        const data = await R.inSession(c.db, auth.session, async q => {
          const catalog = await PD.catalog(q, a), selected = catalog.find(x => x.id === f.get('workflow_template_id'));
          if (!selected) throw new W.Invalid('Choose an enabled published practice configuration.');
          const cache = cacheFrom(f), previous = f.get('previous_template_id'); if (previous && uuid.test(previous)) cache[previous] = { ...cache[previous], ...rawValues(f) };
          const publicSubmission = f.get('public_submission') || undefined;
          const core = publicSubmission ? await publicCore(q, a, publicSubmission) : coreFrom(f);
          return { catalog, selected, cache, values: cache[selected.id] ?? {}, publicSubmission, core };
        });
        view('New inquiry', V.intakePracticeForm(data.catalog, data.selected, auth.csrf, a, { core: data.core, cache: data.cache, values: data.values, publicSubmission: data.publicSubmission }), 'intake');
      } else {
        const r = await W.inCommand(c.db, auth.session, async q => {
          const selected = await selection(q, a, f);
          const values = parsePracticeFields(f, selected.definition.practice?.fields ?? []);
          const publicSubmission = f.get('public_submission');
          if (publicSubmission) { if (!uuid.test(publicSubmission)) throw new W.Invalid('Choose a public submission from the intake queue.'); return { matterId: await PI.accept(q, c.blobs, a, publicSubmission, { workflowTemplateId: selected.id, expectedTemplateHash: selected.hash, practiceValues: values }), duplicate: false }; }
          return W.createInquiry(q, c.blobs, a, { requestKey: f.get('request_key') ?? '', clientName: f.get('client') ?? '', clientEmail: f.get('email'), parties: list(f.get('parties')), adverse: list(f.get('adverse')), title: f.get('title') ?? '', notes: f.get('notes') ?? '', workflowTemplateId: selected.id, expectedTemplateHash: selected.hash, practiceValues: values });
        }); back('/app/matters/' + r.matterId, undefined, r.duplicate ? 'Inquiry already recorded.' : 'Inquiry recorded.');
      }
    } catch (e) {
      if ((e as any).status === 403 && view) { failView(view, e); return true; }
      if (!view || !(e as any).status) { back('/app/intake/new', e); return true; }
      try { const data = await R.inSession(c.db, auth.session, async q => ({ catalog: await PD.catalog(q, a), core: f.get('public_submission') ? await publicCore(q, a, f.get('public_submission')!) : coreFrom(f) })); const selected = data.catalog.find(x => x.id === f.get('workflow_template_id')); let cache = {}; try { cache = cacheFrom(f); } catch {} view('New inquiry', V.intakePracticeForm(data.catalog, selected, auth.csrf, a, { core: data.core, publicSubmission: f.get('public_submission') || undefined, values: rawValues(f), cache, error: (e as Error).message }), 'intake', (e as any).status); }
      catch { failView(view, e); }
    }
    return true;
  }
  if (path.startsWith(ROOT + '/')) {
    const action = path.slice(ROOT.length + 1), id = f.get('template_id') ?? '', expected = f.get('expected_hash') ?? '';
    let target = id ? ROOT + '?template=' + encodeURIComponent(id) : ROOT;
    try {
      admin(a); if (auth.platform) throw new R.Forbidden('Use a firm staff session.');
      const result = await W.inCommand(c.db, auth.session, q => W.once(q, f.get('_idem') ? `practice:${action}:${f.get('_idem')}` : null, 'practice.' + action, a.id, async () => {
        if (action === 'install-starters') return PS.installStarterDrafts(q, a);
        if (action === 'enable') return PD.setEnabled(q, a, f.get('practice_key') ?? '', f.get('enabled') === 'yes');
        const row = (await WT.overview(q)).find(x => x.id === id); if (!row) throw new R.Forbidden('Configuration not available.');
        if (action === 'version') return WT.newVersionFrom(q, a, id);
        if (expected !== row.definition_hash) throw new W.Stale('Configuration changed. Reload and compare before continuing.');
        if (action === 'validate') { WT.validateDefinition(row.definition); return null; }
        if (action === 'review') return WT.review(q, a, id, expected);
        if (action === 'publish') return WT.publish(q, a, id, expected);
        if (action === 'retire') return WT.retire(q, a, id);
        return WT.updateDraft(q, a, id, editDefinition(row.definition, f, action), action === 'identity' ? f.get('practice_name') ?? '' : undefined, expected);
      }));
      if (action === 'version' && result && typeof result === 'object' && 'id' in result) target = ROOT + '?template=' + result.id;
      back(target, undefined, action === 'validate' ? 'Configuration is valid.' : action === 'review' ? 'Independent review recorded for this exact version.' : action === 'install-starters' ? 'Starter drafts installed. Review, enable and publish before use.' : 'Configuration saved.');
    } catch (e) { back(target, e); }
    return true;
  }
  const m = path.match(/^\/app\/matters\/([0-9a-f-]{36})\/practice\/(values|records\/(?:create|update|delete)|relationships\/(?:link|unlink))$/);
  if (!m || !uuid.test(m[1])) return false;
  try {
    if (auth.platform) throw new R.Forbidden('Use a firm staff session.');
    await W.inCommand(c.db, auth.session, q => W.once(q, f.get('_idem') ? `practice:${m[2]}:${f.get('_idem')}` : null, 'practice.' + m[2], a.id, async () => {
      const model = await PD.read(q, a, m[1]);
      if (!model) throw new R.Forbidden('Practice information is unavailable for this matter.');
      if (m[2] === 'values') return PD.updateValues(q, a, m[1], number(f.get('revision'), 'Revision'), parsePracticeFields(f, model.practice.fields));
      if (m[2].startsWith('relationships/')) return (m[2].endsWith('/link') ? PD.linkRecords : PD.unlinkRecords)(q, a, m[1], f.get('key') ?? '', f.get('from') ?? '', f.get('to') ?? '');
      const record = model.records.find(r => r.id === f.get('record_id'));
      const object = model.practice.objects.find(o => o.key === (m[2].endsWith('/create') ? f.get('object_key') : record?.objectKey));
      if (!object) throw new R.Forbidden('Related object is unavailable.');
      if (m[2].endsWith('/create')) return PD.createRecord(q, a, m[1], object.key, parsePracticeFields(f, object.fields, 'record.'));
      if (!record) throw new R.Forbidden('Related record is unavailable.');
      if (m[2].endsWith('/delete')) return PD.deleteRecord(q, a, m[1], record.id, number(f.get('revision'), 'Revision'));
      return PD.updateRecord(q, a, m[1], record.id, number(f.get('revision'), 'Revision'), parsePracticeFields(f, object.fields, 'record.'));
    })); back('/app/matters/' + m[1] + '#practice', undefined, 'Practice information saved.');
  } catch (e) { back('/app/matters/' + m[1] + '#practice', e); }
  return true;
}
export const practiceRoutes = { get, post };
