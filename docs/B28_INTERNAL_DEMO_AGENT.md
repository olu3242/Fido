# B28 Internal Demo Agent — administrator scope, trigger configuration and acceptance

**Classification:** Internal-only; no public demo-agent route. **Controller:** existing Fido Platform Administrator with current verified MFA, via the Persona Lab controller proof.

## Access model

- Protected route `/app/platform/demo-agent` serves studio HTML; `/app/platform/demo-agent/runner.js` and `/app/platform/demo-agent/style.css` require the same verified controller.
- GET/HEAD only. No POST, API, worker dispatch, AI model calls, database mutations, background schedules or real persona impersonation.
- No public `landing/demo-agent.html` or `/assets/demo-agent.*` copy. No public homepage link.
- Platform users without MFA, non-platform firm staff, fictional child personas, expired/revoked controllers and anonymous users must not read any studio asset.
- All other real actions remain in the protected Persona Lab and subject to existing tenant, role, restricted-matter, MFA and independent reviewer controls.

## Manual trigger / configuration contract

Selections are **run-local UI state only** (not persisted):

1. Persona: one of eight predefined roles.
2. Practice: Estate Planning/Probate, Immigration or Civil Litigation (fictional scenarios).
3. Feature: role-specific allowlist; unavailable features cannot be selected through the UI.
4. Trigger: one fixed synthetic dry-run label associated with the selected feature. No arbitrary input or dynamic event routing.
5. Mandatory governance flags: human review always indicated; synthetic-only mode enforced and not user-disableable.

| Feature | Demonstration trigger (synthetic label only) | Review boundary |
| --- | --- | --- |
| Command Center | `command.review` | Owner / manager authorizes real action |
| Intake | `inquiry.created` | Manager assigns; lawyer checks conflicts |
| Conflicts | `conflict.searched` | Lawyer determines outcome |
| Engagement | `conflict.cleared` | Lawyer approves exact revision |
| Matter/tasks | `matter.opened` | Scoped staff decision |
| Documents | `document.revised` | Authorized reviewer verifies evidence |
| Deadlines | `document.uploaded` | Lawyer confirms due date and source |
| Billing/trust | `invoice.drafted` | Independent eligible financial review |
| Portal | `portal.share.proposed` | Staff grants or revokes access |
| AI workforce | `agent.proposed` | Human authorizes consequential effect |
| Migration | `migration.preview` | Firm operator approves import |
| Audit/security | `audit.review` | Platform operator reviews exception |

**Important:** The labels above are demo UI identifiers, **not** proof that corresponding real agent runtime event subscriptions exist. The actual runtime registry still owns its own trigger/tool/proposal permissions. No automated/scheduled trigger is enabled; the Run/Next controls only progress fixed explanatory text in the browser.

## Negative / functional acceptance

- Anonymous, forged/ordinary firm persona, expired/revoked-MFA, production or wrong-scope controller: 403.
- Authenticated MFA platform controller: Studio HTML and each dependent asset 200, `no-store`, `noindex`.
- POST and unknown studio paths: 405/404, no effects.
- Public demo-agent file URLs: 404.
- All eight roles can select their allowlisted features, practice and fixed manual trigger.
- Run, step, reset and reduced-motion controls work without server calls, browser storage or real tool execution.
- All four stages show the sample scope and human approval barrier; no simulated completion is reported as actual approval.
- Test with 320px, 390px, 768px, 1280px viewport sizes and keyboard access.
- Hosted browser proof with an approved platform MFA identity remains a separate **BLOCKED** acceptance item until executed.

**Release:** staging review only; do not switch canonical staging alias or production, merge draft PRs, use real data or turn on live providers without independent release authorization.
