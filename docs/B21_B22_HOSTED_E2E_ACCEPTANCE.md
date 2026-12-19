# B21–B22 consolidated implementation and hosted E2E acceptance

Assessment: 2026-12-19. Repository: `olu3242/Fido`. Preserved baseline: [draft PR #29](https://github.com/olu3242/Fido/pull/29), `0031ca88379845dba26a63e4b33b1b52a8d62b33`. Delivery: [draft PR #31](https://github.com/olu3242/Fido/pull/31), implementation branch `feat/b21-b22-certification`, initial source `c6d2cdfc2e51b0d09f3727ed2977ae53d466f9bf` plus worker correction `39b7d5d15da5fc3d5db4fc8ceab14fafe19c3e42`. Existing PRs and all 34 migrations remain preserved.

**Hosted authentication: 0 PASS / 0 FAIL / 12 BLOCKED. Protected pilot: NO-GO. Production: NO-GO.** Code, synthetic tests, operator-reported configuration and independently observed hosted behavior are separate evidence levels. No hosted feature credit is awarded for deployment readiness, unsigned HTTP responses or local synthetic tests.

## Canonical environment and configuration

| Resource | Verified evidence | Limit |
|---|---|---|
| Requested protected staging origin | `https://fido-staging-git-feat-b16-b20-certification-8ab495-eduradiusllc.vercel.app` | Still serves B16–B20 source `0031ca8`; not the new implementation |
| Pinned baseline deployment | `dpl_4C8EP4qZqMhSAy262XD4re1Vre2x`, immutable `https://fido-staging-g0fzxyyqs-eduradiusllc.vercel.app`, READY, Preview target | Do not substitute a project's unrelated latest deployment/branch |
| Staging project/team | `prj_XS4jNpIEFEVS5OwAR7MB23onAyxi` / `team_zNHlJbJHa4YZFwN4p9lcHzEH` | Root `.vercel/project.json` links to the separate storefront project; operational commands explicitly select staging |
| Database and storage | Baseline `/readyz` 200: PostgreSQL, 34 migrations, restricted `fido_staging_runtime` member of `fido_app` only, encrypted PostgreSQL documents, zero dead letters | Availability/configuration observation, not authenticated persistence or restore certification |
| Supabase | RelayGrid confirms FIDO AI `liuysrdrxiksfgneprhs`, ACTIVE_HEALTHY; public Auth settings 200, email sign-in/signup enabled, confirmation required | Connector has no Auth URL/template/SMTP administration operation |
| Restored code candidate | `dpl_5RUnF9DP311kETq3Xjtqi3Y6RFuD`, immutable `https://fido-staging-6ke9dltp6-eduradiusllc.vercel.app`, READY Preview at `39b7d5d`, daily cadence/inactive after verified cleanup | Separate origin and source; never transfer a B16 cookie/PKCE flow to it |
| New branch configuration | Existing setup script explicitly configured only `feat/b21-b22-certification`: demo sign-in off, customer email mock, AI off, existing correct public Auth URL/key | No Site URL/template/SMTP setting, production environment, secret or owner factor was changed |

The candidate's observed branch alias is `https://fido-staging-git-feat-b21-b22-certification-eduradiusllc.vercel.app`. Its confirmation path needs separately verified exact allowlisting at `/app/auth/supabase/callback?state=*`; the operator's B16 verification does not automatically cover this different origin. Password sign-in, email confirmation and derived persona authentication must be reported separately.

The operator confirmed on December 19 that the exact callback and signup template are saved and verified:

```text
https://fido-staging-git-feat-b16-b20-certification-8ab495-eduradiusllc.vercel.app/app/auth/supabase/callback?state=*
Confirm signup verification action: {{ .ConfirmationURL }}
```

This is **operator-verified configuration**, not an agent dashboard inspection or successful email confirmation. The fresh fixed-invalid-token diagnostic at `2026-12-19T06:55:58Z` returned 303 to B15's origin/root, omitting the requested callback/state. Preserve that observation without declaring the operator's settings wrong: a negative error path cannot certify the successful verification path or independently reveal the allowlist/template. Do not silently change Site URL, use host/path wildcards, or replace `.ConfirmationURL` with a raw `.RedirectTo` action. Actual confirmation → callback → MFA → authorized destination remains BLOCKED.

Browser recovery was attempted through the browser bridge, installed native windows and the Supabase app. The bridge reports `The browser access host is unavailable`; native Supabase capture reports a minimized window, blank Chrome capture fails accessibility, and native launch/capture could not produce a usable handle. The final verified-app launch expired with `unknown or expired node_repl continuation`; no UI action is inferred to have completed. Initial literal-target selection requests were rejected by automatic review; fresh inventory selection cleared target provenance, but execution/capture still failed. The operator then explicitly requested Playwright with manual sign-in. The first isolated browser remained at Vercel SSO despite an operator workspace report; that report was not corroborated in that context. It timed out and removed its temporary profile.

**Browser capability is now recovered to the actual Fido sign-in page.** The existing CLI login supplies a current development OIDC token for the exact staging project/team. Chromium applies it separately to requests for the approved B16 origin only, including each redirect; no global header or protection configuration change is used. A first routing attempt still reached SSO and was closed with profile cleanup; the corrected request-scoped attempt observes HTTP 200, Fido's password form and `/app/sign-in` with a continuation marker after starting `/app/tasks`. The operator has been asked to enter credentials privately and stop at the existing MFA challenge. An authenticated workspace and completed flows are still unobserved at this capture. No profile copying, automatic credential entry, password manager, page-text capture, cookie-value export or long-lived bypass secret is used. Presence metadata alone never certifies authentication.

The early handoff helpers queried cookies at the origin root, which can omit `Path=/app` cookies. Their negative cookie flags are **inconclusive**, not proof of session absence; acceptance decisions above rely on the observed pages/forms and unexecuted flows. Those contexts closed and removed their temporary profiles. A fresh, independently reviewed helper (83 offline checks) now queries the actual application/portal paths: the sign-in page is HTTP 200 and its continuation cookie is observed as Secure, HttpOnly, SameSite=Lax, `Path=/app`. It can privately compare owned-session rotation or test logout rejection without exporting cookie values, but no private snapshot/comparison/replay command has run. It supplies only this sign-in-page/cookie observation, not a completed authentication result; private operator sign-in/MFA remains pending.

The access method uses [Vercel Trusted Sources](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/trusted-sources) and [Chromium's per-request header overrides](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/Fetch.pdl); no Trusted Sources rule was added or broadened.

## Reproduced implementation defects and corrections

| Priority / deficiency | Implemented behavior | Executed regression |
|---|---|---|
| P1: simultaneous first-time MFA pages raced delete/insert, causing PostgreSQL `23505` and replacing pending setup | Atomic pending-factor creation/reuse; confirmed factors remain untouched | `identity`: concurrent HTTP setup pages, stable pending factor, active-factor and session-rotation protection |
| P1: a document revised/purged during a model call could still publish old content | Locked publication rechecks declared document identity, matter, availability and exact revision; stale job is cancelled before proposal publication | Two baseline failures reproduced; `agent_certification` covers revision and purge during execution |
| P1: usage-bearing refusal/empty provider completions lost their reported tokens | A typed completion failure carries reported tokens; runtime records static-price estimated usage; timely refusals/empty output go to manual review instead of automatic provider retry | Three baseline failures reproduced, including late completion accounting; local/stub provider only |
| P1: intentional AI-off mode threw after leasing a job, leaving it running until lease expiry | Disabled processes hold pending outbox/jobs before dispatch or lease, record an idle heartbeat, and fence cleanup of a previously held lease; injected models cannot bypass the hold | Reproduced orphaned `running` job, then five new regressions cover queued work, cleanup/generations, configuration failure and late usage without publication |
| P1: startup fixture evaluations interpreted AI-off as failed global safety cases | Deterministic fixture evaluations use the explicit existing mock independently of execution configuration; actual job generation remains disabled | All fixture cases pass with AI off and provider requests forbidden |
| P1: verified deadlines had no authorized completion path and permanently blocked closure | An assigned eligible lawyer explicitly records completion against reviewed source/revision and a 10–1000-character note; reminders cancel and audit persists | Positive HTTP verify → complete → close → retention, role/resource/CSRF/replay/source denial and one audit effect |
| P1: candidate decision was only TypeScript-cast, accepting an undeclared runtime `done` value | Runtime allowlist permits only verify/reject; candidates cannot enter completion through that endpoint | Candidate bypass regression in `workflow` |
| P1: revised/purged source could leave the verified record unresolvable | An attempted completion against genuinely unavailable/changed evidence persists an audited invalidation and directs fresh candidate/lawyer review; it never records completion | Source replacement, persisted refusal, fresh candidate review/completion and closure; purge covered separately |
| P1: confirmation/completion/reminder delivery could acquire rows in conflicting order | Confirmation locks matter before deadline; completion uses a compatible matter lock that still serializes writers while allowing notification foreign-key checks | Both deterministic real-connection `40P01` reproductions now complete without deadlock; two permanent PG regressions pass |
| P1: a checksum manifest could omit the database or document archive and still pass the shipped restore preflight | Exact fixed-name coverage is required, with one database entry and the archive entry iff present; incomplete/duplicate/unexpected lists fail before database access | Local synthetic omission/duplicate failures, untouched target sentinels, both full 11-document recovery modes |
| Evidence clarity: shared worker freshness was easy to mistake for branch certification | Vercel worker checks expose `evidence_scope=shared_database`, `schedule_state=not_checked`; shared queue availability semantics remain intact | Two Preview identities see the same database-wide success without claiming either branch's schedule was checked |

No new provider activation, autonomous legal/financial authority or replacement module was added. Original branding/accessibility, human approvals, current tenant/matter restrictions and `FIDO_E_RELEASE_GATE` remain mandatory.

## Twelve authentication paths: expected versus actual

Every hosted row is BLOCKED at this capture: the approved isolated browser now reaches Fido's actual sign-in form, but an authenticated Fido context and the required flows remain unobserved. The earlier operator workspace report was not corroborated in its SSO-only context; a fresh private Fido/MFA handoff is pending in the recovered context. Configuration reported by the operator is not counted as an authenticated test. No hosted screenshots were captured; local Chromium screenshots in `dist/` and CI artifacts are synthetic and are never substituted for these rows.

| # | Path and expected behavior | Actual hosted result / missing evidence | Owner |
|---:|---|---|---|
| 1 | Signup/sign-in → MFA → permitted workspace | BLOCKED: actual sign-in form HTTP 200 is observed; real sign-in/MFA/final workspace remain unobserved | Operator / QA |
| 2 | Protected deep link → MFA → exact original authorized destination | BLOCKED: `/app/tasks` → sign-in with continuation marker and scoped Secure/HttpOnly/Lax cookie observed; authenticated continuation/rotation and return remain unobserved | Operator / QA |
| 3 | Real email confirmation → exact callback/state/PKCE → MFA → target | BLOCKED: operator reports callback/template verified; successful email/callback remains unobserved | Supabase admin / operator |
| 4 | One invalid password → generic error → valid retry retains destination | BLOCKED: actual Fido password/retry flow unobserved in the isolated context | Operator |
| 5 | Dedicated test identity enrolls/challenges MFA; pending session cannot authorize protected work | BLOCKED: dedicated approved enrollment fixture/factor and actual MFA journey needed; existing owner MFA is preserved | IAM / operator |
| 6 | Dedicated recovery code works once; reuse in a new pending session is denied | BLOCKED: unused approved code and private replay observation needed | IAM / operator |
| 7 | Controlled server-side session expiry forces reauthentication | BLOCKED: approved session whose expiry can be controlled; deleting browser cookies is insufficient | IAM / QA |
| 8 | Two independent tabs retain distinct signup/navigation proofs; pending MFA setup remains stable | BLOCKED: hosted two-tab observation absent; local concurrency regressions pass | QA |
| 9 | Existing provider-backed, non-demo multi-firm identity selects only current memberships | BLOCKED: approved supported tenant fixture unavailable; platform/demo personas cannot certify this path | IAM / Platform |
| 10 | Restricted/cross-tenant matters, documents, search and exports deny unauthorized access | BLOCKED: approved scoped hosted session/fixtures and actual content/denial evidence needed | QA / Security |
| 11 | Logout/revocation immediately rejects old session/proof | BLOCKED: controlled hosted session and private replay harness needed | IAM / QA |
| 12 | MFA Platform Admin explicitly switches/returns; controller revocation ends derived access | BLOCKED: actual controller/switch/return flow unobserved; independently authenticated staff/client paths remain separate | Platform / operator |

## Operator-assisted acceptance procedure

Use approved fictional identities and fixtures on **one explicitly selected origin/source at a time**. Capture UTC time, origin, deployment/SHA, fixture alias (not a real person's identity), expected/actual behavior, status, sanitized audit reference and screenshot filename. Redact complete callback queries, URL tokens, cookies, passwords, MFA material and recovery values. Do not export HAR files, request bodies, browser storage or credential-bearing logs. A screenshot of a sign-in page or redirect is not a PASS.

1. Start `/app/sign-in`; normal staff/provider flow is POST `/app/auth/supabase/sign-in` → `/app/mfa` → the permitted workspace. For a deep-link test, begin with `/app/tasks` or an approved `/app/matters/<fixture>` and observe `/app/continue` restoring that original destination after MFA.
2. For confirmation, use a dedicated approved invited identity and initiate POST `/app/auth/supabase/sign-up` in the same context that will open the real confirmation email. Observe the fixed callback origin/path, then redact the **entire query**. Verify code/state/PKCE consumption by the successful final flow and replay denial; never transplant cookies from another origin.
3. Deliberately enter one wrong password, then retry correctly. Record only generic error/success and destination outcomes. Do not brute-force credentials or alter rate limits.
4. For enrollment, use a dedicated unenrolled identity at `/app/mfa`, POST `/app/mfa/enroll`; privately retain its recovery material. After a new sign-in, POST `/app/mfa/verify` challenges the factor. Recovery codes use that same verify route; record accepted/rejected booleans when an unused code is consumed and then replayed in a separate pending session. Never reset the existing owner factor.
5. An authorized administrator expires/revokes **only the specifically approved synthetic session**, or waits for natural expiry. Reopen the protected destination and verify fresh authentication/current permissions. Cookie removal does not establish server expiry. Run independent two-tab signup/deep-link cases with distinct targets.
6. `/app/firm` GET/POST requires an existing active/onboarding, non-demo membership fixture with an actually supported provider binding. Do not create ad hoc memberships or use a platform persona to force this row green. Test foreign/revoked selections and restricted resources/search/export under the real scoped sessions.
7. POST `/app/sign-out` (client: `/portal/sign-out`), then use an approved private harness to verify the old proof is rejected. Separately revoke the approved fixture's access and observe denial on the next request. Do not print replay material.
8. A real approved MFA platform controller uses `/app/platform/personas` and explicit POST `/app/platform/personas/switch`. Capture staff/client workspace results and return behavior; label these **derived hosted synthetic personas**, separately from independent staff/client authentication. Client normal authentication uses `/portal/sign-in` → `/portal/accept` and application email; with customer email mock-only, it needs an already approved synthetic link/session fixture or remains BLOCKED.
9. For each of the eight personas below, perform the permitted actions and denied cross-tenant/restricted cases, refresh/reopen independent requests, revoke an approved grant/session and verify its next use fails. Capture database/audit read-back via the authorized administrator without exposing customer data.
10. Execute the lifecycle below with independent human reviewers, synthetic signing/money, source revision replay/denial, and actual persisted state/audit evidence. An administrator validates authorized persistence across replacement deployments. Do not restore over staging or change a production release flag to manufacture coverage.

An operator result is initially `operator_reported`, with evidence references. Engineering reviews the source/deployment, server-side/audit evidence and required success/denial conditions before marking it independently verified. Missing fixtures, unavailable UI or unexecuted steps remain BLOCKED.

## Eight-persona authorization and workflow matrix

| Persona | Required hosted acceptance | Executed local evidence | Hosted result |
|---|---|---|---|
| Owner | Authorized workspace/policy CRUD; restricted matter wall; current role, session and tenant denial | `workspaces`, `identity`, `security`, `serverless` | BLOCKED |
| Manager | Intake routing/staffing, task queues, authorized approvals, independence and restricted-detail denial | `workflow`, `tasks_overview`, `agents`, `pilot` | BLOCKED |
| Lawyer | Conflict/engagement/opening, document revision, deadline verification/completion, independent review, closure | `workflow`, extended `e2e`, `ops`, `pilot` | BLOCKED |
| Intake | Inquiry creation/read/update/dedup; assigned queue; legal-decision and foreign-firm denial | `workflow`, `security`, `workspaces` | BLOCKED |
| Paralegal | Assigned task/document work, review handoff, client collaboration, restricted/financial denial | `ops`, `portal`, `security`, `serverless` | BLOCKED |
| Finance | Scoped invoice/payment review, independent synthetic trust reconciliation, no legal document access | `billing`, `trust*`, `e2e`, `security` | BLOCKED |
| Client | Explicitly shared documents/tasks/messages, consent, current grant and revocation; no other client's data | `portal*`, extended `e2e`, `serverless` | BLOCKED |
| Platform Admin | Bound provider/MFA, metadata-only administration, explicit derived persona transition/return and revocation | `platform_access`, `admin_access_http`, `persona_lab`, local browser suites | BLOCKED |

Notifications, audit, current grants, role combinations and instance replacement are covered by those synthetic suites. They are not real hosted persona certification. No hosted memberships or authentication fixtures were manufactured.

## Complete matter lifecycle

The existing `tests/e2e.test.ts` was extended, not duplicated. On one fictional matter it now covers **Intake → Conflict → Engagement → Opening → Tasks → Document upload → Positive deadline verification → Client portal sharing/messages/task completion → Invoice → Synthetic payment/trust reconciliation → Explicit deadline completion → Closure → Retention**, followed by grant revocation and denied document/message reuse.

Retainer funding still occurs before opening, as required by the existing workflow. Finance is refused deadline verification; the assigned lawyer verifies the exact source. An unread client message and the unfinished verified deadline block closure. A human reads the message and records actual completion before closure. Invoice approval, synthetic trust posting and reconciliation preserve reviewer independence; replay creates one effect, mock payment remains `paid_simulated`, and the final integrity/audit checks include the new document/deadline/portal handoffs. Current source changes/purge produce audited invalidation and explicit re-review, rather than a forged completion. The separate `pilot` scenario still covers all thirteen agents on real local outbox events, stale proposals and worker recovery.

Local PostgreSQL execution: PASS. Hosted execution, persistence across real requests/deployments and independent hosted reviewers: BLOCKED. No client information, real payment, live signing or trust fund was used.

## Thirteen agents and automation

| Registered agent | Permitted triggers | Required human/evidence boundary | Local result | Hosted/live result |
|---|---|---|---|---|
| Intake | `inquiry.created` | Routing suggestion; Manager/Owner accepts | PASS mock | BLOCKED |
| Conflict | `conflict.searched` | Summary; lawyer alone decides conflict | PASS mock | BLOCKED |
| Engagement | `conflict.cleared` | Draft; current legal evidence/reviewer approval | PASS mock | BLOCKED |
| Matter | `matter.opened` | Task checklist; authorized staff accept | PASS mock | BLOCKED |
| Deadline | `document.uploaded`, `document.revised` | Exact source/revision candidate; human lawyer verifies/completes | PASS mock | BLOCKED |
| Document | `document.uploaded`, `document.revised` | Current accessible source; human summary review | PASS mock | BLOCKED |
| Billing | `billing.time_recorded` | Draft invoice; responsible lawyer approval remains | PASS mock | BLOCKED |
| Trust | `invoice.sent` | Proposal only; independent approval/posting remain | PASS mock | BLOCKED |
| Communication | `portal.message_received` | Draft only; current grant/consent and authorized human send | PASS mock | BLOCKED |
| Compliance | `matter.closing` | Blocker flag; lawyer retains closure decision | PASS mock | BLOCKED |
| Firm intelligence | `schedule.daily` | Informational workload insight; Owner/Manager review | PASS mock | BLOCKED |
| Migration | `migration.staged` | Mapping suggestion; no cutover/authority tool | PASS mock | BLOCKED |
| Onboarding | `firm.updated`, `office.added`, `practice_area.set` | Checklist; Owner controls setup | PASS mock | BLOCKED |

`agents`, `agent_certification`, `pilot` and `providers` cover evaluation, declared tools, current authorization, evidence, human decisions, audit, stale leases, cancellation/revocation, pause, idempotency, retries and failure recovery. New regressions reject in-flight document revision/purge before publication. Timely provider refusals/empty completions retain **provider-reported tokens and a static-price estimate** and require manual review instead of automatic retry. A late refusal after timeout still records usage but preserves the already-queued timeout retry state; it cannot rewrite a new lease/outcome. Do not claim all late refusals suppress retries. Strict upper-bound spend reservations, provider invoice reconciliation, generic informational source snapshots and independent live-model assessment remain OPEN; AI stays off on staging.

The additional `39b7d5d` correction makes off an intentional **per-process generation hold**: pending events/jobs remain unclaimed, no attempt is consumed, injected models cannot bypass it, and an already-held valid lease is requeued without rewinding its generation or altering a replacement lease. Late reported usage is retained before publication is refused. Invalid model configuration fails before leasing, or fences an already-held job into sanitized manual review. Fixture evaluations remain explicitly mock; they do not activate a provider or certify live quality. Cron records, daily event/usage maintenance and non-agent sweeps may still write. Existing human proposal review retains its evidence, role and release checks. This environment setting does not disable other processes sharing the database.

## Actual hosted worker history and recovery

The worker architecture intentionally drains one shared staging database. `/readyz` availability is not native schedule activation or exact-source worker certification. B21 makes that distinction explicit in the response, without silently changing the shared queue design.

| Scope | Actual evidence | Decision |
|---|---|---|
| Existing normal shared worker `integration/b07-b10-readiness` | Active `sch_01MA0FA50X9F3BEWZM6J7NB0AW`, daily `17 7 * * *`; actual scheduled/succeeded executions `schx_0A4D73M3QRXFAHBY4Z1DWSZ590` at 2026-12-17 07:25:40.125Z, `schx_53QR3T01C64VJEMRJV00DFVVS0` at 2026-12-18 07:25:40.117Z and `schx_3SQHPCBRA62ZQDEY90N95XCEHA` at 2026-12-19 07:25:40.150Z; a manual execution was excluded | PASS for this bounded shared-worker recurrence sample |
| Worker source | Latest normal-worker deployment `dpl_BPw63M6kMaH5PLvk82G3JCkRj1qK`, old `47a69f45575a09eed4a82a59e4da0d3a28469570` | Does not certify B16/B21 controls |
| Requested B16 branch | `sch_01MA5PN50G1SHQS4V2JRK4XFD4`, INACTIVE; inspected bounded history has zero executions | BLOCKED for that branch's current-code recurring worker |
| B21 bounded recurrence | Temporary Preview `dpl_52upgLSUgrxFxDKPDV8xPSmkMiyM` at green `39b7d5d`, `*/15 * * * *` / 2700s, expiring activation. Actual `scheduled`/`succeeded` executions: `schx_0T7VPHEV37NMWZZPMKAK8JYGGN`, fired 07:59:29.143Z; `schx_393K5KBDAG5YYR7RD5RWQ9MBX9`, fired 08:14:29.403Z on December 19. Zero scheduled failures; manual excluded | PASS bounded current-handler recurrence only. Time-correlated shared-database rows 8/9 each record ok, ticks=1, events/jobs/ran=0, no error/budget exhaustion. No all-agent, queue-emptiness or service-SLA claim |
| B21 cleanup | Verified at 08:17:38Z: schedule `sch_01MA6HMQJW5A90HV2FJR76QESM` INACTIVE/daily `17 7 * * *`, no activeUntil; zero temporary branch overrides; same source restored on `dpl_5RUnF9DP311kETq3Xjtqi3Y6RFuD`, READY/200, 90000s freshness, providers mock/AI off | PASS owned cleanup. Normal shared worker stayed ACTIVE with unchanged definition/updatedAt throughout; no shared-worker handoff was performed |
| B21 bounded manual handler | One native invocation on the verified `39b7d5d` Preview branch: `schx_493D0635DXK345NF5MA0FGMYJB`, `invokeSource=manual`, `status=succeeded`, fired at 2026-12-19 07:34:26.521Z, duration metric 323ms. Read-only time-correlated durable cron row `7`: 07:34:28.210–28.267Z, `ok=true`, ticks=1, events/jobs/ran=0, no error/budget exhaustion | PASS only for this idle handler/durable-result sample. No recurrence, queue-emptiness or 13-agent claim; the shared row has no branch/SHA columns |
| Persistent database/docs | Hosted health/configuration read-back plus local independent instance replacement and encrypted document tests | Hosted authenticated durability remains BLOCKED |
| Backup/restore | Fresh loopback PG18, normal durability, synchronous I/O; both storage modes verify 11 documents. Restore+verification: local files 5.885s, PG blobs 13.870s, with omission/duplicate/sentinel denials | PASS local functional drill only |
| Hosted recovery | No approved isolated hosted recovery target/key custody/run was provided; existing staging was not overwritten | BLOCKED; no hosted RTO/RPO/PITR measurement or claim |

The [scoped operational evidence](evidence/b21-b22/operations.json) records timestamps, branch selectors and native results. The modern CLI opened a different device-login context; that login was cancelled. The existing authorized CLI 54 API retrieved history and issued exactly one manual B21 invocation with no retry, leaving both schedule states unchanged during that sample. A separate B21-only expiring 15-minute cadence then produced the two automatic deliveries above. AI off held agent dispatch/leases, so this idle-handler check needed no old-worker handoff or traffic freeze. Only the two new branch cadence entries and B21 activation were changed; cleanup removed/restored them. The [verification record](evidence/b21-b22/worker-verification-plan.md) distinguishes this completed check from the unexecuted future consumer handoff.

Bounded READ ONLY queries through the existing B21 Preview database configuration collected only the time-correlated operational rows/counts, without tenant rows or credential output. That shared schema lacks branch/source columns; native branch history and exact frozen deployment metadata supply separate attribution. B21 modes stayed AI off/providers mock, and correlated rows 7/8/9 each report `ran=0`; other shared consumers are outside that claim. Neither credentials nor raw private logs were copied. Historical B12 scheduled evidence remains historical. Local recovery times and digests do not establish a hosted service commitment. Monitoring/alert routing, governed agent work and hosted failure/recovery still need approved drills and accountable owners.

For hosted recovery, Operations must identify the approved isolated empty PostgreSQL/storage target, permitted synthetic backup and key custodian. Follow the existing [backup](RUNBOOK.md#backup) and [restore/verification](RUNBOOK.md#restore-and-verify) procedures; retain target/source identifiers, timestamped verification and actual recovery measurements. Existing staging must remain untouched. No target or key approval is inferred from a passing local drill.

## Resend and email readiness

Supabase Auth SMTP and Fido application email are different paths. The operator verified the callback and `{{ .ConfirmationURL }}` template, but SMTP host/sender/delivery was not inspected by the agent. Public Auth settings do not expose that private configuration. A real confirmation delivery/callback remains unexecuted.

A read-only Resend domains request returned 200: three account domains, one marked verified, no additional page. Domain names were omitted. No approved Fido sender was identified/configured, so another account domain's verified status does not certify Fido. Customer origin/sender/reply-to remain unset in the local Fido configuration, and observed staging application email remains **mock**. Sender/domain ownership, a matching approved `FIDO_EMAIL_VERIFIED_DOMAIN`, customer origin, reply-to and privacy/vendor authorization must be established before any separately approved live activation. No email, DNS, domain-verification mutation or live provider action was performed.

## Feature scores and P0/P1 register

Rubric: **Functionality 30 + Integration 25 + Testing/Security 20 + Hosted 15 + Operations 10**. Scores are engineering evidence within the existing synthetic scope. No score increase is awarded by this batch; critical control failures override a score until corrected. Public H=5 is retained historical protected public-surface evidence, never an authenticated application pass.

| Feature | Previous | Verified | F / I / T / H / O | Remaining deficiency / accountable owner |
|---|---:|---:|---|---|
| Identity/onboarding | 72 | 72 | 24/20/20/0/8 | Hosted provider/MFA/JML and supported tenant fixtures; IAM/Management |
| Owner/Manager/Lawyer | 85 | 85 | 30/25/20/0/10 | Hosted persona journeys and handoffs; QA/Platform |
| Intake/Paralegal/Finance | 85 | 85 | 30/25/20/0/10 | Hosted scope/CRUD/collaboration; QA/Platform |
| Platform Admin | 85 | 85 | 30/25/20/0/10 | Actual controller MFA, incident/persona drill; Platform |
| Intake/conflicts | 85 | 85 | 30/25/20/0/10 | Hosted routing/replay/legal review; Product/QA |
| Engagement/opening | 85 | 85 | 30/25/20/0/10 | Hosted evidence/approval and separate live signing approval; Legal/Platform |
| Lifecycle/tasks/deadlines | 85 | 85 | 30/25/20/0/10 | Actual hosted chain; completion defect corrected locally; QA/Platform |
| Task Overview | 85 | 85 | 30/25/20/0/10 | Hosted synchronization; QA |
| Client portal | 85 | 85 | 30/25/20/0/10 | Approved client auth fixture/notices and hosted revocation; Privacy/Platform |
| Billing/payments | 85 | 85 | 30/25/20/0/10 | Hosted synthetic review and separate live approval; Finance/Legal |
| Trust accounting | 85 | 85 | 30/25/20/0/10 | Hosted synthetic reconciliation; live funds unauthorized; Finance/Legal |
| AI workforce | 82 | 82 | 27/25/20/0/10 | Strict reservations/generic snapshots plus hosted/live assessment; AI Engineering/Governance |
| Migration | 85 | 85 | 30/25/20/0/10 | Approved source export and hosted rehearsal; Product |
| Reporting | 85 | 85 | 30/25/20/0/10 | Hosted export/schedule sampling; Product/Platform |
| Platform operations | 78 | 78 | 30/20/20/0/8 | Governed current-source job consumer, authenticated durability, alerts, hosted DR; Operations |
| Public experience/docs | 90 | 90 | 30/25/20/5/10 | Hosted device/browser and public approvals; Product/Legal |
| Request a Demo experience | 90 | 90 | 30/25/20/5/10 | Hosted interaction/devices and notice approval; QA/Privacy |
| Demo lead qualification | 85 | 85 | 30/25/20/0/10 | Hosted stateful review/delivery/retention; Product/Privacy |
| Landing/preserved tour | 90 | 90 | 30/25/20/5/10 | Hosted browser/device review; QA |

| Priority | Gap / status | Exit and owner |
|---|---|---|
| P0 | Authenticated hosted 12-path/eight-persona/lifecycle acceptance BLOCKED | Establish the observed authenticated Fido context, execute evidence steps and supply supported approved fixtures; IAM/QA |
| P0 | Production legal/financial/provider authorization remains closed | Separate legal, financial, vendor/privacy and release approvals; Management/Legal/Finance |
| P1 | Reproduced MFA/publication/accounting/deadline/restore/AI-off defects corrected | Final regression/security and draft review; Engineering |
| P1 | Governed current-source job consumer and hosted agent handling remain uncertified | Idle current-handler recurrence has two actual scheduled successes; agent work still needs approved isolation/consumer handoff, fixtures and attribution; Operations / AI Engineering |
| P1 | Auth SMTP and approved Resend sender/delivery unverified | Admin checks private SMTP plus approved sender and controlled delivery; IAM/Privacy/Operations |
| P1 | Hosted durability, monitoring/alerts, restore/PITR/RTO/RPO BLOCKED | Isolated authorized target, keys and measured failure/recovery evidence; Operations |
| P1 | Strict model spend reservation/provider reconciliation OPEN | Engineering design with upper bounds, durable holds and uncertain-result reconciliation; no live activation |
| P1 | Branch enforcement, adopted policies, access/JML reviews, vendor/privacy and independent assessment | Accountable owners and auditable operating evidence; Management/Security/GRC |

## SOC 2 and release decisions

The existing [control matrix](SOC2_CONTROL_MATRIX.md), [readiness register](SOC2_READINESS_REGISTER.md), [evidence register](SOC2_EVIDENCE_REGISTER.md) and [remediation plan](SOC2_REMEDIATION_PLAN.md) remain authoritative. Management must adopt policies, assign actual owners, approve vendor/privacy terms, review access/JML, retain alerts/incident/recovery evidence and arrange independent security/CPA assessment. Engineering tests are not SOC 2 operating effectiveness or attestation; [AICPA's illustrative Type 2 report](https://www.aicpa-cima.com/resources/download/illustrative-soc-2-r-report-with-description-and-assertion) distinguishes management's assertion, the system description, the auditor's report and control-test results. Current authenticated GitHub reads returned empty rulesets and 404 `Branch not protected` for `main`; green CI is not enforced review/protection evidence. No protection rule was weakened or silently enabled.

| Verification | Actual observed result |
|---|---|
| [Source CI](https://github.com/olu3242/Fido/actions/runs/50459877732), `39b7d5d` | 470/470 application tests, 377/377 PostgreSQL 16 list, 10/10 build smoke; zero failures/skips. All five jobs pass: tests, dependency audits, full-history secrets, container/runtime/Trivy and CodeQL; 18/18 fixture evaluations |
| [PR CI](https://github.com/olu3242/Fido/actions/runs/50459882691), merge `9412bc26ff77fe99b5735d64bafade03df0696f0` | Same complete 470/470, 377/377 and 10/10 results, zero failures/skips; all five jobs pass |
| Full source / merge CodeQL | Analyses `2441928438` / `2441928633`, each zero results and empty error; 103 rules, CodeQL 2.27.7. Paginated open-alert counts are zero on both refs |
| Separate [Advanced Security CodeQL check](https://github.com/olu3242/Fido/runs/155697139189) | SUCCESS, separately checked rather than inferred from analysis upload; source and merge analyses are independently verified |
| Integrated local Windows run | 463/463 with fresh PG18 and Chromium, zero failures/skips, 590.9s; ran before the two final deadline-concurrency tests and five AI-off regressions. Final exact-source CI above runs all 470 |
| Final focused local PG18 | Authentication 63/63; agent/provider/PILOT 37/37; final workflow/ops/templates/workspaces/HTTP 58/58; extended lifecycle 1/1; both recovery modes verify 11 documents. These overlapping subsets are not added to complete totals |
| Embedded checks | Authentication 63/63; agent/provider/PILOT 36 pass / one intentionally real-PG-only skip. The two added deadline overlap tests require real connections and are explicitly PG-only; all execute with zero skips on CI |
| AI-off follow-up local checks | Five new focused regressions pass; broader agents/providers/PILOT/serverless/ops: 55 pass, four explicitly PostgreSQL-only skips, zero failures. Exact-source PostgreSQL CI above executes the complete list with zero skips |
| Type, docs, brand and build | TypeScript passes; 62 articles/19 screenshots, zero errors/warnings; landing build 76 files; Vercel build passes; local smoke 10/10. Existing brand, responsive and accessibility/browser checks remain in the full suite |
| Delivery | [Draft PR #31](https://github.com/olu3242/Fido/pull/31), stacked on preserved PR #29. Implementation `c6d2cdf` plus worker correction `39b7d5d`; report/index commits are documentation/evidence-only. Final delivery-head CI/deployments are distinguished from this validated implementation source in the PR's exact delivery references |

[Source artifact](https://github.com/olu3242/Fido/actions/runs/50459877732/artifacts/17298393747) at `39b7d5d`: digest `sha256:11684ba7b24a4b1c841fbce9a0ef13e1b576717145331a4f62ba289b6ffa187a`. [Synthetic browser artifact](https://github.com/olu3242/Fido/actions/runs/50459877732/artifacts/17298755867): `sha256:26da407068f3c8826c5eb71069258f3ae131d4dc1887bd2004493ea014cda711`. Thirty-day engineering provenance is not independent custody, hosted authentication or SOC 2 attestation. The fresh local cluster used normal durability and synchronous I/O and was stopped after tests with a clean checkpoint; the five-test follow-up used embedded tests and CI PostgreSQL without restarting that local cluster.

| Gate | Decision | Required next evidence |
|---|---|---|
| Engineering | GO for synthetic engineering review | Exact-source/merge regression and security pass; ordinary draft review remains |
| Protected persistent pilot | NO-GO / BLOCKED | Observed auth/persona/lifecycle, governed hosted agent work, hosted resilience and owner acceptance |
| Production/live providers/live funds | NO-GO | Pilot plus all existing legal/financial/privacy/vendor/release approvals |

The validation table records implementation source/merge evidence; earlier focused runs are not substituted for final-head checks. Sanitized browser/provider observations are in [observations.json](evidence/b21-b22/observations.json), and scoped worker/recovery evidence is in [operations.json](evidence/b21-b22/operations.json). Full local logs are ignored under `dist/b21-b22/`; its test database directory contains only synthetic credentials but must not be recursively archived. No merge or production promotion is part of this batch.
