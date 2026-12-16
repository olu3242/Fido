# Fido SOC 2 remediation plan

**Status:** draft backlog for management approval. No control is assumed operating or auditor-ready.

| Priority | Workstream | Remediation / acceptance criterion | Owner | External dependency | Status |
|---|---|---|---|---|---|
| P0 | SOC2-01 scope and governance | Select management owners, CPA scope and system boundary; approve policy packet | Management/GRC | Management decision | blocked |
| P0 | Production identity | Approve production IdP/MFA, run JML and access-recertification drill | IAM owner | Production identity provider | blocked |
| P0 | Independent security assessment | Commission penetration test, retest findings and document scope/limitations | Security | Qualified assessor | blocked |
| P0 | Live legal/financial gates | Keep live legal, funds and payments disabled until contracts and independent approval | Legal/Finance/Owner | Provider/legal/accounting certification | blocked |
| P1 | SOC2-02 asset and vendor inventory | Reconcile environments, processors, data flows and contracts | Platform/Legal | Vendor responses and SOC reports | open |
| P1 | SOC2-04 backup/DR | Provision persistent staging, PITR/off-site backup, SLO/RTO/RPO and restore test | Platform/Operations | Approved database and budget | blocked |
| P1 | SOC2-05 monitoring/incident response | Configure approved alert routing, retention and incident tabletop | Operations/Security | Hosting/logging provider | blocked |
| P1 | SOC2-06 change management | Export branch protection and required-review evidence; document emergency change | Engineering lead | Repository settings | open |
| P1 | SOC2-07 persona security review | Execute and retain owner/manager/lawyer/paralegal/intake/finance/platform/portal negative tests | Security/QA | Protected staging sessions | partial |
| P1 | SOC2-08 privacy | Approve notices, DSR/deletion process and data-retention schedule | Privacy/Legal | Management and legal approval | blocked |
| P1 | SOC2-09 AI governance | Record model inventory, live allowlist, red-team, prompt-injection and human-review evidence | AI governance | Provider/model contract | partial |
| P1 | SOC2-10 auditor readiness | Produce evidence package and request CPA Type I/II scoping | Management/GRC | CPA engagement | blocked |
| P2 | Hosted Task Overview sessions | Open protected staging Owner/Manager/Lawyer personas and verify page/navigation/security | QA/Engineering | Persistent staging database and SSO | open |
| P2 | Evidence automation | Add immutable CI evidence manifest and export control sampling | Engineering/Security | Artifact storage/retention | open |

## Exit criteria

- No P0 control remains unowned or untested.
- Independent review identifies no unresolved critical/high finding.
- Hosted persistence and transaction testing are measured.
- Human-approved policies and evidence exist.
- A CPA scope agreement is signed.
- A Type I/Type II report is issued before any SOC 2 attestation claim.
