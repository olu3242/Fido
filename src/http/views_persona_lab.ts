import { html, type Html } from './html.ts';
import { PERSONAS, type LabPersona } from '../auth/persona_lab.ts';
import type { LabController } from '../auth/lab_guard.ts';

export function personaLabPage(controller: LabController, csrf: string, current?: string | null, error?: string): Html {
  const card = (p: LabPersona) => html`<article class="card persona-card r-${p.role}">
    <h3><span class="chip lite r-${p.role}"><i aria-hidden="true"></i>${p.label}</span></h3>
    <p>${p.description}</p><p class="hint">${p.boundary}</p>
    <form method="post" action="/app/platform/personas/switch" class="stack"><input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="persona" value="${p.key}">
      ${p.kind === 'client' ? html`<label class="check"><input type="checkbox" name="client_ack" value="synthetic" required> I understand this is a fictional client account and choose to open its sample portal. This is not real-client consent.</label>` : ''}
      <button class="btn">${p.kind === 'platform' ? 'Return to my platform account' : `Open ${p.label}`}</button>
    </form>${current === p.key ? html`<p class="hint" role="status">Current fictional persona</p>` : ''}
  </article>`;
  return html`<header class="ph"><h1>Switch demo persona</h1><p>Explore the full workflow with fictional people and sample firms.</p></header>
    <section class="card persona-controller"><h2>Your platform session stays in control</h2><p>Signed in as <strong>${controller.email}</strong>. Every sample session remains linked to this verified, MFA-protected platform session. Return here to switch or go back to your own platform account.</p>
      <p class="hint">Synthetic workspaces only. One human can explore several fictional people; this does not demonstrate real-person independence. Existing tenant, matter, approval and provider restrictions still apply. Sessions expire within one hour and cannot outlive this platform session.</p>
      <form method="post" action="/app/platform/personas/sign-out"><input type="hidden" name="_csrf" value="${csrf}"><button class="btn">Sign out of platform and all demo personas</button></form>
    </section>${error ? html`<p class="err" role="alert">${error}</p>` : ''}
    <section class="card" aria-labelledby="demo-agent-admin"><h2 id="demo-agent-admin">Internal Demo Agent Studio</h2><p>Configure manual, synthetic-only feature triggers by persona and practice. No live agents, data writes or external providers run from the Studio. Platform Administrator MFA required.</p><p><a class="btn" href="/app/platform/demo-agent">Open Demo Agent Studio</a></p></section>
    <section aria-labelledby="persona-roles"><h2 id="persona-roles">All eight roles</h2><div class="pa-grid persona-grid">${PERSONAS.filter(p => !p.extra).map(card)}</div></section>
    <section aria-labelledby="persona-people"><h2 id="persona-people">More fictional people and a second firm</h2><p class="hint">Use the separate lawyer assignments and Cedar sample firm to explore scoped workflows.</p><div class="pa-grid persona-grid">${PERSONAS.filter(p => p.extra).map(card)}</div></section>`;
}

export function personaLabBanner(controller: LabController, personaKey?: string | null): Html {
  const persona = PERSONAS.find(p => p.key === personaKey);
  return html`<aside class="card persona-banner r-${persona?.role ?? 'platform'}" aria-label="Synthetic persona session"><p><strong>${persona ? `Demo persona: ${persona.label}` : 'Synthetic persona lab'}</strong> · Controlled by ${controller.email}</p>
    <p class="hint">Fictional data and demo authority. Your platform session remains the controller.</p>
    <p><a href="/app/platform/personas">Switch persona or return to platform administration</a></p></aside>`;
}
