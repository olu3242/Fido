# Fido
AI-native legal practice management for small U.S. law firms. *Every matter has a next step.*

## Contents
- `docs/PRD.md`, `docs/BRD.md` product and business requirements
- `landing/index.html` standalone landing page (open in a browser; no build). Role configurator and walkthrough carousel are browser-local sample data; the access form is intentionally not connected.
- `landing/assets/` brand mark and original SVG illustrations of fictional people (`npm run illustrations` regenerates the walkthrough scenes from `scripts/illustrations.mjs`)
- `tests/landing.test.mjs` responsive nav, carousel and keyboard acceptance tests (uses a local Playwright + Chromium)
- `CLAUDE.md` instructions for Claude Code
- `db/migrations/001_core.sql` draft core schema (not yet wired to an app)

## Run
```
npm install
npm run landing     # serves landing/ on http://localhost:4173
npm test            # runs acceptance tests (landing: needs `npx playwright install chromium` once)
```
## Status
Designed only. Nothing here is a live provider, production AI, or verified legal workflow. All data is synthetic.
