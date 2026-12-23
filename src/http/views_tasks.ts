// Task overview page (/app/tasks). Built from the shared display system (ui.ts): KPI row, meters with a
// figure beside every bar, status pills with symbol + text. The one new chart is a 14-day column chart of
// completed tasks: one series in the brand indigo (no legend), value on hover and focus, and a table view.
import { html, type Html } from './html.ts';
import { head, kpi, kpiRow, meters, tag, type Tone } from './ui.ts';
import { stageBadge } from './views.ts';
import { BUCKETS, type Bucket, type TaskOverview } from '../workspaces/tasks.ts';

const BUCKET_TONE: Record<Bucket, Tone> = { overdue: 'bad', today: 'warn', week: 'info', later: 'mute', none: 'mute' };
const label = (b: Bucket) => BUCKETS.find(x => x.key === b)!.label;
const qs = (o: Record<string, string | null | undefined>) => {
  const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString(); return s ? `/app/tasks?${s}` : '/app/tasks';
};
const short = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekday = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });

function scopeSwitch(d: TaskOverview) {
  if (!d.canFirm) return '';
  const item = (s: 'firm' | 'mine', text: string) => html`<a class="tk-seg" href="${qs({ scope: s === 'mine' ? 'mine' : null })}" ${d.scope === s ? html`aria-current="page"` : ''}>${text}</a>`;
  return html`<nav class="tk-scope" aria-label="Scope">${item('firm', 'Whole firm')}${item('mine', 'My matters')}</nav>`;
}

/** Completed tasks per day, last 14 days. Columns are anchored to the baseline; every column carries its
 *  value as a tooltip (hover and keyboard focus) and the same numbers are in the table below. */
export function throughput(series: { day: string; n: number }[]): Html {
  const max = Math.max(1, ...series.map(s => s.n)), total = series.reduce((a, s) => a + s.n, 0);
  return html`<figure class="tk-chart" aria-labelledby="tk-thr-t">
    <figcaption id="tk-thr-t" class="sr">Tasks completed per day, last 14 days: ${total} in total</figcaption>
    <div class="tk-cols" role="list">${series.map(s => html`<div class="tk-col" role="listitem" tabindex="0" aria-label="${short(s.day)}: ${s.n} completed">
      <span class="tk-tip" aria-hidden="true"><b>${s.n}</b> completed<small>${weekday(s.day)} ${short(s.day)}</small></span>
      <span class="tk-bar${s.n ? '' : ' z'}" style="height:${s.n ? Math.max(4, Math.round((s.n / max) * 100)) : 0}%" aria-hidden="true"></span></div>`)}</div>
    <div class="tk-axis" aria-hidden="true"><span>${short(series[0].day)}</span><span>${short(series.at(-1)!.day)}</span></div>
  </figure>${total ? '' : html`<p class="hint">No tasks were completed in the last 14 days.</p>`}
  <details class="tk-tv"><summary>Table view</summary><div class="tw"><table class="tbl"><thead><tr><th>Day</th><th class="num">Completed</th></tr></thead>
    <tbody>${series.map(s => html`<tr><td>${weekday(s.day)} ${short(s.day)}</td><td class="num">${s.n}</td></tr>`)}</tbody></table></div></details>`;
}

function filterRow(d: TaskOverview) {
  const scope = d.scope === 'mine' && d.canFirm ? 'mine' : null;
  const chip = (b: Bucket | null, text: string, n: number) =>
    html`<a class="tk-chip" href="${qs({ scope, bucket: b, assignee: d.table.assignee })}" ${d.table.bucket === b ? html`aria-current="true"` : ''}>${text} <span>${n}</span></a>`;
  return html`<div class="tk-filters" role="group" aria-label="Filter tasks by due date">
    ${chip(null, 'All open', d.totals.open)}${d.buckets.map(b => chip(b.key, b.label, b.n))}</div>
  <form class="tk-who" method="get" action="/app/tasks">${scope ? html`<input type="hidden" name="scope" value="mine">` : ''}${d.table.bucket ? html`<input type="hidden" name="bucket" value="${d.table.bucket}">` : ''}
    <label for="tk-a">Assignee</label><select id="tk-a" name="assignee"><option value="">Everyone</option>
    ${d.workload.map(p => html`<option value="${p.id}" ${d.table.assignee === p.id ? html`selected` : ''}>${p.name} (${p.open})</option>`)}</select>
    <button class="btn sm">Apply</button>${d.table.bucket || d.table.assignee ? html` <a href="${qs({ scope })}">Clear filters</a>` : ''}</form>`;
}

function taskTable(d: TaskOverview) {
  const t = d.table;
  if (!t.rows.length) return html`<p class="empty">No open tasks match these filters.</p>`;
  return html`<div class="tw"><table class="tbl rt tk-t"><thead><tr><th>Task</th><th>Matter</th><th>Assignee</th><th>Due</th><th class="num">Age</th></tr></thead>
    <tbody>${t.rows.map(r => html`<tr><td data-label="Task">${r.title}${r.is_next ? html` <span class="pill next">Next action</span>` : ''}${r.required ? html` <span class="pill">Required</span>` : ''}</td>
      <td data-label="Matter"><a href="/app/matters/${r.matter_id}">${r.number}</a> ${stageBadge(r.stage)}<small>${r.matter_title}${r.responsible ? ' · ' + r.responsible : ''}</small></td>
      <td data-label="Assignee">${r.assignee ?? html`<span class="muted">Unassigned</span>`}</td>
      <td data-label="Due">${r.due_on ? html`${r.due_on}<small>${tag(label(r.bucket), BUCKET_TONE[r.bucket])}</small>` : html`<span class="muted">No date</span>`}</td>
      <td class="num" data-label="Age">${r.age_days}d</td></tr>`)}</tbody></table></div>
    ${t.total > t.rows.length ? html`<p class="hint">Showing the first ${t.rows.length} of ${t.total}. Narrow the filters to see the rest.</p>` : ''}`;
}

export function taskOverviewView(d: TaskOverview): Html {
  const T = d.totals, firm = d.scope === 'firm';
  const maxPerson = Math.max(1, ...d.workload.map(p => p.open));
  const top = d.byMatter.slice(0, 8), maxMatter = Math.max(1, ...top.map(m => m.open));
  return html`<header class="ph tk-ph"><div><h1>Task overview</h1><p>${firm ? 'Every open task on the matters you can see, across the firm.' : 'Open tasks on the matters you are assigned to, and tasks assigned to you.'} As of ${d.today}.</p></div>${scopeSwitch(d)}</header>
  ${kpiRow([
    kpi('Open tasks', T.open, firm ? `${T.mineOpen} assigned to you` : `${T.mineOpen} assigned to you`),
    kpi('Overdue', T.overdue, T.overdue ? 'past their due date' : 'none', T.overdue ? 'bad' : 'ok'),
    kpi('Due today', T.today, T.today ? 'need attention today' : 'none', T.today ? 'warn' : undefined),
    kpi('Due in 7 days', T.week, 'after today'),
    kpi('Unassigned', T.unassigned, T.unassigned ? 'no one owns them' : 'every task has an owner', T.unassigned ? 'warn' : 'ok'),
    kpi('Completed, last 7 days', T.doneWeek, T.onTimePct === null ? 'no dated tasks done in 30 days' : `${T.onTimePct}% on time over 30 days (${T.onTimeOf} dated)`, T.onTimePct !== null && T.onTimePct < 80 ? 'warn' : undefined),
  ])}
  ${firm && d.restrictedHidden ? html`<p class="hint">${d.restrictedHidden} restricted matter${d.restrictedHidden === 1 ? ' is' : 's are'} counted, not shown. Their tasks are not included.</p>` : ''}
  <div class="pa-grid">
    <section class="card">${head('By due date', html`<span class="hint">${T.open} open</span>`)}
      ${meters(d.buckets.map(b => ({ label: b.label, n: b.n })), T.open, 'Open tasks by due date', 'No open tasks.')}</section>
    <section class="card">${head('Completed, last 14 days', html`<span class="hint">${d.series.reduce((a, s) => a + s.n, 0)} done</span>`)}${throughput(d.series)}</section>
  </div>
  <div class="pa-grid">
    <section class="card">${head(firm ? 'Workload by person' : 'Who holds the work', html`<span class="hint">Open · overdue · due in 7 days</span>`)}
      <div class="m-notes">${meters(d.workload.map(p => ({ label: p.name, n: p.open, figure: String(p.open), note: `${p.overdue} overdue · ${p.week} due in 7 days${p.next ? ` · ${p.next} next action${p.next === 1 ? '' : 's'}` : ''}` })), maxPerson, 'Open tasks per person', 'No open tasks.')}</div></section>
    <section class="card">${head('Age of open tasks', html`<span class="hint">since created</span>`)}
      ${meters(d.aging.map(a => ({ label: a.label, n: a.n })), T.open, 'Open tasks by age', 'No open tasks.')}
      ${T.required ? html`<p class="hint">${T.required} open task${T.required === 1 ? ' is' : 's are'} required by a workflow template and must be done before the matter can close.</p>` : ''}</section>
  </div>
  <div class="pa-grid">
    <section class="card">${head('Matters with the most open work', html`<span class="hint">${d.byMatter.length} matters</span>`)}
      <div class="m-notes">${meters(top.map(m => ({ label: `${m.number} · ${m.title}`, n: m.open, figure: String(m.open), note: `${m.overdue} overdue${m.required ? ` · ${m.required} required` : ''}${m.responsible ? ` · ${m.responsible}` : ''}` })), maxMatter, 'Open tasks per matter', 'No open tasks.')}</div>
      ${d.byMatter.length > top.length ? html`<p class="hint">Top ${top.length} of ${d.byMatter.length}, by overdue then open tasks.</p>` : ''}</section>
    <section class="card">${head('Open matters without a next action', d.noNext.length ? tag(String(d.noNext.length), 'bad') : tag('None', 'ok'))}
      ${d.noNext.length ? html`<ul class="list">${d.noNext.map(m => html`<li><a href="/app/matters/${m.id}">${m.number}</a> ${m.title} ${stageBadge(m.stage)}<small>Every open matter needs one named next step.</small></li>`)}</ul>`
        : html`<p class="empty">Every open matter has a next action.</p>`}</section>
  </div>
  <section class="card" id="tasks">${head('Open tasks', html`<span class="hint">${d.table.total}${d.table.bucket || d.table.assignee ? ' matching' : ''}</span>`)}
    ${filterRow(d)}${taskTable(d)}</section>`;
}
