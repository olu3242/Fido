# B28 hosted acceptance execution matrix — operator handoff

**Status (2026-12-23):** Engineering CI green, canonical staging assigned, but **authenticated hosted acceptance BLOCKED** pending approved synthetic accounts and protected-browser execution. This matrix is not a claim that hosted role or practice tests ran.

**Current canonical staging:** `https://fido-staging-mu.vercel.app`, verified via Vercel Alias API to deployment `dpl_6mjyzJM7cfcW7wxPAAfj1GSqck5W`, immutable URL `https://fido-staging-1t9hb6h0t-eduradiusllc.vercel.app`, commit `f50d4f9af2a290e9bec52e95095454a39f48f22c`, Vercel state READY, project `prj_XS4jNpIEFEVS5OwAR7MB23onAyxi`. Alias reassigned from `dpl_DDRv653gft6DGFtWqUSZLJ1EZxoz` without promoting production.

**Exact-head GitHub CI evidence:** 12/12 completed-success checks; 541/541 app/browser tests and 441/441 PostgreSQL tests passed; 16/16 Vercel packaged-function smoke checks passed (including `/privacy`, `/terms`, disclosure and CSS packaging). These are **not** hosted HTTP or authenticated browser acceptance results.

**Runtime monitoring evidence:** Vercel log query for errors/fatals on the canonical deployment over the latest available 50-minute window returned no matching logs; aggregated project runtime errors for the inspected hour returned none. Limited observation windows and no known authenticated traffic mean absence of logs is not a pass.

**Access boundary:** Protected preview browser execution requires an approved authenticated Vercel session (e.g. same-project short-lived trusted-source identity), followed separately by Fido/Supabase synthetic account + MFA. Never disable protection, export long-lived secrets or reuse the real owner's MFA. Current connected tools do not supply an approved interactive authenticated browser/session, so P0 hosted tests remain BLOCKED.

## Preconditions

- Operator confirms approved synthetic-only database, valid isolated Vercel preview and no production/customer records.
- Keep Vercel deployment protection and MFA on. Authenticate with the approved existing identity provider; do **not** introduce bypass tokens or disabled authorization.
- One controlled synthetic user for each relevant workspace identity (platform operator, owner, manager, responsible lawyer, independent reviewer lawyer, paralegal, intake, finance, portal client). The eight product persona categories include a lawyer category, but independent review requires a second lawyer identity. Record identities by role labels only, never passwords or TOTP seeds.
- Confirm deployed `/healthz`, `/readyz`, migration count, data class and provider modes without logging confidential values.
- Use synthetic firm A and synthetic firm B with one restricted matter and one authorized matter.

## Hosted smoke checks (anonymous)

| Route | Expected | Evidence |
| --- | --- | --- |
| `/` | 200 public site, fictional examples; Ask Fido product-guide scope | HTTP, screenshot, request ID |
| `/tour` | 200, role selection with no elevation | HTTP, keyboard/mobile |
| `/request-demo` | 200, required contact consent, privacy links and confidential-data warning | HTTP, screenshots |
| `/privacy` | 200 review-only, noindex; no claim of an effective legal policy | HTTP + bundle check |
| `/terms` | 200 review-only, noindex | HTTP + bundle check |
| `/assets/legal-review.css` | 200 stylesheet | HTTP |
| POST `/privacy`, POST `/terms` | 405; no side effects | HTTP |
| `/readyz` | 200 only when configured readiness is actually satisfied, otherwise 503 with correct reason | HTTP, redacted JSON |
| Signed-out `/app/command`, `/app/tasks` | Redirect to secure sign-in, never expose matter data | HTTP + screenshots |

## Authenticated eight-persona matrix

For every persona, run sign-in, MFA, authorized landing, explicit unauthorized route, logout, expired/revoked session and audit checks. Expected boundaries:

| Persona | Permitted experience | Must reject |
| --- | --- | --- |
| Platform administrator | Platform operations, authorized lead queue | Firm matters and tenant workspaces without grants |
| Owner | Firm-level queue and authorized analytics | Restricted matters without explicit grant |
| Practice manager | Assign and manage authorized firm work | Lawyer-only final decisions or restricted records |
| Lawyer | Assigned matter, source-linked deadlines and review | Unassigned/restricted matter and self-review where independence required |
| Paralegal | Authorized tasks, documents and handoff | Lawyer-only legal verification and financial postings |
| Intake | Authorized inquiry and personal tasks | Documents/portal/grants and legal decisions without access |
| Finance | Authorized invoices and own tasks | Legal-matter detail/documents without grant; independent trust authorization bypass |
| Portal client | Records under current client grants | Staff Command Center, revoked shares, other clients |

Additional test: separate responsible and independent reviewer lawyers must exercise approve/return/reject and superseded-evidence behavior.

## Three practice end-to-end paths

Repeat each flow with a fresh synthetic matter and current published version: Estate Planning/Probate, Immigration, Civil Litigation.

1. Intake with explicit practice/version selection and same-firm authorization.
2. Conflict review with authorized independent decision.
3. Engagement: exact revision and reviewed evidence; reject stale approvals.
4. Matter opening: verify responsible lawyer and next action.
5. Checklist and task assignments; prerequisite blocking and replay protection.
6. Upload synthetic file; verify encrypted revision, grant and access walls.
7. Candidate date remains informational until assigned lawyer verifies provenance.
8. Governed AI proposal remains inert until eligible human review; retest with AI off.
9. Finance: mock charges/invoices clearly simulated, with required review; no live funds.
10. Client portal: scoped share visible, revoked access immediately removed.
11. Matter closeout refuses unresolved prerequisites; audit and timeline record allowed transition.
12. Fresh login/new server instance preserves expected authorized state and no cross-firm leaks.

## Evidence format

For each scenario record: case ID, commit SHA, deployment ID, environment name, timestamp UTC, synthetic persona/role (not name/email), source route, expected/actual HTTP or UI state, request/trace IDs, screenshot path/hash, pass/fail/blocked and issue URL. No confidential payloads or access credentials in artifacts.

### Required release disposition

- A successful build/CI and anonymous route checks do **not** certify hosted MFA or a full practice lifecycle.
- Any blocked P0 case remains **NO-GO**.
- Approved legal privacy and terms plus recorded policy version are separate prerequisites to commercial publication.
- No alias reassignment, draft merge, security bypass, live provider switch or production promotion without independent authorization.
