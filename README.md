# Fido
AI-native legal practice management for small U.S. law firms. *Every matter has a next step.*

## Contents
- `docs/PRD.md`, `docs/BRD.md` product and business requirements
- `landing/index.html` standalone landing page (open in a browser; no build). Role configurator and carousel are browser-local sample data; the access form is intentionally not connected.
- `CLAUDE.md` instructions for Claude Code
- `src/`, `tests/`, `fixtures/` scaffold for the vertical slice (empty)

## Run
```
npm install
npm run landing     # serves landing/ on http://localhost:4173
npm test            # runs acceptance tests as they are added
```
## Status
Designed only. Nothing here is a live provider, production AI, or verified legal workflow. All data is synthetic.
