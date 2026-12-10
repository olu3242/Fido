# Security and performance (B15)

Scope: synthetic demo workspaces only. This is an internal engineering assessment, **not** an independent penetration test or audit. No SOC 2 or ISO claim is made.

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
- Latency at production data volume, and on Railway hardware, is **not measured**.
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

All four fixes were mutation-checked: reverting each one makes `tests/security.test.ts` fail.

**Open critical or high findings: none known.** The following remain before production:
- an independent penetration test;
- dependency and container image scanning in CI (no CI pipeline exists yet);
- a review of rate limits under a distributed source.
