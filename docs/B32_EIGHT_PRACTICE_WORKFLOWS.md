# B32 — Practice selection and configurable workflow starters

Scope: internal synthetic configuration in Fido. This expands the existing B23/B24
workflow engine; it does not alter prior published versions, promote legal rules,
or change the estate pilot scope advertised to customers.

| Firm selection | Stable configuration key | Distinct specialty work |
|---|---|---|
| Estate planning | estate_flat_fee | Testator, beneficiaries, assets, fiduciaries, wills/trusts, probate |
| Immigration | immigration | Petition and eligibility review, evidence, filing and agency response |
| Civil litigation | civil_litigation | Parties, claims, pleadings, discovery, hearings and resolution |
| Family law | family_law | Family parties, orders, disclosures and counsel-managed resolution |
| Criminal defense | criminal_defense | Charge records, discovery, proceedings and disposition |
| Personal injury | personal_injury | Incidents, protected medical record references, insurer records and claim resolution |
| Corporate | corporate | Entity and governance records, agreements, filings |
| Real estate | real_estate | Property, title/diligence, contracts, closing records |

## Firm configuration

1. A practice manager may use Administration → Practice configuration → Create
   starter drafts to prepare the full eight-area catalog.
2. The owner chooses areas in Administration → Practice areas → Save practice
   areas. An enabled area without a current or historical configurable workflow
   receives one draft, not a published version. Saving again is idempotent.
3. Edit, preview and validate the draft, including matter fields, related objects,
   phase tasks, source documents, approval policy, fee model and agent scope.
4. An independent owner who is not an author or editor reviews the exact hash
   and publishes the version. No automatic legal review occurs. If the owner
   creates the draft, a different owner must review/publish.
5. New inquiries select only enabled, published configurations; the selected
   exact version drives server-rendered and progressively enhanced intake,
   matter records, lifecycle tasks, billing, portal projection and agent policy.
6. Disabling an area stops new selection and invalidates queued/running agent
   work and eligible pending proposals for its bound matters. Existing matter
   bindings, history and authorized manual work remain. Re-enabling is not a
   historical mutation; old in-flight work is not resurrected.

The new specialty workflows are illustrative US-generic drafts, not legal rules
or legal advice. They do not compute statutory deadlines, file documents, settle
claims, transfer trust/escrow funds, or grant independent legal approval.
New starters use the existing hourly billing engine as a synthetic default, not
a recommended price or fee arrangement. Personal injury contingency billing
requires separate implementation and certification. Human counsel must configure
jurisdiction, actual fee agreements and legal rules before a real pilot.

The internal platform-administrator Demo Agent Studio lists all eight areas in
its browser-only scenario selector; this is not actual execution or tenant access.

## Release boundary

Migration 037 expands the existing catalog constraint and backfills catalog
entries for existing firms. It does not enable areas, publish drafts, rewrite
existing definitions, or rebind matters. B32 certification requires all eight
synthetic lifecycle tests and policy checks; real PostgreSQL concurrency,
backup/restore, hosted staging and independent firm acceptance remain separate
gates. No production database migration/deployment is implied.

## Local verification (2026-12-29)

- TypeScript typecheck passed against the lockfile dependencies.
- Eight synthetic full lifecycles passed (intake, conflict and engagement,
  independent opening, typed records and relationships, source deadline review,
  portal grants/revocation, simulated invoices/payments, closeout and retention).
- The selected regression suite reported 57 passes, 4 browser launch failures
  (the Chromium executable is missing), and 3 real-PostgreSQL-only skips.
- A separate B32 internal demo-agent selector/no-network contract test passed.
- SSR intake selection passed for all eight configurations; stale hashes and
  cross-firm bindings are denied. The 001–034 → 037 additive upgrade and replay
  test preserved historical rows and encrypted document bytes.
- Desktop/phone interactive browser certification remains blocked: the system
  launcher has no executable and the standard Playwright download returned
  HTTP 403. Real PostgreSQL concurrency and backup/restore remain outstanding.
- No hosted migration, provider effect, production deployment, or legal
  jurisdiction certification was performed.
