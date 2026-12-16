# Privacy and security

For a vulnerability, email contact@ponotrading.com with the subject PonoTrading Desktop security. Include the affected version, platform, impact and a minimal synthetic reproduction. Keep vulnerabilities out of public issues until remediated. Revoke any exposed tokens through the issuing provider.

Never share real trades, broker identifiers, session files, private keys, login links or production logs. Review screenshots for identifying information. Treat connector outputs as untrusted data. Use only exports you have permission to process.

The public build ships without account keys. Developers using an isolated Supabase project can configure PONO_SUPABASE_URL and PONO_SUPABASE_PUBLISHABLE_KEY at runtime. Never use a service-role key. Discord requires a registered loopback callback at http://127.0.0.1:43678/pono/callback. Do not reuse upstream OAuth credentials.

Local mode does not isolate the desktop from the internet or encrypt the workspace. Review provider and extension permissions before connecting private data. Use a dedicated test directory and a separate PONO_HOME. Desktop account login is independent of local file access.
