# B27 · Practice Command Center acceptance

**Engineering GO for draft review and protected staging. Protected pilot NO-GO. Production NO-GO.**

[Draft PR #37](https://github.com/olu3242/Fido/pull/37) adds [the protected Command Center](https://fido-staging-git-codex-b27-command-center-eduradiusllc.vercel.app/app/command). Staff can prioritize work, inspect sources, submit permitted actions and review alerts. The [existing Task Overview](https://fido-staging-git-codex-b27-command-center-eduradiusllc.vercel.app/app/tasks) remains available to its original roles. This report covers synthetic execution and the protected sign-in boundary. Authenticated hosted acceptance remains open.

## Baseline and gaps

GitHub and the local worktree both identified [#35](https://github.com/olu3242/Fido/pull/35) at `a6411a0d2e880c255b0e0a1aeb4560b95dd179c9` on `codex/b26-pilot-acceptance`. The B27 branch starts directly there. No earlier draft was merged or retargeted.

| Draft | Head | Relationship |
| --- | --- | --- |
| #29 | `0031ca8` | Hosted identity, agent and recovery foundation |
| #31 | `4115792` | Stacks on #29 |
| #32 | `14ff74d` | Practice configuration on #31. Sibling #30 at `ea5f0fc` does not appear as an ancestor. `git cherry a6411a0 ea5f0fc` marks all four patches equivalent to changes already included. |
| #33 | `ab351c4` | Typography on #32 |
| #34 | `b068171` | Responsive and chart corrections on #33 |
| #35 | `a6411a0` | Sign-in continuation on #34 |
| #36 | `b494929` | Separate landing-page branch from #35. Excluded from B27. |
| #37 | [`dfa96fd`](https://github.com/olu3242/Fido/commit/dfa96fd66c177a39a1fd8daabf26a41841101e90) | B27 runtime and test implementation. The acceptance follow-up adds evidence and strengthens browser and role tests. |

Previously, staff landed in separate workspaces. `workspaces/tasks.ts` and `http/views_tasks.ts` answered workload questions, while matters, workflow commands, the inbox, timelines and Agents each provided a separate part of the next action. B27 combines these sources without a new task store, deadline calculator, queue, database migration or external provider.

## Daily workflow and architecture

- `/app` routes staff to `/app/command` after the existing identity, membership, firm and MFA checks. Platform and onboarding destinations retain precedence. The old workspace links remain. The sign-in continuation allows the read-only window and feed selections, excluding mutations.
- `workspaces/command.ts` runs as the current person and firm under row-level security. It uses `workspaces/read.ts` matter summaries, current assignments, workflow obligations, document revisions, portal records and active escalation rules. A task-only grant has no matter reference, practice records, related document or matter-owner detail.
- `http/views_command.ts` uses the existing server-rendered layout, escaping, navigation, brand and B25 tokens. All Critical cards are expanded in the primary list. Additional work is reachable by disclosure and direct links. The secondary column follows upcoming work on small screens. The optional chart reuses `taskOverview` and `throughput`, including the keyboard values and accessible table.
- The screen is a refreshable snapshot. Navigation and forms work server-side. JavaScript collapses the mobile menu, opens linked disclosures and announces loading. Empty results, changed evidence, expired actions and read failures have distinct states. A failed coordinator read leaves manual work available.

## Explainable priorities

The default bands and weights below are engineering defaults. Firms adjust the earliest active `after_hours` for matching triggers through the existing escalation policies. Published workflow metadata supplies mandatory steps, prerequisites, document checklists, review roles and phases. No text classifier infers legal urgency.

| Signal | Score and boundary |
| --- | --- |
| Verified date | Due today or overdue 100 and Critical. Next seven days 70. Later 25. Requires recorded verification, usable time zone and current cited evidence. |
| Candidate or stale deadline | Always Informational. A crossed confirmation threshold adds one point only for ordering within that band. |
| Operational task | Late or today 50, next seven days 15. Required +20, next action +10, unassigned +20, document checklist +10. Unlocking work +20, dependency +5, blocked next step +10. |
| Other work | Pending approval 50, grouped matter blocker 40, client obligation 25 plus 25 when overdue or within the next week. |
| Responsibility and policy | +10 once for assignee, responsible lawyer or eligible decision maker. +30 when a matching active firm escalation threshold is exceeded, except candidate review. |

Only current verified deadlines can be Critical. Other items score High at 50 or more, Normal at 10–49 and Informational below 10. Ties use descending score, then ascending date with undated work last, kind and identifier. Reasons appear on the card. A change at a calendar boundary compares today's facts with the previous day's date. It does not claim a historical snapshot.

Upcoming work includes today through day 7, 14 or 30 inclusive. Deadline dates use their recorded time zone, appointments the firm zone and operational tasks the same database date as Task Overview. Confirmed appointments and open client tasks are distinguished from review tasks, verified dates and candidates. Undated approvals remain in priorities. Jurisdiction review warnings persist and only an assigned lawyer can verify a candidate in the matter workflow.

## Command authorization

`POST /app/command/action` checks origin and CSRF through the normal router, reloads current membership, and binds the command to firm, person, submitted fields and a UUID replay key. The existing `once` receipt and transaction-level lock serialize duplicate submissions. Commands reread source rows under lock and compare the displayed PostgreSQL `xmin` version. A changed row requires refresh. Approval and deadline commands additionally bind evidence. Success redirects to a fresh view.

| Action | Required authority and result |
| --- | --- |
| Open matter or revision | Existing matter access and revision download checks. Delegated cards omit these links. |
| Complete | Assignee or current responsible lawyer, open task, eligible step and completed prerequisites. The matter workflow retains governed decisions. The existing command records completion and updates next work. |
| Assign or reassign | Responsible lawyer or practice manager with full access. The recipient needs active membership, role and matter visibility. Template-bound and governed steps cannot be reassigned. Records `task.assigned` and a generic inbox alert. |
| Request review | Responsible lawyer on an eligible engagement next step, current evidence hash and no conflicting request. Uses the opening submission command. |
| Approve, return or reject | Current eligible independent reviewer, same proposed opening and evidence, explicit review confirmation. Opening still requires its separate execution step. Other approvals remain in their source workflows. |
| Resolve prerequisite | Explicit confirmation, current dependency edge and versions, full access and independent permission to complete the prerequisite. Leaves the dependency intact and the downstream task open. |
| Complete verified deadline | Current assigned lawyer, verified source, current revision, version and completion note. Records work already performed and cancels pending reminders. No filing or automatic verification. |

The underlying task, approval, deadline and agent commands retain audit events. The cards explain denied controls or route to the governing workflow. They cannot release funds, send a client message or bypass independent approval.

## Visibility and practice context

| Persona | Authorized surface |
| --- | --- |
| Platform operator | Platform tools only. No staff command navigation or command results. |
| Firm owner | Authorized firm queue and analytics. Restricted matters require an independent grant or qualifying assignment. Ownership alone does not confer legal authority. |
| Practice manager | Authorized firm queue, staffing controls and analytics. No lawyer decision by virtue of management. |
| Lawyer | Assigned matters and delegated work, personal analytics. Responsibility, reviewing assignment and person-level independence determine actions. |
| Paralegal | Assigned matters and delegated tasks, permitted portal and evidence work. No firm analytics or lawyer decisions. |
| Intake | Intake assignments and own tasks. No portal activity or legal decisions. |
| Finance | Own delegated work and permitted notices. Billing access alone never opens a legal matter or its evidence. |
| Client | Portal grants only. A portal session never authenticates a staff command request. |

Tests also exercise eight Juniper staff identities individually (Dana, Priya, Ortega, Sam, Lee, Ava, Jordan and Rosa), Cedar's Hank, platform Morgan and the portal client. M-1007 is absent for Dana without a grant, present for authorized Sam and Ava, and hidden again after grant revocation.

| Published starter | Example on the same cards |
| --- | --- |
| Estate Planning | A probate planning matter shows Drafting, permitted asset and beneficiary counts, document preparation, lawyer review and Execution. The probate court remains in the matter. |
| Immigration | Evidence collection precedes petition drafting and review. Authorized notice counts, filing and agency response steps come from the pinned version. A notice date still needs confirmation. |
| Civil Litigation | Pleadings lead to discovery review and hearing preparation. The source and verification state determine whether a court date can become Critical. |

The synthetic test publishes all three versions with independent review, routes inquiries, opens matters with reviewed evidence and checks actual task dependencies, phases and object counts. Private record values do not enter the cards. Existing matters retain their pinned version.

## Alerts and agent governance

| Surface | Event source and boundary |
| --- | --- |
| Alerts | Pending recipient inbox, urgent first, up to 50 previews with an exact unread count. Shared access checks cover the badge, inbox and marking read. Previews use fixed labels. Restricted notifications omit matter numbers and free text even when authorized. |
| Firm Activity | Latest 20 allowed audit events. Uploads, revisions, task assignment and completion, dependencies, decisions, supersession, confirmed deadline changes, holds and access changes use safe labels and timestamps. No raw payloads. |
| Portal and interruptions | Permitted portal roles see messages, uploads, shares and grant changes. Client sign-ins must fall inside the historical grant window. Firm administration changes are owner/manager only. Platform security telemetry stays outside the feed. |

All 13 registered agents retain their declared triggers, tools and proposal kinds. Intake suggests routing. Conflict, engagement, matter, deadline, document and communication prepare reviewable work. Billing and trust retain financial approval boundaries. Compliance and firm intelligence flag blockers and workload. Migration and onboarding assist configuration.

The coordinator shows up to four eligible queued proposals with a source link, applicable reviewer role, creation time, source status, revision links when safe and a human decision boundary. Current authorized work supplies context for changed priorities, missing evidence, stalled steps and preparation. Assignment hints use eligible recipients. The page never starts an agent or executes a proposal. Review remains in Agents, where the exact hash, current release, practice policy, tools and evidence are rechecked under execution locks. Withdrawal suppresses previews. Stale or flagged sources withhold excerpts and evidence links. Restricted matters are excluded from agent previews.

AI-off and firm pause suppress suggestions. Scoring, the work brief, links and manual actions continue. Testing used the mock worker with 13 released definitions and 20 passing fixture evaluations. No live model, signing, payment, email or bank action was tested or enabled.

## Verified results and evidence

The implementation commit is `dfa96fd66c177a39a1fd8daabf26a41841101e90`. GitHub's temporary PR test merge ref was `8e72578283f5479e4f170cb2acad37ff307ec2c2`. The two runs below verified that source independently. The PostgreSQL list overlaps the application suite.

| Run | Application with PG paths | PostgreSQL 16 list | Build and security |
| --- | --- | --- | --- |
| [Push 51206433855](https://github.com/olu3242/Fido/actions/runs/51206433855) | 534/534 | 441/441 | 5/5 jobs, 10/10 smoke, 20/20 agent evaluations |
| [PR 51206464758](https://github.com/olu3242/Fido/actions/runs/51206464758) | 534/534 | 441/441 | 5/5 jobs, 10/10 smoke, 20/20 agent evaluations |

Both runs had zero failures, skips and cancellations. TypeScript, 62 documentation articles and 19 existing screenshots, dependency audits, full-history secret scanning, container/runtime checks, Trivy and CodeQL passed. [Source evidence](https://github.com/olu3242/Fido/actions/runs/51206464758/artifacts/17611110431) and [browser artifact](https://github.com/olu3242/Fido/actions/runs/51206464758/artifacts/17610861254) are time-limited. The [draft checks](https://github.com/olu3242/Fido/pull/37/checks) track the latest acceptance commit.

Local isolated PostgreSQL 18 passed 118/118 focused workflow, concurrency, access, agent, migration, browser and security checks during integration. The final B27 and client suites passed 31/31 on a fresh cluster, including explicit platform and client exclusions and a mock proposal rendered in Chromium. Both local dependency audits reported zero vulnerabilities. The initial embedded run identified unreviewed fixed SQL fragments. The shared literal predicates were reviewed, the parameterization check passed on rerun and both full CI runs passed. No migrations were added.

### Browser evidence

[Layout measurements](b27/layout.json) cover ten Chromium combinations. Tests compare the original 14-day chart markup, focus all 14 values by keyboard, check expanded and collapsed cards, follow the skip link, change the horizon, observe the loading state, switch feeds and submit a task by keyboard. The checks found no layout overlaps, squeezed text, page overflow or automated WCAG A/AA violations in the tested states. Empty, stale, AI-off and error rendering also have coverage. External fonts were blocked for reproducibility. Screenshots are local synthetic recordings. The additional panel images use 1:1 scale to avoid Chromium's zoomed capture offset.

| Width | 100% | 200% browser zoom |
| --- | --- | --- |
| 320 px | [Viewport](b27/command-320-1.png) | [Zoomed](b27/command-320-2.png) |
| 375 px | [Viewport](b27/command-375-1.png) | [Zoomed](b27/command-375-2.png) |
| 768 px | [Viewport](b27/command-768-1.png) | [Zoomed](b27/command-768-2.png) |
| 1024 px | [Viewport](b27/command-1024-1.png) | [Zoomed](b27/command-1024-2.png) |
| 1440 px | [Viewport](b27/command-1440-1.png) | [Zoomed](b27/command-1440-2.png) |

[Upcoming work](b27/upcoming.png) · [Firm Activity](b27/activity.png) · [Governed proposals](b27/proposals.png)

![Command Center with a synthetic staff queue and alerts](b27/command-1440-1.png)

### Protected Vercel preview

[Immutable implementation preview](https://fido-staging-a0671s3yo-eduradiusllc.vercel.app/app/command) · [Branch alias](https://fido-staging-git-codex-b27-command-center-eduradiusllc.vercel.app/app/command?days=14&view=activity) · [Task Overview](https://fido-staging-git-codex-b27-command-center-eduradiusllc.vercel.app/app/tasks)

Vercel project `fido-staging` reported READY for `dpl_96W6f1CewfSvTDguzN7FiDkskKHN` at `dfa96fd`, Preview target. The first branch build offered demo entry because it lacked B26's branch settings. The replacement uses the verified staging Supabase URL and public client configuration, demo sign-in off, AI off and mock email. Only B27 preview settings were added. Deployment protection remained enabled. No private keys, authentication state or provider credentials are included here.

On the replacement preview, `/readyz` returned 200 with 36 applied migrations, Supabase identity, encrypted PostgreSQL storage, mock providers and AI off. Both the immutable URL and the alias returned Fido’s Supabase sign-in with a continuation and no staff data to a signed-out request. This verifies entry and readiness only. The hosted sign-in and MFA journey has not been completed.

## Remaining gates

| Priority | Remaining work | Owner |
| --- | --- | --- |
| P0 | Approved hosted synthetic accounts, real MFA, callback and continuation verification, eight-persona boundaries and persistent three-practice lifecycles including an independent reviewer and client grants | IAM, operator and QA |
| P0 | Independent legal, financial, privacy, vendor and release approvals before production or live effects | Firm leadership and control owners |
| P1 | Firm adoption and jurisdiction-specific rules, fees, notices and deadline review | Firm owner and assigned counsel |
| P1 | Attributed worker execution, monitored recovery on an isolated target, delivery evidence and model spend controls before live activation | Operations and AI governance |

No unresolved P0/P1 implementation failure was reproduced in the passing suites. The inherited [hosted acceptance gates](B23_B24_PRACTICE_E2E_ACCEPTANCE.md) remain open. Keep the PR in draft. No MFA setting, `FIDO_E_RELEASE_GATE`, production deployment or previous PR was changed.
