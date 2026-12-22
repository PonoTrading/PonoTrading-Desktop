# Discord sign-in (desktop preview)

Developer builds provide Discord sign-in (when configured) or Continue locally. Official downloads require Discord sign-in and do not offer the local-entry option. Neither uses a native email/password signup or reset form. The website and the separate Hermes model provider sign-in remain unchanged. The desktop opens a normal browser for Discord sign-in. Supabase returns a one-time authorization code to the desktop's loopback listener. Only the desktop exchanges it, and the renderer gets account display identity, not tokens. The browser displays success only after the exchange; the app tries to restore and focus its window. Account sign-in is session-only. Continue locally does not require a provider or a membership account.

## Test configuration (by the project owner)

Use the project's Supabase HTTPS URL and a publishable key (or matching legacy anon key) as process-only PONO_SUPABASE_URL and PONO_SUPABASE_PUBLISHABLE_KEY. Do not commit deployment settings, Discord secrets, signing keys, admin/service-role keys, or account tokens. Do not ship private credentials in installers. Official releases can provision the validated public client configuration outside source defaults. Unconfigured source builds run local-only; developers and forks provide their own project.

Allow only http://127.0.0.1:43678/pono/callback as the desktop return URL in the authorized project, in addition to its existing website URLs. Do not add a wildcard or replace the website callback. The provider's Discord redirect to Supabase stays as configured today. Only project administrators should make these changes. Desktop only requests Discord identity and email scopes, not guild joining.

A signed installer is a distribution trust control, not OAuth client attestation. All hosted APIs must enforce member permissions server-side. Copying UI or public client settings does not give anonymous callers member privileges. An authenticated member using a fork is not distinguishable solely by the public OAuth client.

## Acceptance

Verify with a test member already linked to Discord: system browser opens at the provider, app returns automatically when possible, the existing member identity appears without duplicate membership, and no login state appears in logs or disk. Verify denial, cancel, and local workspace on Windows. Also verify the ordinary website login is unchanged. Tests with a simulated provider do not certify the live redirect configuration or member identity.

## Native Journal and Business Ledger scope

The trusted authentication response supplies the Supabase user UUID. Electron main validates and binds it to the configured project origin, keeping it, the access token, and expiry in memory. The renderer account IPC still returns display data only. The main-only scope snapshot contains a hashed project/user storage key plus a generation counter; it is not a network credential.

Derive the storage key inside the main IPC handler, never from renderer input. Recheck the captured generation before reading/writing and returning, and serialize writes or bind queued jobs to the original immutable scope. Invalidate renderer caches on the main-only scope-change notification using a payload-free IPC signal. The default local-profile workspace is independent of Pono OAuth. Selecting a verified member workspace is deliberate; reject expiry or account changes within the member selection without silently changing workspaces. Sign in again, or in developer mode explicitly select local access. In an authenticated official workspace the selected local profile remains device-owned; the entry gate applies even when choosing local chart or journal storage. Local records are not copied into a member workspace automatically. This does not implement remote storage or a hosted API token bridge.

Official Pono sign-in is required entry for the official distribution and is not a data/compute backend for these local features. Keep the official project settings out of the source defaults; unconfigured builds stay offline and forks can provide their own project. Use only a project URL and publishable client key on the desktop side, with the exact callback allowlisted on the chosen project's backend. No client secret, private key, service-role key, hosted journal/ledger API, or installer-attestation claim is needed.

## Official downloads versus source builds

Default assembly makes a developer build: local access works without an account, and a maintainer can configure their own project. Official distributions must instead assemble with prepare.py --official and supply PONO_OFFICIAL_PUBLIC_PROJECT_URL and PONO_OFFICIAL_PUBLIC_PUBLISHABLE_KEY to the release job. Use the authentic PonoTrading project and a publishable or matching legacy anonymous client key. Never provide elevated credentials. The build validates inputs before assembly, and only the generated release tree contains the compile-time mode and its public configuration. Keep generated trees and deployment configuration out of version control and public CI.

The official desktop requires PonoTrading Discord sign-in before entering the workspace. It does not expose Continue locally. Expiry and sign-out close the official workspace. Each fresh app launch requires sign-in while online, but charts, notebook generation, Journal, and Ledger still process and retain data locally and do not require an AI account. There is no paid-tier or Discord guild check, no persistent token/refresh implementation, and no hosted data service. Confirm the exact loopback allowlist and complete a basic Discord login in an official QA build before publishing a download.

This defines normal use of the official download, not proof of binary identity. Anyone can inspect a public client key and customize source. Hosted services must independently enforce their own permissions.
