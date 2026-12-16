# Fido Documentation Release v0.1 — editorial review and publication gate

**Status:** DRAFT — no public article approved. **Environment:** protected synthetic Vercel Preview only.
**Source:** documentation merged in PR #15, merge `3a6e57e`; `docs/center/README.md`; `docs/BRAND.md`; `docs/RELEASE_CERTIFICATION.md`.
**Release authority:** named product/content reviewer (not assigned); security/privacy reviewer for public material (not assigned).
**Rule:** maintain `status: draft` until an authorized named human has reviewed exact source content and relevant media. Do **not** fill `approved_by` or `approved_on` with placeholders.

## 1. Initial publication candidates

| Article | Candidate decision | Blocking editorial work |
|---|---|---|
| `product/overview` | HOLD | Replace/remove staff-only `shot:matter-workspace` and `shot:ws-owner` from the public rendering (do not reclassify staff screenshots just to publish). Confirm that technical engine details and internal platform route references are intended for public disclosure; verify provider/hosting claims against current evidence. |
| `product/limitations` | HOLD | Review descriptions of operational weaknesses and specific error codes for appropriate public detail; prefer a consumer-facing limitations summary, retaining complete technical details behind staff access. Confirm no compliance or production-readiness overclaims. |
| `guides/client-portal` | HOLD | Current draft includes staff-only screenshots `client-home`, `client-matter`, `staff-portal`, `notifications`; includes staff procedures and demo sign-in mechanics. Create a separate customer-facing version with approved public captures and omit internal administration steps. |
| `guides/owner` and other firm role guides | HOLD | Keep existing detailed operational guides in staff visibility or prepare distinct redacted public summaries. Do not publish demo identities, internal routes, restricted-matter procedures, agent execution details or staff-only screenshots. |
| `agents/workforce` | NOT CANDIDATE as-is | Existing staff-only article contains runtime and governance implementation details. Write separate approved public high-level summary if needed. |
| `releases/*` | HOLD | Drafts are engineering evidence, not user-facing production announcements. Never imply that release notes prove live readiness. |
| `sop/*`, `/docs/readiness`, platform assets | RESTRICTED | No change: SOP by role; security, operations, readiness and sensitive evidence by platform-admin authority only. |

**Important:** `visibility: public` means an article is eligible for publication *after* approval, not that its embedded screenshots are public. Never weaken media authorization or promote an internal image to public just to make an article render.

## 2. Public v0.1 minimum set
Only when reviewed and signed:
- A short product overview explaining the promise, intended users and fictional/demo nature of current evidence.
- A transparent, non-sensitive limitations and availability statement.
- A concise client-portal introduction **without** operational staff procedures or internal images.
- Optionally, one approved, synthetic-only screenshot captured specifically for public use with provenance, alt text and a public visibility classification.

Eight detailed role guides, internal SOPs and release evidence are **not** part of the minimum public launch.

## 3. Approval fields and evidence checklist

For **each** proposed article, the reviewer must record:
- [ ] Exact article ID and immutable reviewed commit SHA.
- [ ] Reviewer identity and authority; completion date in ISO-8601.
- [ ] Facts checked against code, PR history and `RELEASE_CERTIFICATION.md`.
- [ ] Every internal path, demo persona, invitation/link behavior and operational control reviewed for public disclosure.
- [ ] Each image ID checked against `docs/center/screenshots/register.json`: synthetic-only, appropriate role/visibility, no secrets/client data, license/provenance approved.
- [ ] All links, accessible labels, mobile/reduced-motion views checked.
- [ ] Any privacy/terms/contact claims reviewed by responsible owner.
- [ ] Explicit decision: `APPROVE`, `RETURN FOR CHANGES` or `REJECT` with rationale.

Only after approval update `status: approved`, `approved_by`, `approved_on` on the **exact reviewed revision** in a separate, reviewable PR. `owner: Product owner (named at approval)` is not an approval identity. If content changes after review, reapprove the changed revision.

## 4. Technical acceptance
1. `npm run docs:check` passes with no broken references or unsafe visibility.
2. `npm test`, `npm run test:pg`, `npx tsc -p .` and relevant `tests/docs_center.test.ts` suites pass.
3. Anonymous hosted Preview: approved public pages return 200, staff-only SOP/media and platform-only readiness return 404.
4. Signed-in hosted role checks (owner, lawyer, finance, platform, cross-firm) **must** be completed before claiming hosted authorization certification; earlier checks were local only.
5. At 390px and 1360px confirm no overlap, accessibility and reduced-motion behavior.
6. Brand lock: `docs/BRAND.md`, `CLAUDE.md`, landing `:root` tokens and role-color tests unchanged.
7. Production remains gated with `FIDO_E_RELEASE_GATE`; do not enable `FIDO_PRODUCTION_APPROVED` to publish docs.
8. A public docs launch must use an independently approved route/deployment that does not bypass Fido's application release gate.

## 5. Publication decision register
| Article ID | Reviewed SHA | Named reviewer | Approved on | Decision | Public image IDs | Evidence |
|---|---|---|---|---|---|---|
| product/overview | — | Unassigned | — | HOLD | — | — |
| product/limitations | — | Unassigned | — | HOLD | — | — |
| guides/client-portal | — | Unassigned | — | HOLD | — | — |

**Release state: NO-GO for public publication until individual approvals are recorded.**
**Other gates: GO for synthetic engineering; NO-GO for live legal operations, production payments and live trust funds.**
