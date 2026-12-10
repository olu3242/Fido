# Release certification

As of 2026-12-10, `claude/optimistic-meitner-9s7eae` @ E2E commit `9a4dd31`.

| Scope | Decision |
|---|---|
| Development and synthetic testing | **GO** |
| Controlled staging (synthetic data, mock providers) | **GO, once a host is approved** that runs a persistent worker process and persistent encrypted storage (ADR-015). None is selected. |
| Independent waitlist launch | **Conditional GO** after: privacy policy published, contact details published, photograph rights verified, live email provider approved (verification links are mock today), hosting approved. |
| Live legal operations | **NO-GO** |
| Production financial transactions | **NO-GO** |
| Native trust funds | **NO-GO** |

## Evidence executed this session
| Suite | PGlite | PostgreSQL 16 |
|---|---|---|
| Unit/service/HTTP/browser (`npm test`, 16 files) | 129 pass, 0 fail, 1 skipped (PG-only backup test) | — |
| `npm run test:pg` (14 files) | — | 114 pass, 0 fail |
| Browser: landing (12), app + portal a11y/responsive (4) | Chromium, included above | — |
| Mutation checks this session | B08 5/5, B09 6/6, B10 6/6, E2E 1/1 caught | — |

Categories: unit and service; PGlite and PG16; HTTP (CSRF, origin, idempotency); browser and accessibility (heuristic WCAG checks, not a full audit); security (RLS, cross-firm, restricted wall, platform isolation, session revocation, security events); financial concurrency (GOLDEN-06 on PG16); webhooks (signatures, replay, duplicates); agent recovery (GOLDEN-13); migration (dry run, quarantine, incremental, rollback); backup/restore (PG16, shipped scripts); mutation (sed mutants, each restored and diffed).

Not executed: load/performance testing at scale, penetration testing, live providers of any kind, real hosting, a real Clio export (GOLDEN-14).

## Gates
| Gate | Status | Reason |
|---|---|---|
| Authorization (tenant, wall, grants, portal, platform) | pass (synthetic) | Both engines |
| Production identity + staff MFA | **fail** | No production IdP selected |
| Transactional workflows (intake→retention) | pass (synthetic) | GOLDEN-02/03/09/15, `e2e` |
| Billing and payments | **fail** for live | Mock provider only; mock is never "paid"/"verified" |
| Client portal | pass (synthetic) | GOLDEN-11; email delivery mock |
| Agents | pass (mock model) | Release gate 18/18; live model refuses |
| Migration | **fail** for live | Universal CSV verified; Clio format unverified (GOLDEN-14 blocked) |
| Trust: native authority | **fail** | Synthetic only; needs independent legal, accounting, operational and provider certification and Texas rules review |
| Trust: external authority | **fail** | Snapshot display only |
| Backups/restore, observability | pass (local drill) / **fail** (hosting) | Drill on PG16; no hosting, schedules or alert routing |
| Production preflight | pass | Server refuses to start without required controls |
| Visual assets | **fail for public launch** | 6 of 12 photographs missing; rights unverified |
| Compliance claims | n/a | None made (`landing.test.mjs` bans them) |

**Decisions reserved for the owner:** hosting target; identity provider (Auth0/OIDC proposed); email (Resend proposed); e-signature (DocuSign proposed); legal payments (LawPay proposed); AI provider; pilot jurisdiction (Texas proposed; rules need legal review); trust authority per account; live-funds enablement; photograph licensing; public contact details, privacy policy and terms; approval of `main` at `4c3c814` as the PR base.
