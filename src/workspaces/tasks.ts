// Task overview: one read model for the owner's firm-wide picture and a lawyer's own matters.
// Runs inside the caller's RLS session, so restricted matters stay hidden (owners see them only as a
// count). Scope is decided here, on the server: "firm" needs the owner or manager role; "mine" is the
// matters the person is currently assigned to plus any task assigned to them.
import type { Q } from '../db/client.ts';
import { Forbidden, type Actor } from './read.ts';
import { OPEN_STAGES } from '../domain/policy.ts';

export type Scope = 'firm' | 'mine';
export type Bucket = 'overdue' | 'today' | 'week' | 'later' | 'none';
export const BUCKETS: { key: Bucket; label: string }[] = [
  { key: 'overdue', label: 'Overdue' }, { key: 'today', label: 'Due today' }, { key: 'week', label: 'Due in the next 7 days' },
  { key: 'later', label: 'Due later' }, { key: 'none', label: 'No due date' },
];
export const AGES = [{ key: 'a7', label: '0–7 days', max: 7 }, { key: 'a30', label: '8–30 days', max: 30 }, { key: 'a90', label: '31–90 days', max: 90 }, { key: 'aold', label: 'Over 90 days', max: Infinity }] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type OpenTask = {
  id: string; title: string; due_on: string | null; bucket: Bucket; age_days: number; is_next: boolean; required: boolean;
  assignee_id: string | null; assignee: string | null; matter_id: string; number: string; matter_title: string; stage: string; responsible: string | null;
};
export type Filters = { scope?: string; bucket?: string; assignee?: string };

export const canSeeFirm = (a: Actor) => a.roles.includes('owner') || a.roles.includes('manager');
export const canUse = (a: Actor) => canSeeFirm(a) || a.roles.includes('lawyer');

export async function taskOverview(q: Q, a: Actor, f: Filters = {}) {
  if (!canUse(a)) throw new Forbidden('The task overview is for owners, practice managers and lawyers.');
  const scope: Scope = f.scope === 'mine' || !canSeeFirm(a) ? 'mine' : 'firm';
  // Matters in scope. "mine": current assignments of any kind. Tasks assigned to me elsewhere are added below.
  const mine = scope === 'mine'
    ? (await q.query<{ matter_id: string }>(`select distinct matter_id from matter_assignments where person_id = $1 and ended_at is null`, [a.id])).map(r => r.matter_id)
    : null;
  // Scope is bound, never spliced: $1 = whole firm, else my matters ($2) or tasks assigned to me ($3).
  const params = [scope === 'firm', mine ?? [], a.id];
  const rows = await q.query<OpenTask>(`
    select t.id, t.title, t.due_on::text, t.is_next, t.required, t.assignee_id, p.display_name assignee,
           m.id matter_id, m.number, m.title matter_title, m.stage,
           (current_date - t.created_at::date)::int age_days,
           case when t.due_on is null then 'none' when t.due_on < current_date then 'overdue' when t.due_on = current_date then 'today'
                when t.due_on <= current_date + 7 then 'week' else 'later' end bucket,
           (select rp.display_name from matter_assignments ra join persons rp on rp.id = ra.person_id
             where ra.matter_id = m.id and ra.kind = 'responsible' and ra.ended_at is null limit 1) responsible
      from tasks t join matters m on m.id = t.matter_id left join persons p on p.id = t.assignee_id
     where t.status = 'open' and m.stage = any($4::text[]) and ($1::boolean or t.matter_id = any($2::uuid[]) or t.assignee_id = $3)
     order by (t.due_on is null), t.due_on, m.number, t.title`, [...params, OPEN_STAGES]);
  const done = await q.query<{ day: string; n: number; on_time: number; with_due: number }>(`
    select t.completed_at::date::text as day, count(*)::int n,
           count(*) filter (where t.due_on is not null and t.completed_at::date <= t.due_on)::int on_time,
           count(*) filter (where t.due_on is not null)::int with_due
      from tasks t join matters m on m.id = t.matter_id
     where t.status = 'done' and t.completed_at >= current_date - 29 and t.completed_at < current_date + 1
       and ($1::boolean or t.matter_id = any($2::uuid[]) or t.assignee_id = $3)
     group by 1 order by 1`, params);
  const [{ today }] = await q.query<{ today: string }>(`select current_date::text today`);
  // Open matters in scope with no open next action (BR1: every open matter has an owner and a next step).
  const noNext = await q.query<{ id: string; number: string; title: string; stage: string }>(`
    select m.id, m.number, m.title, m.stage from matters m
     where m.stage = any($1::text[]) and ($2::boolean or m.id = any($3::uuid[]))
       and not exists (select 1 from tasks t where t.matter_id = m.id and t.is_next and t.status = 'open')
     order by m.number`, [OPEN_STAGES, scope === 'firm', mine ?? []]);
  const restrictedHidden = scope === 'firm' ? Number((await q.query<{ n: number }>('select restricted_hidden_count() n'))[0].n) : 0;

  // ----- aggregates (over every open task in scope; filters only narrow the table) -----
  const count = (k: Bucket) => rows.filter(t => t.bucket === k).length;
  const buckets = BUCKETS.map(b => ({ ...b, n: count(b.key) }));
  const people = new Map<string, { id: string; name: string; open: number; overdue: number; week: number; next: number }>();
  for (const t of rows) {
    const key = t.assignee_id ?? 'none';
    const p = people.get(key) ?? { id: key, name: t.assignee ?? 'Unassigned', open: 0, overdue: 0, week: 0, next: 0 };
    p.open++; if (t.bucket === 'overdue') p.overdue++; if (t.bucket === 'today' || t.bucket === 'week') p.week++; if (t.is_next) p.next++;
    people.set(key, p);
  }
  const workload = [...people.values()].sort((x, y) => y.overdue - x.overdue || y.open - x.open || x.name.localeCompare(y.name));
  const matters = new Map<string, { id: string; number: string; title: string; stage: string; responsible: string | null; open: number; overdue: number; required: number }>();
  for (const t of rows) {
    const m = matters.get(t.matter_id) ?? { id: t.matter_id, number: t.number, title: t.matter_title, stage: t.stage, responsible: t.responsible, open: 0, overdue: 0, required: 0 };
    m.open++; if (t.bucket === 'overdue') m.overdue++; if (t.required) m.required++;
    matters.set(t.matter_id, m);
  }
  const byMatter = [...matters.values()].sort((x, y) => y.overdue - x.overdue || y.open - x.open || x.number.localeCompare(y.number));
  const aging = AGES.map((g, i) => ({ key: g.key, label: g.label, n: rows.filter(t => t.age_days <= g.max && (i === 0 || t.age_days > AGES[i - 1].max)).length }));
  // Completed per day for the last 14 days (zero-filled), and the 30-day on-time rate for tasks that had a due date.
  const series: { day: string; n: number }[] = [];
  const base = new Date(today + 'T00:00:00Z');
  for (let i = 13; i >= 0; i--) {
    const d = new Date(base); d.setUTCDate(d.getUTCDate() - i);
    const day = d.toISOString().slice(0, 10);
    series.push({ day, n: done.find(x => x.day === day)?.n ?? 0 });
  }
  const withDue = done.reduce((s, x) => s + x.with_due, 0), onTime = done.reduce((s, x) => s + x.on_time, 0);
  const week = series.slice(-7).reduce((s, x) => s + x.n, 0);

  // ----- table filters (validated against the closed sets) -----
  const bucket = BUCKETS.some(b => b.key === f.bucket) ? f.bucket as Bucket : null;
  const assignee = f.assignee === 'none' || (f.assignee && UUID.test(f.assignee) && people.has(f.assignee)) ? f.assignee : null;
  const list = rows.filter(t => (!bucket || t.bucket === bucket) && (!assignee || (t.assignee_id ?? 'none') === assignee)).slice(0, 200);

  return {
    scope, canFirm: canSeeFirm(a), today, restrictedHidden,
    totals: { open: rows.length, overdue: count('overdue'), today: count('today'), week: count('week'), unassigned: rows.filter(t => !t.assignee_id).length,
      required: rows.filter(t => t.required).length, mineOpen: rows.filter(t => t.assignee_id === a.id).length, doneWeek: week,
      onTimePct: withDue ? Math.round((onTime / withDue) * 100) : null, onTimeOf: withDue },
    buckets, workload, byMatter, aging, series, noNext,
    table: { rows: list, total: rows.filter(t => (!bucket || t.bucket === bucket) && (!assignee || (t.assignee_id ?? 'none') === assignee)).length, bucket, assignee },
  };
}
export type TaskOverview = Awaited<ReturnType<typeof taskOverview>>;
