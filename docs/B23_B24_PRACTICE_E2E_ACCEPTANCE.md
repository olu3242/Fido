# B23–B24 practice configuration and E2E acceptance

Assessment: 2026-12-19. Repository `olu3242/Fido`; branch `feat/b23-b24-practice-configuration`. Baseline [draft PR #31](https://github.com/olu3242/Fido/pull/31) remains `4115792a5f8fdadf1a599df32124711143c347b2`, verified against GitHub during this batch. [Draft PR #30](https://github.com/olu3242/Fido/pull/30) remains open and unmerged at `ea5f0fc`; its four reviewed copy changes were carried forward by cherry-pick (`2a76c35`, `703efc0`, `bf77035`, `c21efb7`). Neither prior PR was merged or rewritten.

**Protected pilot: NO-GO. Production: NO-GO.** Local synthetic execution, operator statements, CI and authenticated hosted evidence are separate. This batch receives zero hosted credit until an actual authenticated hosted journey is observed. Final delivery provenance and the engineering decision are recorded below after the complete checks finish.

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
| 034 → current schema preservation and replay | `upgrade-pg.json`; initial 035 drill preserved historical matters, templates, stage runs, tasks, revisions and audit; final CI reruns against all current migrations | Local PostgreSQL, synthetic data |
| Pre-upgrade checkpoint recovery | `checkpoint-recovery-pg.json`; `pg_dump` + separate encrypted files into a new empty database, 11 revisions checked; initial measured restore/comparison 6.618s; forward upgrade succeeds | Restored schema 034 is a checkpoint, not a supported current-app downgrade |
| Current practice recovery | `current-practice-recovery-pg.json`; all three bindings, 17 typed records, 3 links and 20 revisions preserved; initial measured restore/comparison 19.535s | No hosted RTO/RPO or backup-custody claim |

**Rollback boundary:** the installer creates immigration/civil compatibility rows. Pre-B23 code still using `ORDER BY key LIMIT 1` could choose a different practice against that expanded database. A code-only rollback is therefore unsafe for new matter creation. Preserve the explicit-selection release, or restore a matching pre-upgrade database/storage checkpoint and matching application revision into an approved isolated target. No destructive down migration or shared staging restore was performed.

The existing project rollback still removes untouched compatibility imports and preserves its activity/cutover checks. Imports with initialized practice extension records/work refuse project rollback with a conflict response and require checkpoint recovery. Generated legal work and bound records are not silently deleted to make rollback appear successful.

Focused security coverage includes foreign-tenant/hidden-matter denial, role-filtered raw SQL reads, unknown fields, condition privacy, immutable UUID binding, exact-hash edits/reviews, record CAS, relationship cardinality, active portal grants, pending approval/proposal invalidation, disabled practice cancellation, and agent policy checks. Final aggregate counts and any remaining failures belong in the delivery table below; initial focused passes never stand in for complete CI.

## Browser, responsive and accessibility evidence

`tests/practice_ui.test.ts` passes 8/8 checks covering typed decoding, readonly conditional controllers, explicit selection, invalid-field preservation, no-JavaScript switching, public-queue acceptance and independent-review administration. Chromium desktop and phone runs exercise actual selection/conditions, data retention, keyboard interaction, native input validity and real form submission/navigation. Synthetic screenshots are `dist/b23-b24/practice-ui/desktop-intake.png`, `desktop-admin.png`, `phone-intake.png`, `phone-admin.png`; `layout.json` records four audits with no overlap, slivers or horizontal overflow. CI archives only these sanitized files and the named test evidence, never private PostgreSQL configuration or browser profiles. Automated checks are bounded evidence, not a full manual WCAG assessment or real-device certification.

## Delivery provenance and remaining gates

[Draft PR #32](https://github.com/olu3242/Fido/pull/32) contains implementation source `873c5c933fd6d0762a32d6649a4e057f0e4845db` and subsequent regression repairs. [Initial push CI](https://github.com/olu3242/Fido/actions/runs/50514275344) and [initial PR CI](https://github.com/olu3242/Fido/actions/runs/50514304976) passed 494/503 application tests with zero skips; nine failures identified stale PR #30 copy expectations, the intentional absence of duplicate configured Matter-agent tasks, missing reference indexes and two unlisted fixed SQL lock fragments. Those failures remain recorded rather than relabeled as passes. The repair checks retain explicit synthetic disclosures, all thirteen actual agent runs, human approvals and fixed-only SQL review. Focused schema/pilot PostgreSQL checks pass 6/6; configuration/agent policy checks pass 17/17; the strengthened lowercase/uppercase tag-escaping assertion passes. A CodeQL finding concerned that test assertion's case sensitivity; scan-job success alone was not accepted as zero findings.

Initial source preview [staging](https://fido-staging-7q4wwdfca-eduradiusllc.vercel.app), deployment `dpl_7xuPiY688TPRThW2kumahLXJdYvk`, is READY with Preview target (`target=null`), exact source `873c5c9`, 35 applied migrations, restricted application role, encrypted PostgreSQL documents, mock providers and AI off. Readiness 200 is availability/configuration evidence only. An approved fresh isolated browser reached the actual Fido sign-in form with the scoped Secure/HttpOnly/Lax continuation cookie; it timed out without authenticated workspace evidence and removed its temporary profile. No credential, factor or session was copied or changed.

Final repair-source commit/CI/security results, artifacts and latest protected Preview URLs: **pending final regression closure at this checkpoint**. Local full-run output is preliminary/interrupted and includes known failures; it is not a completed passing full suite. The exact final CI run must supply aggregate acceptance. No pending item is marked green by inference.

Rubric: **Functionality 30 + Integration 25 + Testing/Security 20 + Hosted Verification 15 + Operations 10 = 100**. No final B23–B24 numerical score is assigned while final checks are pending. Hosted component is **0/15**. Previous feature scores remain historical; local specialty success does not raise hosted or operational scores.

| Priority | Outstanding blocker / exit evidence | Accountable owner |
|---|---|---|
| P0 | Actual authenticated hosted sign-in/MFA, all eight persona scopes and three persistent specialty lifecycles; approved client/operator fixtures | IAM / QA / operator |
| P0 | Independent legal, financial, privacy/vendor and release authorization before any production or live provider effects | Management / Legal / Finance |
| P1 | Final source/merge CI, CodeQL results/open alerts, secrets, dependency/container checks and exact-source preview readiness | Engineering / Security |
| P1 | Specialty jurisdiction/rule/fee/legal review and adopted firm configuration | Assigned counsel / firm owners |
| P1 | Current-source hosted worker attribution, governed synthetic agent handling, isolated recovery/monitoring evidence | Operations / AI Engineering |
| P1 | Approved SMTP/sender and controlled delivery; vendor/privacy decisions; strict model spend reservation and operating governance | IAM / Privacy / Operations / AI Governance |

Customer email, payments, signing and bank feeds remain mocked; hosted AI remains off. Owner MFA, human approvals and `FIDO_E_RELEASE_GATE` remain required. No merge, production promotion, live funds, customer communication or automatic legal action is authorized by this report.
