# B37-A — connected billing and governed clause library

## Product alignment
The clause catalogue is a shared tenant-specific legal drafting resource, not a source of legal authority. It joins the published practice workflow at matter assembly. The matter's immutable workflow version is used for the practice and jurisdiction; old matters lacking a bound jurisdiction will not receive state-specific clauses. A nationwide scope includes U.S. state workflows. All eight practice keys are supported. The library also uses structured adverse-party conditions; no executable rules or free-text practice/jurisdiction inputs.

## Workflow and roles
- Owner/manager saves an immutable draft version. Editing means creating another version with the same stable key.
- A distinct active attorney reviews the exact clause content hash and scope. Owners without a lawyer grant cannot perform the review.
- Owner/manager publishes the latest reviewed version. Previous active version retires atomically. Retiring does not remove prior documents. Old pre-governance clauses are retained but cannot assemble until a reviewed new revision is published.
- Assigned legal staff and authorized owner/manager can assemble an applicable reviewed published clause into a matter draft. A stale, incorrect, unreviewed, retired, or non-applicable reference rejects the entire assembly. No silent fallback or skipping. Only six allowlisted core merge fields are resolved. The draft is not a legal recommendation, final signed document, or automatic delivery. The encrypted document and audit metadata preserve the exact clause key/version/hash, reviewing person and workflow definition reference.
- No agent directly publishes or chooses clauses. Existing document agent may prepare a summary based on the resulting document only when the firm and matter policy allow it. Counsel still controls review, use and sharing.

## Billing contract
For published specialty-bound matters the approved fee model and amount (flat) cannot be changed by switching the invoice form. No second non-void flat invoice can charge the same fixed engagement fee. Alternate pricing requires an authorized engagement amendment; the general-purpose legacy manual route is preserved. Personal injury's synthetic hourly model does not enable contingency fees.
Billing agent v2 requires an hourly model, exact hash of billable unbilled entries/expenses and workflow binding, threshold and no draft/approved invoice. Approval rechecks the snapshot and serializes against new time/expenses. It only creates a draft for separate invoice approval. Existing v1 proposals without a snapshot cannot execute.
The invoice form defaults to the bound workflow model. The agent never approves/sends invoices or moves money.

## Release boundaries
Migration 041 is additive to migration 040; it preserves legacy body text, adds review metadata and a server-side transition guard, and narrows RLS by active legal-staff membership. Local synthetic reviews and fixtures prove behavior, not substantive lawyer approval. Do not install actual legal templates without firm counsel review. Real client data and production remain out of scope. Supabase is the authoritative staging database, not Neon.
