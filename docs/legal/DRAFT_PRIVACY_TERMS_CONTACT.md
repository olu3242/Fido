# DRAFT: privacy notice, terms and contact for the Fido waitlist

**Status: DRAFT for owner and counsel approval. Not published. Not legal advice.**

Bracketed fields (`[OWNER: …]`) need facts only the owner can supply; none were invented. Each statement below describes what the code does today (references in italics), so counsel can check the text against the behaviour. Publishing needs:
1. The owner fills every field.
2. Counsel reviews, including the Texas review in G36.
3. The page is linked from the landing page and the consent text is updated with its version.

---

## Privacy notice: waitlist and demonstration requests

**Who we are.**
- Fido is operated by `[OWNER: legal entity name]`, `[OWNER: registered address]`.
- Privacy contact: `[OWNER: privacy email address]`.

**What we collect when you join the waitlist.**
- Your name, work email, firm name, firm size, role, current practice-management software, product and migration interests, and optionally your state and practice area. *(`src/platform/waitlist.ts`, `parse`)*
- Whether you agreed to be contacted about your request, and separately whether you agreed to product updates. We store the time and the privacy-notice version with each choice. *(`consent_events`)*
- Technical data used to protect the form from abuse: a rate-limit counter keyed to your network address, kept in short time windows. We do not use advertising cookies or third-party analytics on the waitlist. *(`rate_limits`; the landing page loads no third-party scripts)*

**Why we use it.**
- To verify your email and respond to your request.
- To assess whether a pilot or a migration review fits your firm. That assessment is advisory and reviewed by a person. *(`qualification`)*
- To schedule a demonstration if you ask for one.
- If you opted in, to send product updates.

**Who can see it.**
- Only Fido platform administrators.
- Law firms using Fido cannot see waitlist data. *(row-level security; tests `identity`)*
- Service providers that process data for us: hosting `[Vercel Inc. — confirm DPA]`, database `[OWNER: provider, pending selection]`, email `[OWNER: provider, e.g. Resend — pending domain verification]`. We do not sell personal information.

**How long we keep it.** *(`waitlist_purge`)*
- Unverified registrations are anonymized after 30 days.
- Declined, withdrawn and unsubscribed registrations are anonymized after 180 days.
- A record that your consent was given or withdrawn is kept without your contact details.
- `[OWNER: confirm these periods and the retention for active leads]`

**Your choices.**
- Every email has a link to withdraw consent. *(opt-out tested in `identity`)*
- You can ask for access, correction or deletion at `[OWNER: privacy email address]`.
- `[COUNSEL: state-specific rights, e.g. Texas TDPSA, California CCPA/CPRA if applicable]`

**Security.** Data is encrypted in transit. Access is limited by role and audited. Fido makes no SOC 2 or ISO certification claim.

**Changes.** We will post changes here with a new version and date. Version: `[OWNER: version/date]`.

---

## Terms for the waitlist and pilot interest

- Joining the waitlist does not create a customer relationship or reserve a price.
- Features shown as "in development", "pilot" or "simulated" on the site are not generally available.
- Product images are illustrative. The people shown are models, not Fido customers or staff.
- Screenshots show synthetic data.
- Pilot participation needs a separate written agreement: `[OWNER: pilot agreement reference]`.
- Governing law: `[COUNSEL]`.

---

## Contact section (for the landing page)

- General enquiries: `[OWNER: email]`
- Privacy requests: `[OWNER: privacy email]`
- Mailing address: `[OWNER: address]`
- Security reports: `[OWNER: security contact, or remove until a disclosure policy exists]`

---

## Image provenance (for the owner's rights check)

Recorded per asset in `assets/fido/LICENSES.md` and `assets/fido/manifest.json`:
- The six supplied photographs are **presumed AI-generated, with usage rights unverified**.
- They must not be presented as real customers, staff or partner firms.
- The landing page labels them illustrative (tested in `landing`).
- Before public release, record the generation service or stock license for each photograph.
- Downloadable masters and the visual archive stay internal. The Vercel build refuses to ship them (`scripts/vercel_build.mjs`), and the container image excludes them.
