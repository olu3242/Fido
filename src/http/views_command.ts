import { reviewContext, type Coordinator } from '../agents/coordinator.ts';
import type { CommandWork, WorkItem } from '../workspaces/command.ts';
import type { CommandActivity, CommandEvent } from '../workspaces/command_activity.ts';
import type { TaskOverview } from '../workspaces/tasks.ts';
import { commandControls, type CommandOptions } from './command_actions.ts';
import { html, type Html } from './html.ts';
import { KIND } from './views_agents.ts';
import { throughput } from './views_tasks.ts';

type Page = {
  work: CommandWork; options: Map<string, CommandOptions>; analytics: TaskOverview | null;
  feed: CommandActivity; ai: Coordinator; csrf: string; params: URLSearchParams;
};
const stamp = (at: string) => html`<time datetime="${at}">${at.slice(0, 10)} · ${at.slice(11, 16)} UTC</time>`;
const date = (day: string) => html`<time datetime="${day}">${new Date(day + 'T00:00:00Z').toLocaleDateString('en-US',
  { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })}</time>`;
const anchor = (i: WorkItem) => `work-${i.kind}-${i.id}`;
const showMore = <T,>(rows: T[], first: number, label: string, render: (row: T) => Html) => html`
  ${rows.slice(0, first).map(render)}
  ${rows.length > first ? html`<details class="cc-more"><summary>Show ${rows.length - first} more ${label}</summary>
    ${rows.slice(first).map(render)}</details>` : ''}`;

function card(i: WorkItem, page: Page) {
  const opt = page.options.get(i.id);
  const unverified = i.kind === 'candidate' || i.stale;
  const responsible = i.assignee || (i.kind === 'task' ? 'Unassigned' : i.responsible || 'No owner recorded');
  return html`<article class="card cc-item" id="${anchor(i)}" data-band="${i.band}" tabindex="-1">
    <div class="cc-line"><span class="cc-band">${i.band}</span><span>${i.category}</span>
      <strong class="cc-due">${i.dueOn ? html`${unverified ? 'Proposed' : 'Due'} ${date(i.dueOn)}` : 'No due date'}</strong></div>
    <h3>${i.title}</h3>
    <div class="cc-line cc-ref">${i.matterId ? html`<a href="/app/matters/${i.matterId}">${i.number}</a>` : 'Task access only'}
      <span>${i.practice}${i.phase ? ' · ' + i.phase : ''}</span><strong>${responsible}</strong></div>
    <p class="cc-why"><b>Why ${i.band.toLowerCase()}?</b> ${i.reasons.join(' · ')}</p>
    ${i.calendarChange ? html`<p class="hint">${i.calendarChange}</p>` : ''}
    ${i.blockers.length ? html`<p class="cc-block"><b>${i.dependencyCount ? 'Prerequisites and blockers' : 'Matter blockers'}</b> · ${i.blockers.join(' · ')}</p>` : ''}
    ${i.stale ? html`<p role="note" class="err">Source changed or unavailable. Review the latest record before relying on it.</p>` : ''}
    <details class="cc-source"><summary>${i.evidence.length ? 'Evidence (' + i.evidence.length + ')' : 'No linked evidence'} · ${i.verification}</summary>
      <p>${i.source}</p>
      ${i.responsible ? html`<p>Matter owner · ${i.responsible}</p>` : ''}
      ${i.evidence.map(e => html`<p>${e}</p>`)}
      ${i.context.length ? html`<p>${i.context.join(' · ')}</p>` : ''}
      ${!i.blockers.length ? html`<p>No recorded blockers</p>` : ''}
    </details>
    <div class="cc-links">
      ${i.matterId ? html`<a href="/app/matters/${i.matterId}" aria-label="Open matter ${i.number}">Open matter</a>` : ''}
      ${i.document ? html`<a href="/app/documents/${i.document.id}/${i.document.revision}">Source document · r${i.document.revision}</a>` : ''}
    </div>
    ${commandControls(i, opt, page.csrf)}
  </article>`;
}

function upcoming(work: CommandWork, view: string) {
  return html`<section class="card" id="upcoming" aria-labelledby="upcoming-title">
    <div class="cc-head"><h2 id="upcoming-title">Upcoming work</h2>
    <nav class="tk-scope" aria-label="Upcoming period">${[7, 14, 30].map(n => html`<a class="tk-seg"
      href="/app/command?days=${n}&amp;view=${view}#upcoming" ${work.days === n ? html`aria-current="page"` : ''}>${n} days</a>`)}</nav></div>
    <p class="hint">Today through the next ${work.days} days. A lawyer must confirm candidate dates.</p>
    ${work.upcoming.length ? showMore(work.upcoming, 5, 'dates', i => html`<div class="cc-row">
      <div class="cc-line"><strong>${i.dueOn && date(i.dueOn)}</strong><span>${i.category}</span></div>
      <a href="#${anchor(i)}">${i.number ? i.number + ' · ' : ''}${i.title}</a>
      <small>${i.source} · ${i.verification}</small>
    </div>`) : html`<p class="empty">No dated work in this window.</p>`}
  </section>`;
}

function activity(feed: CommandActivity, view: string, days: number) {
  const alerts = view === 'alerts';
  const rows = alerts ? feed.alerts : feed.activity;
  return html`<section class="card" id="activity" aria-labelledby="activity-title">
    <h2 id="activity-title">Activity</h2>
    <nav class="tk-scope" aria-label="Activity view">
      <a class="tk-seg" href="/app/command?days=${days}&amp;view=alerts#activity" ${alerts ? html`aria-current="page"` : ''}>Alerts (${feed.unread})</a>
      <a class="tk-seg" href="/app/command?days=${days}&amp;view=activity#activity" ${!alerts ? html`aria-current="page"` : ''}>Firm Activity</a>
    </nav>
    ${rows.length ? showMore(rows, 5, 'updates', (event: CommandEvent) => html`<div class="cc-row">
      <strong>${event.urgent ? html`<span class="late">Urgent · </span>` : ''}${event.label}</strong>
      <small>${event.number && event.matterId ? html`<a href="/app/matters/${event.matterId}">${event.number}</a> · ` : ''}${stamp(event.at)}</small>
    </div>`) : html`<p class="empty">${alerts ? 'No unread alerts.' : 'No recent activity in your scope.'}</p>`}
    <a class="cc-inbox" href="/app/notifications">Open notification inbox</a>
  </section>`;
}

function workBrief({ work, options }: Page) {
  const blocked = work.priorities.filter(i => i.blockers.length);
  const unowned = work.priorities.find(i => i.kind === 'task' && !i.assigneeId && options.get(i.id)?.task?.assignable.length);
  const candidate = unowned && options.get(unowned.id)?.task?.assignable.find(p => p.id === unowned.responsibleId);
  const stalled = blocked.find(i => i.dependencyCount || i.kind === 'blocker' || i.kind === 'approval');
  const missing = work.priorities.find(i => i.stale || i.kind === 'task' && (i.required || i.isNext) && !i.evidence.length);
  return html`<section class="card cc-brief"><h2>Work brief</h2>
    <p>${blocked.length} with blockers · ${work.priorities.filter(i => i.canDecide && !i.stale && i.kind !== 'verified').length} awaiting your review</p>
    ${stalled ? html`<p><a href="#${anchor(stalled)}">${stalled.number} · Check workflow</a><br>${stalled.blockers[0]}${stalled.ageDays ? ' · Open ' + stalled.ageDays + ' days' : ''}</p>` : ''}
    ${missing ? html`<p><a href="#${anchor(missing)}">Check evidence</a> · ${missing.title}. ${missing.stale ? 'The source needs review.' : 'No evidence is linked.'}</p>` : ''}
    ${unowned ? html`<p><a href="#${anchor(unowned)}">Review assignment</a> · ${unowned.title}. ${candidate ? 'Consider ' + candidate.name + ', the matter owner.' : 'Choose an eligible team member.'}</p>` : ''}
    <small>Based on your current priorities · ${work.today}. Open the linked work to review available actions.</small>
  </section>`;
}

function suggestions(ai: Coordinator, work: CommandWork) {
  const status = { off: 'AI is off.', paused: 'Agents are paused by your firm.', unavailable: 'Agent suggestions are unavailable.',
    live: 'Agent proposals', mock: 'Simulated agents' }[ai.mode];
  return html`<section class="card cc-agent"><h2>Agent review</h2>
    <p>${status} ${['mock', 'live'].includes(ai.mode) ? '· Human review required.' : 'Your priorities and manual actions remain available.'}</p>
    ${ai.recommendations.map(r => {
      const context = reviewContext(r, work.priorities);
      return html`<div class="cc-row">
      <strong>${KIND[r.kind] ?? r.kind} · ${r.number ?? 'Firm'}</strong>
      <small>${r.agent} · ${r.role} review</small>
      <p>${r.rationale}</p>
      ${context ? html`<p>${context.count} open · <a href="#${anchor(context.item)}">${context.item.band} priority</a>
        <br>${context.reason}</p><p><a href="#${anchor(context.target)}">${context.step}</a> · ${context.target.title}</p>` : ''}
      <small>${r.stale ? 'Stale' : r.flagged ? 'Flagged' : r.evidence.length ? 'Sources checked' : 'Recheck source before action'} · Proposed ${stamp(r.created)}</small>
      ${r.evidence.map(e => html`<a href="/app/documents/${e.document_id}/${e.revision}">Evidence r${e.revision}</a> `)}
      <a href="/app/agents#proposal-${r.id}">Inspect proposal</a>
    </div>`; })}
    ${ai.mode === 'mock' || ai.mode === 'live' ? html`<p class="hint">${!ai.recommendations.length ? 'No suggestions here. ' : ''}Only a person can authorize a change. <a href="/app/agents">All proposals</a></p>` : ''}
  </section>`;
}

export function commandError() {
  return html`<header class="ph"><h1>Command Center</h1></header><section class="card">
    <p role="alert">We couldn’t load your current work. No actions are available on this page.</p>
    <a href="/app/command">Try again</a> · <a href="/app/notifications">Check notifications</a></section>`;
}
export function commandView(page: Page) {
  const { work, analytics, params } = page;
  const view = params.get('view') === 'activity' ? 'activity' : 'alerts';
  const first = Math.max(3, work.priorities.filter(i => i.band === 'Critical').length);
  return html`<div class="cc">
    <header class="ph"><h1>Command Center</h1>
      <p>${work.scope === 'firm' ? 'Firm work in your scope' : 'Your assigned work'} · ${date(work.today)}</p>
    </header>
    <nav class="cc-jump" aria-label="Command Center sections"><a href="#priorities">Priorities</a><a href="#upcoming">Upcoming work</a>
      <a href="#activity">Activity</a>${analytics ? html`<a href="#analytics">Analytics</a>` : ''}</nav>
    <p role="status" hidden id="cc-loading">Updating your work…</p>
    ${params.get('err') ? html`<p class="err" role="alert">${params.get('err')}</p>` : ''}
    ${params.get('ok') ? html`<p class="okmsg" role="status">${params.get('ok')}</p>` : ''}
    <div class="cc-grid">
      <div><section id="priorities" aria-labelledby="priority-title">
        <div class="cc-head"><h2 id="priority-title">Priorities <span>${work.priorities.length}</span></h2>
        <a href="/app/command?days=${work.days}&amp;view=${view}">Refresh</a></div>
        ${work.priorities.length ? showMore(work.priorities, first, 'priorities', i => card(i, page)) :
          html`<p class="card">No open priorities in your current scope.</p>`}
      </section>
      ${upcoming(work, view)}</div>
      <div>${activity(page.feed, view, work.days)}${workBrief(page)}${suggestions(page.ai, work)}</div>
    </div>
    ${analytics ? html`<details id="analytics" class="card"><summary>Task analytics · ${analytics.totals.open} open · ${analytics.totals.overdue} overdue</summary>
      <h2>Completed in the last 14 days</h2>${throughput(analytics.series)}
      <a href="/app/tasks">Open Task Overview</a></details>` : ''}
  </div>`;
}
