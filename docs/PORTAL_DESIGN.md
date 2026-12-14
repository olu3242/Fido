# Client portal: design and mapping (portal v2)

PRD §2 (client role), R18–R20, G10, G37. Synthetic data only; email, payments and signing run in mock mode and are labelled as simulated. Verified by `portal`, `portal_trust`, `portal_ui`, `portal_v2` and `app_a11y` (PGlite and PostgreSQL 16).

## 1. Current state (before v2, merged on main at 00ba0f3)
| Area | State |
|---|---|
| Access | Passwordless invitation (72 h) and sign-in links (30 min), single use and hashed; consent on first use; separate cookie on `/portal`; per-matter grants with scopes; `portal_can()` checked again on every read; revocation and owner disable work at once. |
| Client pages | Home: matter list plus the email-notice toggle. Matter page: KPI tiles and cards for to-dos, signing, invoices, trust, messages, appointments and shared documents. No portal header, no firm name, no navigation, nothing combined across matters. |
| Gaps | Clients could not send files. No read or unread state. A client could not withdraw an appointment request. No firm-wide staff view. The owner's disable function had no route or button. No last sign-in time. The `trust` scope had no client label. The staff matter panel was one undivided list of forms. |

## 2. Future state (this change)
| # | Capability | Rule |
|---|---|---|
| P1 | Portal shell on every signed-in page: firm name, "Secure client portal", Overview / matter / Account navigation, client name, sign-out | Firm name comes from `portal_firm()` (security definer, active account only). |
| P2 | Overview as an action centre: "Needs your attention" across every matter (new firm messages, documents to sign, invoices to pay, to-dos with due dates), then matter cards with a progress bar | Each item exists only under its scope; the list is computed per request from the same SQL that the matter page uses. |
| P3 | Matter page: progress stepper (7 client-facing steps; internal stages map onto them; "declined" shows Closed), a section bar of granted sections only, "Needs your attention", sections, recent activity | A section the client was not granted is absent, label and all; activity is built only from rows already on the page. |
| P4 | Clients send files (new `uploads` scope) | The file waits in `portal_uploads`. It joins the matter only when a team member accepts it, through the normal upload path (kind `client_upload`, content re-checked, same SHA-256). If returned, the client sees the reason. At most 10 files wait at once, and 30 uploads per hour. The type is checked by content signature. 5 MB maximum. |
| P5 | Read state | Firm messages are new until the client has seen them (`portal_mark_read`, set once). Unread client messages are counted for staff, who mark them read (`portal_staff_mark_read`). Messages can never be edited. |
| P6 | Withdraw an appointment request | The client can only move `requested` to `cancelled`. Only the firm confirms or declines. A decided request is final. All three are enforced by a database trigger. |
| P7 | Account page | Details (read-only), email notices (consent history kept), privacy explanation, sign-out. |
| P8 | Staff matter panel | Ordered: waiting on the firm (unread, files to review with Accept or Return, appointment requests), access, grant form, share / message / to-do, history. |
| P9 | Firm page `/app/portal` | Lawyers, paralegals, managers, owners. KPIs; waiting-on-the-firm table; files to review; access by matter with last sign-in; accounts. Only the owner can disable or re-enable an account. Rows come through RLS, so restricted matters appear only for people on the wall, never automatically for the owner. |
| P10 | Data portability | Firm export includes `portal_uploads` metadata. |

## 3. Information architecture
```
/portal (sign in) ─ /portal/accept?token (consent on first use)
/portal                Overview: Needs your attention · Your matters
/portal/matters/:id    Progress · section bar · Needs your attention
                       Messages · Files (shared with you / sent to your firm / send) · To-dos · Signing
                       Invoices · Appointments · Trust statement · Recent activity
/portal/account        Your details · Email notices · Privacy · Sign out
/portal/doc/:share     Download of one exact shared revision
/portal/checkout       Simulated checkout (mock provider)
Staff: /app/matters/:id#portal (panel) · /app/portal (firm page)
```

## 4. Screen → scope → data → check → requirement → test
| Screen / section | Scope | Data (read) | Write path | Server-side check | Req | Tests |
|---|---|---|---|---|---|---|
| Shell | any active grant | `portal_firm()`, `portal_matters()`, own `portal_accounts` row | — | session + `app_portal()`; RLS | R18 | `portal_v2` overview, layout |
| Overview needs | per item scope | `portal_client_tasks`, `portal_envelopes()`, `portal_invoices()`, `portal_messages` | — | RLS `portal_can(account, matter, scope)` | R18 | `portal_v2` overview |
| Progress | `progress` | `portal_matters().stage` → `CLIENT_STEPS` | — | scope | R18 | `portal`, `portal_v2` |
| Messages | `messages` | `portal_messages` | `/message`, `portal_mark_read` | RLS insert check; definer re-checks scope; trigger: immutable, read once | R19 | `portal` GOLDEN-11, `portal_v2` |
| Files: shared | `documents` | `portal_documents()`, `portal_document_blob()` | — | exact revision; share not revoked; doc not purged | R19 | `portal` GOLDEN-11 |
| Files: sent | `uploads` | `portal_uploads` (own rows) | `/upload` (multipart) → staff accept/return | `portal_can … 'uploads'`; RLS insert only `received`; trigger: client cannot decide, nothing deleted, contents fixed; staff `staffOn` + `uploadDocument` team check | R19 | `portal_v2` files |
| To-dos | `tasks` | `portal_client_tasks` | `/task` | RLS own + scope | R18 | `portal` |
| Signing | `signatures` | `portal_envelopes()` | `/sign` (mock only) | exact revision re-checked at effect time | R10–R14 | `portal` |
| Invoices | `invoices` | `portal_invoices()` | `/pay` → simulated checkout → signed webhook | same intent path as staff; finance verifies | R22–R24 | `portal`, `billing` |
| Appointments | `scheduling` | `portal_appointments` | `/appointment`, `/cancel` | RLS + transition trigger | R18 | `portal`, `portal_v2` |
| Trust statement | `trust` | `portal_trust_ledger()` | — | posted entries of that matter only | R25–R26 | `portal_trust` |
| Activity | page sections | derived from rows above | — | inherits each section's check | R18 | `portal_v2` |
| Account | session | own account, `portal_consented()` | `/consent`, `/sign-out` | own rows only | G37 | `portal` |
| Staff panel | team on matter | `staffPortal()` | invite, revoke, share, message, to-do, accept, return, read, appointment | `staffOn` (lawyer, paralegal, owner, manager) + `can_see_matter` | R18–R20 | `portal`, `portal_v2` |
| Firm page | team roles | `firmPortal()` | `/app/portal/account` disable/enable | RLS on grants (matter walls); owner-only disable/enable | R20 | `portal_v2` firm page |

## 5. States
| State | Where | Treatment |
|---|---|---|
| Empty | every section | Plain sentence, e.g. "No documents shared yet." The overview with nothing to do shows "All caught up". |
| Denied | matter not shared or grant revoked | 403 "This matter is not shared with you, or access has ended." Actions answer "Not available." No detail is leaked. |
| Pending | file waiting, appointment waiting, payment submitted | Amber "Waiting for review" or "Waiting for your firm". A payment is "submitted (simulated)" until finance verifies it. |
| Stale | signing after the document changed | "The document changed after it was sent; the firm will send it again." |
| Failure | bad file type or size, too many waiting files, rate limit | The error is shown on the page and the anchor is kept. Nothing is stored. |
| Recovery | expired or used link; disabled account | "Link not valid" with a way to request a new link. A re-enabled account signs in with a new link. |

## 6. Visual system
Brand tokens from `docs/BRAND.md`: navy #13233F, indigo #3447AA, amber #E9AD49, paper #F8F6F1, DM Serif Text and Inter.
- **Shell:** the navy-to-indigo header.
- **Amber:** marks what needs the client (the attention card edge, the current progress step, primary buttons).
- **Status:** every status pill has a symbol and text.
- **Phone:** the stepper turns vertical and the section bar scrolls sideways.
- **Motion and contrast:** `prefers-reduced-motion` and `forced-colors` are respected.
- **Layout audit:** in Chromium at 1360 px and 390 px, no overlap, no squeezed text, no unlabelled pill and no page overflow, on all five pages (`portal_v2`).

## 7. Integration map: portal → Fido (migration 028, `tests/portal_wiring.test.ts`)
Every client action lands in a portal table, writes an audit event (which the outbox picks up for agents), and reaches the matter team through the surfaces below. Nothing a client sends changes a matter record on its own: files become documents only when a team member accepts them, and agents only propose.

| Client action (portal) | Record and audit event | Team notification (in-app) | Workspace and matter surface | Escalation (`client_waiting`) | Closeout | Agent |
|---|---|---|---|---|---|---|
| Sends a message | `portal_messages` (`from_client`), `portal.message_received` | "Client portal: new client message on M-…" to current team members who can see the matter (responsible, assigned, team, backup) | `client_waiting` warn blocker on the matter; "Clients waiting" card and KPI for lawyer, paralegal, manager, owner; `/app/portal` queue | Unread longer than the policy's hours → urgent notice to the chosen role, once per item and recipient | Unread client messages block closure | Communication agent drafts a reply for staff to send (proposal only) |
| Sends a file | `portal_uploads` (`received`), `portal.upload_received` | "…client file to review…" | Same; "Files stay out of the matter until someone accepts them" | Pending longer than the policy's hours | Unreviewed files block closure | None until accepted; accepted file is a normal document upload (`document.uploaded`) → deadline and document agents |
| Requests an appointment | `portal_appointments` (`requested`) | "…appointment request…" | Same | Unanswered longer than the policy's hours | Unanswered requests block closure | None |
| Pays an invoice | Payment intent through billing (`portal:<account>:<key>`) | Finance queue (existing) | Payment blocker until finance verifies; mock never counts as confirmation | Existing payment rules | Existing payment blockers | Trust agent (existing, on `invoice.sent`) |
| Signs (mock) | `signing_envelopes` completed, `envelope.completed` (simulated) | None | Matter timeline | None | None | None |

Rules the wiring keeps:
- **Walls:** notifications and escalations go only to people for whom `can_see_matter()` is true. Owners and managers get no automatic access to restricted matters; their dashboards count only matters they can see.
- **No client content in notices:** the notice names the kind of item and the matter number, never the message or file name.
- **No floods:** a new notice of the same kind is not added while an earlier one is unread.
- **Inbox:** `/app/notifications` lists the person's own notices (RLS policy `recipient`). The navigation shows the unread count. Marking read changes only the status.
- **Finance:** finance sees billing only. The invoice email points to the portal only when `portal_shows_invoices()` is true: an active grant with the `invoices` scope for that client's account. Otherwise it says the firm will send payment instructions. Finance never reads grant rows.
- **Compliance agent:** its closeout read counts client items waiting. In 028, `portal_appointments` gained the same system read clause `portal_messages` got in 019.

### Demo: open as client
On sample demo firms, a staff member who manages the portal on a matter can open the portal as a client who has access to it, using "Open as client (demo)" on the matter's Client portal panel or on `/app/portal`. It shows the client side without a real inbox.
- **How:** it issues the same single-use link an invitation or sign-in email would carry (5 minutes; an invited account still agrees to the terms first) and opens it in a new tab. The link is never stored or logged; the redirect carries `Referrer-Policy: no-referrer`.
- **Refused unless all hold:** not a production deployment (`FIDO_ENV`); a demo persona session; a seeded demo firm; the person manages the portal on that matter (matter walls apply); the account has an active grant on the matter and is not disabled.
- **Recorded:** `portal.demo_opened` in the matter history, by person, naming the client email, the link kind (invitation or sign-in) and its lifetime. The client's own sign-in (`portal.signed_in`, a firm-level event) also appears on the timeline of each matter where that account held an active grant at that moment; sign-ins before a grant or after its revocation do not. Tests: `tests/portal_demo.test.ts`.

## 8. Still out of scope or blocked
- **Not built:**
  - malware scanning of client files (accept is a human step; types are checked by content);
  - live email (Resend domain) and live payments and signing (G13, G06);
  - multi-language portal text;
  - client-chosen notification frequency;
  - email or push delivery of staff notifications (in-app inbox only; `routine_notifications` digest preference is stored but not delivered);
  - a client-side search;
  - SMS.
- **Firm and legal decisions:** portal terms text (`CONSENT_VERSION` is a draft pending firm and legal approval).
