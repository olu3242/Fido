---
id: sop/conflict-review
title: Conflict review
summary: Run the conflict search, decide on current parties, and re-decide when a party is added.
owner: Responsible lawyer
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: staff
roles: [lawyer, owner, manager]
status: draft
order: 3
sources: [src/workflow/commands.ts, docs/PRD.md, docs/ACCEPTANCE_SCENARIOS.md]
related: [sop/engagement-approval, guides/lawyer]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
No engagement proceeds on a conflict decision made for a different set of parties.

## Trigger
Routing runs the search; any change to parties requires a new decision.

## Prerequisites
- Parties recorded on the inquiry. A responsible lawyer assigned.

## Steps
1. Open the matter's **Conflict review** and read the search results and the conflict agent's summary (a proposal, not a decision).
2. Record the decision with **Record decision**: clear or decline. Declining ends the matter at the declined stage.
3. If parties change (**Parties (changes require a new conflict decision)**), the earlier clearance is invalidated; repeat the search and decision.

## Authorization
A lawyer records the decision. Intake and paralegals cannot.

## Evidence
The decision, the parties it covered and the person, on the matter timeline; superseded decisions remain.

## Exceptions
- The search is exact-match only; fuzzy and entity matching are not built (gap G05).

## Escalation
Unclear results go to the reviewing lawyer or the owner per firm policy.
