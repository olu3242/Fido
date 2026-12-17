import { html, type Html } from './html.ts';

type Action = { label: string; href: string };
export type ConfirmationView = {
  title: string;
  pageTitle?: string;
  eyebrow?: string;
  message?: string;
  detail?: string;
  status?: 'pending' | 'success' | 'error' | 'neutral';
  body?: Html;
  action?: Action;
  secondaryAction?: Action;
  mockEmail?: boolean;
};
const localHref = (href: string): string => /^\/(?!\/)/.test(href) && !/[\\\u0000-\u0020\u007f]/.test(href) ? href : '/';

/** Public, generic states share a full branded document; no query or identity data is read here. */
export function confirmationPage(o: ConfirmationView): Html {
  const primary = o.action ?? { label: 'Return to Fido', href: '/' };
  const secondary = o.secondaryAction ?? { label: 'Explore the product tour', href: '/tour' };
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${o.pageTitle ?? o.title} · Fido</title><meta name="description" content="Continue your Fido demo request securely."><meta name="robots" content="noindex, nofollow">
    <meta name="theme-color" content="#13233F"><link rel="icon" href="/assets/fido-mark.png">
    <link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=DM+Serif+Text&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="/assets/request-demo.css"></head><body class="public-confirmation"><a class="skip" href="#main">Skip to content</a>
    <header><nav class="shell" aria-label="Main navigation"><a class="brand" href="/" aria-label="Fido home"><img src="/assets/fido-mark.png" alt="" width="30" height="30"><span>Fido</span></a><div class="nav-links"><a href="/tour">View Tour</a></div></nav></header>
    <main id="main" class="shell confirmation-main"><section class="confirmation-intro" aria-labelledby="confirmation-title"><p class="eyebrow">${o.eyebrow ?? (o.status === 'error' ? 'A clear way forward' : 'Your next step with Fido')}</p>
      <h1 id="confirmation-title">${o.title}</h1>${o.message ? html`<p class="confirmation-lead">${o.message}</p>` : ''}</section>
      <section class="confirmation confirmation-card" aria-label="Next steps" data-state="${o.status ?? 'neutral'}">
        ${o.body}${o.detail ? html`<p class="confirmation-detail">${o.detail}</p>` : ''}
        ${o.mockEmail ? html`<p class="provider-note"><strong>Simulated delivery.</strong> Email delivery is simulated in this preview. No message leaves the server.</p>` : ''}
        <div class="confirmation-actions"><a class="button" href="${localHref(primary.href)}">${primary.label}<span aria-hidden="true">→</span></a><a class="confirmation-secondary" href="${localHref(secondary.href)}">${secondary.label}</a></div>
      </section><p class="confirmation-assurance">AI prepares work. Authorized people review and decide.</p>
    </main><footer><div class="shell confirmation-footer"><div class="footer-brand"><a class="brand" href="/" aria-label="Fido home"><img src="/assets/fido-mark.png" alt="" width="24" height="24"><span>Fido</span></a><small>Every matter moving forward.</small></div><div class="footer-links"><a href="/request-demo">Request a Demo</a><a href="/docs">Documentation</a></div></div></footer></body></html>`;
}

/** Static generic destination for PRG; a visit confirms no identity, delivery or booking. */
export function demoThankYou(o: { mockEmail: boolean }): Html {
  return confirmationPage({
    title: 'Request received.', pageTitle: 'Demo request received', eyebrow: 'A clearer next step', status: 'pending', mockEmail: o.mockEmail,
    message: 'Thank you for your interest in Fido. Check your email to continue your demo request.',
    body: html`<h2>What happens next</h2><ol class="confirmation-steps">
      <li><span aria-hidden="true">01</span><div><h3>Confirm your email</h3><p>If this address is eligible, look for a verification message from Fido. The link expires 24 hours after it is sent.</p></div></li>
      <li><span aria-hidden="true">02</span><div><h3>We review your request</h3><p>After verification, the Fido team reviews your workflow, fit and availability before proposing a demonstration.</p></div></li>
      <li><span aria-hidden="true">03</span><div><h3>No meeting booked yet</h3><p>No meeting has been scheduled. Submitting a request or confirming your email does not reserve a calendar booking.</p></div></li>
    </ol><p class="confirmation-detail">If you did not request a demo, you can ignore the verification email. Please keep client and matter information out of demo requests.</p>`,
  });
}
