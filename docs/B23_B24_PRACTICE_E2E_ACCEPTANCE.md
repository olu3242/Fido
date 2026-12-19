# B23–B24 practice configuration and E2E acceptance

Assessment: 2026-12-19. Repository `olu3242/Fido`; branch `feat/b23-b24-practice-configuration`. Baseline [draft PR #31](https://github.com/olu3242/Fido/pull/31) remains `4115792a5f8fdadf1a599df32124711143c347b2`, verified against GitHub during this batch. [Draft PR #30](https://github.com/olu3242/Fido/pull/30) remains open and unmerged at `ea5f0fc`; its four reviewed copy changes were carried forward by cherry-pick (`2a76c35`, `703efc0`, `bf77035`, `c21efb7`). Neither prior PR was merged or rewritten.

**Engineering: GO for synthetic review. Protected pilot: NO-GO. Production: NO-GO.** Local synthetic execution, operator statements, CI and authenticated hosted evidence are separate. Hosted verification receives zero credit because no authenticated hosted journey was observed. Delivery provenance and the remaining gates are recorded below.

## Gap matrix and architecture

| Before | Implemented behavior | Boundary |
|---|---|---|
| Matter creation chose the first legacy practice and latest workflow implicitly | Staff intake, accepted public requests and imports require an explicit authorized published UUID and exact definition hash | Disabled, foreign, stale or unpublished choices fail before matter creation; idempotent replay must match the original input |
| Generic estate-oriented intake and workspace | Typed fields, conditions, defaults, related records, relationships, layouts, terminology and specialty workplans | Stable field keys are validated; metadata only narrows tenant, role, office and matter permissions |
| Existing immutable workflow versions | Optional `practice` definition extends the same `workflow_templates`; existing `matters.workflow_template_id` is authoritative | No new lifecycle engine or specialty database; existing canonical gates and stage runs execute tasks, documents, billing and approvals |
| JSON workflow administration | Visual Draft/Edit/Preview/Validate/Review/Publish/Retire with order controls, comparison and advanced JSON | Exact-hash CAS; independent owner review and publication, tracked editors, immutable published versions and audit |
| AI limited by registry and legacy workflow allowlist | All 13 registry agents are further narrowed by bound practice eligibility, event triggers, tools, evidence and human authorization | Dispatch, tool execution, proposal publication and human acceptance recheck current authority |
| Fixed core search/reports/export | Authorized searchable practice fields and records, fixed reporting dimensions, practice/version columns, tenant export sections | Standard searchable values only for search/dimensions; role-aware per-field SQL RLS; no user SQL or arbitrary JSON paths |
| Existing estate data and 34 migrations | Additive migrations 035–036 and explicit draft starter installation | No existing matter rebinding, history rewrite, automatic practice publication or live data cutover |

`practice_catalog` owns the tenant key/name/description/status and maps to the existing `firm_practice_areas.enabled`. Workflow versions retain jurisdiction, legal-review status, definition hash and publication history. `matter_practice_data` stores the bound configuration and collective revision; `practice_records`, `practice_field_values` and `practice_relationships` use composite tenant/matter/version references. Field values occupy individual rows so database RLS can deny private fields rather than returning a raw values object and hiding it in CSS. Record and aggregate revisions guard concurrent edits and stale approvals.

The installer creates drafts only, is idempotent, and preserves existing firm enablement. An owner enables a specialty; a distinct authorized owner reviews the exact author/editor-independent definition and publishes it. Publication replaces availability for new matters while existing matters retain the exact prior version. Retirement does not rewrite those matters. Legacy definitions without practice extensions remain explicitly selectable when published and enabled; older unbound matters remain readable.

## Configuration schema and starter mappings

Fields support text, long text, email, integer, decimal, money, boolean, date and enum; required/visible conditions use bounded `equals`, `present`, `all`, `any` and `not` data expressions. There is no expression evaluation. Read/write roles, sensitivity and portal/search flags narrow access. Conditions cannot infer values through controllers hidden from their readers. Unknown keys, invalid dates, malformed scalars and unavailable conditional values are rejected on the server. Progressive enhancement provides immediate client validation and retains each selected configuration's entered values; a no-JavaScript POST selection path also preserves them.

Objects define typed fields and real role permissions. Relationships specify endpoint object types and cardinalities. Layouts specify ordered tabs, sections, cards and related lists with role/condition filters. Workflow metadata reuses stage task keys and dependencies, required document checklists, approval thresholds, governed exceptions and candidate-deadline mechanisms. The visual condition builder handles individual equals/present/absent conditions; compound conditions remain available through validated advanced JSON.

| Specialty / key | Initial fields and conditions | Related objects | Layout / phases | Commercial |
|---|---|---|---|---|
| Estate Planning & Probate / `estate_flat_fee` | Testator; planning goal; probate court required/visible for probate; private family notes | Beneficiaries, assets, fiduciaries (executor/trustee), wills/trusts, probate records | Planning details, private notes, estate records; Intake → Planning → Drafting → Review → Execution → Delivery | Illustrative flat fee 150000 cents; planning goal dimension |
| Immigration / `immigration` | Petitioner, beneficiary, petition type; employer required/visible for employment; confidential immigration notes | Immigration history, petitions, filings, receipts, notices, evidence | Petition details, private notes, agency records; Intake → Eligibility → Evidence → Drafting → Review → Filing → Agency response | Illustrative flat fee 150000 cents; petition type dimension |
| Civil Litigation / `civil_litigation` | Plaintiff, defendant, case filed; court required and court/case number visible when filed; restricted strategy notes | Parties, claims, pleadings, discovery, hearings, orders | Case details, litigation strategy, case records; Intake → Assessment → Pleadings → Discovery → Hearings → Resolution | Hourly; case-filed dimension |

The complete executable definitions are in `src/practice/starters.ts`, validated by `src/practice/definition.ts` and the existing workflow validator. All three generate an engagement document checklist, dependency-ordered information collection/drafting/lawyer review/human execution tasks, source-evidence checklist and delivery task through the existing engine. Specialty phase names are workplan projections of canonical gates and recorded task status, not separate legal state machines. Portal phases show labels without inferring staff completion.

Every starter retains `jurisdiction_policy.legal_review=not_reviewed`. No jurisdiction-specific calculated deadline is installed. Counsel must review court/agency rules, source documents, candidate dates and actual legal decisions. The synthetic dates in tests are source-backed candidates explicitly verified and completed by authorized humans. Configured fee notes are guidance; existing invoice/financial approval controls still apply.

## Eight-persona authorization

| Persona | Practice-aware presentation and permitted work | Authority that remains mandatory |
|---|---|---|
| Owner | Catalog enablement, draft configuration, review/publication, reports and scoped firm export | Person-based independence; own edits cannot be self-reviewed/published; restricted matter wall still applies |
| Manager | Draft/edit/preview/validate, intake/import, staffing and permitted workplans | No owner-only publication/enablement; office scope, membership and matter access remain enforced |
| Lawyer | Bound specialty structure, legal objects, source review, configured tasks, deadline verification | Assigned/granted matter access; independent approvals and exact source revision |
| Intake | Explicit selector, permitted core/conditional fields, public-queue handoff | No confidential legal fields, arbitrary object writes, implicit configuration or forged public-request core values |
| Paralegal | Permitted records, document checklist and dependency-ordered work | Field/object role restrictions, assignment, source checks and lawyer-only decisions |
| Finance | Practice/version context with existing billing workflow | Billing-only visibility does not expose legal extension values, objects, notes or strategy |
| Client | Safe standard portal fields and specialty labels | Active exact matter `progress` grant; revocation is immediate; private staff definitions/roles/defaults/records excluded |
| Platform Admin | Existing tenant/control metadata and operational views | Platform status never grants tenant matter or practice-value access |

The normal shared shell, original assets, roles, MFA and navigation remain. Configuration changes cannot grant a role or bypass RLS. Shared import defaults are limited to standard fields readable and writable by both owners and managers; service validation and a SQL trigger reject private/role-limited values and unsafe defaults. Import changes reset the reviewed plan, and effects recheck the exact configuration. Search returns up to 50 matches from at most 200 candidate matters; reporting dimensions examine up to 5000 matters/rows and expose truncation. These are bounded operational views, not exhaustive discovery exports.

## Executed specialty lifecycles

The initial local PostgreSQL 18 execution passed all three full service/SSR scenarios, not merely metadata validation:

| Scenario | Typed records / relationship | Executed path | Result |
|---|---|---|---|
| Estate/probate | 5 types / beneficiary–asset | Explicit selection → atomic conditional rejection → inquiry → typed records → routing/conflicts → engagement/opening with independent evidence approval → configured tasks/documents → source-backed deadline verification/completion → scoped portal/client task/revocation → invoice review/mock payment → closure → retention | PASS, local synthetic |
| Immigration | 6 types / petition–filing | Same complete path using the employment/employer condition, immigration records and bound workflow | PASS, local synthetic |
| Civil litigation | 6 types / party–claim | Same complete path using filed-case/court condition, civil records, hourly engagement and bound workflow | PASS, local synthetic |

`tests/practice_lifecycle.test.ts` checks all 17 object types, three relationships, duplicate HTTP record replay, finance legal-object denial, platform denial, historical document integrity and final `paid_simulated`/`retention` states. Evidence: `dist/b23-b24/test-evidence/lifecycles-pg.json`. These are controlled local synthetic tests with mock providers; they do not certify real filing, signing, email, payment or legal outcomes.

## Migration, recovery and security evidence

Migration 035 adds catalog/storage/RLS, composite references, immutable binding, independent review/editor guards, policy selection locks, import configuration columns and the fixed practice report dataset. Existing 001–034 files are unchanged. After 035 was applied to the synthetic preview, schema-catalog CI identified missing reference indexes; new migration 036 adds nine covering indexes for all ten reported constraints. Already-applied 035 remains unchanged. The upgrade test snapshots historical rows/keys and encrypted document bytes, applies current additive migrations and replays the migrator to verify deterministic preservation.

| Executed drill | Evidence / measured result | Limit |
|---|---|---|
| 034 → current schema preservation and replay | `upgrade-pg.json`; final CI applies both 035/036, preserves historical matters/templates/stage runs/tasks/revisions/69 audit rows, verifies 11 historical document revisions and applies zero migrations on replay | Synthetic PostgreSQL on the CI runner; cross-tenant/restricted-owner denial and legacy workspace also checked |
| Pre-upgrade checkpoint recovery | `checkpoint-recovery-pg.json`; `pg_dump` + separate encrypted files into a new empty database, 11 revisions checked; final CI restore/comparison 1.135s (initial local PG18 drill 6.618s); forward upgrade succeeds | Restored schema 034 is a checkpoint, not a supported current-app downgrade or hosted RTO |
| Current practice recovery | `current-practice-recovery-pg.json`; all three bindings, 17 typed records, 3 links and 20 revisions preserved; final CI restore/comparison 1.413s (initial local PG18 drill 19.535s) | No hosted RTO/RPO or backup-custody claim |

**Rollback boundary:** the installer creates immigration/civil compatibility rows. Pre-B23 code still using `ORDER BY key LIMIT 1` could choose a different practice against that expanded database. A code-only rollback is therefore unsafe for new matter creation. Preserve the explicit-selection release, or restore a matching pre-upgrade database/storage checkpoint and matching application revision into an approved isolated target. No destructive down migration or shared staging restore was performed.

The existing project rollback still removes untouched compatibility imports and preserves its activity/cutover checks. Imports with initialized practice extension records/work refuse project rollback with a conflict response and require checkpoint recovery. Generated legal work and bound records are not silently deleted to make rollback appear successful.

Focused security coverage includes foreign-tenant/hidden-matter denial, role-filtered raw SQL reads, unknown fields, condition privacy, immutable UUID binding, exact-hash edits/reviews, record CAS, relationship cardinality, active portal grants, pending approval/proposal invalidation, disabled practice cancellation, and agent policy checks. Final aggregate counts and any remaining failures belong in the delivery table below; initial focused passes never stand in for complete CI.

## Browser, responsive and accessibility evidence

`tests/practice_ui.test.ts` passes 8/8 checks covering typed decoding, readonly conditional controllers, explicit selection, invalid-field preservation, no-JavaScript switching, public-queue acceptance and independent-review administration. Chromium desktop and phone runs exercise actual selection/conditions, data retention, keyboard interaction, native input validity and real form submission/navigation. Synthetic screenshots are `dist/b23-b24/practice-ui/desktop-intake.png`, `desktop-admin.png`, `phone-intake.png`, `phone-admin.png`; `layout.json` records four audits with no overlap, slivers or horizontal overflow. CI archives only these sanitized files and the named test evidence, never private PostgreSQL configuration or browser profiles. Automated checks are bounded evidence, not a full manual WCAG assessment or real-device certification.

## Delivery provenance and remaining gates

[Draft PR #32](https://github.com/olu3242/Fido/pull/32) contains implementation source `873c5c933fd6d0762a32d6649a4e057f0e4845db` and subsequent regression repairs. [Initial push CI](https://github.com/olu3242/Fido/actions/runs/50514275344) and [initial PR CI](https://github.com/olu3242/Fido/actions/runs/50514304976) passed 494/503 application tests with zero skips; nine failures identified stale PR #30 copy expectations, the intentional absence of duplicate configured Matter-agent tasks, missing reference indexes and two unlisted fixed SQL lock fragments. Those failures remain recorded rather than relabeled as passes. The repair checks retain explicit synthetic disclosures, all thirteen actual agent runs, human approvals and fixed-only SQL review. Focused schema/pilot PostgreSQL checks pass 6/6; configuration/agent policy checks pass 17/17; the strengthened lowercase/uppercase tag-escaping assertion passes. A CodeQL finding concerned that test assertion's case sensitivity; scan-job success alone was not accepted as zero findings.

Initial source preview [staging](https://fido-staging-7q4wwdfca-eduradiusllc.vercel.app), deployment `dpl_7xuPiY688TPRThW2kumahLXJdYvk`, is READY with Preview target (`target=null`), exact source `873c5c9`, 35 applied migrations, restricted application role, encrypted PostgreSQL documents, mock providers and AI off. Readiness 200 is availability/configuration evidence only. An approved fresh isolated browser reached the actual Fido sign-in form with the scoped Secure/HttpOnly/Lax continuation cookie; it timed out without authenticated workspace evidence and removed its temporary profile. No credential, factor or session was copied or changed.

The verified implementation source is **`bb0a05e97d244713e91f44e458062e91d6c34e81`**; its tested PR merge ref is `46c4a6a6f736675f304dc66cbf60af84a330e7de`. A later report-only delivery commit does not change runtime or tests. Exact latest report-head checks are retained in PR #32. Local full-run output is preliminary/interrupted and includes known failures; it is not presented as a completed passing full suite.

| Final implementation verification | Actual result |
|---|---|
| [Push CI 50554528422](https://github.com/olu3242/Fido/actions/runs/50554528422) | All five jobs PASS: application/build, dependencies, full-history secrets, container/runtime/Trivy, CodeQL. **503/503 application, 410/410 PostgreSQL 16 list, 10/10 smoke, 20/20 fixture evaluations; zero failures/skips.** |
| [PR CI 50554533272](https://github.com/olu3242/Fido/actions/runs/50554533272) | Same complete 503/503, 410/410, 10/10 and 20/20 results; all five jobs PASS; zero failures/skips |
| Source and merge CodeQL | Analyses `2444772510` / `2444772743`, each 103 rules, zero results, empty errors; separately paginated open-alert counts zero on both refs |
| Separate [CodeQL check](https://github.com/olu3242/Fido/runs/155991323411) | SUCCESS; checked independently of analysis upload and CI job completion |
| [Source provenance artifact](https://github.com/olu3242/Fido/actions/runs/50554528422/artifacts/17336677278) | `sha256:336fd14f69b90ef3087ad36d6bdedb602df98992ce5e3faeb71ddff36c6e8e86`; downloaded manifest checksum verified, 438 tracked files, clean checkout bound to `bb0a05e` |
| [Synthetic browser and recovery artifact](https://github.com/olu3242/Fido/actions/runs/50554528422/artifacts/17337130238) | `sha256:42e87d6ef2c951860860ac17e8a2b292badcbf84b1b49f457d0e9743b48b8d90`; named screenshots/layouts and synthetic test JSON only; no private database configuration or authentication state |
| Protected [staging Preview](https://fido-staging-gwngw52tj-eduradiusllc.vercel.app) | `dpl_AshuTKAbiYDKtjPaLG2eVS7c12Lj`, READY Preview at `bb0a05e`; readiness 200, **36 migrations**, restricted runtime role, encrypted PostgreSQL storage, mock providers, AI off |
| [Storefront Preview](https://fido-lbhu0ccn6-eduradiusllc.vercel.app) | READY Preview at the same exact source; official assets preserved |
| Local focused follow-ups | Configuration/agent policy 17/17; schema-catalog/full thirteen-agent pilot 6/6; practice browser 8/8; uppercase/lowercase escaping assertion passes; local build and 10/10 smoke pass |
| Documentation and cleanup | 62 articles / 19 screenshots, zero errors/warnings. The isolated PG18 cluster on loopback port 55443 was identity-checked and stopped cleanly; the expired manual browser removed its owned temporary profile |

The stable B23 branch alias is `https://fido-staging-git-feat-b23-b24-practice-conf-2cf452-eduradiusllc.vercel.app`. The operator's previously verified B16 callback does not verify this different origin. Before a B23 signup-confirmation journey, an authorized Supabase administrator must verify its exact `/app/auth/supabase/callback?state=*` entry and the existing `{{ .ConfirmationURL }}` signup action while preserving other entries and the Site URL. Password sign-in/MFA, confirmation, portal identity, independent reviewers and derived personas remain separately unverified hosted journeys. Shared-worker readiness reports database-wide freshness and `schedule_state=not_checked`; it does not certify B23 agent execution or recurrence.

Rubric: **Functionality 30 + Integration 25 + Testing/Security 20 + Hosted Verification 15 + Operations 10 = 100**. The new practice system's synthetic engineering score is **83/100 = 30 + 25 + 20 + 0 + 8**. Hosted receives **0/15**; two operations points remain withheld for hosted recovery/monitoring and current-source agent attribution. This is neither a production readiness percentage nor an increase to prior platform feature scores. The P0 gates override the numerical score.

| Priority | Outstanding blocker / exit evidence | Accountable owner |
|---|---|---|
| P0 | Actual authenticated hosted sign-in/MFA, all eight persona scopes and three persistent specialty lifecycles; approved client/operator fixtures | IAM / QA / operator |
| P0 | Independent legal, financial, privacy/vendor and release authorization before any production or live provider effects | Management / Legal / Finance |
| P1 | Specialty jurisdiction/rule/fee/legal review and adopted firm configuration | Assigned counsel / firm owners |
| P1 | Current-source hosted worker attribution, governed synthetic agent handling, isolated recovery/monitoring evidence | Operations / AI Engineering |
| P1 | Approved SMTP/sender and controlled delivery; vendor/privacy decisions; strict model spend reservation and operating governance | IAM / Privacy / Operations / AI Governance |

Customer email, payments, signing and bank feeds remain mocked; hosted AI remains off. Owner MFA, human approvals and `FIDO_E_RELEASE_GATE` remain required. No merge, production promotion, live funds, customer communication or automatic legal action is authorized by this report.
