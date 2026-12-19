# Current-code idle-handler recurrence — executed and cleaned up

Scope: `fido-staging` (`prj_XS4jNpIEFEVS5OwAR7MB23onAyxi`), team `team_zNHlJbJHa4YZFwN4p9lcHzEH`, Preview branch `feat/b21-b22-certification`, native `fido-worker` / `default`. The bounded recurrence-only variant below was executed on 2026-12-19 UTC and cleanup was verified. The later shared-worker handoff procedure remains an optional, unexecuted plan. No production target, live sender/payment/signing, bank feed, live model, secret rotation or restore operation was included.

## Executed recurrence-only variant

The approved variant left the normal shared worker active throughout. Source `39b7d5d15da5fc3d5db4fc8ceab14fafe19c3e42` had green source and PR CI (470 application tests, 377 PostgreSQL tests and 10 smoke checks; zero failures/skips). Its original READY Preview was `dpl_GGiBnsq6tckzPBYjoo4zqvU5zog2` / `https://fido-staging-6zs7xzvhz-eduradiusllc.vercel.app`. That source holds agent dispatch and leasing when AI is off. This sample therefore checked automatic handler recurrence and successful durable completion while AI remained off, with no shared-worker handoff or attribution of agent jobs.

Preflight verified the exact staging project/branch/source, synthetic data classification, staging environment, PostgreSQL/encrypted storage, 34 applied migrations, the restricted request role and email/payments/signing/SaaS billing/bank-feed mock modes. AI remained off and no existing B21 branch-specific cadence/freshness overrides were present. Only these two plain Preview/B21 entries were created: `FIDO_CRON_SCHEDULE=*/15 * * * *` (ID `2dRyAYELn0R9NbM0`) and `FIDO_CRON_MAX_AGE_S=2700` (ID `aOvhcO8a7OvAJ2XH`). No original value was overwritten.

An explicit Preview redeploy of the verified immutable source produced `dpl_52upgLSUgrxFxDKPDV8xPSmkMiyM` / `https://fido-staging-baxv7y6g1-eduradiusllc.vercel.app`. Its source, project, Preview runtime, database/role/migration checks, mock/off modes and 2700-second freshness contract were independently verified. B21 schedule `sch_01MA6HMQJW5A90HV2FJR76QESM` was enabled at `2026-12-19T07:44:35.299Z`, with automatic expiry `2026-12-19T09:44:31.531Z`. No manual invocation was made for this recurrence sample.

| Native execution | Fired at (UTC) | Native result | Time-correlated durable result |
| --- | --- | --- | --- |
| `schx_0T7VPHEV37NMWZZPMKAK8JYGGN` | `2026-12-19T07:59:29.143Z` | `scheduled` / `succeeded` | Row 8, `07:59:31.338Z`–`07:59:31.545Z`, ok, one tick |
| `schx_393K5KBDAG5YYR7RD5RWQ9MBX9` | `2026-12-19T08:14:29.403Z` | `scheduled` / `succeeded` | Row 9, `08:14:31.810Z`–`08:14:31.985Z`, ok, one tick |

The two automatic deliveries were 15 minutes and 0.260 seconds apart; the inspected native history contained zero failed invocations. The earlier successful `manual` entry `schx_493D0635DXK345NF5MA0FGMYJB` at `07:34:26.521Z` was excluded from the recurrence count. Both independently read-only correlated durable rows had events/jobs/ran all zero, `budget_exhausted=false`, no error and no alerts error. The shared `worker_runs` schema has no branch/deployment/SHA identity, so those rows are correlated by time, not signed attribution to a branch. These observations do not establish queue emptiness, isolated job consumption, all 13 agent workflows, or current-source operation of the canonical normal worker.

Cleanup disabled only B21, removed only the two entries created above, and explicitly redeployed the same verified source to Preview. Restored immutable deployment `dpl_5RUnF9DP311kETq3Xjtqi3Y6RFuD` / `https://fido-staging-6ke9dltp6-eduradiusllc.vercel.app` was READY with the exact source/branch/project. Final verification at `2026-12-19T08:17:38.301603Z` established:

- B21 schedule inactive, no `activeUntil`, GET `/cron/tick` restored to daily `17 7 * * *` UTC, runtime freshness restored to 90000 seconds, and zero remaining owned branch overrides.
- Readiness 200, 34 migrations, restricted PostgreSQL request role, encrypted storage, mock integrations and AI off. Shared worker health still reports `evidence_scope=shared_database` and `schedule_state=not_checked`.
- Normal shared worker `sch_01MA0FA50X9F3BEWZM6J7NB0AW` remained active on its original daily schedule. Its `updatedAt=1797460080684` was unchanged before, during and after this test; no normal-worker mutation was issued.

Sanitized operational snapshots are retained locally under ignored `dist/b21-b22/cron-recurrence/`, including `pre-activation.json`, `test-deployment.json`, `activation-result.json`, the two history polls (`poll-20261219T080121Z.json` and `poll-20261219T081541Z.json`), `cleanup-redeploy.json`, `restored-deployment.json` and `final-state.json`. The owned `state.json` records `phase=complete`, `cleanupRequired=false` and `cleanupCompleted=true`. These local artifacts supplement the checked-in [operational evidence](operations.json); they contain no credentials. Protected pilot and production remain NO-GO for the independently outstanding acceptance gates.

## Historical observations and remaining canonical-worker scope

- Existing normal shared worker: `integration/b07-b10-readiness`, schedule `sch_01MA0FA50X9F3BEWZM6J7NB0AW`, active daily `17 7 * * *`; latest source `47a69f45575a09eed4a82a59e4da0d3a28469570`. Two actual scheduled successes occurred 2026-12-17/18 at 07:25:40 UTC. This source predates the B16/B21 fixes.
- Requested B16 baseline branch: `feat/b16-b20-certification-closure`, source `0031ca8`, schedule `sch_01MA5PN50G1SHQS4V2JRK4XFD4`, inactive, zero executions in the inspected 24-hour window.
- B21 was initially inactive, daily, with no branch-specific cadence/freshness overrides. The bounded variant temporarily changed only those B21 settings and restored that baseline. Selected existing B21 entries read `FIDO_AI_MODE=off`, `FIDO_EMAIL_MODE=mock`, `FIDO_DEMO_SIGNIN=off`.
- Existing authorized CLI 54.2 can read the Schedules API. CLI 69.5 supports native schedule-history commands but did not share its credential context; its device-login attempt was cancelled. This plan uses the existing CLI/API and does not copy credentials.

## Optional future shared-worker handoff — not executed

The remaining procedure was prepared for a future approved window requiring isolated current-code job attribution. Its normal-worker disable/re-enable commands were not executed in the recurrence-only variant. Any future use requires a fresh source/deployment/safety review and explicit approval for that wider scope; it is not continuing authorization from the completed idle-handler test. The source pins below identify the completed test baseline, not permission to repeat it.

### Preconditions and source selection

1. Exact B21 source and merge CI must be green, including security scans and both PostgreSQL recovery modes. Freeze this branch during the observation window. Select the immutable B21 deployment whose project, Preview environment, Git branch and SHA match that verified source; do not use a moving alias or the unrelated copy-cleanup branch.
2. Recheck production approval remains unset, data class is synthetic, PostgreSQL/encrypted storage and restricted request role pass, and runtime integrations report email/payments/signing/SaaS billing/bank-feed mock and AI off. Demo sign-in remains off and existing owner MFA is untouched. Stop on any different mode.
3. The queue/database is shared across Preview instances. Native branch execution history proves the selected handler ran, but another old consumer could drain its jobs. For durable current-code job attribution, use an approved isolated staging database or explicitly approve a temporary shared-worker handoff and pause other old Preview write traffic/after-write drains for this window. Do not update, merge or deploy the old integration branch as an implicit part of this plan.
4. Save the two schedule states, native definitions, existing branch-only env metadata, immutable URLs/SHAs, readiness body and latest in-flight worker records. A disabled schedule does not cancel an invocation already dispatched. Wait for existing invocations/leases to finish before attributing new work. The normal worker must remain available until the replacement deployment is ready and verified.

### Narrow temporary configuration and deployment

The verified local CLI context is `C:\Cdev\FIDO MVP\Fido\dist\b21-b22\vercel-context`; its project.json points only to fido-staging. The root workspace remains linked to the separate fido project. Reinspect context before writes.

```powershell
$workerContext = 'C:\Cdev\FIDO MVP\Fido\dist\b21-b22\vercel-context'
$workerBranch = 'feat/b21-b22-certification'
$workerSelector = 'teamId=team_zNHlJbJHa4YZFwN4p9lcHzEH&projectId=prj_XS4jNpIEFEVS5OwAR7MB23onAyxi&branch=feat%2Fb21-b22-certification&namespace=default'
$normalSelector = 'teamId=team_zNHlJbJHa4YZFwN4p9lcHzEH&projectId=prj_XS4jNpIEFEVS5OwAR7MB23onAyxi&branch=integration%2Fb07-b10-readiness&namespace=default'
# Reconfirm these against the approved exact-source CI/deployment review:
$verifiedCommit = '39b7d5d15da5fc3d5db4fc8ceab14fafe19c3e42'
$verifiedB21Deployment = 'dpl_GGiBnsq6tckzPBYjoo4zqvU5zog2'
vercel project inspect --cwd $workerContext --scope eduradiusllc --non-interactive
# Only if branch-only cadence entries are still absent:
vercel env add FIDO_CRON_SCHEDULE preview $workerBranch --value '*/15 * * * *' --no-sensitive --yes --cwd $workerContext --scope eduradiusllc
vercel env add FIDO_CRON_MAX_AGE_S preview $workerBranch --value '2700' --no-sensitive --yes --cwd $workerContext --scope eduradiusllc
vercel redeploy $verifiedB21Deployment --target preview --scope eduradiusllc --no-wait
```

Record the returned temporary immutable deployment. Wait for READY, then independently verify its source equals `$verifiedCommit`, its project/environment/branch are correct, the baked/native definition is GET /cron/tick at `*/15 * * * *`, and runtime freshness is 2700 seconds. Recheck mock/off modes and database/request-role probes. If redeploy does not retain the intended branch or refresh its branch env, stop; do not fall back to another project or deploy arbitrary workspace files. No change to global/project-wide env, production env or secrets is needed. Vercel deployment READY is separate from application readiness: with a 2700-second test window, the shared worker row may be stale before the first automatic B21 run, so /readyz can correctly return 503 solely for worker freshness. Retain that baseline, require the database/migration/request-role and mode checks to pass, then let an actual scheduled run establish recovery. Do not manually invoke the worker to manufacture a pre-test readiness 200.

### Controlled handoff and two automatic deliveries

Only after root approves the verified replacement and handoff, deactivate the old normal schedule and allow its previously dispatched work to finish. Native B21 schedule must have been inspected; new static Preview schedules start inactive.

```powershell
# Approved shared-worker handoff only; omit when using an isolated database:
vercel api "/v1/schedules/fido-worker/disable?$normalSelector" --method POST --scope eduradiusllc --raw
$enableBody = Join-Path $env:TEMP 'fido-worker-b21-two-hour-window.json'
@{ until = [DateTimeOffset]::UtcNow.AddHours(2).ToUnixTimeMilliseconds() } | ConvertTo-Json | Set-Content -LiteralPath $enableBody -Encoding utf8
vercel api "/v1/schedules/fido-worker/enable?$workerSelector" --method POST --input $enableBody --scope eduradiusllc --raw
vercel api "/v1/schedules/fido-worker?$workerSelector" --method GET --scope eduradiusllc --raw
vercel api "/v1/schedules/fido-worker/executions?$workerSelector&limit=20" --method GET --scope eduradiusllc --raw
```

Confirm state active and activeUntil equals the bounded expiry. Do not manually invoke or POST a cron request. Observe at least two executions with invokeSource=scheduled and succeeded outcomes; retain IDs, firedAt, platform results/metrics, exact deployment/SHA before and after, current worker_runs completion/ok aggregates and queue/retry/error observations. Exclude manual entries. Hobby permits 15-minute cadence with up to 15 minutes jitter: allow up to 60–90 minutes for a bounded observation, querying history at reasonable intervals. No production or live-provider fixture is permitted. If an observed failure occurs, preserve it and stop the claim; do not replace it with a manual successful invocation.

A shared readiness 200 still means shared_database / schedule_state=not_checked; it does not supply the two native executions. Two idle successful handler completions prove current-code recurrence within the observed window, not all 13 agent workflows or queue emptiness. Attribute any synthetic job effect only when no competing consumer can explain it. With AI off, source39 holds agent dispatch and leasing; job-level agent certification needs a separately approved safe configuration and fixtures.

### Cleanup and rollback — required even on failure

Use a finally/owned operator cleanup path. The two-hour expiry stops the temporary schedule if the operator loses control; it does not re-enable the normal worker automatically.

```powershell
vercel api "/v1/schedules/fido-worker/disable?$workerSelector" --method POST --scope eduradiusllc --raw
# Remove only the two new branch-specific entries created above:
vercel env rm FIDO_CRON_SCHEDULE preview $workerBranch --yes --cwd $workerContext --scope eduradiusllc
vercel env rm FIDO_CRON_MAX_AGE_S preview $workerBranch --yes --cwd $workerContext --scope eduradiusllc
vercel redeploy $verifiedB21Deployment --target preview --scope eduradiusllc --no-wait
# After the current test invocation has drained and daily rebuild is verified,
# restore the pre-existing normal worker's active state if the approved rollback calls for it:
vercel api "/v1/schedules/fido-worker/enable?$normalSelector" --method POST --scope eduradiusllc --raw
```

Verify returned daily rebuild uses the same tested source, GET /cron/tick, normal `17 7 * * *` / 90000-second contract, B21 schedule inactive, and no temporary env overrides. Reinspect the normal worker's active state/source and preserve the before/after evidence. Restoring old47a69f4 preserves the baseline shared worker, but current-code pilot readiness remains NO-GO until its canonical consumer is approved/reconciled; do not describe that rollback as deploying current fixes to the normal worker. If the daily rebuild fails, keep the B21 schedule inactive, preserve the failure, and restore the prior normal worker after the test invocation has finished; do not leave the shared queue without its original scheduled consumer merely because the optional rebuild failed. Record cleanup failure and withhold acceptance. If any original branch state/value differs from the captured baseline, restore that exact value/state rather than the examples. Never leave both competing shared-worker schedules enabled by accident.

References: [environment/state and temporary activation](https://vercel.com/docs/schedules/manage), [enable API until field](https://vercel.com/docs/schedules/http-api), [Hobby cadence/jitter](https://vercel.com/docs/schedules/limits), [immutable deployment rebuild](https://vercel.com/docs/cli/redeploy).
