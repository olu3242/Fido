// B11: public persona exploration is a synthetic explanation, never an authorization decision.
import { html, raw, type Html } from './html.ts';
import { AGENTS } from '../agents/registry.ts';
import { SIZES, DEMO_BOTTLENECKS } from '../platform/waitlist.ts';

type Stage = { title: string; detail: string; agent: string; sample: string; human: string; screen: string };
type Persona = { key: string; label: string; workspace: string; promise: string; formTitle: string; formSummary: string; stages: Stage[] };
const PERSONAS: Persona[] = [
  { key: 'owner', label: 'Managing Partner', workspace: 'Owner', promise: 'A clearer view of the firm. A deliberate next step.', formTitle: 'Move your firm forward.', formSummary: 'Discuss workload, approvals and a clear next action for every matter.', stages: [
    { title: 'See where work needs attention', detail: 'Bring workload, overdue tasks and waiting approvals into one view.', agent: 'firm_intelligence', sample: 'Prepared a sample workload insight for the owner.', human: 'You review the insight and decide what needs attention. Restricted matter content stays restricted.', screen: 'owner-dashboard' },
    { title: 'Route a new inquiry', detail: 'Compare current workload before assigning the responsible and reviewing lawyers.', agent: 'intake', sample: 'Suggested two different lawyers for routing and independent review.', human: 'An owner or manager decides the assignment. A suggestion does not clear a conflict or open a matter.', screen: 'intake-queue' },
    { title: 'Review the proposal', detail: 'See the proposal, evidence and required reviewer before an allowed command executes.', agent: 'engagement', sample: 'Prepared an engagement draft for the deciding lawyer.', human: 'The lawyer approves the exact revision. Changed evidence invalidates that approval.', screen: 'engagement-review' },
    { title: 'Keep closeout accountable', detail: 'Surface unresolved tasks, invoices and other blockers before a matter closes.', agent: 'compliance', sample: 'Flagged a sample closeout blocker for review.', human: 'An eligible person resolves blockers and authorizes closure. AI cannot waive the rules.', screen: 'review-queue' },
  ] },
  { key: 'lawyer', label: 'Associate', workspace: 'Lawyer', promise: 'Prepared context, with legal judgment in your hands.', formTitle: 'Prepare your next review.', formSummary: 'Explore source-linked proposals that keep evidence close and legal decisions with you.', stages: [
    { title: 'Review the conflict context', detail: 'Read a summary of the search hits alongside the source results.', agent: 'conflict', sample: 'Summarized potential conflict hits without making a decision.', human: 'A lawyer reviews the hits and records the conflict decision.', screen: 'conflict-review' },
    { title: 'Refine the engagement', detail: 'Start with a proposed draft after the conflict gate has cleared.', agent: 'engagement', sample: 'Prepared a sample engagement draft for lawyer review.', human: 'You review the scope and exact version. Signing is simulated in this demo.', screen: 'engagement-review' },
    { title: 'Verify the candidate date', detail: 'Trace a proposed deadline back to the document and its exact revision.', agent: 'deadline', sample: 'Found a candidate date in a sample document revision.', human: 'A lawyer verifies the date and source. A candidate is never a confirmed legal deadline.', screen: 'candidate-deadline' },
    { title: 'Move work through review', detail: 'Review submitted work and keep the next action clear as the matter progresses.', agent: 'matter', sample: 'Proposed an opening checklist after a sample matter opened.', human: 'You review proposed tasks; evidence-bound decisions and role checks remain in force.', screen: 'review-queue' },
  ] },
  { key: 'paralegal', label: 'Paralegal', workspace: 'Paralegal', promise: 'Less chasing context. More coordinated work.', formTitle: 'Coordinate the next handoff.', formSummary: 'Connect assigned tasks, current documents and client follow-ups with the right reviewer.', stages: [
    { title: 'Start with the checklist', detail: 'Turn the opening handoff into a proposed, reviewable list of tasks.', agent: 'matter', sample: 'Prepared a sample matter-opening checklist.', human: 'Eligible staff review the proposed tasks before creation. Legal decisions stay with a lawyer.', screen: 'review-queue' },
    { title: 'Read the current document', detail: 'Use a draft summary tied to the actual document revision.', agent: 'document', sample: 'Prepared a summary of a sample text document.', human: 'A lawyer or paralegal reviews the summary against the source. Embedded instructions are untrusted data.', screen: 'engagement-review' },
    { title: 'Prepare a client reply', detail: 'Start from a suggested acknowledgment of an incoming portal message.', agent: 'communication', sample: 'Drafted an acknowledgment for staff review.', human: 'Authorized staff edit and send the reply. AI does not send it on its own.', screen: 'review-queue' },
    { title: 'Escalate a candidate deadline', detail: 'Keep a proposed date and its cited source ready for the deciding lawyer.', agent: 'deadline', sample: 'Linked a candidate date to a sample document revision.', human: 'You coordinate the review. Only a lawyer confirms the critical deadline.', screen: 'candidate-deadline' },
  ] },
  { key: 'finance', label: 'Finance & Admin', workspace: 'Finance', promise: 'Bring billing into focus, with financial controls intact.', formTitle: 'Bring billing into focus.', formSummary: 'Walk through recorded time, invoice drafts and trust proposals with human approval at each gate.', stages: [
    { title: 'Review unbilled work', detail: 'Use recorded time and expenses to identify work ready for an invoice draft.', agent: 'billing', sample: 'Flagged sample unbilled work above the draft threshold.', human: 'People record and verify time. Automatic time capture is not demonstrated here.', screen: 'finance-verification' },
    { title: 'Prepare the invoice', detail: 'Review a suggestion to create a draft, then follow the approval workflow.', agent: 'billing', sample: 'Suggested an invoice draft from sample unbilled work.', human: 'Accepting the proposal creates a draft. The responsible lawyer still approves the invoice.', screen: 'finance-verification' },
    { title: 'Review the trust proposal', detail: 'See a proposed earned-fee transfer with the invoice and available balance.', agent: 'trust', sample: 'Prepared a sample earned-fee transfer proposal.', human: 'Independent human approval and posting rules apply. No real funds move in this demo.', screen: 'finance-verification' },
    { title: 'Reconcile before closeout', detail: 'Review reconciliation and unresolved financial blockers with the matter team.', agent: 'compliance', sample: 'Flagged a sample closeout issue for the eligible reviewer.', human: 'Finance reviews the records; authorized people resolve blockers. Payment and signing providers remain simulated here.', screen: 'review-queue' },
  ] },
];

export type DemoView = {
  token: string;
  errors?: { field: string; message: string }[];
  values?: Record<string, string>;
  confirmation?: boolean;
  mockEmail?: boolean;
};
const agentName = (key: string) => AGENTS.find(a => a.key === key)?.name ?? 'Agent';
const selectOptions = (items: Record<string, string>, value?: string) => Object.entries(items).map(([key, label]) => html`<option value="${key}" ${value === key ? raw('selected') : ''}>${label}</option>`);

export function requestDemo(o: DemoView): Html {
  const v = o.values ?? {}, selected = PERSONAS.some(p => p.key === v.role) ? v.role : 'owner';
  const selectedPersona = PERSONAS.find(p => p.key === selected)!;
  const mock = o.mockEmail !== false;
  const invalid = (field: string) => o.errors?.some(e => e.field === field) ? raw('aria-invalid="true" aria-describedby="form-errors"') : '';
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${o.confirmation ? 'Demo request received' : 'Request a Demo'} · Fido</title>
    <meta name="description" content="Explore your role in Fido and request a personalized demonstration of governed AI legal workflows.">
    <meta name="theme-color" content="#13233F"><link rel="icon" href="/assets/fido-mark.png">
    <link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=DM+Serif+Text&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="/assets/request-demo.css"><script src="/assets/request-demo.js" defer></script>
    </head><body class="r-${selected}" data-active-persona="${selected}"><a class="skip" href="#main">Skip to content</a>
    <header><nav class="shell" aria-label="Main navigation"><a class="brand" href="/" aria-label="Fido home"><img src="/assets/fido-mark.png" alt="" width="30" height="30"><span>Fido</span></a>
      <div class="nav-links"><a href="/tour">View Tour</a><a href="/app/sign-in">Log In</a></div></nav></header>
    <main id="main" class="shell"><div class="intro"><p class="eyebrow">A workspace built around your role</p><h1>See your next step.<br> <em>Meet Fido.</em></h1><p>Explore a sample workflow, then tell us what gets in your firm's way. We'll shape the conversation around your team.</p><a class="form-jump" href="#demo-request">Request a Demo <span aria-hidden="true">↓</span></a></div>
    <div class="demo-layout"><section class="experience" aria-labelledby="explore-title"><div class="section-label"><span class="dot" aria-hidden="true"></span><h2 id="explore-title">Choose your perspective</h2><span class="sample-tag">Interactive demo</span></div>
      <div class="persona-tabs" aria-label="Explore a persona">${PERSONAS.map(p => html`<a class="persona-tab r-${p.key}" href="#persona-${p.key}" data-persona="${p.key}"><i aria-hidden="true"></i>${p.label}</a>`)}</div>
      <p class="demo-disclosure">Synthetic examples and fictional data. This preview does not change a matter or grant workspace access.</p>
      ${PERSONAS.map(p => html`<article id="persona-${p.key}" class="persona-panel r-${p.key} ${p.key === selected ? 'is-active' : ''}" data-role="${p.key}" data-form-title="${p.formTitle}" data-form-summary="${p.formSummary}" aria-labelledby="title-${p.key}">
        <div class="persona-heading"><span class="workspace-tag">${p.workspace} workspace</span><h3 id="title-${p.key}">${p.promise}</h3></div>
        <div class="stage-status"><span data-stage-count>Step 1 of 4</span><span>AI prepares. People decide.</span></div>
        <div class="cascade">${p.stages.map((s, i) => html`<details class="workflow-stage" data-stage="${i}" name="${p.key}-stages" ${i === 0 ? raw('open') : ''}><summary><span class="step-number" aria-hidden="true">${i + 1}</span><span>${s.title}</span><span class="expand" aria-hidden="true">+</span></summary>
          <div class="stage-content"><p>${s.detail}</p><div class="agent-boundary" data-agent="${s.agent}"><span>${agentName(s.agent)} · Sample proposal</span><p>${s.sample}</p></div><p class="human-boundary"><strong>Your team's decision</strong>${s.human}</p>
            <figure class="workspace-preview"><img src="/assets/fido/screens/screen-${s.screen}-640.webp" srcset="/assets/fido/screens/screen-${s.screen}-640.webp 640w, /assets/fido/screens/screen-${s.screen}-1024.webp 1024w, /assets/fido/screens/screen-${s.screen}-1280.webp 1280w" sizes="(max-width: 800px) 90vw, 600px" width="640" height="400" loading="lazy" alt="Sample ${p.workspace.toLowerCase()} workflow: ${s.title.toLowerCase()}"><figcaption>Demo build · fictional demo data</figcaption></figure>
          </div></details>`)}</div>
        <div class="stage-controls" hidden><button type="button" data-stage-prev aria-label="Previous stage for ${p.label}">← Previous</button><a href="#demo-request">Discuss this workflow <span aria-hidden="true">↗</span></a><button type="button" data-stage-next aria-label="Next stage for ${p.label}">Next →</button></div>
        <div class="workspace-entry"><a class="workspace-link" href="/app/sign-in?persona=${p.key}">Sign in to ${p.workspace} <span aria-hidden="true">↗</span></a><p>Continue with your account. Workspace access follows your authorized role.</p></div>
        <section class="activity" aria-labelledby="activity-${p.key}"><div class="activity-title"><span class="activity-icon" aria-hidden="true">✦</span><h4 id="activity-${p.key}">Sample Agent Activity · Demo</h4><span>Fictional events</span></div>
          <ol>${p.stages.slice(0, 3).map((s, i) => html`<li data-agent="${s.agent}"><span class="activity-order" aria-hidden="true">0${i + 1}</span><div><strong>${agentName(s.agent)}</strong><p>${s.sample}</p><small>Proposed · human review required</small></div></li>`)}</ol>
        </section>
      </article>`)}</section>
    <aside id="demo-request" class="conversion" aria-labelledby="form-title">${o.confirmation ? html`<section class="confirmation" role="status"><span class="confirmation-icon" aria-hidden="true">✓</span><p class="eyebrow">Your next conversation</p><h2 id="form-title">Request received.</h2><p>If this address is eligible, your demo request is queued for the Fido team's review. Please verify your email using the confirmation message when it is delivered.</p><p>No meeting has been scheduled. The team reviews fit and availability before arranging a demonstration.</p>${mock ? html`<p class="provider-note">Email delivery is simulated in this preview. No message leaves the server.</p>` : html`<p class="provider-note">Email delivery uses the configured provider. This page does not confirm delivery to your inbox.</p>`}<a class="button" href="/tour">Continue the tour <span aria-hidden="true">→</span></a><a class="text-link" href="/request-demo">Explore another role</a></section>` : html`<div class="form-heading"><p class="eyebrow">Make room for better work</p><h2 id="form-title">${selectedPersona.formTitle}</h2><p data-persona-summary>${selectedPersona.formSummary}</p></div>
      ${o.errors?.length ? html`<div class="form-errors" id="form-errors" role="alert" tabindex="-1"><h3>Please check your details</h3><ul>${o.errors.map(e => html`<li>${e.message}</li>`)}</ul></div>` : ''}
      <form id="demo-form" action="/request-demo" method="post"><input type="hidden" name="ft" value="${o.token}"><input type="hidden" name="role" value="${selected}">
        <div class="honey" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
        <label for="demo-email">Work email <span aria-hidden="true">*</span></label><input id="demo-email" type="email" name="email" required maxlength="254" autocomplete="email" placeholder="you@yourfirm.com" value="${v.email}" ${invalid('email')}>
        <label for="demo-size">Firm size <span aria-hidden="true">*</span></label><select id="demo-size" name="size" required ${invalid('size')}><option value="">Choose your team size</option>${selectOptions(SIZES, v.size)}</select>
        <label for="demo-bottleneck">Primary operational bottleneck <span aria-hidden="true">*</span></label><select id="demo-bottleneck" name="bottleneck" required ${invalid('bottleneck')}><option value="">Where could work move better?</option>${selectOptions(DEMO_BOTTLENECKS, v.bottleneck)}</select>
        <label for="demo-name">Contact name <span class="optional">Optional</span></label><input id="demo-name" name="name" maxlength="120" autocomplete="name" placeholder="How should we address you?" value="${v.name}" ${invalid('name')}>
        <label class="consent" for="demo-privacy"><input id="demo-privacy" type="checkbox" name="privacy" value="yes" required ${v.privacy === 'yes' ? raw('checked') : ''} ${invalid('privacy')}><span>I agree that Fido may use these details to review my request and contact me about a demonstration. <span aria-hidden="true">*</span></span></label>
        <p class="privacy-note">We use these details for this request, not for marketing consent. The privacy policy is a draft and has not been published. Do not include client or matter information. <a href="/docs">Read product documentation</a>.</p>
        <button class="button" type="submit">Request a Demo <span aria-hidden="true">→</span></button><p class="form-footnote">A request starts a conversation. It does not schedule a meeting.</p>
        ${mock ? html`<p class="provider-note">Pilot preview · email delivery is simulated.</p>` : ''}
      </form>`}
      <div class="form-assurance"><img src="/assets/fido/icons/security.svg" alt="" width="22" height="22"><p><strong>Governed by design.</strong> AI proposes work; authorized people review and approve. Production availability and onboarding are subject to pilot acceptance.</p></div>
    </aside></div></main><footer class="shell"><div class="footer-brand"><a class="brand" href="/" aria-label="Fido home"><img src="/assets/fido-mark.png" alt="" width="24" height="24"><span>Fido</span></a><small>Every matter moving forward.</small></div><div class="footer-links"><a href="/">Home</a><a href="/tour">Product tour</a><a href="/docs">Documentation</a></div></footer></body></html>`;
}
