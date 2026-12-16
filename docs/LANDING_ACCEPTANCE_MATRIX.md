# Fido landing-page acceptance matrix

**Status:** B11–B12 local synthetic browser continuation, 2026-12-16, from draft PR #23 `47a69f45575a09eed4a82a59e4da0d3a28469570`. Delivered commits, full CI and protected-preview observations are recorded in `RELEASE_CERTIFICATION.md`.
This matrix covers concise `landing/index.html` at `/`, the role-based `/request-demo` page and the preserved original `landing/tour.html` at `/tour`. It does not supersede approved public-document approval controls.

## Conversion surfaces and progressive disclosure

| Component | Baseline | B11 result | Interaction / accessibility | Executed local evidence |
|---|---|---|---|---|
| Public home `/` | Long feature and demonstration page | Exact requested AI-native headline/subheadline; three outcomes; Why Fido, Security, FAQ, Log In and Request a Demo navigation; direct demo/tour CTAs | Responsive mobile menu, Escape/focus return, first skip link, native keyboard FAQ, reduced motion and usable no-JavaScript navigation | Six `public_conversion` browser tests; 360/390/768/1360 widths; captures at 390/768/1360 show zero overflow/broken images |
| Deep product tour `/tour` | Existing eighteen-test landing experience | Original PR #23 page content retained in a dedicated route; no interaction rebuild | Existing six-stage snap rail/substeps, seven-role showcase, configurator, revision reapproval, 13-agent explorer, carousel and waitlist remain | Eighteen `landing.test.mjs` checks now open `/tour`; all passed |
| Persona demonstration `/request-demo` | No dedicated conversion page | 60/40 desktop split; Managing Partner→Owner, Associate→Lawyer, Paralegal→Paralegal, Finance & Admin→Finance; four stages per persona | Canonical role colors, roving keyboard role controls, progressive native accordion, synthetic workspace screenshots, reduced motion and mobile stacking | Eight `request_demo` browser checks; marketing selection does not change seven-role application authorization |
| Lead form | Existing waitlist and platform staff workflow | Work email, firm size, bottleneck, optional name, privacy consent; reused verification/review/qualification pipeline | Server validation, rate limits, deduplication, enumeration-safe response and truthful provider-mode disclosure | `demo_leads` on PGlite and PostgreSQL; browser form integration; no automatic meeting/calendar claim |
| Agent activity and legal links | Governed synthetic agents and unpublished policies | Sample Agent Activity · Demo with actual agent/approval boundaries; pilot availability, fictional-data captions and appropriately unavailable legal items | Sample activity never presented as Live; every actual link has a real destination | Browser claim/disclosure/link checks; no new assurance or production claim |

## Retained B07–B10 tour interactions

The following interaction inventory now belongs to `/tour`. The new homepage links to it instead of duplicating its content.

| Component | Preserved asset / source | New placement | Interaction | Responsive / accessibility | Evidence |
|---|---|---|---|---|---|
| Header and footer | Canonical Fido mark and wordmark; Navy/Paper tokens | Existing header/footer | Mobile menu, skip link, anchors | 390/768/1360; visible focus | `tests/landing.test.mjs` brand/nav/overflow |
| Hero | Hero photograph and product CTAs | Concise governance-aware copy | Waitlist and platform anchors | Critical image; lazy loading elsewhere | Landing Playwright + live preview |
| Outcome cards | Existing icons and brand tokens | Three concise pillars | Static cards | Three-to-one column responsive | `landing.lifecycle...` regression |
| Lifecycle | Six existing demo screenshots | Six-stage split panel and horizontal snap rail | Previous/Next, arrows/Home/End, three cascading substeps per stage, revision simulation/reapproval/reset | One tab stop, selected tab scrolls into the rail; native keyboard accordions; live revision status; reduced motion | 18 stage/width combinations, command locked after revision change and unlocked only after synthetic human reapproval |
| Role selector | Existing configurator and role data | Seven-role horizontal snap rail | Previous/Next, arrows/Home/End; Can Do, Cannot Do and AI Handoff | One tab stop; wrapped navigation; selected tab visible; mobile stacking | All seven role selections, wrap and persistent configurator checks |
| AI workforce | All 13 definitions in `src/agents/registry.ts` | Search/filterable split panel | Search, implemented/planned filters, selected specification and empty states | Keyboard focus retained; selected state follows filtering; live result count | Every registry key, name and exact trigger list compared to runtime; all 13 marked In demo build |
| Security | Existing brand/photo and icon set | Seven cascading expandable cards | Native details/summary controls | Enter opens, Space closes; 220 ms content fade; reduced motion | All seven accordions exercised by keyboard |
| Firm configurator | Dana persona and existing role/template/notification data | Preserved under Solutions | Browser-local selection persistence; 220 ms crossfade | Outgoing snapshot hidden from assistive technology and inert; removed after animation; reduced motion creates none | Selections survive role/lifecycle navigation and reload; animation timing and snapshot cleanup checked |
| Product demo | Six real demo screenshots | Existing walkthrough carousel | Autoplay/pause, arrows, dots, swipe, keyboard | Active slide exposure, 390/1360 layout | Existing landing carousel test |

## Asset preservation

- Official mark verified by its existing SHA-256 in `tests/landing.test.mjs`.
- Canonical Navy `#13233F`, Indigo `#3447AA`, Amber `#E9AD49`, Paper `#F8F6F1`, Inter and DM Serif Text remain intact.
- Existing demo screenshots remain served from `assets/fido/screens/`.
- Hero and human-context photography remain served from `assets/fido/images/`.
- Decorative filler is not deleted where useful; no logo, photo, screenshot or icon source was regenerated.
- SHA-256 comparison of **all 89 original tracked files under `assets/` and `landing/assets/`** against the retained original working-tree byte snapshot found zero changed files. The mark remains `94d0eadff4a7d86961b7fbb136aa7f2c826a1f9c7f46ceffd20f1d81ee91e45e`. New request-demo CSS/JavaScript files are additions, not replacements for these 89 assets.
- `landing/tour.html` matches PR #23's original page content (normalizing Git/Windows line endings). Its original inline icon symbol block is preserved; historical baseline `8541eff` SHA-256 was `6a518017fcac4daa07c8e61e47ecad69628d84f9b72244e74f81f9fc0e81b72f`.

## Executed browser evidence and limits

- Retained `npm run test:landing`: **18 passed, 0 failed, 0 skipped**, served through the real app and its CSP at `/tour`. This includes the existing waitlist, carousel, asset, link, claim and responsive checks. The focused public-plus-tour execution was **24/24**; separate request-demo browser acceptance was **8/8**.
- New home screenshots at **390, 768 and 1360 px** had zero horizontal overflow and no broken images. Captures, desktop hero and measured asset comparison are ignored local artifacts under `dist/b11-b12-public/`; the original byte-hash snapshot remains under `dist/b07-b10-landing/`. Request-demo captures are recorded in the current release record. Temporary local captures are not a durable CI evidence archive or hosted-browser proof.
- Each governance badge highlights for **220 ms**, in Agent → Human → Command order with 0/220/440 ms delays. Reduced-motion preferences remove these animations and configurator snapshots.
- This is browser acceptance on synthetic local data, not a full WCAG audit or independent device review. Protected hosted browser authentication was not attempted in this cycle because destination approval had previously been declined. HTTP smoke evidence does not substitute for authenticated hosted acceptance.

## Synthetic and release disclosures

- Revision simulation is browser-only and never changes matter state.
- Agent proposals and Sample Agent Activity remain synthetic demo state. The actual Request a Demo form persists a lead and consent through the platform pipeline; the simulation itself creates no application action, role or matter.
- All 13 runtime agents are implemented; the Planned filter therefore has an explicit empty state. Live provider use remains planned and separately gated. The previous five-active/eight-planned marketing split was unsupported by the runtime registry.
- Native trust funds remain unavailable.
- SOC 2/ISO/compliance claims remain prohibited from marketing copy.
- `FIDO_E_RELEASE_GATE` remains unchanged.
