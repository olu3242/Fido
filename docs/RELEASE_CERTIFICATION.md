# Release certification

## B21–B22 implementation and hosted acceptance — 2026-12-19

The current consolidated matrix is [B21_B22_HOSTED_E2E_ACCEPTANCE.md](B21_B22_HOSTED_E2E_ACCEPTANCE.md). Reproduced MFA, document-publication, model-usage, deadline-completion/concurrency, restore-manifest and AI-off worker/evaluation gaps are corrected; shared-worker readiness states its database-wide scope. Exact implementation source/merge CI passes 470 application tests, 377 PostgreSQL tests and 10 smoke checks, zero failures/skips. Scores remain unchanged. The operator verified the B16 callback/template; the browser now reaches actual Fido sign-in, while authenticated hosted journeys await private operator execution. The B21 idle handler has two actual scheduled successes, plus a separately excluded manual sample; all-agent execution and hosted recovery remain open. Temporary cadence cleanup and source scopes are recorded in the report. Earlier sections are retained historical checkpoints.


## B16–B20 verified continuation — 2026-12-18

The current consolidated acceptance matrix, twelve-path authentication report, eight personas, full lifecycle, thirteen-agent coverage, recovery evidence, delivery provenance and release decisions are in [B16_B20_ACCEPTANCE.md](B16_B20_ACCEPTANCE.md). Earlier sections below are retained historical checkpoints. Current work fixes parallel signup PKCE isolation, bounded provider errors, effect-time agent governance, overlapping daily events and fail-closed recovery. Hosted authenticated paths remain 0/12; protected pilot and production remain NO-GO.


Historical provenance: on 2026-12-10, `claude/optimistic-meitner-9s7eae` delivered V01–V05 at `df03010`; later sections retain those original records. Current hosting platform is Vercel (ADR-020); the current reconciliation is immediately below.

Evidence levels: **implemented** (code exists) · **simulated** (mock provider or synthetic data) · **tested** (executed test passed) · **hosted-verified** (only the explicitly observed deployment behavior) · **production-certified** (none).

## B15 hosted authentication and security audit — checkpoint

**Date:** 2026-12-17. **Baseline:** PR #27 at `07ba2db`; minimal scanner corrections are isolated on `feat/b15-hosted-auth`. [HOSTED_AUTH_CERTIFICATION.md](HOSTED_AUTH_CERTIFICATION.md) records the full nine-finding inventory, callback/account evidence, twelve hosted paths and owners. B14's five green workflow jobs did not establish that the separate CodeQL security check was green: two new High findings and seven older branch findings require exact-head verification. No final green outcome is inferred from edits or scan upload alone.

RelayGrid now exposes the correct Supabase project. Both Fido callbacks fall back to localhost on the tested invalid-token error path; actual settings/template administration and an approved test browser remain gates. The owner is already confirmed/bound/MFA-enrolled; do not reset that enrollment for tests. Protected-pilot and production certification remain NO-GO/BLOCKED. Final counts/source/scans/preview belong in the delivery report.

## B14 sign-in continuation and session recovery — implementation checkpoint

**Date:** 2026-12-17. **Branch/base:** `feat/b14-signin-continuation`, `268f06fa3b3a5e93d4c40859eb56e4e0c27a66ae` (ahead of the requested PR #25 baseline). The full audit, route/state contracts, twelve-path certification matrix and verification limits are in [AUTH_CONTINUATION.md](AUTH_CONTINUATION.md).

Migration 034 adds owner-only, browser-bound, expiring, single-use navigation state. Sign-in, confirmation, MFA, recovery codes and firm choice preserve the destination; MFA rotates and revokes the pending session. Canonical destination GETs retain current membership, role and resource/RLS checks. Explicit persona switching and client return remain authorized controller operations. Local synthetic browser, security and PostgreSQL evidence and final source/CI counts belong in the delivery report; implementation alone does not establish hosted authenticated certification. Customer email remains mock-only, public email origin/sender/reply-to remain unset, and `FIDO_E_RELEASE_GATE` remains unchanged.

## Branded transactional email and redirects — implementation checkpoint

**Date:** 2026-12-17. **Branch/base:** `feat/branded-email-redirects`, `25c2c8a2166b1dc64a109f48c9752baebf948129`. The detailed source/API/configuration and retry contracts are in [TRANSACTIONAL_EMAIL.md](TRANSACTIONAL_EMAIL.md); EV-033 indexes this local implementation evidence. Final commit, complete regression/CI, draft PR and any protected hosted observations must be attached to the final delivery record; the base SHA does not certify later uncommitted source.

Delivered locally: five consistent HTML/plain-text/preheader renderers, original PNG and canonical brand tokens, scoped trusted customer/admin links, escaped persisted lead metadata, 303 demo Post/Redirect/Get and a standalone generic thank-you, branded verification/error/expired/reused/opt-out states, and migration 033 extending the existing delivery ledger for encrypted immutable retries. Four total leased attempts, a 23-hour eligibility window, five-minute leases, provider-configuration identity and acceptance receipt preserve the original message; consent, current token/proposal and staff-review destination are checked before replay. Recovery is a privileged service API, not a new public route or certified recurring retry operation.

Executed focused checks: **9/9 template tests**, **4/4 email/public-confirmation visual tests** and **9/9 real demo browser tests**. Customer verification and staff review screenshots at 390/1360px, 390px blocked-image fallback, thank-you layouts and layout/hash JSON are in `dist/email-brand/`. Five synthetic HTML/text/subject-preheader fixture sets are in `dist/email-template-fixtures/`. The existing 30-day CI browser artifact includes both sets; no final CI upload or full-suite outcome is inferred before the actual run. Web/master mark SHA-256 remains `94d0eadff4a7d86961b7fbb136aa7f2c826a1f9c7f46ceffd20f1d81ee91e45e`.

**Operating boundary:** the user explicitly selected mock email and left customer origin/domain, sender and reply-to unset. Controlled local/reserved fixture origins support tests; customer messages never borrow private Vercel preview links. No domain purchase, DNS change, live Resend activation or actual external email is included. Verified domain/sender, privacy/vendor decisions and future provider activation are external approval dependencies, not template implementation failures. The confirmed-appointment renderer is **mock preview only** and refuses every live invocation; hand-entered proposed times do not establish a booking. `FIDO_E_RELEASE_GATE`, legal/financial release restrictions, approved docs-center content and historical PR evidence remain unchanged.

## B11–B12 conversion experience and pilot certification

**Baseline:** unmerged draft PR #23, `47a69f45575a09eed4a82a59e4da0d3a28469570`. **Implementation:** `b37237f5f389524ca914b0717d2d19a6fc5136ed`, [separate draft PR #24](https://github.com/olu3242/Fido/pull/24), branch `feat/b11-b12-conversion-pilot`. This cycle preserves the TypeScript/server-rendered/PostgreSQL architecture, original assets, seven application role accents and production release gate. Approved `docs/center` content is unchanged.

### Conversion flow before and after

| Surface | Before | Delivered behavior |
|---|---|---|
| `/` | Long combined marketing and interactive demonstration | Concise requested headline/subheadline, three outcomes, Why Fido/Security/FAQ, Log In, Request a Demo and View Tour; truthful pilot/privacy/availability labels and real links |
| `/tour` | Demonstrations embedded in the homepage | Original PR #23 interactive page retained here: six lifecycle stages, seven-role showcase, revision reapproval, screenshot carousel and 13-agent explorer |
| `/request-demo` | No dedicated conversion route | Responsive 60/40 layout; Managing Partner→Owner, Associate→Lawyer, Paralegal→Paralegal, Finance & Admin→Finance; four progressive native accordion stages each; keyboard, reduced-motion and no-JavaScript behavior |
| Sample activity | Existing synthetic agent demonstrations | Explicit **Sample Agent Activity · Demo**, actual registry capabilities, fictional workspace screenshots and human approval boundaries; no Live label or permission changes |
| Lead workflow | Full early-access form and existing platform pipeline | Minimal email/size/bottleneck/optional name/purpose-specific consent; shared normalized-email locking across both forms, validation/abuse limits, persistent request/consent events, verification and platform qualification queue |
| Notifications/retention | Existing configured email and lead retention | Optional authorized staff-review recipient; mock delivery stays labeled. Existing purge eligibility now redacts local lead-origin notification recipients/bodies/links, retains delivery metadata and leaves unrelated firm/client mail intact |

No calendar integration confirms a meeting. The confirmation says a request starts a conversation, not a booking. Inherited staff arrangements and their email now say **Time proposed** and **No calendar booking is confirmed**; internal legacy status keys remain unchanged. Existing waitlist/demo tests pass **12/12** after that copy correction. Missing names, firm names and software are not invented. Lead perspectives are marketing context; they never assign application permissions. The new schema adds two categorical fields and one message kind through migration **031**; tables remain **130 (105 tenant / 25 global)**.

### Browser, brand and local workflow evidence

Public/tour focused browser checks **24/24**, demo browser checks **8/8**, and final lead/identity/waitlist checks **22/22 on PGlite and 22/22 on local PostgreSQL 18** passed. The lead cases include deterministic mixed-form concurrency in both launch orders, first-profile preservation, consent withdrawal, role isolation, notification truth, retention redaction and preservation of unrelated client mail.

The complete local PGlite rerun at the implementation snapshot passed **307 tests, zero failures, five PostgreSQL-only skips (312 total)**; its full local PostgreSQL 18 list passed **239 tests, zero failures, two Windows backup-shell skips (241 total)**. An earlier run under memory pressure had one `ECONNRESET` in an unchanged task test; the isolated task suite then passed 11 with its one PG-only skip, and the clean full rerun passed. This transient is retained rather than omitted. New portal-ordering changes and final exact-head CI are recorded separately below/on PR #24.

Local captures: `dist/b11-b12-public/home-{390,768,1360}.png`, `home-desktop-hero.png`, `evidence.json`; `dist/b11-b12-demo/request-demo-{390,768,1360}.png`, `layout.json`, `preserved-assets.json`. Phone/tablet/desktop captures show zero horizontal overflow, broken images or script/CSP errors. **89/89 original working-tree asset SHA-256 values exactly match the retained pre-B07 snapshot** `dist/b07-b10-landing/asset-hashes-before.json`. Comparison with raw Git blobs also distinguishes Windows text line endings; it is not an asset edit. The original tour content matches PR #23. These local files are temporary engineering evidence, not a long-term archive.

CI now retains a separate 30-day **conversion-browser** artifact containing only synthetic home/demo screenshots, layout results and asset hashes, alongside source provenance. Implementation PR run [49928657304](https://github.com/olu3242/Fido/actions/runs/49928657304) passed all five jobs: **312/312 application tests, 241/241 PostgreSQL 16 tests, zero skips, smoke 10/10**. Its browser artifact is [17060037737](https://github.com/olu3242/Fido/actions/runs/49928657304/artifacts/17060037737), ZIP SHA-256 `e5823c0b163cd2f4d39e561b50f9e281df2bd7ac3fd645038e84c5a5dddd5fe8`; source artifact [17058948136](https://github.com/olu3242/Fido/actions/runs/49928657304/artifacts/17058948136) has 379 hashes and merge checkout `08d372938e78331651607672344d756cc04eafa0`, ZIP SHA-256 `d353731b526aaf18cd691c54e7c392cc84f75ec993a635aeb32cd3456aec0afb`. Both expire 2027-01-15. Push run 49928541534 passed all 312 application tests but exposed an intermittent portal read-state failure in its PostgreSQL list; that response/commit boundary is being corrected, not waived because another run passed.

S23's portal correction at `c49f6fc826ee924a2e38b1b1fd6968d649053d29` prepares the original unread snapshot, commits the read receipt, then publishes HTTP success. A deterministic SQL barrier proves headers/body cannot be sent before commit; forced rollback returns 500 and leaves the message unread. The new regression fails on the old route, and it plus the original overview test pass **2/2 on PGlite and PostgreSQL 18**. Final local PGlite rerun: **308 passed, zero failures, five PG-only skips (313 total)**. Both [push CI 49930610235](https://github.com/olu3242/Fido/actions/runs/49930610235) and [PR CI 49930621903](https://github.com/olu3242/Fido/actions/runs/49930621903) pass all five mandatory jobs: **313/313 application, 242/242 PostgreSQL 16, zero skips, smoke 10/10**, type/docs/dependency/secrets/container/CodeQL gates intact. The earlier failed run was corrected rather than waived.

The final local PostgreSQL 18 list at `c49f6fc` also passed **240 tests, zero failures, two Windows backup-shell skips (242 total)**. Those shell drills pass in PostgreSQL 16 Linux CI; a skip is not a local restore pass. Local PGlite and PostgreSQL full suites ran sequentially after resource contention was removed.

Portal-corrected source provenance: [artifact 17060451377](https://github.com/olu3242/Fido/actions/runs/49930610235/artifacts/17060451377), 379 hashes, checkout `c49f6fc826ee924a2e38b1b1fd6968d649053d29`, ZIP SHA-256 `9f76aa69c5e3769383d9e2ccc8bc853cb4d1bf86d65094700f0fa17b609646da`; [synthetic browser artifact 17060331506](https://github.com/olu3242/Fido/actions/runs/49930610235/artifacts/17060331506), ZIP SHA-256 `0e281738ca07632d3ee6af75579b0a4d18c3884c35e2a274a1ff6a1cee4c8984`. Both expire 2027-01-15. Final documentation-head artifacts and probes are linked on PR #24, distinguished from this implementation checkpoint.

### Persona and operational acceptance boundary

| Acceptance | Observed evidence | Remaining hosted acceptance |
|---|---|---|
| Owner, Manager, Lawyer, Paralegal, Intake and Finance | Each real local PostgreSQL HTTP session survives server-instance replacement and opens its own workspace; assigned lawyer downloads a persisted restricted document; Owner/Manager/Finance remain denied | Authenticated protected hosted sessions, task/matter transactions and deployed document persistence are not certified |
| Platform admin | Local session survives replacement and opens platform readiness; existing role tests deny tenant-content access | Approved hosted platform session and operational review |
| Client | Local invited/consented portal session survives replacement; portal cookie grants no staff session; grant revocation removes the matter | Approved hosted portal session/document/consent journey |
| Revocation and recovery | Local staff deactivation invalidates persisted session immediately; encrypted PostgreSQL blob and prior cron outcome survive replacement | Hosted staff IdP/MFA, key custody and recovery drill |
| Queue, agents and money | Existing complete suites cover leases, overlap, duplicate effects, bounded retries, governance and synthetic financial approvals | Recurring operation/monitoring samples; no live provider, funds or legal operation |
| Backup/restore | Existing Linux PostgreSQL 16 CI exercises shipped scripts and encrypted database documents | No hosted PITR/off-site restoration or measured hosted RTO/RPO; Docker PG15 client remains unsuitable for PG16 backups |

The earlier hosted-browser credential restriction remains in force. Normal provider metadata/HTTP checks do not constitute authenticated browser/persona certification. No new credentials, browser-token workaround or weakened access controls are used.

### Protected preview and bounded recurring test

At implementation `b37237f`, both builds are READY: [Fido conversion preview](https://fido-mkwkohhte-eduradiusllc.vercel.app), `dpl_4T8wsw9VAhVZcZmQVvxQToXCanMq`; [PostgreSQL staging](https://fido-staging-6lffqojp9-eduradiusllc.vercel.app), `dpl_HtBSsdi6aVnkdn9xqYivCmg9otFB`. At 23:11 UTC, home/demo GETs returned 200; staging readiness confirmed 31 migrations, `fido_staging_runtime` as restricted request login, encrypted PostgreSQL storage, zero dead letters, AI off and other providers mock.

Only the new `fido-staging` Preview branch has temporary nonsecret cadence overrides `*/15 * * * *` and freshness 2700s. Native `fido-worker`, `sch_01MA0HX20H0DPR24EWW35NCXSJ`, was enabled with an automatic expiry at **2026-12-17 00:26:58 UTC**. The prior daily integration-branch schedule and production were not changed. No manual invocation of this new schedule is used for the recurring test. Vercel's execution-history API records `invokeSource`, allowing actual scheduled deliveries to be distinguished from manual requests. Hobby's 15-minute minimum/jitter is documented in the [official limits](https://vercel.com/docs/schedules/limits).

The portal-corrected Preview at `c49f6fc` is also READY: staging `dpl_nW4M9mx2MJtDnkrqmdr2GVSQrWyf` ([protected target](https://fido-staging-43881f063-eduradiusllc.vercel.app)); Fido `dpl_6sBGagMKPGXDDTexu8DCirL7JZjW` ([protected conversion](https://fido-hkqcfptxd-eduradiusllc.vercel.app)). At **23:18:47 UTC**, readiness correctly returned 503 solely because prior success age **3112s** exceeded the **2700s** test window. At **23:28:36 UTC**, the new deployment returned readiness **200**, prior success age **233s**, after the first actual scheduled run. At **23:40:47 UTC**, readiness remained **200** with last success **65s** ago after the second run. Database/role/provider controls were unchanged.

| Native execution | Fired UTC on 2026-12-16 | Source | Outcome |
|---|---|---|---|
| `schx_4PC8G2G8EG9MDZ7TW6V8NC9F88` | 23:24:41.097 | scheduled | succeeded |
| `schx_7HARJM0RWZWYBAQEYE35T0CQ8M` | 23:39:41.116 | scheduled | succeeded |

The two firings are **900.019s apart**. Provider metrics record **2 invocations, 0 failures, error rate 0, average duration 820.5ms**. The second event was initially `unavailable` while its function outcome was being recorded; only its subsequent `succeeded` result is counted. This is genuine recurring dispatch and persisted readiness recovery. It does not prove duplicate-free hosted business effects, authenticated persona workflows, daily/multi-day cadence, alert delivery or disaster recovery; overlap/idempotency/failure cases are separately covered by local/CI tests.

The sanitized [scheduled execution and readiness snapshot](evidence/b12-scheduled-executions-2026-12-16.json) preserves the actual provider history and HTTP observations. SHA-256 over the LF-normalized JSON is `9cb1b67c26b8e6a51e85bbab01319fa5e471c811670789fc5fa2b9011e67dd85`; no credentials, authentication state or contact records are collected. The temporary branch schedule was explicitly **disabled at 23:41:34 UTC**, before its automatic expiry. Its branch-only environment overrides were restored to the normal daily **`17 7 * * *` / 90000s** for the final rebuild. The original integration-branch daily schedule remains the normal active worker; no primary-project or production schedule was activated. Final rebuild/inactive-state checks and deployed report-head evidence are linked on PR #24. This bounded sample is not a sustained SOC 2 observation period or approved long-term custody.

Read-only inspection of existing production `dpl_Cw9uKMqmiuxLQ16CMbSmTDrv1e7C`, commit `67e543ebe3e3ba1926f666a5027d189caa19868d` on main, returned **503 / FIDO_E_RELEASE_GATE** for both `/readyz` (23:25:39 UTC) and `/request-demo` (23:25:46 UTC). No production deployment/configuration was changed. These probes concern the existing production source; current B11 gate behavior is separately exercised by the local/CI startup suite.

Final report SHA/CI/artifacts and post-redeploy probes belong in EV-029 onward and the final delivery record on PR #24. The Request a Demo public experience scores **90** and its stateful lead path **85** under the existing rubric; existing stateful scores are not raised by a worker sample. **Development engineering GO**; authenticated hosted-pilot certification and production legal/financial use remain **NO-GO**. Policy approval, vendor/privacy decisions, independent security review and CPA attestation remain separate human requirements.

## PR #23 architecture, environment and Preview scheduler harmonization

**Date:** 2026-12-16. **Clean starting baseline:** [draft PR #23](https://github.com/olu3242/Fido/pull/23) at `46101147fc978f83d3842c78b67b5b41d2128e35`, branch `integration/b07-b10-readiness`. PR #20–#22 and historical batch records remain preserved. The older mandate's PR #20/#21 references do not replace the current integration head.

### Current changes and acceptance boundary

- Harmonized the existing feature/engine/requirement, architecture, environment, runbook and SOC 2 records. Current schema is **30 migrations, 130 tables: 105 tenant and 25 global**. Existing `fido` Preview is ephemeral PGlite; separate `fido-staging` already has PostgreSQL, encrypted database storage and a restricted request login. The prior deployed implementation was unready solely for no worker heartbeat; no new hosted pass is inferred from this correction.
- Added shared `src/ops/scheduler.ts` and native build-output Schedule `fido-worker`: **GET `/cron/tick`, default `17 7 * * *` UTC**. Legacy `crons` output is replaced; the existing secret-authenticated, bounded, leased/idempotent drain remains. Preview branch selection is explicit.
- Corrected runtime-specific worker readiness and alerts in `src/ops/health.ts`, `src/http/server.ts` and `src/agents/runtime.ts`. Node retains its **120-second resident heartbeat**. Vercel instead checks durable `worker_runs` with trigger `cron`: no successful invocation, latest failure, stale success, invalid contract or hung invocation fails readiness. `after_write`/`manual` trigger records do not establish cron freshness; an unfinished current invocation may rely on a fresh prior success only within function duration plus 60 seconds.
- Default daily freshness allowance is **90000 seconds (25 hours)**; an explicit allowance for that daily expression cannot be below 86400. Custom numeric five-field schedules require an explicit integer allowance of **60–2764800 seconds**. Nonsecret `worker-schedule.json` binds build and runtime schedule/window settings; mismatches require a rebuild and fail closed.
- Native static Preview schedules initially require activation. The `fido-staging` Preview Schedule was invoked once through the authenticated management API, then enabled at the unchanged daily cadence. This does **not** establish observed recurring cadence. Previously declined browser destination access remains unchanged.

RLS, restricted-matter controls, separate request-role enforcement, human/evidence-bound approvals, provider mock/live isolation, production legal/funds restrictions, mandatory security scans and `FIDO_E_RELEASE_GATE` remain intact. Docker is unchanged and is not Vercel's runtime. G33 still requires trusted PostgreSQL 16 operations-runner backup/restore acceptance; no hosting recovery result is fabricated.

### Verification snapshot and delivery evidence

| Check | Observed result for this cycle | Limit / remaining record |
|---|---|---|
| Focused PGlite runtime tests | **27 passed, 0 failed, 3 PostgreSQL-only skips** | Focused coverage, not the full suite |
| Focused local PostgreSQL 18 runtime tests | **22 passed, 0 failed, 2 Windows Bash backup skips** | Skipped shell drills are not restore passes; CI PostgreSQL 16 results below |
| Vercel build and smoke | **8/8 smoke checks passed** | Local output/route behavior; no hosted activation or cadence claim |
| Typecheck and documentation | Passed; docs **62 articles, 19 screenshots, 0 errors/warnings** | Final exact-commit checks still required |
| Full local PGlite regression | **286 passed, 0 failed, 5 PostgreSQL-only skips; 291 total** | Late overlap refinement additionally passed both new focused tests on PGlite and PostgreSQL 18; exact-head full CI remains required |
| Full local PostgreSQL 18 regression | **232 passed, 0 failed, 2 Windows backup-shell skips; 234 total** | CI PostgreSQL 16 executes the shell drills; Windows skips are not backup passes |
| Implementation source and mandatory CI | `20d312395117da3218c789103c06a16fedec54e0`; [push CI 49920269821](https://github.com/olu3242/Fido/actions/runs/49920269821): **all five jobs green** | All files **291/291**, PostgreSQL 16 list **234/234**, zero skips; smoke **8/8**; dependency, secret, container and CodeQL gates pass |
| Protected Preview deployment/probes | Both projects READY at `20d3123`; staging health **200**, readiness **503 before invocation → 200 after** | 30 migrations, restricted request login, postgres-encrypted storage, zero dead letters; AI off, other providers mock |
| Schedule activation/manual execution/recurring cadence | `sch_01MA0FA50X9F3BEWZM6J7NB0AW`, `fido-staging` / branch `integration/b07-b10-readiness` / namespace `default`: manual invocation accepted; recorded success observed **22:27:23 UTC**; platform reports **active** at **22:28 UTC** | GET `/cron/tick`, `17 7 * * *` UTC; recurring executions not yet observed. No schedule activated in ephemeral `fido` or production |

Implementation deployment IDs: `fido` `dpl_14j8obg3Kyx3YHUmKVS5SuBzUVSW` ([protected preview](https://fido-mxy21x5nu-eduradiusllc.vercel.app)); `fido-staging` `dpl_54RKVLhgkWbzxNX1RbjKD4jbFPZf` ([protected PostgreSQL preview](https://fido-staging-li55dscrj-eduradiusllc.vercel.app)). At 22:27:23 UTC the staging worker reported last cron success 29 seconds ago, a 90000-second window and the reviewed daily schedule. At 22:28 UTC landing/docs returned 200 and `/app/tasks` resolved to sign-in; CSP, frame denial and nosniff remained present. These are HTTP observations, not authenticated persona/browser acceptance.

Source evidence: [artifact 17055238168](https://github.com/olu3242/Fido/actions/runs/49920269821/artifacts/17055238168), **371 source-file hashes**, checkout `20d312395117da3218c789103c06a16fedec54e0`, ZIP digest `sha256:997d1fd5c32d999d20584da6ae55ea648ece70adbad563bd90becc2ada0e1e70`, expires 2027-01-15. This is short-term provenance, not approved long-term custody. Final documentation-head CI/artifact and post-redeploy persistence probes belong to the final delivery record on [PR #23](https://github.com/olu3242/Fido/pull/23), with implementation and report commits distinguished.

The canonical feature rubric remains evidence-based. Source, builds and a manual invocation alone do not earn authenticated hosted-journey, recurring-operation, recovery or SOC 2 operating-effectiveness credit. The existing reconciled feature scores remain authoritative until genuine acceptance changes them.

**Decisions:** development engineering GO with passing implementation CI and a protected staging worker invocation; final delivery remains subject to final-head CI. Persistent protected-pilot acceptance remains NO-GO pending recurring scheduler observations, authenticated transaction/document/session durability, identity/key custody and recovery evidence. Production legal/financial operation remains NO-GO. SOC 2 policy approval, operating evidence, independent review and CPA examination remain external requirements.

## B07–B10 consolidated implementation and release assessment

**Date:** 2026-12-16. **Integration baseline:** PR #22 `8541eff6924855dcd5b24389fd93ee7c51751f5d`. **Branch:** `integration/b07-b10-readiness`. PR #20 `d092afed2efa87813a0a1c7d82cc34fa24859a7e`, PR #21 `82589088555c729ab235a627aa0eac3ab86900aa` and PR #22 remain separate unmerged drafts. No duplicate cherry-picks, force-pushes, production promotion or public documentation edits are part of this cycle.

### Implemented and bounded scope

| Area | Delivered behavior | Remaining acceptance |
|---|---|---|
| Priority corrections | Restricted-task RLS/assignment/metrics; task validation, next-action repair and matter-before-task locking; current agent governance/lease fencing, exact eval keys and late usage accounting | Hosted verification and independent security review |
| Landing | Native horizontal snap rails, stage substeps, role Previous/Next and roving focus, synthetic revision reapproval, truthful 13-agent explorer, 220ms highlights/crossfade | Hosted browser/real-device review and public-launch rights/notices |
| Synthetic persona/lifecycle | Existing eight-persona paths and circular published-workflow pilot retained; new task/agent race and retry regressions | Exhaustive fault injection for every persona subworkflow and persistent hosted sessions |
| Operations | Windows npm/ESM build/smoke corrected; source-hash provenance after test gates; existing separate PostgreSQL staging/restricted login verified read-only | Worker heartbeat, hosted authenticated durability, key custody, cron/alerts, PITR/off-site restoration and RTO/RPO |
| SOC 2 | Canonical risk/control/evidence/remediation mapping and policy drafts with proposed owners/frequencies | Named owners, human approvals, operating period, independent assessment and CPA engagement |

The request's B07–B10 scope is an integration cycle over the existing numbered releases, not a claim that older B07–B10 implementations were absent. Existing working journeys were retained and re-executed rather than rebuilt.

### Landing before/after and preserved assets

| Component | Baseline at 8541eff | Consolidated result |
|---|---|---|
| Hero/outcomes | Existing photographs, CTAs and three outcome cards | Preserved; concise governed-workflow copy |
| Lifecycle | Six selectable stages in a wrapping grid; no per-stage substep accordion | Horizontal snap stage rail with Previous/Next, roving arrows/Home/End and three accordion substeps per stage |
| Revision demonstration | Simulated invalidation/reset | Adds explicit eligible-human reapproval, retained revision history and command lock while stale; browser-only synthetic state |
| Roles | Seven selectable permissions; missing step controls/roving snap behavior | Seven views with Previous/Next, wrap, keyboard selection and stable Can Do/Cannot Do/AI Handoff |
| AI explorer | Thirteen entries, arbitrary five-active/eight-planned labels | All thirteen implemented synthetic agents accurately labeled; exact registry subscriptions and honest planned empty state |
| Security/configurator | Native cards; 650ms text rise | Seven keyboard accordions; 220ms crossfade preserving selections, hidden/inert outgoing content and reduced motion |
| Governance motion | No sequential indicator sequence | 220ms sequential Agent→Human→Command highlights; disabled for reduced motion |

Local asset inventory: **89/89 tracked asset SHA-256 values unchanged** against baseline, including mark/wordmark/favicon, product screenshots, photos and icons. Browser captures at **390, 768 and 1360px** found **0px horizontal overflow and zero broken images**. Local-only artifacts: `dist/b07-b10-landing/evidence.json`, `local-390.png`, `local-768.png`, `local-1360.png` and `local-lifecycle-revision.png`. The canonical acceptance mapping is `LANDING_ACCEPTANCE_MATRIX.md`. These are local screenshots, not hosted browser evidence or a full independent WCAG audit.

### Eight-persona synthetic acceptance

Each row names actual test coverage rather than inventing a separate certification run. The application crawl covers ten staff identities (including three lawyer assignments and a second firm); client access has its own portal suite. Denied and tenant/matter-wall controls are exercised through both service and HTTP paths. Failure/retry/recovery claims are bounded to the listed scenarios; exhaustive independent per-persona fault injection remains incomplete.

| Persona | Successful workflow evidence | Denied / cross-tenant / restricted evidence | Failure, retry and recovery evidence |
|---|---|---|---|
| Owner | `identity`, `gaps`, `templates`, `commercial`, `tasks_overview`: setup/policy/staffing/reports/tasks | `security`, `workspaces`: owner has no implied restricted or platform rights | Invalid task/assignee corrected with same key; invitations/deactivation, template validation and firm pause tests |
| Manager | `workflow`, `agents`, `gaps`: inquiry routing, assignments, workload and escalation | Crawl/direct-object restrictions; cannot make lawyer decisions | Dead-letter requeue/retry and duplicate routing; agent pause/revoke recovery |
| Lawyer | `workflow`, `ops`, `pilot`: conflict, engagement, deadline, review, matter and closure | Cross-firm/matter/reviewer scope and person-level independence | Stale revision blocks approval/effect; replacement evidence/reapproval, closeout blockers and reopen |
| Paralegal | `ops`, `portal_wiring`, `pilot`: tasks/documents/client coordination/submission | Matter grants and no legal approval/self-approval | Dependency failure→prerequisite completion→same-key retry; upload/review and client waiting recovery |
| Intake | `workflow`, `gaps`, `security`, `pilot`: inquiry/dedup/triage/handoff | Restricted/cross-firm direct object checks; no legal/financial decision | Duplicate/concurrent intake leaves one inquiry; invalid intake corrected, routed handoff |
| Finance | `billing`, `trust*`, `e2e`: time/invoices/mock payments/reconciliation | Finance reads narrow billing scope and own allowed tasks; restricted legal content remains closed | Duplicate/out-of-order provider events, dispute/refund/reconciliation blockers; next-action completion repaired without disclosing lawyer tasks |
| Client | `portal*`: consent/messages/files/invoices/requests and exact shared revisions | Two clients/firms, unshared documents and withdrawn grants denied | Invalid/expired/used invite, consent withdrawal, file return and immediate session/grant revocation |
| Platform admin | `commercial`, `ops_readiness`, `platform_ui`: tenants/entitlements/readiness/security counts | Metadata-only; cannot read tenant matter/client content or act as firm staff | Suspend/offboard/re-enable controls; stale worker/migration readiness failure and restoration |

Task Overview's regressions cover current due buckets, unassigned work, rolling seven-day completions, 14-day series and 30-day on-time denominator, filters, date/assignee validation, dependency retry, duplicate HTTP completion, workspace synchronization and visibility after grant/revoke/regrant. Future-dated and hidden-matter completions do not count. PostgreSQL concurrency explicitly reproduces the old create/complete deadlock and verifies consistent locking.

### Circular workflow and thirteen-agent acceptance

`tests/e2e.test.ts` and `tests/pilot.test.ts` execute synthetic inquiry→routing→conflict→engagement/signing→matter/tasks/documents→portal collaboration→billing/mock payment→independent human approval→closure→retention. The pilot uses a published workflow, all thirteen real synthetic event subscriptions, audit checks, one-effect replay and crash-after-persist recovery. Providers and funds remain mocked/synthetic.

All runtime definitions below are implemented at version 1. A person reviews the exact proposal hash. **Document and Deadline** bind actual document ID/revision; the other eleven bind event context, agent version and proposal payload/hash with current workflow/effect authorization. They do not have a general versioned source-state snapshot; that remains a P2 design item.

| Agent | Trigger(s) | Proposed output / mandatory eligible reviewer | Source binding / evidence |
|---|---|---|---|
| Intake | `inquiry.created` | Route inquiry / manager or owner | Event + workload payload/hash; routing command rechecks; agents inquiry test, pilot |
| Conflict | `conflict.searched` | Conflict summary / lawyer | Check subject, parties/hits payload/hash; summary decides nothing; pilot + hits eval |
| Engagement | `conflict.cleared` | Draft engagement / lawyer | Matter/event payload/hash; saving creates agreement revision; pilot + drafts eval |
| Matter | `matter.opened` | Create checklist tasks / lawyer or paralegal | Matter/event payload/hash; pilot + opened eval |
| Deadline | `document.uploaded`, `document.revised` | Candidate deadline / lawyer | Exact document revision, offset/excerpt; remains candidate; agents stale/injection test + pilot |
| Document | `document.uploaded`, `document.revised` | Document summary / lawyer or paralegal | Exact document revision and injection flag; agents + pilot |
| Billing | `billing.time_recorded` | Draft invoice / finance or owner | Unbilled/event payload/hash; later lawyer invoice approval remains required; pilot + amount evals |
| Trust | `invoice.sent` | Earned-fee transfer / finance or owner | Invoice/account/amount payload/hash; separate independent trust approval/post; agents + pilot |
| Communication | `portal.message_received` | Reply draft / lawyer or paralegal | Message subject/account/text payload/hash; human acceptance controls send; pilot + injection eval |
| Compliance | `matter.closing` | Blocker flag / lawyer or owner | Current blockers payload/hash; acknowledgement only; pilot + blockers eval |
| Firm intelligence | `schedule.daily` | Workload insight / owner or manager | Daily event/workload payload/hash; informational; pilot + overdue eval |
| Migration | `migration.staged` | Mapping suggestion / owner or manager | Project/entity/error payload/hash; no cutover or authority tool; pilot crash recovery + errors eval |
| Onboarding | `firm.updated`, `office.added`, `practice_area.set` | Setup checklist / owner | Setup missing-list payload/hash; informational; pilot + missing eval |

Shared tests: eight existing agent tests, the full pilot and **six new `agent_certification` tests** for in-flight revocation, pause/resume, matter restriction, replacement lease, exact declared eval cases and usage after timeout. Tool allowlists, tenant scope, no disallowed calls, bounded retry/dead-letter/requeue and no duplicate effects remain covered. Local model/stub injection screening is not independent live-model adversarial testing. Monthly usage accounting is tested using illustrative/configured costs; strict per-call spend reservation and provider invoice reconciliation are not proven.

### Persistent hosting, recovery and SOC 2 findings

Read-only Vercel metadata showed **no `DATABASE_URL`, `DATABASE_APP_URL` or `CRON_SECRET` for project `fido`**, which uses ephemeral preview PGlite. The separate **`fido-staging` project already has those configuration keys and a working PostgreSQL connection**. At baseline `8541eff`, its health was 200/db `pg`; readiness was 503 solely for **worker: no heartbeat yet**, while database, 29 migrations and restricted login `fido_staging_runtime` (member of `fido_app` only) passed. At implementation `8c9f935`, the new deployment verified **30 migrations** and the same role/worker state, encrypted PostgreSQL storage, AI off and other providers mock. Existing PostgreSQL availability is acknowledged; no keys, access rules, production settings or infrastructure were provisioned/changed. Authenticated state across deployments/restarts, sessions/documents/queues, authorized cron, monitoring delivery, PITR/offsite recovery and hosted RTO/RPO are still unverified. A ready Vercel build with failing application readiness is not a pilot pass.

The installed local PostgreSQL is version **18**, so a separate loopback-only synthetic cluster was used for local relational checks. Mandatory GitHub Actions uses **PostgreSQL 16** with the non-superuser test owner. Local Windows backup-shell limitations/skips are reported separately from Linux CI recovery tests; neither is a hosted DR exercise. Proposed RTO/RPO in RUNBOOK remain targets, not measurements.

The baseline container runtime check reports PostgreSQL **15** backup/restore clients (Debian Bookworm default). A PostgreSQL 16 backup needs a compatible 16+ client on the approved operations runner or a reviewed image upgrade. CI host-based recovery does not certify that image/client pairing; this remains an explicit operations prerequisite in G33.

GitHub's read-only `main/protection` response was **404 Branch not protected**, with repository rulesets **[]**. This is an open P1 change-control exception; repository settings were not silently changed. CI still enforces type/docs/application/PostgreSQL/build gates, dependency audits, full-history secret scanning, fixed HIGH/CRITICAL image scanning, CodeQL and runtime/asset checks. A pinned upload action retains source provenance for 30 days; the manifest includes commit/run linkage and SHA-256 of tracked sources, not secrets or invented test/operating outcomes.

SOC 2 control coverage, proposed owners/frequencies, evidence/exception/remediation and draft policies are in the existing four SOC2 registers. All CC1–CC9, A1, PI1, C1 and P1–P8 families are mapped. Policies are drafts for human approval, not operating history. Independent security assessment, management approval and CPA examination remain external.

### Completion, priorities and decisions

The canonical before/after table is `FEATURE_COMPLETION_REGISTER.md`: identity **72→72**, most application features **93→85**, AI **93→82**, operations **86→78**, public experience/docs and landing **100→90**. The reductions correct unsupported hosted credit and explicitly withhold AI functionality credit for remaining source/cost design. No percentage was raised to meet the target. The application 90-point target remains blocked by missing genuine hosted acceptance.

Priorities, owners and acceptance exits are in `GAP_REGISTER.md`: S14–S18 code corrections; S19 branch protection open; P0 external identity/legal/financial/independent assessment; P1 persistent staging/DR and policy/vendor/privacy approvals; P2 generic agent snapshots/spend reservation and hosted browser/device review. No P0 code failure was reproduced; no external blocker is disguised as completed implementation.

| Decision | Assessment |
|---|---|
| Synthetic engineering delivery | GO only with delivered mandatory regression/CI evidence below; no independent certification implied |
| Ephemeral protected engineering preview | GO for synthetic HTTP review; does not establish persistent pilot readiness |
| Persistent protected pilot | NO-GO until existing PostgreSQL staging's worker readiness, approved identity/key custody, hosted journeys/cron/recovery and owner acceptance are demonstrated |
| Public waitlist launch | Conditional on approved notices/contact/terms, photo rights, sending domain and release prerequisites |
| Production/live providers/live funds/legal operations | NO-GO; `FIDO_E_RELEASE_GATE` and financial controls retained |
| SOC 2 operational readiness / attestation | NO-GO; draft controls and engineering evidence only, approvals/operating evidence/independent examination absent |

### Executed verification and delivery evidence

Final integrated command outcomes, exact commit, draft PR, mandatory CI and protected-preview HTTP results are recorded in the delivery table below. Hosted browser credential use was previously declined; this cycle retains local browser acceptance plus protected HTTP inspection and does not repeat the credential request.

| Verification | Result |
|---|---|
| Baseline CI at 8541eff | Runs `49904530355` and `49904515287`: all five jobs pass; 273 application tests, 220 PostgreSQL-list tests and seven build smoke checks |
| Integrated local PGlite/full suite | `npm test -- --test-concurrency=4`: 289 tests, 284 pass, zero fail, five PostgreSQL-only skips; 163.7s. Initial integration failures were corrected before this clean rerun |
| Integrated local PostgreSQL | Full `test:pg` list on isolated PostgreSQL 18: 232 tests, 230 pass, zero fail, two backup-script cases skipped because the local Windows test PATH lacks `pg_dump`; 212.9s. Mandatory Linux PostgreSQL 16 CI supplies the recovery path |
| Landing/browser | 18/18; 89 unchanged asset hashes; three local viewports with no overflow/broken images |
| Type/docs/build/performance | Typecheck/docs pass (62 articles, 19 screenshots, no errors/warnings); landing/Vercel builds pass (73 static files, 30 migrations); smoke 7/7. Local load: 8,719 requests, 290 req/s, p95 166ms, p99 211ms, no server/transport/unexpected 4xx errors |
| Implementation commit / draft PR | `8c9f9355b4423729c4b3485efa6af0603cad9392`; [draft PR #23](https://github.com/olu3242/Fido/pull/23), based on PR #22's branch. The documentation commit records the audit without changing the tested application source |
| Protected implementation previews | [Fido](https://fido-r99ffc5hk-eduradiusllc.vercel.app/): landing and readiness 200, 30 migrations, ephemeral PGlite/mock. [PostgreSQL staging](https://fido-staging-e8f9qv5s4-eduradiusllc.vercel.app/): health 200/db pg; readiness 503/no worker heartbeat, 30 migrations and restricted app login passed |
| Delivered-head CI and deployment provenance | Exact delivered commit, immutable mandatory CI run/artifact links and final preview URLs are recorded in [PR #23's verification record](https://github.com/olu3242/Fido/pull/23). Its current-head checks are the delivery gate; baseline or superseded runs are not substituted |

## Historical 2026-12-16 continuation update

| Item | Verified result |
|---|---|
| PR #20 Task Overview | PR remains a draft at `d092afed2efa87813a0a1c7d82cc34fa24859a7e`; 6 PGlite and 6 PostgreSQL tests passed; mobile/keyboard and RLS checks passed |
| PR #21 SOC 2 readiness | Preliminary register at `82589088555c729ab235a627aa0eac3ab86900aa`; draft is not attestation and remains separate from PR #20 |
| Vercel preview | Deployment `dpl_9wcr2nkKTojXP85DgCAwMCu4d4Z5`, preview target, Ready; landing, health/readiness and public docs exercised through protected access |
| Draft PR #22 baseline | Landing implementation at `0fead8112398c97647294421f7a4195164dc6156`; local PGlite 269 pass, PostgreSQL 216 pass, landing 14/14, docs/typecheck/build pass |
| Landing UX transformation | 14 landing Playwright tests pass locally; asset SHA, screenshot paths, six lifecycle stages, seven role selectors, 13-agent filter, configurator persistence and security accordions tested |
| CI baseline | PR #22 run `49902334607` at `0fead8112398c97647294421f7a4195164dc6156`: application tests, dependency audit, full-history secret scan and CodeQL passed; container scan failed on global development tools from the replacement base image |
| Production promotion | Not performed; `FIDO_E_RELEASE_GATE` and all live legal/financial constraints remain unchanged |

### CI and landing continuation

The failed container job `153792534370` reported 24 fixed HIGH and one fixed CRITICAL finding in `cross-spawn@7.0.6` (global ESLint) and `tar@7.5.23` (global pnpm). Both were under `/usr/local/share/npm-global/lib/node_modules`, outside the former `/usr/local` cleanup. The Debian package scan reported zero fixed HIGH/CRITICAL findings.

The Dockerfile now resolves the global npm directory, global executable prefix and actual Node installation before removing development tooling. Application dependencies remain installed. CI verifies that the image runs as a non-root user, retains Node and PostgreSQL backup/restore tools, and contains no executable package managers or ESLint. Trivy retains `--exit-code 1 --ignore-unfixed --severity HIGH,CRITICAL`; no vulnerability suppression was added.

The landing continuation removes a duplicate lifecycle ID and keeps the legacy reference list hidden. Agent selection preserves keyboard focus and exposes the selected agent after filtering. Browser acceptance covers these behaviors. The final CI and protected-preview results are recorded with the continuation PR evidence.

| Scope | Decision |
|---|---|
| Engineering and synthetic testing | **GO** |
| Protected synthetic staging on Vercel | **GO for engineering; protected preview running on ephemeral storage** (`dpl_FgQtSNBWz6tT8YU41KWmw9711PQe`, created as a redeploy with no target). Persistence, cold-start job recovery and hosted cron stay blocked. The build ran on Vercel, and the guard refused an unapproved production target (503, logged). Startup now separates liveness from readiness with explicit codes (ADR-022). A protected preview waits on: `main` as the production branch, or a Git link plus a preview ref (ADR-021); an approved staging database for persistence; and CRON_SECRET for the hosted cron (without it the cron route refuses). |
| Independent waitlist launch | **Conditional GO** after: privacy policy, contact details and terms published; photograph rights verified; Resend sending domain approved; protected preview deployed and checked; production database approved (WAITLIST_RELEASE.md, WAITLIST_REQUIREMENTS.md). |
| Live legal operations | **NO-GO** |
| Client migration | **NO-GO** (no authorized Clio export; GOLDEN-14 blocked) |
| Production payments | **NO-GO** (LawPay contract unverified; Stripe SaaS not approved) |
| Native trust funds | **NO-GO** (disabled by constraint; needs legal/accounting certification and Texas review) |

## Evidence executed this session
| Suite | PGlite | PostgreSQL 16 |
|---|---|---|
| `npm test` (all files, clean rerun after V05) | 176 pass, 0 fail, 4 skipped (PG-only) of 180 | — |
| `npm run test:pg` (clean rerun after V05) | — | 164 pass, 0 fail of 164 |
| Fresh PG16 cluster, scram password auth, non-superuser CREATEROLE owner (managed-database and CI setup) | — | `test:pg` 164/164; all files with PG paths, 4 concurrent, 180/180 |
| Vercel preview `dpl_FgQtSNBWz6tT8YU41KWmw9711PQe` @ ca28891 (and `dpl_4McXHtft1KTDg39VZxYWVKNpZWqb` @ d9d5a23; target preview, SSO-protected) | healthz 200; readyz 200 (database, 21 migrations, storage postgres-encrypted, all providers mock, runtime vercel-preview); landing 200 with the new journey section; sign-in 200 with synthetic workspaces; cron 404 (no CRON_SECRET: off by design); agent evals 18/18 at start. Database is ephemeral PGlite per instance: persistence across invocations is **not** proven | |
| Vercel production `dpl_BbJyTZMSMduXf2LtGqFUzbsNrNLG` @ ca28891 (fido-eta.vercel.app) | healthz 200 `{alive:true, ready:false, codes:[FIDO_E_RELEASE_GATE]}`; readyz 503; /app and /app/sign-in 503 with the code; `/` 200 static landing with an empty form token (waitlist POST refused). Release gate unchanged; `FIDO_PRODUCTION_APPROVED` not set | |
| Vercel build `dpl_3Xtj3mdpteLrPrFB5BPyiEieNTtu` @ df03010 | build 6 s; 74 static, 23 deps; static 200 with security headers; function 503 by guard (target production, not approved) | |
| Local Vercel simulation (`scripts/vercel_smoke.mjs`) | healthz, readyz, landing, sign-in 200; cron 401 → drain ok; traceparent echoed | |
| CI run 48673148937 @ 16c0932 (GitHub Actions, PostgreSQL 16 service) | all files 180/180; test:pg 164/164; Vercel build + smoke 7/7; `npm audit` (high), gitleaks (full history), Trivy (fixed HIGH/CRITICAL), CodeQL: all pass | |
| Load (`scripts/load.ts`, 25 users, 45 s) | — | 16,226 req, p95 140 ms, p99 175 ms, 360 rps, 0 errors |
| Containers | Docker image (apt layer skipped: mirror blocked here) ran web + worker on PG16: readyz ok, drain exit 0 | |
| Mutation checks (B11–B18) | every planted defect caught (B15 3/3, B17 5/5, B18 4/4, earlier batches as committed) | — |

Security findings S1–S12 (S7, S9, S11 High) fixed and covered by tests; see GAP_REGISTER.md and SECURITY_PERFORMANCE.md.

Not executed: any live provider call, a hosted preview with a database (persistence, cron, load, rollback on Vercel), independent penetration test, a real Clio export, measured RTO/RPO on hosting, full WCAG audit.

## Gates
| Gate | Status | Reason |
|---|---|---|
| Authorization (tenant, wall, grants, portal, platform) | pass (synthetic) | Both engines |
| Production identity + staff MFA | **fail** | Auth0 preset ready; no tenant or MFA policy provided |
| Transactional workflows (intake→retention) | pass (synthetic) | GOLDEN-02/03/09/15, `e2e`, `pilot` on a published workflow |
| Billing and payments | **fail** for live | Mock provider only; mock is never "paid"/"verified" |
| Client portal | pass (synthetic) | GOLDEN-11; email delivery mock |
| Agents | pass (mock model) | Release gate 18/18; all 13 agents on pilot events, 0 disallowed tool calls; Anthropic adapter tested against stubs; live model not approved |
| Migration | **fail** for live | Universal CSV verified; Clio format unverified (GOLDEN-14 blocked) |
| Trust: native authority | **fail** | Synthetic only; needs independent legal, accounting, operational and provider certification and Texas rules review |
| Trust: external authority | **fail** | Snapshot display only |
| Backups/restore, observability | pass (local drill) / **fail** (hosting) | Drill on PG16; backup cron config and signed alert routing built; no hosting, no tracing |
| Production preflight | pass | Server refuses to start without required controls |
| Visual assets | **fail for public launch** | 6 of 12 photographs missing; rights unverified |
| Security (internal) | pass (synthetic) | 10-persona crawl, IDOR, CSRF, hostile input; S1–S6 fixed. Independent pentest not done |
| Performance | pass (local) | Targets met on one host; not measured on hosting |
| Compliance claims | n/a | None made (`landing.test.mjs` bans them) |

**Decisions reserved for the owner:** hosting target; identity provider (Auth0/OIDC proposed); email (Resend proposed); e-signature (DocuSign proposed); legal payments (LawPay proposed); AI provider; pilot jurisdiction (Texas proposed; rules need legal review); trust authority per account; live-funds enablement; photograph licensing; public contact details, privacy policy and terms; approval of `main` at `4c3c814` as the PR base; staging deploy; definitions of E01–E21, WL01–20, MIG01–25.
