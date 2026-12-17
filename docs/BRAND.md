# Fido brand guidelines

Canonical source: `CLAUDE.md` (Brand) and the shipped `landing/index.html` `:root` tokens. This file consolidates them; it does not change them. `tests/landing.test.mjs` fails if the mark file or the core tokens change.

## Logo
- **Mark:** `landing/assets/fido-mark.png` (master copy: `assets/fido/brand/fido-mark.png`, SHA-256 `94d0eadf…e45e`). Open indigo loop with an amber waypoint.
- **Wordmark:** "Fido" set in Inter 600 beside the mark. Gap is one third of the mark width (10px at 30px).
- **Sizes:** 30px in the header, 24px in the footer, never below 20px.
- **Clear space:** at least half the mark height on all sides.
- **Backgrounds:** use the mark on Navy or Paper only. Don't recolor, outline, rotate or place it on photographs.

## Color
| Token | Hex | Use |
|---|---|---|
| `--navy` | #13233F | Header, hero, footer, primary text |
| `--indigo` | #3447AA | Links, icons, kickers, focus of attention |
| `--amber` | #E9AD49 | Primary action, waypoint accents, focus ring. Never body text on Paper. |
| `--paper` | #F8F6F1 | Page background |
| `--indigo2` / `--navy2` | #6B7FD7 / #1A2D5C | Gradients only |
| `--muted` / `--line` | #4a5670 / #d9d5c8 | Secondary text, hairlines |

### Status badge colors
Status badges are functional and must not be repurposed:
| Status | Colors |
|---|---|
| In demo build | Green #e8f4ee / #1d6b45 |
| Pilot scope | Amber tint |
| In development | Violet #f3ecfb / #5b3a8c |
| Planned / Roadmap | Neutral |
| Illustrative | Indigo tint |

### Role colours (app workspaces)
Each firm role, and the workspace it opens, has its own accent (`.r-<role>` in `app/app.css`). Colour follows the workspace being viewed, not the person: a person with two roles sees each workspace in its own colour, and their persona card shows one stripe segment per role. The role name is always printed beside the colour. `tests/role_colors.test.ts` checks that every label on its tint meets WCAG AA (4.5:1) and that accents are distinct.
| Role | Accent | Tint / label |
|---|---|---|
| Owner | Amber #E9AD49 | #FFF4DE / #7A4E06 |
| Practice manager | Indigo #3447AA | #EEF1FA / #2B3A8C |
| Lawyer | Teal #0E7C86 | #E3F4F5 / #0B5E66 |
| Intake | Violet #7357C9 | #F0ECFB / #553BA6 |
| Paralegal | Rose #C24D7C | #FBEAF1 / #93325A |
| Finance | Green #2E7D5B | #E6F3EC / #1F5E43 |
| Platform admin | Slate #64748B | #EEF1F5 / #3F4B5E |

Role colours mark *where you are*; they never carry status meaning. Use status badges for state.

## Typography
- **Headings:** DM Serif Text 400.
- **Everything else:** Inter 400/500/600.
- **Sizes:** H1 `clamp(42px, 6vw, 72px)`, H2 `clamp(30px, 4vw, 46px)`, body 16px/1.6.
- **Kickers:** 13px Inter 600, uppercase, tracked .08em, with an amber rule.

## Components
- **Buttons:** primary is Amber on Navy text, radius 10px. The ghost variant is a 1px white/30% outline, used on dark backgrounds only. Hover lifts 2px. Disabled buttons drop to 55% opacity and keep their label.
- **Cards:**
  - White on Paper (Paper on white in alternate sections), 1px `--line` border, radius 14–18px.
  - Hover: lift 3–6px with a soft navy shadow.
  - Capability cards get a gradient indigo→amber edge on hover.
- **Glass:** white at 90% with a 12px blur, only over photographs or the navy hero.
- **Status:**
  - Every capability, agent or feature that is not generally available shows one status badge.
  - Every photograph shows "Illustrative photo".
  - Every app screenshot shows "Demo build · synthetic data".
- **Data display (platform admin and every firm role dashboard, `src/http/ui.ts`):** owner, manager, lawyer, intake, paralegal and finance dashboards open with the same KPI row and use the same card headers, pills, meters and phone-card tables. `tests/roles_ui.test.ts` audits every page in each persona's navigation plus a matter workspace at 1360 and 390 px. The client portal (`src/http/views_client.ts`) uses the same system: matter cards on the home page, a KPI row built only from the scopes the firm shared, and the same pills and phone-card tables; `tests/portal_ui.test.ts` audits it at the same widths.
  - *State pills* (`tag`) always pair a symbol and a word with the tone: ✓ ok (green), ! warning or mock (amber), ✕ failing (red), • in progress (indigo), – inactive (grey). Colour never carries state alone.
  - *KPI tiles* show a small-caps label, a tabular figure and a one-line note; a 3px top rule takes the tone.
  - *Meter lists* use one hue: an Indigo fill on an Indigo-soft track, with the figure in text ink beside every bar. There are no categorical palettes on these pages.
  - Grids reflow by width and nothing is absolutely positioned over content. On phones, tables become labelled cards. `tests/platform_ui.test.ts` checks for overlap and squeezed text.
  - *Money* (trust pages, `src/http/views_trust.ts`): right-aligned tabular figures, a true minus sign (−) for outflows, and a Navy rule over a reconciliation's total row. Every trust page says *synthetic funds only*. A queue that needs someone to act (awaiting approval or posting) spans the full width above the two columns, so its actions are never squeezed. `tests/trust_e2e.test.ts` checks the trust pages at 1360 and 390 px.

## Iconography
- **Style:** 24×24, 2px stroke, round caps and joins, `currentColor`.
- **Source:** `scripts/build_assets.py` (`ICONS`). It writes standalone SVGs to `landing/assets/fido/icons/` and injects the inline sprite into the landing page.
- **Rules:** no emoji as feature icons. On hover, an icon may rotate up to −8° and scale to 1.08.

## Photography
- **Content:** realistic editorial photography of diverse legal professionals, real-looking offices and architecture, natural light.
- **Never inside a photo:** text, logos, UI or overlays.
- **Label:** each photo is labeled illustrative and never presented as a customer, employee or endorsement.
- **Provenance:** `assets/fido/LICENSES.md`.
- **Delivery:** WebP at 640/1024/1600 widths (capped at source width), with `width`/`height` attributes, `srcset`/`sizes`, and lazy loading below the fold.

## Motion
- **Easing and timing:** `cubic-bezier(.2,.7,.2,1)`, 0.3–0.8s. Stagger step is 90–110ms.
- **Allowed:**
  - Hero word cascade and photo settle.
  - Scroll reveals.
  - Cascading rail.
  - Lifecycle highlight.
  - Carousel slide.
  - FAQ expand.
  - Hover lifts.
- **Constraints:**
  - No motion is required to read content.
  - `prefers-reduced-motion` disables all animation, autoplay and the lifecycle cycle.
  - Content is visible without JavaScript (`no-js`).

## Accessibility
- **Focus:** a 3px Amber focus ring on every interactive element; skip link first in tab order.
- **Carousel:** inactive slides are `aria-hidden` and `inert`; there is a pause control; arrow, Home and End keys work.
- **Alt text:**
  - Alt text describes what is visible and ends with "Illustrative photo" for photographs.
  - Decorative illustrations use `alt=""`.
- **Contrast:** body text on Paper uses Navy or `--muted`. Never put Amber text on Paper or white.

## Transactional email and confirmation pages

The 2026-12-17 email/redirect implementation reuses this identity through `src/platform/email_templates.ts` and `src/http/views_public_confirmation.ts`; the Request a Demo persona palette remains unchanged. Emails use a responsive 600px inline/table layout, Inter with Arial/Helvetica fallback, DM Serif Text with Georgia/Times fallback, Navy/Paper surfaces and Amber/Navy CTAs. The wordmark remains text when images are blocked. Confirmation pages use the existing web fonts and original clickable mark/wordmark in their header and footer.

The web and master mark both retain SHA-256 `94d0eadff4a7d86961b7fbb136aa7f2c826a1f9c7f46ceffd20f1d81ee91e45e`. Configured email images use only `<trusted public origin>/assets/fido-mark.png`. The user's current decision is mock-only with customer domain/sender/reply-to unset; missing-origin mock fixtures show text and unavailable actions rather than inventing a logo host or customer link. Controlled local/reserved synthetic origins are test fixtures only. See [TRANSACTIONAL_EMAIL.md](TRANSACTIONAL_EMAIL.md) for template contracts, permitted links and screenshot/hash evidence. No domain, sender, policy or external delivery approval is implied by this brand implementation.

## Open ambiguities (not resolved by invention)
- There is no vector master of the mark. Only the 1:1 PNG exists, so a vector master is needed for print and large formats.
- There are no approved rules for using the mark on photographs, so the page avoids doing it.
- There is no approved dark-on-amber logo variant.
