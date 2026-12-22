# Privacy and security

For a vulnerability, email contact@ponotrading.com with the subject PonoTrading Desktop security. Include the affected version, platform, impact and a minimal synthetic reproduction. Keep vulnerabilities out of public issues until remediated. Revoke any exposed tokens through the issuing provider.

Never share real trades, broker identifiers, session files, private keys, login links or production logs. Review screenshots for identifying information. Treat connector outputs as untrusted data. Use only exports you have permission to process.

## Desktop sign-in and distribution

- **Developer/source builds:** Default assembly supports **Continue locally** without an account or internet connection. Developers who run a separate test Supabase/Discord project may supply that project's HTTPS URL and publishable client key via `PONO_SUPABASE_URL` and `PONO_SUPABASE_PUBLISHABLE_KEY` at runtime. Do not reuse upstream or production OAuth settings.
- **Official build mode:** Maintainers assemble with `prepare.py --official`, supplying the validated project HTTPS URL and public publishable client key (or matching legacy anon key) through `PONO_OFFICIAL_PUBLIC_PROJECT_URL` and `PONO_OFFICIAL_PUBLIC_PUBLISHABLE_KEY`. Those public inputs are compiled into the generated official tree, not source defaults or public contributor CI. Never use a service-role key, Discord client secret, signing key, token, or other private credential as a build input for the desktop client.
- **Active session versus fresh launch:** A fresh official app launch requires an online Discord sign-in; there is no Continue locally option in official mode. With a current valid in-memory session, local tools and data remain usable offline. Sign-out and expiration close the official workspace; a new sign-in requires connectivity. This gate is not a guild or paid-tier check and cannot attest binary identity. No signed release or live auth acceptance is established by fixture tests.

Use only the exact allowlisted loopback URL `http://127.0.0.1:43678/pono/callback` in your authorized test project; don't wildcard redirects or replace an existing website callback. See [desktop sign-in and distribution](docs/desktop-discord.md) for details. Hosted APIs must independently authorize requests; an authenticated member using a fork cannot be distinguished solely by a public OAuth client.

Local mode does not isolate the desktop from the internet or encrypt the workspace. Review provider and extension permissions before connecting private data. Use a dedicated test directory and a separate `PONO_HOME`. Native Journal, Ledger, and analytics use local storage/compute; signing into Desktop does not upload or sync those records. Keep account/project tokens and real fixtures out of logs, issues, public contributor CI and release artifacts.
