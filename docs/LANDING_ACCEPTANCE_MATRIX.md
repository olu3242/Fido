# Fido landing-page acceptance matrix

**Status:** implementation evidence, 2026-12-16.
This matrix covers the current server-rendered `landing/index.html` implementation. It does not supersede approved public-document approval controls.

| Component | Preserved asset / source | New placement | Interaction | Responsive / accessibility | Evidence |
|---|---|---|---|---|---|
| Header and footer | Canonical Fido mark and wordmark; Navy/Paper tokens | Existing header/footer | Mobile menu, skip link, anchors | 390/768/1360; visible focus | `tests/landing.test.mjs` brand/nav/overflow |
| Hero | Hero photograph and product CTAs | Concise governance-aware copy | Waitlist and platform anchors | Critical image; lazy loading elsewhere | Landing Playwright + live preview |
| Outcome cards | Existing icons and brand tokens | Three concise pillars | Static cards | Three-to-one column responsive | `landing.lifecycle...` regression |
| Lifecycle | Five existing screenshots plus existing walkthrough | Six-stage split panel | Tabs, arrows, previous/next, revision simulation and reset | Unique control IDs; legacy reference hidden; tab semantics, live status, reduced motion | Landing Playwright lifecycle test |
| Role selector | Existing configurator and role data | Seven-role horizontal selector | Keyboard/pointer selection; permission card | Stable card height and horizontal scrolling | Landing Playwright role test |
| AI workforce | 13-agent runtime registry | Search/filterable split panel | Search, filters, selected agent specification | Stacked layout on mobile; keyboard focus retained on selection; selected state follows filtering | Landing Playwright agent test |
| Security | Existing brand/photo and icon set | Seven expandable cards | Native details/summary controls | `aria-expanded` behavior and no clipping | Landing Playwright trust test |
| Firm configurator | Dana persona and existing role/template/notification data | Preserved under Solutions | Browser-local selection persistence | Keyboard/select controls; no reset on normal transitions | Landing Playwright configurator test |
| Product demo | Six real demo screenshots | Existing walkthrough carousel | Autoplay/pause, arrows, dots, swipe, keyboard | Active slide exposure, 390/1360 layout | Existing landing carousel test |

## Asset preservation

- Official mark verified by its existing SHA-256 in `tests/landing.test.mjs`.
- Canonical Navy `#13233F`, Indigo `#3447AA`, Amber `#E9AD49`, Paper `#F8F6F1`, Inter and DM Serif Text remain intact.
- Existing demo screenshots remain served from `assets/fido/screens/`.
- Hero and human-context photography remain served from `assets/fido/images/`.
- Decorative filler is not deleted where useful; no logo, photo, screenshot or icon source was regenerated.

## Synthetic and release disclosures

- Revision simulation is browser-only and never changes matter state.
- Agent proposals remain synthetic demo state.
- Native trust funds remain unavailable.
- SOC 2/ISO/compliance claims remain prohibited from marketing copy.
- `FIDO_E_RELEASE_GATE` remains unchanged.
