// Go-live readiness (platform administrators): every item still blocked on a credential, a provider choice, a
// legal review or certification, with what is needed and which settings are present. Names only: a setting's
// value is never read into the page, only whether it is set. Nothing here changes a mode or approves anything;
// live modes still need FIDO_LIVE_PROVIDERS approval, credentials, contract tests and the production preflight.
export type GoLiveStatus = 'ready_to_probe' | 'missing_settings' | 'decision_needed' | 'legal_review' | 'certification_required';
export type GoLiveItem = { gap: string; title: string; status: GoLiveStatus; mode: string; needs: string; who: string;
  settings: { name: string; set: boolean }[]; approved: boolean | null };

type Def = { gap: string; title: string; who: string; needs: string; kind: 'credential' | 'decision' | 'legal' | 'certification';
  modeVar?: string; provider?: string; vars?: string[]; lockedMock?: boolean };
const DEFS: Def[] = [
  { gap: 'G01', title: 'Production sign-in (Auth0 OIDC, Fido-enforced MFA)', who: 'You: create the Auth0 tenant and decide the MFA policy', kind: 'credential',
    needs: 'Auth0 tenant and application; MFA policy decision. Fido still enforces its own MFA.', vars: ['FIDO_OIDC_PRESET', 'AUTH0_DOMAIN', 'FIDO_OIDC_CLIENT_ID', 'FIDO_OIDC_CLIENT_SECRET', 'FIDO_OIDC_REDIRECT_URI'] },
  { gap: 'G25', title: 'Production database, secrets and public URL', who: 'You: approve a PostgreSQL provider and set the platform secrets', kind: 'credential',
    needs: 'An approved PostgreSQL database with a separate request role (fido_app member only), plus the platform secrets.',
    vars: ['DATABASE_URL', 'DATABASE_APP_URL', 'FIDO_PRODUCTION_DB_HOST', 'FIDO_SESSION_SECRET', 'FIDO_STORAGE_KEY', 'FIDO_MFA_KEY', 'FIDO_PAYMENT_WEBHOOK_SECRET', 'CRON_SECRET', 'FIDO_PUBLIC_URL'] },
  { gap: 'G19', title: 'Transactional email (Resend)', who: 'You: verify a sending domain and create the API key', kind: 'credential', modeVar: 'FIDO_EMAIL_MODE', provider: 'resend',
    needs: 'A verified sending domain, an API key and the webhook signing secret.', vars: ['RESEND_API_KEY', 'FIDO_EMAIL_FROM', 'RESEND_WEBHOOK_SECRETS'] },
  { gap: 'G06', title: 'E-signature (DocuSign, JWT grant)', who: 'You: create the DocuSign integration and grant consent', kind: 'credential', modeVar: 'FIDO_SIGNING_MODE', provider: 'docusign',
    needs: 'Integration key, API user, RSA private key, account and Connect HMAC secret; one-time user consent.',
    vars: ['DOCUSIGN_BASE_URI', 'DOCUSIGN_ACCOUNT_ID', 'DOCUSIGN_CONNECT_SECRETS', 'DOCUSIGN_INTEGRATION_KEY', 'DOCUSIGN_USER_ID', 'DOCUSIGN_PRIVATE_KEY'] },
  { gap: 'G16', title: 'Agent drafting model (Anthropic)', who: 'You: provide an API key and approve the evaluation', kind: 'credential', modeVar: 'FIDO_AI_MODE', provider: 'anthropic',
    needs: 'An API key and a recorded approval of the agent evaluation results. Agents still only propose.', vars: ['ANTHROPIC_API_KEY'] },
  { gap: 'G30', title: 'Fido subscriptions (Stripe, SaaS billing only)', who: 'You: create the Stripe account and prices', kind: 'credential', modeVar: 'FIDO_SAAS_BILLING_MODE', provider: 'stripe',
    needs: 'Stripe account, products and prices, secret key and webhook secret. Never used for client funds.', vars: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRETS'] },
  { gap: 'G13', title: 'Client payments (LawPay proposed)', who: 'You: choose the provider and obtain its sandbox contract', kind: 'decision', modeVar: 'FIDO_PAYMENTS_MODE', lockedMock: true,
    needs: 'Provider selection and its sandbox documentation and account. No adapter is written against guessed endpoints; payments stay mock.' },
  { gap: 'G15', title: 'Trust bank feeds', who: 'You: choose a bank-feed provider your trust banks support', kind: 'decision', modeVar: 'FIDO_BANK_FEED_MODE', lockedMock: true,
    needs: 'Provider selection and its verified contract. Until then feeds run in mock mode with synthetic lines; statements (CSV, OFX/QFX, BAI2) reconcile.' },
  { gap: 'G22', title: 'Accounting and calendar connectors', who: 'You: choose the accounting and calendar providers', kind: 'decision',
    needs: 'Provider choices and their export formats. ICS export works today.' },
  { gap: 'G23', title: 'Clio importer', who: 'You: supply an authorized Clio export (synthetic or consented)', kind: 'decision',
    needs: 'A real Clio export to verify the format (GOLDEN-14). Universal CSV import works today.' },
  { gap: 'G33', title: 'Backups and point-in-time recovery', who: 'You: approve the database provider; then measure RTO/RPO', kind: 'decision',
    needs: 'Provider PITR and an off-site copy on the approved database, and a measured restore drill.' },
  { gap: 'G39', title: 'Trace collector', who: 'You: choose a trace collector or exporter', kind: 'decision',
    needs: 'Collector choice. Trace context is already propagated end to end.' },
  { gap: 'G36', title: 'Jurisdiction trust rules', who: 'Licensed counsel', kind: 'legal',
    needs: 'Legal review of each jurisdiction policy (Texas rules first). The sample policy is not legal advice.' },
  { gap: 'G40', title: 'Public waitlist release', who: 'You and counsel', kind: 'legal',
    needs: 'Privacy policy, contact and terms pages, photograph usage rights and a verified sending domain.' },
  { gap: 'G14', title: 'Live client funds and production approval', who: 'Independent legal, accounting, operational and provider certification', kind: 'certification',
    needs: 'Certification per RELEASE_CERTIFICATION.md. Until then trust accounts stay on synthetic funds and production stays gated.', vars: ['FIDO_PRODUCTION_APPROVED'] },
];

export function goLive(env: NodeJS.ProcessEnv = process.env): GoLiveItem[] {
  const approvedList = (env.FIDO_LIVE_PROVIDERS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  return DEFS.map(d => {
    const settings = (d.vars ?? []).map(name => ({ name, set: !!env[name] }));
    const missing = settings.some(s => !s.set);
    const mode = d.modeVar ? (env[d.modeVar] ?? 'mock') : d.gap === 'G01' ? (env.FIDO_OIDC_ISSUER || env.FIDO_OIDC_PRESET === 'auth0' ? 'oidc' : 'mock') : '—';
    const approved = d.provider ? approvedList.includes(d.provider) : null;
    const status: GoLiveStatus = d.kind === 'certification' ? 'certification_required' : d.kind === 'legal' ? 'legal_review' : d.kind === 'decision' || d.lockedMock ? 'decision_needed'
      : missing || approved === false ? 'missing_settings' : 'ready_to_probe';
    return { gap: d.gap, title: d.title, status, mode, needs: d.needs, who: d.who, settings, approved };
  });
}
