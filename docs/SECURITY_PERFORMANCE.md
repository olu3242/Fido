# Security and performance (B15)

Hosted-authentication B15 audit: [HOSTED_AUTH_CERTIFICATION.md](HOSTED_AUTH_CERTIFICATION.md) distinguishes successful scan jobs from active findings and records cookie-handle validation, fixed-loopback fixture requests, single-pass decoding, complete report markers, keyed provider identity and minimized nonredirecting HTTPS alert transport. Final closure requires actual scanner/check evidence; no query exclusions or alert dismissals are used. Hosted authentication and production remain independently gated.

Scope: synthetic demo workspaces only. This is an internal engineering assessment, **not** an independent penetration test or audit. No SOC 2 or ISO claim is made.

## B07–B10 integration evidence (2026-12-16)

The new findings and corrections are S14–S18 in `GAP_REGISTER.md`: restricted task access and completion metrics, current agent governance/lease publication, exact evaluation cases, late provider usage and task validation/repair/locking. The full closeout regression also verifies delegated paralegal work without granting matter/document access. New definer helpers use `search_path = public, pg_temp`, revoke PUBLIC execution, and are tested against temporary-table shadowing. Final full-suite/CI results are in `RELEASE_CERTIFICATION.md`; these are internal synthetic tests, not independent certification.

`scripts/load.ts`, 25 concurrent users for 30 seconds on a separate local PostgreSQL 18 test database: **8,719 requests**, **290 req/s**, p50 **79 ms**, p95 **166 ms**, p99 **211 ms**, max **545 ms**, **zero 5xx, unexpected 4xx or transport errors**. Eight synthetic persona sessions exercised 31 distinct paths. All repository load targets passed (p95 ≤500 ms, p99 ≤1500 ms, throughput ≥50 req/s). This is a small seeded Windows/loopback benchmark, not hosted performance, production capacity or an SLO. Local result: ignored `dist/b07-b10-evidence/local-load.json`.

Landing acceptance: 18 Chromium tests and local 390/768/1360px captures; all 89 asset hashes unchanged, no horizontal overflow/broken visible images. Native keyboard controls, reduced motion, 220ms sequencing/crossfade, accordions and synthetic revision reapproval are tested. This does not replace a full independent WCAG audit, real-device review or hosted browser acceptance.

Read-only GitHub inspection found main unprotected with no repository rulesets (S19, open P1). CI scanners and release gates remain present; enforcement of independent review and required checks needs owner approval/configuration. Separate `fido-staging` has working PostgreSQL and a restricted runtime login, but readiness fails for no worker heartbeat. Hosted authenticated durability/recovery/monitoring and independent penetration testing remain unverified; the available PostgreSQL connection does not close those acceptance items.

## Performance targets and measured results
Command: `node scripts/load.ts <base> <users> <seconds>`. The script exits non-zero if any target is missed.

| Target | Threshold | Measured (2026-12-10) |
|---|---|---|
| p95 latency, authenticated workspace pages | ≤ 500 ms | **140 ms** |
| p99 latency | ≤ 1500 ms | **175 ms** (max 276 ms) |
| Throughput | ≥ 50 req/s | **360 req/s** |
| Server errors (5xx) | 0 | **0** |
| Transport errors | 0 | **0** |

**Run conditions:**
- One web process with the worker on.
- PostgreSQL 16 on the same 4-core host.
- 25 concurrent virtual users for 45 s, 16,226 requests.
- 8 personas across 28 distinct pages: dashboards, matters, search, reports, admin.

**Limits of this result:**
- The seeded data set is small, about 10 matters per firm.
- Latency at production data volume, and on Vercel functions with a managed database, is **not measured**.
- Re-run against staging after approval, using a volume fixture.

## Security test coverage

| Area | Evidence |
|---|---|
| Authorization: every page | `tests/security.test.ts` crawl. 10 personas, every reachable `/app` page (≥ 200 pages). No 5xx. The restricted-matter, cross-firm and platform-admin content walls hold on every page. A positive control per persona keeps the sweep from passing vacuously. |
| Authorization: direct objects (IDOR) | Same file. Every matter and document revision ID requested by every persona. Cross-firm, restricted-without-assignment and platform-admin requests all return 404. Malformed or unknown IDs return 404, never 500. |
| CSRF | Same file. Every form the crawl found is refused when the post is cross-origin, has no token, or has a forged token, and nothing is written to audit. A cross-origin sign-out does not end the session. |
| Hostile input | Same file. Encoded path traversal; SQL metacharacters and `UNION` in search, with walls holding under injection; reflected markup escaped; NUL bytes; oversized form and webhook bodies (413, and the next request still works); malformed request IDs; unsigned provider webhooks. |
| Headers, sessions | `tests/http.test.ts`: security headers; tampered, expired and revoked sessions. `tests/identity.test.ts`: deactivation revokes live sessions. |
| Restricted matters, grants | `tests/identity.test.ts`, `tests/gaps.test.ts`: the owner hierarchy confers no restricted access; grants come from the responsible lawyer; read-only grantees cannot act. |
| Financial | `tests/trust.test.ts`: balanced journals in the database; no negative client ledger; concurrent disbursements cannot overdraw; immutability; one authority per account. `tests/billing.test.ts`: separation of duties. |
| Webhooks | `tests/providers.test.ts`, `tests/billing.test.ts`: signatures, replay tolerance, secret rotation, once-only inbox, out-of-order events. |
| Concurrency | Trust disbursements (PostgreSQL); duplicate inquiries make one matter; 8 simultaneous public intake submissions leave one record. |
| Agent recovery | `tests/agents.test.ts` GOLDEN-13: timeout and crash-after-persist cause no duplicates. Dead-letter queue, firm pause, revocation. |
| Accessibility | `tests/app_a11y.test.ts`: page rules, phone width, keyboard, portal. |
| Backup, restore, DR | `tests/ops_readiness.test.ts`: backup → restore → verify on PostgreSQL 16. DR targets in `docs/RUNBOOK.md` are **not measured on hosting**. |
| Load | `scripts/load.ts`; results above. |

## Findings (this batch)

| # | Severity | Finding | Status |
|---|---|---|---|
| S1 | **High** | When a client closed the connection before the response-finish hook ran, the telemetry hook read `req.socket.remoteAddress` on a null socket. The uncaught exception would terminate the process: remote denial of service. | **Fixed.** Null-safe client key; telemetry wrapped so it cannot throw. Caught by the sweep. |
| S2 | Medium | A NUL byte in a query string or form reached PostgreSQL, which rejected it and returned a 500 and an error log line. | **Fixed.** Refused with 400 at the edge (URL, urlencoded and multipart fields). |
| S3 | Medium | A 413 response left the unread body on a keep-alive connection, so the client's next request on it failed. | **Fixed.** `Connection: close` on every 413. |
| S4 | Low | Sign-out accepted a cross-origin POST (logout CSRF). SameSite cookies already limited the impact. | **Fixed.** Same-origin required. |
| S5 | **High** (financial control) | A person who accepted the Trust agent's earned-fee proposal was not recorded. Only the agent was the proposer, so the **same person could also approve and post** the transfer, and one human moved client funds alone. Found by the B18 pilot scenario. | **Fixed.** Migration 018 adds `trust_transactions.accepted_by` (immutable). The service refuses approval and posting by that person. A database trigger refuses any approval by the proposer or the accepting person. Regression tests: `tests/agents.test.ts`, `tests/pilot.test.ts`. |
| S6 | Medium (functional) | `portal_messages` was the only matter-scoped table whose RLS policy had no `app_system()` read clause, so the Communication agent could never read a client message on live data. It passed its release gate only on fixtures. | **Fixed.** Migration 019 adds read-only system access; the write check is unchanged and restricted matters stay excluded. Covered by `tests/pilot.test.ts`. |

All six fixes were mutation-checked: reverting any one of them makes `tests/security.test.ts` or `tests/pilot.test.ts` fail.

**Process lesson (S6):** an agent's release gate runs on fixtures, so it cannot catch a policy that hides live data. The B18 pilot now runs all 13 agents on real events and fails if any agent does not run.

**Open critical or high findings: none known.** The following remain before production:
- an independent penetration test;
- retained dependency/container/static/secret scan history and owner-approved branch enforcement (CI scanning is implemented);
- a review of rate limits under a distributed source.
