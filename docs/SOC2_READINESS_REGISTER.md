# Fido SOC 2 readiness register (draft, management review required)

> **Status: NOT SOC 2 ATTESTED.** This is an internal readiness gap register, not a SOC 2 report, certification, independent assessment or assertion of control operating effectiveness. No control is "auditor verified" by this document.

Created: 2026-12-16. Evidence baseline: `main` at `67e543ebe3e3ba1926f666a5027d189caa19868d`; PR #20 Task Overview at `d092afed2efa87813a0a1c7d82cc34fa24859a7e` remains separate/unmerged at the time of initial preparation. This document does not alter authentication, production gates, financial processing, privileged access or releases.

## Examination scope proposal (subject to management and independent CPA agreement)

- **System:** Fido legal-practice SaaS, supporting infrastructure, personnel, policies, service providers and operating processes, not merely application source code.
- **Trust Services categories:** Security (foundational), Availability, Processing Integrity, Confidentiality, Privacy (proposed all five; final scope to be agreed with auditor).
- **Reference:** AICPA 2017 Trust Services Criteria with revised points of focus (2022); SOC 2 Description Criteria with revised implementation guidance (2022). Proposed 2027 criteria are exposure drafts, not silently adopted requirements.
- **Boundary:** Synthetic/preview evidence cannot be passed off as production operating evidence. SOC 2 Type I is point-in-time design assessment; Type II requires an independent CPA's examination of design and operating effectiveness over a defined observation period.

## Evidence and status definitions

- `CODE_EVIDENCE`: relevant code/tests exist, but completeness, operating effectiveness and hosted operation have **not** been independently confirmed.
- `PARTIAL`: some controls operate in synthetic/CI, with critical setup or operational evidence still missing.
- `NOT_EVIDENCED`: required policy, approval, vendor proof or operating artifact not located in the reviewed repo docs; it may exist elsewhere.
- `BLOCKED_EXTERNAL`: external provider, legal/commercial decision, access, independent assessment or real-environment evidence is necessary.
- `AUDIT_READY`: do not apply until an accountable owner has reviewed evidence, control operation and auditor requirements; not synonymous with attested.

## Control-to-evidence mapping

| Control group / relevant TSC family | Fido implementation evidence | Gap or limitation | Status | Accountable owner (assign) | Required proof |
|---|---|---|---|---|---|
| Governance and ethical conduct (CC1) | Approval/policy workflows, recorded business decisions (`docs/PRD.md`, `docs/GAP_REGISTER.md`) | Board/management oversight, code of conduct, security policy ownership and signed acknowledgements not evidenced | NOT_EVIDENCED | Management / GRC | Approved policies, assigned owners, acknowledgements, management review minutes |
| Risk assessment and fraud (CC3) | Gap register and security fixes (`docs/GAP_REGISTER.md`) | Formal annual/triggered risk assessment; legal-sector threats, agent misuse, BCP, vendor and fraud risk acceptance | PARTIAL | Security lead | Risk register, treatments, accountable acceptance, periodic review |
| Monitoring and remediation (CC4) | Security events/metrics, CI checks, release controls | Continuous alerting, evidence retention, incident trend reviews and closure SLAs not verified on hosted service | PARTIAL | Operations / Security | Alerts, tickets, escalation logs, review and remediation timestamps |
| Access and identity (CC6) | Sessions/TOTP/OIDC contract, RLS and matter-wall tests (`docs/ARCHITECTURE_DECISIONS.md`, `docs/GAP_REGISTER.md`) | Production IdP/MFA policy, privileged access reviews, joiner/mover/leaver proofs, hosted tenant isolation and independent pen test | BLOCKED_EXTERNAL | IAM owner | IdP policy screenshots, MFA test, access review exports, deprovision records, pen-test report |
| Logical/physical protection and encryption (CC6) | Encrypted document blobs, RLS, provider preflight, secret/container scanning | Key custody/rotation tests, production encryption configurations, vendor physical security reports not verified | PARTIAL | Security / Platform | KMS config, rotation records, encryption tests, vendor SOC reports |
| Secure operations / vulnerability management (CC7) | CodeQL, gitleaks, dependency scan, Trivy and security regression tests | Formal severity SLAs, asset inventory, patch reporting, hosted vulnerability scans, incident exercises | PARTIAL | Security / Engineering | Scan history, ticket lifecycle, exceptions, tabletop or exercise report |
| Change management (CC8) | PR/CI, migrations, release gate, approval records | Written SDLC policy, separation of duties, emergency change process, access and branch protection snapshots, sampled review evidence | PARTIAL | Engineering lead | Change tickets, reviewer approvals, deploy logs, branch-protection export |
| Vendor and third-party risk (CC9) | Provider adapter design and mock/live boundaries | Vendor inventory, due diligence, DPA/BAA applicability review, subservice controls, annual vendor reassessment | NOT_EVIDENCED | Management / Legal | Vendor register, contracts, SOC reports, risk ratings, corrective actions |
| Availability (A1) | Readiness endpoints, recovery tests and operational metrics | Real persistent staging/production monitoring, approved SLO, hosted PITR/offsite backup, measured RTO/RPO, restoration exercise | BLOCKED_EXTERNAL | Platform / Operations | Monitors, incident reports, backup logs, restore and failover records |
| Processing integrity (PI1) | Matter/approval invariants, immutable trust ledger, replay/idempotency, task overview synthetic tests | Hosted transaction-level E2E, live-provider reconciliation and recurring exception reviews | PARTIAL | Product / Finance / Engineering | E2E runs, reconciliation samples, exception reports, corrective actions |
| Confidentiality (C1) | Matter-wall/RLS, restricted docs/media, document encryption, scoped exports and retention | Data classification, sanctioned external sharing, key rotation, access recertification, deletion demonstration | PARTIAL | Security / Legal | Classification inventory, access review, deletion/retention evidence |
| Privacy (P1-P8) | Portal consent/revocation, waitlist consent and retention design | Approved notice, data inventory and purposes, DSR procedures, breach notifications, processor/subprocessor contracts, rights request execution tests | PARTIAL | Privacy / Legal | Notices, consent snapshots, DSR logs, vendor DPAs, privacy reviews |
| AI agent governance (cross-cutting CC6/CC7/PI1/C1/P) | Thirteen governed agents, scoped proposals, human approvals, release evals | Live-model contract controls, data-use restrictions, prompt injection/agent red-team, model change reviews and evidence of human oversight in operation | PARTIAL | AI governance / Security | Model inventory, eval artifacts, red-team report, approved allowlist and review records |

## Required workstreams (must be broken into testable tickets)

1. **Scope and ownership:** Assign accountable controls, actual owners, system inventory and data flow diagrams; select CPA firm and scope. No invented signatures.
2. **Policy pack:** Write and approve information security, access control, SDLC/change, vulnerability, incident response, BCP/DR, backup, vendor risk, data classification, retention/disposal, privacy, AI use and employee onboarding/offboarding policies. Approval evidence must be human-signed.
3. **Technical closure:** Certify persistent staging auth/MFA, RLS/tenant walls, KMS/secrets, encryption, audit logs, SIEM/alerting, backups/PITR, production-like deployments, private storage, restore, incident detection and full E2E.
4. **Provider and legal dependencies:** Identity, signing, email, payments, bank feeds, Clio migration and jurisdiction rules must have genuine contract evidence and authorized testing, or remain excluded/blocked in the auditable scope.
5. **Evidence pipeline:** For each control, capture immutable artifact URI, SHA/date, environment, human owner, test procedure, frequency, operating period and result. Never synthesize or backdate evidence.
6. **Independent testing:** Commission vulnerability/penetration assessment; conduct incident tabletop, disaster recovery test and access recertification; document findings and retests.
7. **Audit:** CPA determines final scope and Type I/Type II timing; only an issued independent report may substantiate a claim about a SOC 2 engagement.

## Release gates and measurable targets

- `feature_engineering_score >= 90` is a project delivery target **not** a SOC 2 opinion.
- A feature with critical tenant isolation, authorization, confidentiality, integrity or financial-control failure is **NO-GO** regardless of composite score.
- Require a control coverage matrix (TSC -> risk -> control -> owner -> test -> artifacts -> status); no evidence means not verified.
- `FIDO_E_RELEASE_GATE` and production funds constraints remain untouched until separate certification and authorized release.
- Produce monthly readiness reviews and exception aging (frequency can be updated by the auditor); Type II observation cannot be retroactively invented.

## Immediate next tickets

- SOC2-01 Governance owner and service-system boundary; draft policies for approval.
- SOC2-02 Inventory production/staging assets, service providers, subprocessors and data flows.
- SOC2-03 Access-review and MFA evidence collection; joiner/mover/leaver runbook.
- SOC2-04 Hosted backup/restore + recovery objective measurement.
- SOC2-05 Audit log retention, alert routing, incidents and response tabletop.
- SOC2-06 Change-management evidence and branch protection verification.
- SOC2-07 Security review of Task Overview (PR #20) and every persona authorization path.
- SOC2-08 Privacy request, consent, retention and deletion certification.
- SOC2-09 AI model/agent governance testing against authorization, confidentiality and prompt injection.
- SOC2-10 Auditor scoping, independent testing and Type I/II readiness assessment.

**Management decision required:** Confirm system boundary, target audit categories, control owners, acceptable observation window and budget. No public SOC 2 compliant/certified/attested claims pending auditor report.
