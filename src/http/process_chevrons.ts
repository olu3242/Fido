// Shared server-rendered, read-only process display. Steps never perform a transition.
import { html, raw, type Html } from './html.ts';

export type ProcessState = 'neutral' | 'current' | 'recorded' | 'earlier' | 'attention' | 'upcoming' | 'optional';
export type ProcessStep = { label: string; state?: ProcessState; status?: string; detail?: string; href?: string };

/** Labels and statuses are rendered as text, not inferred from color.
 * Local anchors may navigate to existing sections; mutations stay in their original forms. */
export function processChevrons(label: string, steps: readonly ProcessStep[]): Html {
  return html`<div class="process-flow${steps.length > 9 ? ' process-many process-long' : steps.length > 7 ? ' process-many' : ''}"><ol class="process-chevron" role="list" aria-label="${label}">${steps.map(step => {
    const content = html`<span class="process-label-group"><span class="process-label">${step.label}</span>${step.detail ? html`<span class="process-context">${step.detail}</span>` : ''}</span>${step.status ? html`<span class="process-status">${step.status}</span>` : ''}`;
    // Only in-page anchors are actionable here. Never turn an approval or a state change into a GET.
    const link = step.href && /^#[a-z][a-z0-9_-]*$/i.test(step.href);
    return html`<li class="process-step" data-state="${step.state ?? 'neutral'}" ${step.state === 'current' ? raw('aria-current="step"') : ''}>${link ? html`<a class="process-face" href="${step.href}">${content}</a>` : html`<div class="process-face">${content}</div>`}</li>`;
  })}</ol></div>`;
}

const CONFIG_STEPS = ['Draft', 'Edit', 'Preview', 'Validate', 'Independent review', 'Publish', 'Retire'] as const;

/** Draft/edit/preview/validation are not independent persisted states. Never mark
 * an unrecorded review or transient preview/validation action as completed. */
export function configurationProcess(row?: { status?: string; definition_hash?: string; hash?: string; reviewed_hash?: string | null }, preview = false): Html {
  const hash = row?.definition_hash ?? row?.hash;
  const reviewed = !!hash && row?.reviewed_hash === hash;
  const states: ProcessStep[] = CONFIG_STEPS.map(label => ({ label }));
  if (row?.status === 'draft') {
    states[0] = { label: 'Draft', state: preview ? 'recorded' : 'current', status: preview ? 'Recorded' : 'Current' };
    states[1] = { label: 'Edit', state: 'neutral' };
    states[4] = { label: 'Independent review', state: reviewed ? 'recorded' : 'upcoming', status: reviewed ? 'Recorded' : 'Required' };
    states[5] = { label: 'Publish', state: 'upcoming' };
    states[6] = { label: 'Retire', state: 'upcoming' };
  } else if (row?.status === 'published' || row?.status === 'retired') {
    states[0] = { label: 'Draft', state: 'recorded', status: 'Recorded' };
    // Legacy workflow versions may not have the practice-specific review record.
    if (reviewed) states[4] = { label: 'Independent review', state: 'recorded', status: 'Recorded' };
    states[5] = { label: 'Publish', state: row.status === 'published' && !preview ? 'current' : 'recorded', status: 'Published' };
    states[6] = row.status === 'retired' ? { label: 'Retire', state: preview ? 'recorded' : 'current', status: 'Retired' } : { label: 'Retire', state: 'upcoming' };
  }
  if (preview) states[2] = { label: 'Preview', state: 'current', status: 'Viewing' };
  return processChevrons('Configuration lifecycle', states);
}

const MATTER_STEPS = [
  ['inquiry','Inquiry'], ['triage','Triage'], ['conflict_review','Conflict review'],
  ['engagement','Engagement'], ['opening','Opening'], ['active','Active work'],
  ['closing','Closing'], ['closed','Closed'], ['retention','Retention'],
] as const;

/** The core matter stage is authoritative; previous stages are not a claim
 * that every task, approval, or legal obligation was satisfied. */
export function matterProcess(stage: string): Html {
  if (stage === 'declined') return html`<p class="process-outcome">Matter declined — the normal lifecycle has ended.</p>`;
  const current = MATTER_STEPS.findIndex(([key]) => key === (stage === 'reopened' ? 'active' : stage));
  if (current < 0) return html``;
  return processChevrons('Matter lifecycle', MATTER_STEPS.map(([,label],i) => ({
    label, state:i === current ? 'current' : i < current ? 'earlier' : 'upcoming',
    status:i === current ? stage === 'reopened' ? 'Reopened' : 'Current' : i < current ? 'Earlier' : undefined
  })));
}
