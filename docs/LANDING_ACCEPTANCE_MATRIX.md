# Fido landing-page acceptance matrix

**Status:** B07–B10 local synthetic browser evidence, 2026-12-16. The delivered commit and CI results are recorded in `RELEASE_CERTIFICATION.md`.
This matrix covers the current server-rendered `landing/index.html` implementation. It does not supersede approved public-document approval controls.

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
- SHA-256 comparison of **all 89 tracked files under `assets/` and `landing/assets/`** found zero changed files. The mark remains `94d0eadff4a7d86961b7fbb136aa7f2c826a1f9c7f46ceffd20f1d81ee91e45e`.
- The original inline icon symbol block is also byte-identical to baseline `8541eff`: SHA-256 `6a518017fcac4daa07c8e61e47ecad69628d84f9b72244e74f81f9fc0e81b72f`.

## Executed browser evidence and limits

- `npm run test:landing`: **18 passed, 0 failed, 0 skipped**, served through the real app and its CSP. This includes the existing waitlist, carousel, asset, link, claim and responsive checks.
- Local screenshots at **390, 768 and 1360 px** had zero horizontal overflow and no broken visible images. Captures and the 89-file hash snapshot are temporary, ignored artifacts under `dist/b07-b10-landing/`; they are not a durable CI evidence archive.
- Each governance badge highlights for **220 ms**, in Agent → Human → Command order with 0/220/440 ms delays. Reduced-motion preferences remove these animations and configurator snapshots.
- This is browser acceptance on synthetic local data, not a full WCAG audit or independent device review. Protected hosted browser authentication was not attempted in this cycle because destination approval had previously been declined. HTTP smoke evidence does not substitute for authenticated hosted acceptance.

## Synthetic and release disclosures

- Revision simulation is browser-only and never changes matter state.
- Agent proposals remain synthetic demo state.
- All 13 runtime agents are implemented; the Planned filter therefore has an explicit empty state. Live provider use remains planned and separately gated. The previous five-active/eight-planned marketing split was unsupported by the runtime registry.
- Native trust funds remain unavailable.
- SOC 2/ISO/compliance claims remain prohibited from marketing copy.
- `FIDO_E_RELEASE_GATE` remains unchanged.
