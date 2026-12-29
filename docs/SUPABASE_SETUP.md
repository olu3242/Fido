# Supabase sign-in for Fido staging

Supabase is the owner-approved primary PostgreSQL database and identity provider for Fido. The selected staging project is `https://liuysrdrxiksfgneprhs.supabase.co` (synthetic data only). The previous Neon staging database is legacy and is not the cutover target. Existing role approvals, sessions, authenticator MFA, RLS and application-layer encryption remain unchanged.

The Fido server accesses PostgreSQL directly through the restricted `DATABASE_APP_URL` login and uses a separate privileged `DATABASE_URL` only for migration and explicitly privileged operations. Supabase publishable keys are for Auth only; no application data, privileged functions or database password may be exposed through the browser or Data API. Migration 039 closes API-role access to the dedicated application schema. New database functions require explicit `fido_app` grants where appropriate. Pin the Preview branch with `FIDO_SUPABASE_DB_REF=liuysrdrxiksfgneprhs` and verify both pooler connection strings point to that project. The runtime refuses wrong or shared owner connections when this pin is set. Do not repoint production or the canonical staging alias before acceptance.

From the Fido directory, use PowerShell 7:

```powershell
pwsh -File .\scripts\configure_supabase.ps1
```

Copy the project's **publishable** key from Supabase **Settings → API Keys** and paste it into the script's hidden prompt. A legacy `anon` key also works. Keep service-role keys and passwords out of the prompt and chat.

If the public key is already saved under `FIDO_SUPABASE_PUBLISHABLE_KEY` or `SUPABASE_ANON_KEY` in `.env.local`, add `-UseSavedKey`. The script reads simple quoted or unquoted assignments without evaluating the file or printing values.

The script checks the exact HTTPS project, Email provider and required email confirmation before updating only `FIDO_SUPABASE_URL`, `FIDO_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_ANON_KEY` in ignored `.env.local`. It preserves unrelated entries. Use `-CheckOnly` to validate without saving.

Push the completed dedicated implementation branch to the repository connected to `fido-staging` before uploading branch-specific environment variables. Vercel rejects an override for a branch it cannot find. The script checks `origin` for that exact branch before making any environment upload.

To also configure the prepared branch preview after the branch is pushed and local validation passes:

```powershell
vercel login
pwsh -File .\scripts\configure_supabase.ps1 -UseSavedKey -ConfigureVercelPreview -PreviewBranch 'feat/b16-b20-certification'
```

Replace the example branch with the exact published branch under test. The upload requires an explicit `-PreviewBranch`; there is no default to an older implementation branch.

That option uses the installed CLI login to verify project `fido-staging` (`prj_XS4jNpIEFEVS5OwAR7MB23onAyxi`) in Eduradius LLC and writes encrypted preview overrides only for the explicitly selected branch: `FIDO_SUPABASE_URL`, `FIDO_SUPABASE_PUBLISHABLE_KEY`, `FIDO_DEMO_SIGNIN=off`, `FIDO_EMAIL_MODE=mock` and `FIDO_AI_MODE=off`. It applies the staging modes first, so sample persona access goes through the verified platform account and MFA, customer email stays mock, and live AI stays off. The legacy `SUPABASE_ANON_KEY` alias stays local. The script leaves the local Vercel project link untouched and does not deploy.

Each preview entry is uploaded as a separate JSON object. This supports Vercel CLI 54.2.0, whose API command sends array payloads incorrectly and returns `Invalid JSON (400)`. Existing values can be safely upserted again if an upload is interrupted; returned values are never printed.

If the branch check fails, push the completed branch or restore normal Git access and rerun the command. The local public configuration remains saved; the script does not push source or alter the staging project's repository connection.

In Supabase **Authentication → URL Configuration**, allow the exact deployed staging callback URL, including its state query:

```text
https://YOUR-STAGING-HOST/app/auth/supabase/callback?state=*
```

Use the durable staging hostname configured by the deployment owner. Keep email confirmation enabled. Fido also needs private `FIDO_SESSION_SECRET` and `FIDO_MFA_KEY` values on staging; the public-key script does not change those secrets.

Once deployed, open **Sign in → First time here? Set up your invited account**, use the approved email, create a password, and open the confirmation email in the same browser within an hour. Then finish Fido's authenticator MFA. A persona preference changes the requested landing page only; platform access requires an explicit Fido approval tied to the verified account.

**Check your email** acknowledges the setup request; it does not mean the account is signed in or has platform access. Follow the actual Supabase confirmation email, then complete sign-in and MFA. If the confirmation redirect is blocked, correct the allowed callback URL, confirm that Supabase shows the email as verified, and return to **Sign in** with the password you created.

If the email is confirmed but the callback opens in another browser or its authorization code expires, return to **Sign in** with your password. If the email verification link itself expires before confirmation, ask the Supabase project administrator to resend the account confirmation. If an account already exists, use its current password; account recovery is managed by that administrator. Fido does not keep a separate password.

If validation reports HTTP 401/403, verify the public key and selected Supabase account. HTTP 526 or another server error means Auth is unavailable; restore the project's availability or HTTPS configuration in Supabase and retry. The script stops before saving or uploading when its provider check fails.

## PostgreSQL TLS in a pinned Supabase deployment

For a deployment with `FIDO_SUPABASE_DB_REF`, Fido uses explicit driver
settings and verifies the server chain and hostname against the official
Supabase production PostgreSQL CA from Database Settings, shipped at
`src/db/certs/supabase-prod-ca-2021.crt`. Both server and RLS pool connections
use this policy. The official certificate is public, not a credential.

Certificate origin: https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt
SHA-256 fingerprint: `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`.

Use the verified Supabase pooler URL ending in `/postgres?sslmode=verify-full`;
existing `sslmode=require` URLs also receive strict verification. Query
parameters that override the validated endpoint, user or TLS policy are rejected.
Never bypass validation using `rejectUnauthorized: false` or
`NODE_TLS_REJECT_UNAUTHORIZED=0`. Rotate the CA only after validating it against
Supabase's official certificate source, then rerun Preview certification.
