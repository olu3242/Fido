# Architecture decisions

## ADR-001 Stack stays TypeScript + PostgreSQL, server-rendered, no build step (accepted)
- **Context:** The repository already runs on Node 22 native TypeScript with `pg`/PGlite behind one `Db` interface, and serves HTML from the server through a tagged template. The master prompt forbids silently switching to Next.js or Supabase. The user's default stack names Next.js + Supabase.
- **Decision:** Keep the existing stack.
- **Rationale:** RLS, security-definer functions and migrations are plain PostgreSQL, so they port to Supabase unchanged if that is ever chosen.
- **Consequence:** UI work stays server-rendered with progressive JS. A framework migration would be a material change that needs explicit approval.

## ADR-002 Authorization in the database (accepted)
- **Mechanism:** Every app transaction runs `SET LOCAL ROLE fido_app` with `app.firm_id`/`app.person_id`.
- **RLS:** RLS policies enforce tenant scope and the restricted-matter wall (`can_see_matter`, `can_bill_matter`, `trust_staff`).
- **App layer:** The app adds role checks but never widens what RLS allows.
- **Owner role:** Owner-role functions are `security definer` and reveal only aggregates or counts.

## ADR-003 Native trust accounting is in scope, synthetic-only (accepted; scope change)
- **Context:** PRD §4 and BRD §5 excluded native trust from the pilot (external authority only). The master prompt (2026-12-10) makes native trust a mandatory development capability.
- **Decision:**
  - Each trust bank account declares one `authority`: `external` or `native`.
    - Postings are refused on external accounts.
    - Snapshots are refused on native accounts.
    - Authority cannot change once entries or snapshots exist. This makes "two authoritative ledgers for the same funds" impossible per account.
  - Every account carries `funds_mode`, which a check constraint pins to `'synthetic'`.
- **Live funds** require all of the following:
  - A new additive migration that lifts the constraint.
  - Independent financial certification.
  - Jurisdiction rules.
  - Owner sign-off.
  These are recorded in RELEASE_CERTIFICATION.md.
- **Invariants live in PostgreSQL:**
  - Deferred constraint triggers, which the service sets IMMEDIATE.
  - Row locks per client ledger.
  - Immutable journal entries; corrections are reversal entries only.
- **Approvals** bind to a canonical SHA-256 of the exact transaction and are re-checked at posting (status, hash, independence, current role).
- **Agents** may only propose. A paused firm blocks agent proposals.
- **Out of scope:** Operating balances and trust balances share no table.

## ADR-004 Additive migrations only (accepted)
- `001_core.sql` is treated as applied.
- All changes from now on are new numbered files (`002_trust.sql` …). No applied migration is edited.

## ADR-005 Visual assets: provenance first (accepted)
- `assets/fido/assets.json` is the hand-edited source of truth.
- `scripts/build_assets.py` derives:
  - WebP variants
  - the SVG icon set
  - `manifest.json` with SHA-256, alt text, provenance and usage rights
  - the internal archive
- **Labeling:** Photos are labeled illustrative. Their rights are marked UNVERIFIED until confirmed.
- **Screenshots:** Product screenshots are real captures of the demo build (synthetic data) taken by `scripts/screenshots.ts`, never mockups.
- **Archive:** The archive is written to the gitignored `var/` and is never served from the landing page.

## ADR-006 Providers have mock and live modes (accepted, from CLAUDE.md)
- A mock or redirect result is never confirmation.
- Only verified live evidence or a finance-verified record changes state.
- No live provider is configured.
