// B12 (G20): report builder. Definitions pick from fixed datasets, columns and filters (no SQL from
// users); each run executes in the caller's RLS transaction, so restricted and other-office matters,
// other firms and billing limits apply exactly as on every other page.
import type { Q } from '../db/client.ts';
import { Forbidden, type Actor } from '../workspaces/read.ts';
import { Invalid, Conflict, audit } from '../admin/firm.ts';
import * as Practice from '../practice/data.ts';

type Filter = { sql: string; values?: readonly string[]; date?: true; text?: true };
type Dataset = { label: string; roles: readonly string[]; from: string; order: string; cols: Record<string, { label: string; sql: string; money?: true }>; filters: Record<string, Filter> };
const d = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;
export const DATASETS: Record<string, Dataset> = {
  matters: { label: 'Matters', roles: ['owner', 'manager', 'lawyer', 'paralegal', 'intake', 'finance'], from: 'matters m join clients c on c.id = m.client_id', order: 'm.number',
    cols: { number: { label: 'Matter', sql: 'm.number' }, title: { label: 'Title', sql: 'm.title' }, client: { label: 'Client', sql: 'c.name' }, stage: { label: 'Stage', sql: 'm.stage' },
      billing_state: { label: 'Billing', sql: 'm.billing_state' }, opened_on: { label: 'Opened', sql: d('m.opened_at') }, closed_on: { label: 'Closed', sql: d('m.closed_at') } },
    filters: { stage: { sql: 'm.stage = $', values: ['inquiry', 'triage', 'conflict_review', 'engagement', 'opening', 'active', 'closing', 'closed', 'reopened', 'retention', 'declined'] },
      opened_from: { sql: 'm.opened_at >= $::date', date: true }, opened_to: { sql: `m.opened_at < $::date + 1`, date: true } } },
  tasks: { label: 'Tasks', roles: ['owner', 'manager', 'lawyer', 'paralegal'], from: 'tasks t join matters m on m.id = t.matter_id left join persons p on p.id = t.assignee_id', order: 'm.number, t.due_on nulls last',
    cols: { matter: { label: 'Matter', sql: 'm.number' }, title: { label: 'Task', sql: 't.title' }, status: { label: 'Status', sql: 't.status' }, due_on: { label: 'Due', sql: d('t.due_on') }, assignee: { label: 'Assignee', sql: 'p.display_name' } },
    filters: { status: { sql: 't.status = $', values: ['open', 'done', 'cancelled'] }, due_from: { sql: 't.due_on >= $::date', date: true }, due_to: { sql: 't.due_on <= $::date', date: true } } },
  invoices: { label: 'Invoices', roles: ['owner', 'finance', 'lawyer'], from: 'invoices i join matters m on m.id = i.matter_id', order: 'i.number',
    cols: { number: { label: 'Invoice', sql: 'i.number' }, matter: { label: 'Matter', sql: 'm.number' }, status: { label: 'Status', sql: 'i.status' }, amount: { label: 'Amount (USD)', sql: 'i.amount_cents', money: true }, created_on: { label: 'Created', sql: d('i.created_at') } },
    filters: { status: { sql: 'i.status = $', values: ['draft', 'sent', 'paid', 'paid_simulated', 'void', 'refunded', 'disputed'] }, created_from: { sql: 'i.created_at >= $::date', date: true }, created_to: { sql: 'i.created_at < $::date + 1', date: true } } },
  time_entries: { label: 'Time entries', roles: ['owner', 'finance', 'lawyer', 'manager'], from: 'time_entries e join matters m on m.id = e.matter_id join persons p on p.id = e.person_id', order: 'e.work_date, m.number',
    cols: { matter: { label: 'Matter', sql: 'm.number' }, person: { label: 'Person', sql: 'p.display_name' }, work_date: { label: 'Date', sql: d('e.work_date') }, minutes: { label: 'Minutes', sql: 'e.minutes' }, amount: { label: 'Amount (USD)', sql: 'e.amount_cents', money: true }, status: { label: 'Status', sql: 'e.status' } },
    filters: { status: { sql: 'e.status = $', values: ['unbilled', 'billed', 'written_off', 'included_flat_fee'] }, from: { sql: 'e.work_date >= $::date', date: true }, to: { sql: 'e.work_date <= $::date', date: true } } },
};
for (const ds of Object.values(DATASETS)) {
  ds.from += ' left join workflow_templates practice_config on practice_config.id=m.workflow_template_id';
  ds.cols.practice = { label: 'Practice', sql: "coalesce(practice_config.definition->'practice'->>'name', practice_config.name, '')" };
  ds.cols.practice_version = { label: 'Configuration version', sql: 'practice_config.version' };
  ds.filters.practice = { sql: 'practice_config.practice_area = $', text: true };
}
DATASETS.practice_dimensions = {
  label: 'Practice reporting dimensions', roles: ['owner', 'manager', 'lawyer', 'paralegal', 'intake'], from: '', order: '',
  cols: { matter: { label: 'Matter', sql: '' }, practice: { label: 'Practice', sql: '' }, version: { label: 'Configuration version', sql: '' },
    dimension: { label: 'Dimension', sql: '' }, value: { label: 'Value', sql: '' } },
  filters: { practice: { sql: '', text: true }, dimension: { sql: '', text: true }, value: { sql: '', text: true } },
};
export type ReportDef = { dataset: string; columns: string[]; filters: Record<string, string> };
const MAX_ROWS = 5000;

export function check(def: ReportDef, a: Actor) {
  const ds = Object.hasOwn(DATASETS, def.dataset) ? DATASETS[def.dataset] : undefined;
  if (!ds) throw new Invalid('Unknown dataset.');
  if (!a.roles.some(r => ds.roles.includes(r))) throw new Forbidden(`Your roles do not include the ${ds.label.toLowerCase()} report.`);
  const cols = [...new Set(def.columns)];
  if (!cols.length || cols.length > 12 || cols.some(c => !Object.hasOwn(ds.cols, c))) throw new Invalid(`Columns must be from: ${Object.keys(ds.cols).join(', ')}.`);
  const filters: Record<string, string> = {};
  for (const [k, v] of Object.entries(def.filters ?? {})) {
    if (v === '' || v == null) continue;
    const f = Object.hasOwn(ds.filters, k) ? ds.filters[k] : undefined;
    if (!f) throw new Invalid(`Unknown filter ${k}.`);
    if (typeof v !== 'string' || v.length > 160) throw new Invalid(`Filter ${k} must be text up to 160 characters.`);
    if (f.values && !f.values.includes(v)) throw new Invalid(`Filter ${k} must be one of: ${f.values.join(', ')}.`);
    if (f.date && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Invalid(`Filter ${k} is a date like 2026-12-31.`);
    filters[k] = v;
  }
  return { ds, def: { dataset: def.dataset, columns: cols, filters } };
}
export async function run(q: Q, a: Actor, raw: ReportDef) {
  const { ds, def } = check(raw, a);
  if (def.dataset === 'practice_dimensions') {
    const available = await Practice.dimensions(q, a);
    const [{ n: candidateCount }] = await q.query(`select count(*)::int n from matters m join workflow_templates t on t.id=m.workflow_template_id
      where t.definition->'practice'->'commercial'->'reportingDimensions' is not null`);
    const rows = available.filter(row => Object.entries(def.filters).every(([key, value]) => String(row[key as keyof typeof row]) === value));
    return { header: def.columns.map(c => ds.cols[c].label), money: def.columns.map(() => false),
      rows: rows.map(row => def.columns.map(c => row[c as keyof typeof row] ?? '')), truncated: available.length >= MAX_ROWS || candidateCount > MAX_ROWS, def };
  }
  const params: string[] = [];
  const where = Object.entries(def.filters).map(([k, v]) => { params.push(v); return ds.filters[k].sql.replaceAll('$', '$' + params.length); });
  const rows = await q.query(`select ${def.columns.map((c, i) => `${ds.cols[c].sql} as c${i}`).join(', ')} from ${ds.from}${where.length ? ' where ' + where.join(' and ') : ''} order by ${ds.order} limit ${MAX_ROWS + 1}`, params);
  const truncated = rows.length > MAX_ROWS;
  return { header: def.columns.map(c => ds.cols[c].label), money: def.columns.map(c => !!ds.cols[c].money), rows: rows.slice(0, MAX_ROWS).map(r => def.columns.map((_, i) => r['c' + i] ?? '')), truncated, def };
}
const cell = (v: unknown) => { const s = String(v ?? ''); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };  // no spreadsheet formulas
export async function csv(q: Q, a: Actor, def: ReportDef) {
  const r = await run(q, a, def);
  await audit(q, a, 'report.exported', 'report', def.dataset, { columns: r.def.columns, filters: r.def.filters, rows: r.rows.length });
  const esc = (v: unknown) => { const s = cell(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [r.header, ...r.rows.map(row => row.map((v, i) => r.money[i] ? (Number(v) / 100).toFixed(2) : v))].map(l => l.map(esc).join(',')).join('\n') + '\n';
}
export const saved = (q: Q) => q.query(`select r.id, r.name, r.dataset, r.columns, r.filters, p.display_name created_by from saved_reports r left join persons p on p.id = r.created_by order by r.name`);
export async function save(q: Q, a: Actor, name: string, raw: ReportDef) {
  if (!a.roles.some(r => ['owner', 'manager', 'finance'].includes(r))) throw new Forbidden('Owners, managers and finance save reports.');
  const { def } = check(raw, a);
  const n = name.trim();
  if (n.length < 3 || n.length > 80) throw new Invalid('Report name: 3–80 characters.');
  try { const [r] = await q.query(`insert into saved_reports(firm_id, name, dataset, columns, filters, created_by) values (app_firm(), $1, $2, $3, $4, $5) returning id`, [n, def.dataset, def.columns, JSON.stringify(def.filters), a.id]); await audit(q, a, 'report.saved', 'report', r.id, def); return r.id as string; }
  catch (e) { if (/saved_reports_firm_id_name_key/.test((e as Error).message)) throw new Conflict('A report with that name exists.'); throw e; }
}
