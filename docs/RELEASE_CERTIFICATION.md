# Release certification

As of 2026-12-10, `claude/optimistic-meitner-9s7eae`: V01–V05 at `df03010`; V06–V09 documentation and CI fixes in the following commit. Hosting platform: Vercel (ADR-020).

Evidence levels: **implemented** (code exists) · **simulated** (mock provider or synthetic data) · **tested** (executed test passed here) · **hosted-verified** (build and guard on Vercel only; see below) · **production-certified** (none).

## 2026-12-16 continuation update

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
