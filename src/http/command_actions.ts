import { randomUUID } from 'node:crypto';
import { canonical, sha256 } from '../core/ids.ts';
import type { Q } from '../db/client.ts';
import { canUseCommand, type WorkItem } from '../workspaces/command.ts';
import { Forbidden, loadActor, type Actor } from '../workspaces/read.ts';
import * as W from '../workflow/commands.ts';
import { taskCommand, taskControls, type TaskControls } from '../workflow/command_tasks.ts';
import { html, type Html } from './html.ts';

export type CommandOptions = { task?: TaskControls; decisionHash?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function commandOptions(q: Q, actor: Actor, items: readonly WorkItem[]) {
  if (!canUseCommand(actor)) throw new Forbidden('Command Center access is required.');
  const options = new Map<string, CommandOptions>();
  const tasks = items.filter(i => i.kind === 'task').map(i => i.id);
  for (const task of await taskControls(q, actor, tasks)) options.set(task.id, { task });
  const approvals = items.filter(i => i.kind === 'approval' && i.canDecide && !i.stale);
  if (approvals.length) {
    const versions = new Map(approvals.map(i => [i.id, i.version]));
    const rows = await q.query(`select id,xmin::text version,evidence_hash from actions
      where id=any($1::uuid[]) and kind='open_matter' and status='proposed'`, [[...versions.keys()]]);
    for (const row of rows) if (versions.get(row.id) === row.version) options.set(row.id, { decisionHash: row.evidence_hash });
  }
  return options;
}

// Called inside inCommand after normal session, origin and CSRF checks. Re-read
// membership and bind a replay to this person and every submitted effect field.
export async function performCommand(q: Q, actor: Actor, f: URLSearchParams): Promise<string> {
  const a = await loadActor(q, actor.id);
  if (!a || a.firmId !== actor.firmId || !canUseCommand(a)) throw new Forbidden('Command Center access is required.');
  const id = f.get('id') ?? '', version = f.get('version') ?? '', token = f.get('_idem') ?? '';
  if (!UUID.test(id) || !UUID.test(token) || !/^\d+$/.test(version)) throw new W.Invalid('Refresh the card and try again.');
  const fields = [...f].filter(([k]) => !['_idem', '_csrf'].includes(k)).sort(([x], [y]) => x.localeCompare(y));
  const cmd = 'command.' + sha256(canonical(fields));
  const key = `command:${a.id}:${token}`;
  // Serializing the key first lets two simultaneous retries both receive the
  // successful receipt. Different keys compete on the locked source version.
  const [lock] = await q.query(`select pg_advisory_xact_lock(hashtextextended(app_firm()::text || $1,0))
    where app_person()=$2`, [key, a.id]);
  if (!lock) throw new Forbidden('Command Center access is required.');
  return W.once(q, key, cmd, a.id, async () => {
    if (f.get('intent') === 'deadline') {
      const revision = f.get('revision') ?? '';
      if (!/^\d+$/.test(revision)) throw new W.Invalid('Review the cited source revision.');
      await W.completeDeadline(q, a, id, Number(revision), f.get('note') ?? '', version);
      return 'Deadline completion recorded. Future reminders cancelled.';
    }
    if (f.get('intent') === 'decide') {
      const decision = f.get('decision');
      if (!['approve', 'return', 'reject'].includes(decision ?? '') || f.get('reviewed') !== 'yes')
        throw new W.Invalid('Review the cited evidence and select a decision.');
      const [visible] = await q.query(`select matter_id from actions where id=$1 and kind='open_matter'`, [id]);
      if (!visible) throw new Forbidden('Opening request unavailable.');
      const m = await W.matterRow(q, visible.matter_id);
      const [x] = await q.query(`select xmin::text version,evidence_hash from actions
        where id=$1 and matter_id=$2 and kind='open_matter' and status='proposed' for update`, [id, m.id]);
      if (m.stage !== 'engagement' || x?.version !== version || x.evidence_hash !== f.get('evidence_hash'))
        throw new W.Conflict('The request changed. Refresh and review the current evidence.');
      await W.decideAction(q, a, id, decision as 'approve' | 'return' | 'reject', x.evidence_hash, f.get('note') ?? '');
      return 'Opening review recorded.';
    }
    return taskCommand(q, a, id, version, f);
  });
}

const hidden = (name: string, value: string | number) => html`<input type="hidden" name="${name}" value="${value}">`;
export function commandControls(item: WorkItem, options: CommandOptions | undefined, csrf: string): Html {
  const form = (intent: string, button: string, content: Html = html``) => html`
    <form method="post" action="/app/command/action" class="stack">
      ${hidden('_csrf', csrf)}${hidden('_idem', randomUUID())}${hidden('intent', intent)}
      ${hidden('id', item.id)}${hidden('version', item.version)}${content}
      <button type="submit" class="btn" aria-label="${button} · ${item.title}">${button}</button>
    </form>`;
  const section = item.kind === 'approval' ? 'actions' : item.kind === 'client' ? 'portal' : item.stale ? 'deadlines' : 'workflow';
  const workflow = (label: string) => item.matterId ? html`<a class="btn secondary" href="/app/matters/${item.matterId}#${section}">${label}</a>` : '';
  const hint = (text: string) => html`<p class="hint">${text}</p>`;
  let body: Html;
  if (item.stale) body = html`${hint('Review the current evidence before acting.')}${workflow('Review source')}`;
  else if (item.kind === 'task') {
    const task = options?.task;
    if (!task || task.version !== item.version) body = hint('This task changed. Refresh to see available actions.');
    else {
      const label = item.assigneeId ? 'Reassign' : 'Assign';
      body = html`
      ${task.completeReason ? hint(task.completeReason) : form('complete', 'Complete task')}
      ${task.opening ? html`<details><summary>Request opening review</summary>
        ${form('request', 'Request independent review', html`${hidden('evidence_hash', task.opening.hash)}
          ${hint(task.opening.docs.map(d => `${d.kind === 'engagement_agreement' ? 'Engagement agreement' : 'Signer log'} r${d.revision}`).join(' · '))}`)}
      </details>` : task.completeReason && item.isNext ? workflow('View next steps') : ''}
      ${task.prerequisites.map(p => html`<details><summary>Resolve prerequisite · ${p.title}</summary>
        ${form('resolve', 'Complete prerequisite', html`${hidden('prerequisite', p.id)}${hidden('prerequisite_version', p.version)}
          <label class="check"><input type="checkbox" name="confirmed" required value="yes"> I confirm this prerequisite is complete.</label>`)}
      </details>`)}
      <details><summary>${task.assignable.length ? label : 'Assignment rules'}</summary>
        ${task.assignable.length ? form('assign', label + ' task', html`<label>New assignee
          <select name="assignee" required><option value="">Choose a team member</option>
          ${task.assignable.map(p => html`<option value="${p.id}">${p.name}</option>`)}</select></label>`)
          : hint(task.assignReason ?? 'No other active member has access to the matter.')}
      </details>`;
    }
  } else if (item.kind === 'approval') {
    body = item.canDecide && options?.decisionHash ? html`${workflow('Review evidence')}
      <details><summary>Record opening decision</summary>
        ${form('decide', 'Record decision', html`${hidden('evidence_hash', options.decisionHash)}
          <label class="check"><input type="checkbox" name="reviewed" required value="yes"> I reviewed the cited revisions.</label>
          <label>Decision <select name="decision" required><option value="">Choose a decision</option>
            <option value="approve">Approve</option><option value="return">Return for changes</option><option value="reject">Reject</option></select></label>
          <label>Note <textarea name="note" rows="2" maxlength="1000"></textarea></label>`)}
      </details>` : html`${hint('A current, eligible independent reviewer must decide this request.')}${workflow('View review status')}`;
  } else if (item.kind === 'verified') {
    body = item.canDecide ? html`<details><summary>Record deadline completion</summary>
      ${form('deadline', 'Record completion', html`${hidden('revision', item.document?.revision ?? 0)}
        <label>Work already performed <textarea name="note" required minlength="10" maxlength="1000" rows="2"></textarea></label>`)}
      </details>` : hint('Only an assigned lawyer can record deadline completion.');
  } else if (item.kind === 'candidate') {
    body = item.canDecide ? html`${workflow('Review candidate deadline')}` : hint('An assigned lawyer must verify this date against its source.');
  } else if (item.kind === 'blocker') body = html`${workflow('Review blocker')}`;
  else if (item.kind === 'client') body = html`${workflow('Review client activity')}`;
  else return html``;
  return html`<div class="cc-controls">${body}</div>`;
}
