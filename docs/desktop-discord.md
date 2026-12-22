# Discord sign-in (desktop preview)

The Pono account screen provides Discord sign-in or Continue locally, not a native email/password signup or reset form. The website and the separate Hermes model provider sign-in remain unchanged. The desktop opens a normal browser for Discord sign-in. Supabase returns a one-time authorization code to the desktop's loopback listener. Only the desktop exchanges it, and the renderer gets account display identity, not tokens. The browser displays success only after the exchange; the app tries to restore and focus its window. Account sign-in is session-only. Continue locally does not require a provider or a membership account.

## Test configuration (by the project owner)

Use the project's Supabase HTTPS URL and a publishable key (or matching legacy anon key) as process-only PONO_SUPABASE_URL and PONO_SUPABASE_PUBLISHABLE_KEY. Do not commit deployment settings, Discord secrets, signing keys, admin/service-role keys, or account tokens. Do not ship private credentials in installers. Official releases can provision the validated public client configuration outside source defaults. Unconfigured source builds run local-only; developers and forks provide their own project.

Allow only http://127.0.0.1:43678/pono/callback as the desktop return URL in the authorized project, in addition to its existing website URLs. Do not add a wildcard or replace the website callback. The provider's Discord redirect to Supabase stays as configured today. Only project administrators should make these changes. Desktop only requests Discord identity and email scopes, not guild joining.

A signed installer is a distribution trust control, not OAuth client attestation. All hosted APIs must enforce member permissions server-side. Copying UI or public client settings does not give anonymous callers member privileges. An authenticated member using a fork is not distinguishable solely by the public OAuth client.

## Acceptance

Verify with a test member already linked to Discord: system browser opens at the provider, app returns automatically when possible, the existing member identity appears without duplicate membership, and no login state appears in logs or disk. Verify denial, cancel, and local workspace on Windows. Also verify the ordinary website login is unchanged. Tests with a simulated provider do not certify the live redirect configuration or member identity.

## Native Journal and Business Ledger scope

The trusted authentication response supplies the Supabase user UUID. Electron main validates and binds it to the configured project origin, keeping it, the access token, and expiry in memory. The renderer account IPC still returns display data only. The main-only scope snapshot contains a hashed project/user storage key plus a generation counter; it is not a network credential.

Derive the storage key inside the main IPC handler, never from renderer input. Recheck the captured generation before reading/writing and returning, and serialize writes or bind queued jobs to the original immutable scope. Invalidate renderer caches on the main-only scope-change notification using a payload-free IPC signal. The default local-profile workspace is independent of Pono OAuth. Selecting a verified member workspace is deliberate; reject expiry or account changes within the member selection without silently changing workspaces. Sign in again or explicitly select the local workspace. Local records are not copied into a member workspace automatically. This does not implement remote storage or a hosted API token bridge.

Official Pono sign-in is opt-in deployment configuration for the official project, not a data/compute backend for these local features. Keep the official project settings out of the source defaults; unconfigured builds stay offline and forks can provide their own project. Use only a project URL and publishable client key on the desktop side, with the exact callback allowlisted on the chosen project's backend. No client secret, private key, service-role key, hosted journal/ledger API, or installer-attestation claim is needed.
