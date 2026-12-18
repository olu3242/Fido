# B16–B20 implementation and certification

Assessment: 2026-12-18. Repository: `olu3242/Fido`. Preserved baseline: [draft PR #28](https://github.com/olu3242/Fido/pull/28), `0d72059ccd2c6bb4e9d1b561a403f1ce91c808c7`. Delivery: [draft PR #29](https://github.com/olu3242/Fido/pull/29), branch `feat/b16-b20-certification-closure`, stacked on B15; existing PRs remain unmerged. Implementation commit: `1618a864c64863739d93b811aa47a2078e896005`; browser regression correction: `b9a6789f973b2463a998d99711c47234bb4627f7`.

**Hosted authentication: 0/12 certified; 12 BLOCKED. Protected pilot: NO-GO. Production: NO-GO.** Implementation and local synthetic validation are distinct from authenticated hosted acceptance. The operator agreed to sign in with approved synthetic identities, but the browser tool reported `The browser access host is unavailable`; no authenticated browser handoff could be reached. This is unavailable execution capability, not a refusal by the operator.

## Implemented corrections

| Deficiency | Resulting behavior | Regression evidence |
|---|---|---|
| Ordinary signup tabs shared one legacy PKCE cookie | All new signup flows use independent state-bound cookies; the eight-flow limit applies with or without a protected destination; legacy callbacks remain readable | `supabase_auth`, `auth_continuation_browser` |
| Provider error bodies were unbounded | Both success and error parsing have the same 128 KiB limit; unused rate-limit/server-error bodies are cancelled; provider diagnostics remain private | `supabase_auth` |
| Setup selected an obsolete preview branch implicitly | Preview configuration requires an explicit validated published branch, checks the exact staging project/team, and applies demo sign-in off / email mock / AI off before public Auth entries | `configure_supabase.ps1` syntax/negative checks and actual named-branch configuration; no Auth dashboard write capability is implied |
| Agent evaluation withdrawal was not rechecked after dispatch | Current-version release eligibility is checked before tools, publication and human-approved execution | `agent_certification` |
| Published proposals could outlive matter restriction or source purge | Acceptance rechecks the current matter wall and source availability/revision while holding the relevant locks | `agent_certification` |
| Overlapping worker ticks could duplicate daily events | Transaction-scoped locking serializes daily-event creation; replay and the next day retain their intended behavior | `agent_certification`, real concurrent PostgreSQL |
| Restore trusted an operator's empty-target instruction | Read-only preflight rejects occupied databases, occupied/symlink document stores and storage-mode mismatch before restore; database restore uses one transaction | `ops_readiness`, `serverless` |
| Backups could collide or report success after archive failure | Private unique directories preserve separate recovery points; archive failure propagates as a failed backup | `ops_readiness` |
| Windows recovery cases were skipped despite installed tools | Tests invoke Git Bash explicitly; GNU tar handles drive-letter paths, native psql CR output is normalized, and `.sh` files retain LF on checkout | `ops_readiness`, `serverless`, `.gitattributes` |

No schema migration or replacement application module is required. Existing tenant checks, owner MFA, opaque sessions, version-bound human approvals, `FIDO_E_RELEASE_GATE`, mock customer email and synthetic financial controls remain mandatory.

## Consolidated acceptance matrix

Previous scores are the reconciled scores in the existing feature register, not the superseded 93-point claims. The rubric remains **Functionality 30 + Integration 25 + Testing 20 + Hosted 15 + Operations 10**. No score increases in this phase. `PASS synthetic` means local controlled data/providers only; hosted columns require actual hosted interaction.

| Feature | Previous Score | Verified Score | Local E2E | Hosted E2E | Blocker | Owner | Evidence |
|---|---:|---:|---|---|---|---|---|
| Identity/onboarding | 72 | 72 | PASS synthetic | BLOCKED | Approved browser, confirmation/template inspection, dedicated MFA/recovery and tenant fixtures; identity lifecycle operating evidence | IAM / operator | `identity`, `supabase_auth`, `continuation`, `session_continuation_security` |
| Owner/Manager/Lawyer | 85 | 85 | PASS synthetic | BLOCKED | Real persistent persona sessions and handoffs | QA / Platform | `workspaces`, `security`, `roles_ui`, `tasks_overview`, `serverless` |
| Intake/Paralegal/Finance | 85 | 85 | PASS synthetic | BLOCKED | Approved scoped sessions and hosted collaboration/denial | QA / Platform | `workflow`, `ops`, `billing`, `security`, `serverless` |
| Platform Admin | 85 | 85 | PASS synthetic | BLOCKED | Approved controller MFA session, persona transitions and incident drill | Platform | `platform_access`, `admin_access_http`, `persona_lab`, `serverless` |
| Intake/conflicts | 85 | 85 | PASS synthetic | BLOCKED | Hosted routing, replay and evidence review | Product / QA | `workflow`, `gaps`, `pilot` |
| Engagement/opening | 85 | 85 | PASS synthetic | BLOCKED | Hosted approval/signature/opening; live signing is a separate approval | Legal / Platform | `workflow`, `providers`, `pilot` |
| Matter lifecycle/tasks/deadlines | 85 | 85 | PASS synthetic | BLOCKED | Hosted full transaction chain and candidate-date review | QA / Platform | `e2e`, `pilot`, `workflow`, `ops` |
| Task Overview | 85 | 85 | PASS synthetic | BLOCKED | Hosted owner/manager/lawyer synchronization | QA | `tasks_overview` |
| Client portal | 85 | 85 | PASS synthetic | BLOCKED | Approved client session, persistent sharing/revocation and notices | Privacy / Platform | `portal*`, `serverless` |
| Billing/payments | 85 | 85 | PASS synthetic | BLOCKED | Hosted synthetic financial review; live provider approvals remain separate | Finance / Legal | `billing`, `e2e`, `pilot`, `providers` |
| Trust accounting | 85 | 85 | PASS synthetic | BLOCKED | Hosted synthetic reconciliation; live funds remain unauthorized | Finance / Legal | `trust*`, `portal_trust`, `pilot` |
| AI workforce (13 agents) | 82 | 82 | PASS mock model | BLOCKED | Hosted queues/live-model certification; generic source snapshots and strict spend reservation remain withheld functionality | AI governance | `agents`, `agent_certification`, `pilot`, `providers` |
| Migration | 85 | 85 | PASS synthetic CSV | BLOCKED | Authorized hosted rehearsal and source export | Product | `migrate`, `migrate_ops` |
| Reporting | 85 | 85 | PASS synthetic | BLOCKED | Hosted exports/scheduled sampling | Product / Platform | `gaps`, `commercial` |
| Platform operations | 78 | 78 | PASS local drills | PARTIAL HTTP; recovery BLOCKED | Recurring cadence history, hosted durability/restore/PITR, alert routing and recovery measurements | Operations | `ops_readiness`, `serverless`, sanitized observations below |
| Public experience/docs | 90 | 90 | PASS synthetic browser | PARTIAL HTTP | Hosted device/browser acceptance, approved notices/photo rights | Product / Legal | `public_conversion`, `docs_center`, `landing` |
| Request a Demo persona experience | 90 | 90 | PASS synthetic browser | PARTIAL HTTP | Hosted interaction/device acceptance and approved notice | QA / Privacy | `request_demo` |
| Demo lead conversion/qualification | 85 | 85 | PASS synthetic | BLOCKED | Authenticated hosted submission/qualification and external delivery/retention approval | Product / Privacy | `demo_leads` |
| Landing/preserved tour | 90 | 90 | PASS synthetic browser | PARTIAL HTTP | Hosted browser/device review | QA | `landing`, `public_conversion` |

All rows below 90 retain their precise missing acceptance above. Feasible control defects were corrected in this phase; missing browser/admin capability, approved identities, external provider/legal decisions, hosted recovery environments and independent review cannot be replaced by local test results. Identity remains 24/20/20/0/8, application rows 30/25/20/0/10, AI 27/25/20/0/10, operations 30/20/20/0/8, and public rows 30/25/20/5/10. Hosted stateful credit remains zero.

## Twelve hosted authentication paths

| # | Path | Hosted result | Required evidence / owner |
|---:|---|---|---|
| 1 | Landing → sign-in → workspace | BLOCKED | Available browser and approved identity/password/MFA; operator |
| 2 | Protected deep link → MFA → intended destination | BLOCKED | Real continuation, rotation, authorized destination; operator / QA |
| 3 | Confirmation → Supabase callback → Fido MFA → intended destination | BLOCKED | Inspected callback/template and approved invited identity; Supabase admin / operator |
| 4 | Invalid password → retry → continuation | BLOCKED | Real failed/retried sign-in; operator |
| 5 | MFA enrollment/challenge | BLOCKED | Dedicated approved unenrolled identity/factor; never reset the current owner's enrollment; IAM |
| 6 | Recovery-code authentication | BLOCKED | Dedicated authorized unused code, one-use/replay proof; IAM / operator |
| 7 | Expired session → reauthentication | BLOCKED | Controlled hosted session expiry and original destination; QA |
| 8 | Independent tabs | BLOCKED | Two real browser flows, cookies and distinct destinations; QA |
| 9 | Firm selection/current membership | BLOCKED | Approved supported tenant identity/memberships; IAM / Platform |
| 10 | Restricted/unauthorized destination | BLOCKED | Scoped identity, current resource/RLS denial and cross-tenant attempt; QA |
| 11 | Logout/invalidation | BLOCKED | Real logout and old-proof rejection; operator / QA |
| 12 | Platform persona transition/return | BLOCKED | Approved MFA controller, explicit POST and current-role checks; Platform |

### Current configuration evidence

The connected RelayGrid account confirms **FIDO AI**, project `liuysrdrxiksfgneprhs`, **ACTIVE_HEALTHY**. Public settings returned HTTP 200 with email sign-in/signup enabled and confirmation required. A fixed-invalid-token diagnostic on 2026-12-18 retained B15's callback path and `state` query key. This supersedes the earlier localhost/old-preview fallback observation for that error path only. It does not reveal the configured allowlist/template or certify successful confirmation.

The actual new branch alias was read from Vercel deployment metadata. Its fixed-invalid-token callback probe at 23:17:48 UTC fell back to the B15 origin/root, discarding the requested callback/state. The connector exposes project/database tools but no Auth URL/template management operation, and the browser host remained unavailable on a second direct visible-tab attempt. No Supabase Site URL, redirect list or template was changed; no management credential was available in the workspace. Do not infer missing approval when the immediate missing resource is administrative/browser capability.

The callback entry must use the observed staging alias plus `/app/auth/supabase/callback?state=*`, preserving approved existing entries and avoiding host/path wildcards. Inspect Confirm signup's `{{ .ConfirmationURL }}` verification link; a raw `.RedirectTo` link alone is not verification. Site URL changes require inspection of the actual current value and are not inferred from a negative probe. See [Supabase redirect documentation](https://supabase.com/docs/guides/auth/redirect-urls).

Exact entry prepared for the authorized FIDO AI administrator, in [Auth URL Configuration](https://supabase.com/dashboard/project/liuysrdrxiksfgneprhs/auth/url-configuration):

```text
https://fido-staging-git-feat-b16-b20-certification-8ab495-eduradiusllc.vercel.app/app/auth/supabase/callback?state=*
```

The operator agreed to verify/save that callback and template; completion has not been confirmed. Until actual configuration/template inspection and a successful browser confirmation are available, this path stays BLOCKED.

## Eight personas and the full matter lifecycle

| Persona | Executed local scope | Hosted result |
|---|---|---|
| Owner | Workspace/policy access, restricted wall, current session and cross-firm denial | BLOCKED |
| Manager | Staffing/routing, tasks, scoped proposals and handoffs | BLOCKED |
| Lawyer | Conflict/engagement, evidence revision, candidate deadline verification and closure | BLOCKED |
| Intake | Inquiry creation, deduplication, scoped queue and legal-action denial | BLOCKED |
| Paralegal | Assigned tasks/documents, draft/review handoff and restricted access | BLOCKED |
| Finance | Invoice/payment review, independent synthetic trust approval and role denial | BLOCKED |
| Client | Explicit portal grants, own documents/tasks/messages, consent and revocation | BLOCKED |
| Platform Admin | Provider binding/MFA session, metadata-only administration and explicit persona return | BLOCKED |

Shared evidence: `workspaces`, `security`, `platform_access`, `persona_lab`, `portal*`, `serverless`, and the local browser suites. Serverless tests replace application instances against the same isolated PostgreSQL database and check encrypted storage, all eight session types, grant revocation and deactivation. These are local persistence tests.

Together, `e2e` and `pilot` cover **Intake, Conflict, Engagement, Matter Opening, Tasks, Documents, Deadlines, Client Collaboration, Billing, Financial Review, Closure and Retention** on synthetic matters. The integrated pilot bills before portal collaboration and rejects its candidate deadline at closure; positive lawyer verification of a critical deadline is separately exercised by `workflow` / `ops`. These tests exercise current evidence, reviewer independence, handoff state, persistence, replay, audit, recovery and exceptions using fictional data and mock financial/signing providers. No actual client information, payment or trust fund is used. The same hosted lifecycle is BLOCKED by approved browser/identity access and hosted transaction evidence.

## Thirteen-agent certification

Each row is covered by the existing integrated `pilot` journey and declared evaluation cases, with shared governance, lease, cancellation, usage, evidence and retry checks in `agents` / `agent_certification`. Local result: **PASS with mock model**. Hosted/live-model result: **BLOCKED for all 13**.

| Agent | Permitted triggers | Proposal and human boundary |
|---|---|---|
| Intake | `inquiry.created` | Route suggestion; eligible manager/owner accepts |
| Conflict | `conflict.searched` | Summary only; lawyer decides conflict |
| Engagement | `conflict.cleared` | Draft only; lawyer authorizes current engagement |
| Matter | `matter.opened` | Task checklist; authorized staff accept |
| Deadline | `document.uploaded`, `document.revised` | Revision-linked candidate; lawyer verifies critical date |
| Document | `document.uploaded`, `document.revised` | Summary; source access/revision and human review |
| Billing | `billing.time_recorded` | Invoice draft; responsible lawyer still approves |
| Trust | `invoice.sent` | Transfer proposal; separate independent approval/posting |
| Communication | `portal.message_received` | Reply draft; current consent and authorized staff send |
| Compliance | `matter.closing` | Blocker flag; responsible lawyer closes |
| Firm intelligence | `schedule.daily` | Informational workload insight; owner/manager review |
| Migration | `migration.staged` | Mapping suggestion; no cutover/authority tool |
| Onboarding | `firm.updated`, `office.added`, `practice_area.set` | Setup checklist; owner controls setup |

New regressions cover evaluation failure after queueing, during a model call, after publication, source purge and newly restricted matters. Concurrent scheduler replay is exercised on real local PostgreSQL; this is not recurring hosted scheduling evidence. Generic informational source snapshots, strict provider spend reservations, provider invoices and independent live-model adversarial assessment remain unverified; no extra functionality credit is claimed.

## Email, workers, recovery and SOC 2

Resend remains selected but **customer email is mock-only**. Customer origin/domain/sender/reply-to remain unset. The hosted `/readyz` reports email/payments/signing/AI as mock adapters, PostgreSQL encrypted storage, and Supabase identity. Hosted email delivery and a real Supabase confirmation are separate unexecuted checks; a template preview/provider redirect is never delivery evidence. Existing branded templates, retry/consent and accessibility tests remain part of regression coverage.

B15 protected staging returned `/healthz` 200 (`db: pg`), `/readyz` 200 (34 migrations, restricted `fido_staging_runtime`, no dead letters) and branded `/app/sign-in` 200. Readiness included an actual last-success freshness value and daily schedule `17 7 * * *`. This is a latest-success observation only: a three-day Vercel log query was rejected because Hobby retains one hour, and a corrected 30-minute cron query returned no matching logs. Neither result establishes recurring cadence, absence of older runs, or recovery under hosted worker failure.

Recovery runs use a loopback-only isolated PostgreSQL 18 cluster, fictional records and separately encrypted documents. The shipped scripts exercise local-files and database-blob backup → new empty database/store → integrity verification. Occupied-target, mode-mismatch, checksum and archive-failure denials preserve existing sentinels. Database restore is transactional; DB plus local files are not one atomic resource. Operators must quiesce local storage changes and isolate recovery targets. Local elapsed times are diagnostics, not hosted RTO/RPO or PITR certification. Hosted restore remains BLOCKED without an approved isolated recovery target/run and key custody. See [RUNBOOK.md](RUNBOOK.md).

Both recovery modes verified 11 documents. Local PG18 restore+verification took 16.559s (local files) and 34.266s (PostgreSQL blobs); Linux PG16 CI at `1618a86` measured 2.022s and 1.804s respectively, with neither test skipped. Different hosts and test scheduling make these diagnostics unsuitable as a hosted recovery service commitment.

SOC 2 gaps remain in the existing [readiness register](SOC2_READINESS_REGISTER.md), [control matrix](SOC2_CONTROL_MATRIX.md), [evidence register](SOC2_EVIDENCE_REGISTER.md) and [remediation plan](SOC2_REMEDIATION_PLAN.md): management/policy adoption, named accountable owners, access/JML reviews, vendor/privacy contracts, hosted monitoring/DR evidence, independent security assessment and CPA examination. Current readable GitHub rulesets were empty; the connector cannot read classic protection (403), while the authenticated CLI returned 404 `Branch not protected` for `main`. No enforcement was changed. Engineering tests are not SOC 2 attestation.

## Validation, delivery and release decisions

Final integrated counts, source/CI and preview provenance are recorded here when observed. Superseded local failures from the recovery-script corrections are retained in ignored development logs; they are not presented as successful final verification.

| Verification | Observed result |
|---|---|
| [Push CI #161](https://github.com/olu3242/Fido/actions/runs/50408718883), source `b9a6789` | 454/454 application tests; 361/361 PostgreSQL 16 list; 10/10 smoke; zero failures/skips. All five jobs pass: tests, dependency audits, full-history Gitleaks, container/runtime/Trivy, CodeQL |
| [PR CI #162](https://github.com/olu3242/Fido/actions/runs/50408726528), merge `27693e78d3600d488358732a957921ecf57d3ec4` | 454/454 application tests; 361/361 PostgreSQL 16 list; 10/10 smoke; zero failures/skips; all five jobs pass |
| Full source and merge CodeQL | Analysis `2440246201` at source `b9a6789` and `2440246296` at the merge above each report zero findings and no analysis error; open-alert queries for both refs return zero |
| Separate [Advanced Security CodeQL check](https://github.com/olu3242/Fido/runs/155529963458) | SUCCESS; not inferred merely from a successful upload. Source currently has 12 successful checks |
| Focused local checks | 62/62 authentication/security cases; 9/9 continuation Chromium journeys; corrected admin-browser + Supabase suite 22/22; agent/PILOT suite 22/22 on PG; embedded agent boundaries 12 pass / 1 correctly PG-only skipped. Subsets overlap; do not add them to full totals |
| Windows development all-files run | 452/453 passed, one stale shared-cookie assertion, zero skips; launched before the final overlap test was added. That assertion was corrected in `b9a6789`, passed in the 22-case rerun, and is covered by the complete green source/merge CI above. This intermediate run is not reported as a clean final all-files run |
| Type/docs/branding/build | TypeScript passes; 62 articles / 19 screenshots, zero errors/warnings; landing build 76 files; Vercel build passes; local smoke 10/10. Original branding/assets are preserved and exercised by existing browser coverage |
| Earlier source CI retained | `1618a86` push #159 and PR #160 each had the same one stale browser assertion; scans and both Linux recovery drills passed. No test was removed, skipped or weakened to clear it |
| Protected persistent source preview | [Sign-in](https://fido-staging-git-feat-b16-b20-certification-8ab495-eduradiusllc.vercel.app/app/sign-in); immutable `https://fido-staging-r9hbvxg1g-eduradiusllc.vercel.app`, deployment `dpl_AWXT9ZUvLLWzJDNP6efhkVsKncs2`, READY at `b9a6789`, Preview target. `/readyz` 200 with Supabase, encrypted PostgreSQL, mock email/payments/signing, AI off; demo sign-in is disabled |
| Storefront source preview | `https://fido-qsmkv5jvx-eduradiusllc.vercel.app`, deployment `dpl_5J6YFPVwQKbKeG9SawujBwHgh1FN`, READY at `b9a6789`, Preview target; not persistent application certification |
| Delivery | [Draft PR #29](https://github.com/olu3242/Fido/pull/29), based on preserved B15. The report/index commit changes documentation only; the PR's current-head checks and immutable deployment metadata identify that final delivery head separately from the validated implementation source above |

[Source provenance artifact](https://github.com/olu3242/Fido/actions/runs/50408718883/artifacts/17276057378): 414 scoped source files at `b9a6789`; GitHub artifact digest `sha256:1cc6c47d5263114e73a14d6b572fbd48202b267542513bd6c32ad7597a5efbbf`. [Local/synthetic browser artifact](https://github.com/olu3242/Fido/actions/runs/50408718883/artifacts/17277335145): `sha256:05a1d6179a669996ed85fce1c3d623c876359ba88ccc03edd6a1d190a85bbae8`. These are engineering provenance with 30-day retention, not hosted transactions or independent attestation.

Sanitized hosted observations: [evidence/b16-b20/observations.json](evidence/b16-b20/observations.json). It contains no session values, credentials, provider diagnostic bodies, customer data or private database URLs. Local test logs are under ignored `dist/b16-b20/`; do not recursively archive earlier PostgreSQL directories, which contain local test credentials.

| Gate | Decision | Exit |
|---|---|---|
| Engineering implementation | GO for synthetic engineering review | Full source/merge CI and security pass; normal draft-PR review remains |
| Protected persistent pilot | NO-GO / BLOCKED | Available approved browser/identities; actual 12 paths, eight personas, lifecycle, recurring worker and hosted recovery evidence |
| Production/live providers/live funds | NO-GO | Pilot acceptance plus existing release/privacy/vendor/legal/financial approvals |

No merge, production promotion, live customer email, live financial effect, MFA bypass/reset, broad callback wildcard or claim of hosted certification is part of this delivery.
