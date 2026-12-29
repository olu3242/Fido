# B28 — launch-certification baseline and gate register

**Baseline checked:** 2026-12-23. Fido `olu3242/Fido`, branch `feature/b28-launch-certification`, parent `04627c001a607d79b122cb985784a01181446476` from draft PR #39. The parent contains B27 (`08966d6`), Ask Fido integration (`0ff15c8`), and corrected privacy/terms Vercel packaging. PRs #37, #38 and #39 remain draft at baseline.

**Decision:** engineering implementation in progress. **Public legal publication NO-GO, hosted pilot NO-GO and production NO-GO.** Nothing in this report certifies a live customer use case.

## Evidence rules

- **Implemented:** source supports the behavior, not necessarily exercised.
- **Synthetic-verified:** automated unit, PostgreSQL or local browser evidence at the exact commit.
- **Hosted-verified:** authenticated, protected staging execution with deployment ID, identity fixture, request ID and redacted result.
- **Legally approved:** actual owner/counsel approval for exact dated, immutable content; none observed.
- **Production-certified:** all launch requirements independently satisfied and explicitly approved; none observed.

## Current-versus-launch matrix

| Capability | Currently supported / verified | B28 acceptance criterion | Gate |
| --- | --- | --- | --- |
| Marketing home, tour, demo | Site routes, visual tests, lead/categorical form; no private case submission intended | Build output includes and serves every page; all public links and privacy warnings verified on immutable preview | Preview smoke pending |
| Privacy / Terms | `/privacy` and `/terms` are review-only `noindex` drafts; packaging fixed in PR #39 | Actual operator identity, contact, purpose, processor, retention, rights, effective date and counsel approval; consent version exactly matches approved notice | **P0 BLOCKED — owner/counsel** |
| Consent and opt-out | Waitlist/demo consent, version `draft-2026-12-10 (not yet published)`, unsubscribe | Version-specific consent evidence and receipt, revocation, correction and deletion procedures verified; never treat draft as approved | **P0 BLOCKED — policy approval** |
| Staff identity, access and MFA | Supabase/OIDC architecture, firm role checks; local suites and historical protected sign-in proof | Hosted authenticated sign-in/MFA/continuations and negative grants, eight personas plus platform/client, audit evidence | **P0 BLOCKED — approved fixtures** |
| B27 Command Center / Tasks | Implemented and synthetic E2E tested | Hosted authorized priorities, source-linked deadlines, independent decisions, stale/replayed action refusals | **P0 BLOCKED — hosted acceptance** |
| Practices | Estate & Probate, Immigration, Civil Litigation published-config support; synthetic lifecycle tests | Each hosted lifecycle from intake through closeout under appropriate reviewers and client grants | **P0 BLOCKED — hosted acceptance** |
| AI and Ask Fido | 13 governed agent definitions; Ask Fido deterministic, browser-local; AI provider off on staging per previous acceptance | All agents' authority/evidence/AI-off paths tested; never claim active generative AI | **P1 OPEN** |
| Billing and trust | Draft/approval boundaries; live money and signing simulated | Verify provider classifications and human review; real funds only after separate financial controls and contracts | **P0 BLOCKED — provider approval** |
| Documents and portal | Encrypted revisions, tenant restrictions and grants covered by tests | Hosted cross-firm/matter revocation and source revision tests with no real client data | **P0 BLOCKED — hosted acceptance** |
| Runtime & resilience | Serverless cron, alerts, backup scripts, synthetic CI; past intermittent worker test passed rerun | Hosted worker freshness, isolated restore, RTO/RPO evidence, error budget, incident procedures | **P1 OPEN** |
| Privacy/security assurance | Dependency, CodeQL, secrets and container gates present | Real vendor/DPA inventory, scoped external security review, retention, logging, access/deletion requests | **P0 BLOCKED — approvals** |
| Release | Vercel READY previews; project production safety gate preserved | exact commit/preview matches checks; approvals; rollback; owner GO; no unaudited alias switch | **NO-GO** |

## Privacy / legal safeguards that are active, and what they do not do

- Public demo form accepts work email, categorical firm size, demo persona and bottleneck, optional name, explicit contact consent. It does **not** have an open case-narrative field.
- Ask Fido is client-side rule-based guidance. Its warning is not a guarantee of identifying every secret typed by visitors.
- Review drafts are deliberately `noindex,nofollow`, state that they are not legally effective and must not be advertised as effective Terms or Privacy Notice.
- Vercel Build Output API function package must include `privacy.html`, `terms.html`, `index.html`, `tour.html` and the review stylesheet. Past reference IDs `31f616fe-f40c-44d4-8977-481a36899759` and `13c25fb2-a0a4-44bd-a588-8be95faddb63` were confirmed missing-file errors before the packaging fix.
- Never rewrite historical consent records to a new notice version. New effective wording requires explicit approved date/version and future-version capture.

## Execution checkpoints

1. Preserve baseline and test legal bundle contracts, posting methods and disclosures.
2. Run complete CI, focused published-form and browser suite, PG16 migration and negative role tests.
3. Verify on protected immutable Vercel preview: health, ready, landing, tour, demo, privacy, terms, CSS; record HTTP statuses, deployment ID, request IDs.
4. Arrange authorized synthetic hosted identity/MFA, client-portal and three-practice E2E with operator. If inaccessible, record **BLOCKED**, not PASSED.
5. Receive approved legal operator/contact, consent/retention/vendor facts and counsel sign-off; update versioned policy code **only then**.
6. Validate backup/restore and cross-instance cron attribution; independently review security/financial/provider controls.
7. Publish exact-head evidence, defects and GO/NO-GO decisions; **no production or live customer data** without formal approval.

## Source-of-truth handoffs

- `docs/FIDO_LAUNCH_PRIVACY_GATE.md` — outstanding legal/operator obligations.
- `docs/B27_COMMAND_CENTER_ACCEPTANCE.md` — synthetic B27 authorization and workflows.
- `docs/B23_B24_PRACTICE_E2E_ACCEPTANCE.md` — 3-practice configuration tests and hosted blockers.
- `docs/HOSTED_AUTH_CERTIFICATION.md` — identity/MFA evidence and required private operator fixtures.
- `docs/RELEASE_CERTIFICATION.md` — historical tests, limitations and release evidence.

No merge, alias switch, production promotion, policy effective-date assertion, service-provider activation or authorization weakening is included in this batch.
