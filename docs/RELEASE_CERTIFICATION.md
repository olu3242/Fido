# Release certification

As of 2026-12-10, `claude/optimistic-meitner-9s7eae` @ B18 commit `3eb4d69` (docs commit follows).

Evidence levels: **implemented** (code exists) · **simulated** (mock provider or synthetic data) · **tested** (executed test passed here) · **staging-verified** (none: nothing deployed) · **production-certified** (none).

| Scope | Decision |
|---|---|
| Engineering and synthetic testing | **GO** |
| Controlled staging (synthetic data, mock providers) on Railway | **Conditional GO: awaiting your approval to deploy.** Image, worker, readiness, drain and rollback verified locally (B14); not deployed. |
| Independent waitlist launch | **Conditional GO** after: privacy policy, contact details and terms published; photograph rights verified; Resend sending domain approved; staging deployed and checked (WAITLIST_RELEASE.md). |
| Live legal operations | **NO-GO** |
| Client migration | **NO-GO** (no authorized Clio export; GOLDEN-14 blocked) |
| Production payments | **NO-GO** (LawPay contract unverified; Stripe SaaS not approved) |
| Native trust funds | **NO-GO** (disabled by constraint; needs legal/accounting certification and Texas review) |

## Evidence executed this session
| Suite | PGlite | PostgreSQL 16 |
|---|---|---|
| `npm test` (all files) | 163 pass, 0 fail, 1 skipped (PG-only backup test) | — |
| `npm run test:pg` | — | 148 pass, 0 fail |
| Load (`scripts/load.ts`, 25 users, 45 s) | — | 16,226 req, p95 140 ms, p99 175 ms, 360 rps, 0 errors |
| Containers | Docker image (apt layer skipped: mirror blocked here) ran web + worker on PG16: readyz ok, drain exit 0 | |
| Mutation checks (B11–B18) | every planted defect caught (B15 3/3, B17 5/5, B18 4/4, earlier batches as committed) | — |

Security findings S1–S6 (two High) fixed and covered by tests; see GAP_REGISTER.md and SECURITY_PERFORMANCE.md.

Not executed: any live provider call, any hosted deploy, independent penetration test, CI dependency/container scanning, a real Clio export, measured RTO/RPO on hosting, full WCAG audit.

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
