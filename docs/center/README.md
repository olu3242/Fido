# Documentation Center content

Served at `/docs` by the app (`src/http/routes_docs.ts`). Visibility comes from the signed-in session:
anonymous visitors see only **approved public** articles; firm staff see drafts and the procedures their
roles allow; platform administrators also see release notes, platform runbooks and go-live readiness.
Hidden pages and screenshots answer 404.

| Folder | Holds |
|---|---|
| `product/` | Product overview and limitations |
| `guides/` | One guide per role (Purpose → Prerequisites → Navigation → Steps → Screenshots → Expected result → Exceptions → Troubleshooting) |
| `sop/` | Standard operating procedures (Purpose, Trigger, Prerequisites, Steps, Authorization, Evidence, Exceptions, Escalation; owner and revision history in front matter) |
| `agents/` | AI workforce governance; the agent table is read live from `src/agents/registry.ts` |
| `releases/` | Release notes drafted from git by `npm run docs:release-draft` |
| `screenshots/` | Real captures of the demo build (synthetic data) and `register.json` / `SCREENSHOT_REGISTER.md` |

## Workflow

1. Edit Markdown. Images use `![alt](shot:ID)` with an ID from the register; links may point to `/docs`, `/app`, `/portal`, `#anchor` or `https://`.
2. `npm run docs:check` must pass (CI runs it): broken links, missing images, invalid visibility, status or roles, unsupported release states, missing sections.
3. After a merge: `npm run docs:release-draft -- --from <base> --to <merge> --pr <n> --version pr-<n>` writes a draft note and lists articles to review and screenshots to recapture.
4. Screenshots: `npm run docs:screenshots` (seeded embedded database, demo personas, mock providers) rewrites the images and register at the current commit.
5. Publication needs a person: set `status: approved`, `approved_by` and `approved_on`, and add a revision line naming the reviewed commit (`reviewed revision main @ SHA`). Set `version` to that same revision; `docs:check` fails when they differ.
   Approved public articles may embed restricted screenshots: those images are served only to viewers allowed to see them,
   and anonymous readers get a note instead. A public article may link only to pages anonymous readers can open.

## Approval register

| Article | Approved by | On | Reviewed revision |
|---|---|---|---|
| product/overview, product/limitations | olu3242 (repository owner) | 2026-12-15 | main @ 44c6b28 (overview: the two restricted-page links replaced with plain text were separately approved by olu3242 on 2026-12-15 for PR #19 head 855b8c4; see PR #19 discussion) |
| guides/owner, manager, lawyer, intake, paralegal, finance | olu3242 (repository owner) | 2026-12-15 | main @ 44c6b28 |
| guides/client-portal (internal: signed-in staff only, set by olu3242 on 2026-12-15) | olu3242 (repository owner) | 2026-12-15 | main @ 44c6b28 |

`guides/platform` is restricted to platform administrators. SOPs, release notes, the AI workforce article and readiness stay restricted.
