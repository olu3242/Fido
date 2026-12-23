# B28 hosted acceptance execution matrix — operator handoff

**Status:** BLOCKED pending approved synthetic hosted accounts and protected-browser execution. This matrix is not an executed test report.

**Immutable preview at baseline:** `https://fido-staging-f7d5s747t-eduradiusllc.vercel.app` (commit `f4336319c3a68fa05bcb6358b9a517557e4e7bc9`, deployment `dpl_8xdjADHiWDthLJbS7g4WzHZhFknj`). Re-check against latest exact head prior to execution.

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
