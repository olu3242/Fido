# Current-code hosted worker verification — prepared, not executed

Scope: `fido-staging` (`prj_XS4jNpIEFEVS5OwAR7MB23onAyxi`), team `team_zNHlJbJHa4YZFwN4p9lcHzEH`, Preview branch `feat/b21-b22-certification`, native `fido-worker` / `default`. No production target, live sender/payment/signing, bank feed, live model, secret rotation or restore operation is included. Root must fill the exact green source SHA and its immutable B21 Preview deployment before applying this plan.

## Read-only facts already checked

- Existing normal shared worker: `integration/b07-b10-readiness`, schedule `sch_01MA0FA50X9F3BEWZM6J7NB0AW`, active daily `17 7 * * *`; latest source `47a69f45575a09eed4a82a59e4da0d3a28469570`. Two actual scheduled successes occurred 2026-12-17/18 at 07:25:40 UTC. This source predates the B16/B21 fixes.
- Requested B16 baseline branch: `feat/b16-b20-certification-closure`, source `0031ca8`, schedule `sch_01MA5PN50G1SHQS4V2JRK4XFD4`, inactive, zero executions in the inspected 24-hour window.
- B21 branch env metadata currently has no branch-specific `FIDO_CRON_SCHEDULE` or `FIDO_CRON_MAX_AGE_S` entry. Selected existing B21 entries read `FIDO_AI_MODE=off`, `FIDO_EMAIL_MODE=mock`, `FIDO_DEMO_SIGNIN=off`. Recheck immediately before applying; abort on unexpected overrides rather than overwrite them.
- Existing authorized CLI 54.2 can read the Schedules API. CLI 69.5 supports native schedule-history commands but did not share its credential context; its device-login attempt was cancelled. This plan uses the existing CLI/API and does not copy credentials.

## Preconditions and source selection

1. Exact B21 source and merge CI must be green, including security scans and both PostgreSQL recovery modes. Freeze this branch during the observation window. Select the immutable B21 deployment whose project, Preview environment, Git branch and SHA match that verified source; do not use a moving alias or the unrelated copy-cleanup branch.
2. Recheck production approval remains unset, data class is synthetic, PostgreSQL/encrypted storage and restricted request role pass, and runtime integrations report email/payments/signing/SaaS billing/bank-feed mock and AI off. Demo sign-in remains off and existing owner MFA is untouched. Stop on any different mode.
3. The queue/database is shared across Preview instances. Native branch execution history proves the selected handler ran, but another old consumer could drain its jobs. For durable current-code job attribution, use an approved isolated staging database or explicitly approve a temporary shared-worker handoff and pause other old Preview write traffic/after-write drains for this window. Do not update, merge or deploy the old integration branch as an implicit part of this plan.
4. Save the two schedule states, native definitions, existing branch-only env metadata, immutable URLs/SHAs, readiness body and latest in-flight worker records. A disabled schedule does not cancel an invocation already dispatched. Wait for existing invocations/leases to finish before attributing new work. The normal worker must remain available until the replacement deployment is ready and verified.

## Narrow temporary configuration and deployment

The verified local CLI context is `C:\Cdev\FIDO MVP\Fido\dist\b21-b22\vercel-context`; its project.json points only to fido-staging. The root workspace remains linked to the separate fido project. Reinspect context before writes.

```powershell
$workerContext = 'C:\Cdev\FIDO MVP\Fido\dist\b21-b22\vercel-context'
$workerBranch = 'feat/b21-b22-certification'
$workerSelector = 'teamId=team_zNHlJbJHa4YZFwN4p9lcHzEH&projectId=prj_XS4jNpIEFEVS5OwAR7MB23onAyxi&branch=feat%2Fb21-b22-certification&namespace=default'
$normalSelector = 'teamId=team_zNHlJbJHa4YZFwN4p9lcHzEH&projectId=prj_XS4jNpIEFEVS5OwAR7MB23onAyxi&branch=integration%2Fb07-b10-readiness&namespace=default'
# Fill these from the completed exact-source CI/deployment review, never from latest:
$verifiedCommit = 'c6d2cdfc2e51b0d09f3727ed2977ae53d466f9bf'
$verifiedB21Deployment = 'dpl_DHGK49sgnbfensvgcYm9HcTP3bxf'
vercel project inspect --cwd $workerContext --scope eduradiusllc --non-interactive
# Only if branch-only cadence entries are still absent:
vercel env add FIDO_CRON_SCHEDULE preview $workerBranch --value '*/15 * * * *' --no-sensitive --yes --cwd $workerContext --scope eduradiusllc
vercel env add FIDO_CRON_MAX_AGE_S preview $workerBranch --value '2700' --no-sensitive --yes --cwd $workerContext --scope eduradiusllc
vercel redeploy $verifiedB21Deployment --target preview --scope eduradiusllc --no-wait
```

Record the returned temporary immutable deployment. Wait for READY, then independently verify its source equals `$verifiedCommit`, its project/environment/branch are correct, the baked/native definition is GET /cron/tick at `*/15 * * * *`, and runtime freshness is 2700 seconds. Recheck mock/off modes and database/request-role probes. If redeploy does not retain the intended branch or refresh its branch env, stop; do not fall back to another project or deploy arbitrary workspace files. No change to global/project-wide env, production env or secrets is needed. Vercel deployment READY is separate from application readiness: with a 2700-second test window, the shared worker row may be stale before the first automatic B21 run, so /readyz can correctly return 503 solely for worker freshness. Retain that baseline, require the database/migration/request-role and mode checks to pass, then let an actual scheduled run establish recovery. Do not manually invoke the worker to manufacture a pre-test readiness 200.

## Controlled handoff and two automatic deliveries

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

A shared readiness 200 still means shared_database / schedule_state=not_checked; it does not supply the two native executions. Two empty successful drains prove current-code scheduling and durable drain completion, not all 13 agent workflows. Attribute any synthetic job effect only when no competing consumer can explain it.

## Cleanup and rollback — required even on failure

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
