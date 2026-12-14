---
id: agents/workforce
slug: workforce
title: The AI workforce and its governance
summary: Thirteen agents read scoped sources and write proposals; eligible people approve the exact proposal and evidence revision before any command runs.
owner: Firm owner (agent policy) · Platform administrator (runtime)
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: staff
status: draft
audience: [owner, manager, lawyer, intake, paralegal, finance]
order: 1
sources: [src/agents/registry.ts, src/agents/runtime.ts, src/agents/model.ts, docs/PRD.md, docs/RELEASE_CERTIFICATION.md]
requirements: [R48, R49, R50, R51, R53]
related: [sop/ai-agent-approvals, guides/owner]
screenshots: [agents-queue]
revisions:
  - 2026-12-14 · r1 · First draft; the registry table below is read live from the code (not approved)
---
## How agents work
1. **Trigger:** an audit event (for example `document.uploaded`) is written to the outbox and leased by the worker.
2. **Scoped tools:** each agent may call only the tools listed for it; calls are recorded with the run.
3. **Proposal:** the agent writes a proposal with its rationale, the evidence it used (document and revision) and the reviewer roles who may decide.
4. **Human gate:** an eligible person approves or rejects. Approval binds to that exact proposal and evidence revision and is re-checked when the command runs.
5. **Execution receipt:** an approved command runs once under an idempotency key and records a receipt; duplicates and timeouts never create a second effect.

![Agent queue](shot:agents-queue)

## Approval gates
- Conflict decisions, engagement, critical deadlines, client-facing sends, financial approvals and closure always stay with eligible people.
- Only seven proposal kinds can execute after approval; the rest are information only. The table below marks each.
- The submitter of a request is never its reviewer (independence by person ID).

## Failure recovery
- Bounded retries; jobs that keep failing become dead letters that operators can see and retry.
- Uncertain results are reconciled before any retry that could repeat an effect.
- A proposal whose evidence changed is superseded, not executed.

## Restrictions
- **Firm pause:** the owner's **Pause all agents** stops new proposals at once; the manual workflow always remains.
- Text inside documents and messages is untrusted: attempts to instruct the agent are flagged (`untrusted_instructions_detected`) and never followed.
- The model runs in **mock** mode in this build. A live model needs a key and an approved evaluation (G16); the release gate requires every agent evaluation to pass (18/18 recorded).
- Agents never release funds, bypass approvals or see matters outside their scope.
