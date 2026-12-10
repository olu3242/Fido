# Fido BRD v0.1

## 1. Objective
Win small multi-lawyer firms with a governed matter workflow: every matter shows owner, next step, blocker and supporting evidence, and approvals cannot silently outlive their evidence.

## 2. Positioning
Clio is the breadth benchmark (documented 2026-11-30; availability varies by plan). Fido does not claim parity. Its differentiator is a hypothesis to test: reviewers see source evidence, know exactly what was approved, and detect stale approvals. Competitor behavior claims require an authorized trial.

## 3. Stakeholders
Pilot firm owner (sponsor), practice manager, responsible and reviewing lawyers, finance lead, clients, product team, provider vendors.

## 4. Business requirements
| ID | Requirement | Measure |
|---|---|---|
| BR1 | No matter without owner and next action | Zero at weekly review |
| BR2 | Block approvals on stale evidence | 100% blocked in tests and pilot |
| BR3 | Faster reviewer source lookup | Baseline vs Fido on same synthetic matter |
| BR4 | One flat-fee engagement end to end | Intake to closure with audit trail |
| BR5 | AI stays assistive and firm-controlled | Zero unauthorized external effects; pause works |
| BR6 | Protect confidentiality | Cross-firm and restricted-matter leakage = 0 |

## 5. Phasing
1. Foundation: pilot jurisdiction, providers, authorization, intake, conflicts (C01–03, R48–50).
2. First governed matter: source-linked deadlines, portal, signed engagement, opening.
3. Verified billing and closure: flat fee, hosted payment test, close/reopen, recovery (C07, R51–53).
4. Expansion by demand: trust, hourly, court rules, templates, mobile, accounting, inbound email, research, each separately certified.
Out of pilot scope: native trust, court-rule engine, e-filing, legal research, contingency billing.

## 6. Assumptions and constraints
One firm, one office, one workflow. The pilot firm owns legal and ethics review; Fido gives no legal advice. Synthetic data until the firm approves production data. Provider-certified integrations are distinguished from demos.

## 7. Risks
| Risk | Mitigation |
|---|---|
| Trust accounting errors | External authority until native controls verified |
| AI error in legal context | Human gates, citations, abstention, evaluation fixtures |
| False provider confirmation or outage | Mock/live modes, reconciliation, outbox |
| Scope creep toward Clio breadth | Demand-gated expansion with acceptance evidence |
| Overclaiming | Label sample data; claim only verified features |

## 8. Commercial model (to confirm)
Per-seat firm subscription plus optional implementation/migration fee; set with the pilot firm.

## 9. Pilot acceptance
Accepted when the pilot path runs on synthetic records with a final audit trail, acceptance tests pass, and PRD §11 decisions are closed.
