---
id: sop/ai-agent-approvals
title: AI agent approvals and escalation
summary: Review agent proposals on their cited evidence, approve or reject, and pause agents when needed.
owner: Firm owner
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: staff
roles: []
status: draft
order: 9
sources: [src/agents/runtime.ts, src/agents/registry.ts, src/http/views_agents.ts, docs/PRD.md]
related: [agents/workforce, guides/owner]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Agents propose; people decide; commands execute exactly once.

## Trigger
A proposal appears in **Agents** or in a workspace review list.

## Prerequisites
- A reviewer role named on the proposal.

## Steps
1. Open the proposal. Read the rationale and the cited evidence revision; flags such as *untrusted instructions detected* mean the source tried to steer the agent.
2. **Accept and run** or **Reject**. Accepting runs the command with an idempotency key and shows a receipt.
3. If the evidence changed since the proposal, it is superseded; review the new one.
4. To stop all agents, the owner uses **Pause all agents**; manual work continues.

## Authorization
Only the reviewer roles on the proposal; a proposal never executes itself.

## Evidence
Agent runs, tool calls, proposals, decisions and receipts.

## Exceptions
- The model runs in mock mode in this build; a live model needs a key and an approved evaluation (G16).

## Escalation
Repeated failures land in dead letters (visible to platform operations); retry or reconcile from the agent queue.
