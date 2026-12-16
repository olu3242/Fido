# Fido SOC 2 evidence register

**Status:** evidence index, not SOC 2 attestation.
This register lists existing and required evidence. No artifact may be backdated or inferred from source code alone.

| Evidence ID | Control | Existing evidence | SHA / URI | Environment | Period | Status | Owner | Limitation |
|---|---|---|---|---|---|---|---|---|
| EV-001 | CC5/CC6/PI1 | Task Overview scope and RLS tests | `tests/tasks_overview.test.ts` @ `d092afed2efa87813a0a1c7d82cc34fa24859a7e` | PGlite/PostgreSQL 16 | 2026-12-16 | CODE_EVIDENCE | Engineering | Synthetic data; no hosted app session |
| EV-002 | CC8 | PR #20 CI and Vercel statuses | https://github.com/olu3242/Fido/pull/20 | GitHub/Vercel preview | 2026-12-15/16 | CODE_EVIDENCE | Engineering | Draft PR; no merge or production |
| EV-003 | CC8 | PR #21 CI and SOC draft | https://github.com/olu3242/Fido/pull/21 | GitHub/Vercel preview | 2026-12-16 | CODE_EVIDENCE | GRC/Engineering | Draft PR; no management approval |
| EV-004 | CC6/PI1 | RLS, authorization and SQL parameterization tests | `tests/security.test.ts`, `tests/bypass.test.ts` | PGlite/PostgreSQL 16 | 2026-12-16 | CODE_EVIDENCE | Security | No independent penetration test |
| EV-005 | CC7 | CI dependency/secret/container/CodeQL jobs | `.github/workflows/ci.yml` | GitHub Actions | 2026-12-16 | PARTIAL | Security | Formal SLAs and findings history not required-artifact complete |
| EV-006 | A1 | Backup/restore scripts and tests | `scripts/backup.sh`, `scripts/restore.sh`, `tests/ops_readiness.test.ts` | Local PG16 | 2026-12-16 | PARTIAL | Operations | No PITR/off-site/hosted restoration |
| EV-007 | A1 | Preview health/readiness | Vercel deployment `dpl_9wcr2nkKTojXP85DgCAwMCu4d4Z5` | Vercel preview | 2026-12-16 | PARTIAL | Platform | Ephemeral PGlite; no monitoring/SLO |
| EV-008 | PI1 | Golden workflow and pilot tests | `tests/e2e.test.ts`, `tests/pilot.test.ts` | PGlite/PostgreSQL 16 | 2026-12-16 | CODE_EVIDENCE | Product/Engineering | Mock providers; no hosted operation |
| EV-009 | C1/P | Portal consent and revocation tests | `tests/portal*.test.ts` | PGlite/PostgreSQL 16 | 2026-12-16 | CODE_EVIDENCE | Legal/Engineering | Notice and DSR process absent |
| EV-010 | CC9 | Provider mode and live-approval design | `src/providers/adapters.ts`, `docs/PROVIDERS.md` | Repository | 2026-12-16 | PARTIAL | Management/Legal | No vendor due diligence or contract evidence |
| EV-011 | P1-P8 | Waitlist consent and retention tests | `tests/waitlist_ops.test.ts`, `tests/identity.test.ts` | PGlite/PostgreSQL 16 | 2026-12-16 | CODE_EVIDENCE | Privacy/Legal | Approved notices and DSR execution absent |
| EV-012 | CC1/CC8 | Release and architecture decisions | `docs/RELEASE_CERTIFICATION.md`, `docs/ARCHITECTURE_DECISIONS.md` | Repository | 2026-12-16 | PARTIAL | Management | Human policy approvals not located |
| EV-013 | CC8/CC6/PI1 | 90% feature and SOC 2 readiness draft | PR #22 `b75a525bdf2f0b9dd5a0e1a19907618c819af398` | GitHub/Vercel preview | 2026-12-16 | CODE_EVIDENCE | Engineering/GRC | Draft PR; CI registry-rate failure; no merge, hosted persistence or CPA review |

Required evidence pipeline:

1. Record artifact URI or immutable SHA.
2. Record environment and UTC time.
3. Record procedure and expected result.
4. Record accountable owner.
5. Record result, exception, retest and residual risk.
6. Preserve the original artifact; never rewrite or backdate history.
