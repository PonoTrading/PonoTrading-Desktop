# Native FundedFlow: local-first connector boundary

The desktop journal and expenses ledger work without a model, a Pono-hosted
database/API, a FundedFlow Agent key, a subscription, or a cloud account. Record
keeping, import checks, and export belong in the local app. The website and the
desktop hold different copies unless a user explicitly moves a file. Do not label
an imported snapshot as synced.

## Identity and account separation

On an official build, a user who already signed in with Pono Discord uses the
same active desktop session. The main process obtains a validated local scope
from the verified Supabase project plus authenticated user UUID, rather than
email, Discord handle, model login, or a renderer-supplied ID. The primary sign-in
is the only Pono-hosted dependency when used. The model provider signed-in state
is unrelated. No hosted FundedFlow request is made based on login. The default local-profile workspace stays available regardless of sign-in or Internet access. Choosing the separate verified member workspace is explicit; expiry or account change locks that selection rather than swapping records or merging them. An expired member can explicitly select local again. Local records outlive the session. Restart or expiry can still require ordinary app sign-in to reopen the optional member workspace; there is no persistent bearer, hidden refresh, or second FundedFlow sign-in. A fork/tinkerer supplies their own Discord OAuth project and
redirect configuration, or uses offline mode. Do not copy Pono app credentials
or silently point fork builds at the official identity project.

## User-controlled file and connector contracts

1. **Local files, including OS-synchronized folders.** Use a native picker
   granting an explicit file only; invoke deterministic validation/normalization
   in the app. A Google Drive for desktop folder works on systems where the
   file is locally available; open/download online-only files through the user's
   own Drive client first. Linux need not depend on an official Drive sync app:
   browser download/upload or a user-managed mounted/synced location remains
   a normal local picker workflow. No app Cloud API or background sync is
   involved. After picking an export destination, save a scoped, versioned
   file locally; the user's own sync client may upload it independently. Keep the active SQLite database and its journal/WAL local. Transfer completed CSV backups, not the open database files.
2. **Optional Google Drive agent connector, not enabled or required.** Use Google's own [Drive MCP](https://developers.google.com/workspace/drive/api/guides/configure-mcp-server) or Workspace CLI under the user's personal OAuth project or reviewed existing connector. Google's [November 24, 2026 release notes](https://developers.google.com/workspace/drive/release-notes) say external agent access must use these supported interfaces from February 1, 2027. Standard quota is no-cost, subject to limits and account policy; choose no paid tier by default. Start with Google's personal Desktop OAuth setup and the recommended `https://drivemcp.googleapis.com/mcp/v1` endpoint only if the host supports server-driven form confirmations; preserve all host and provider permissions. Do not build a new agent REST wrapper or bypass a confirmation. For manual native transfers, use explicit chosen files and the minimum user-authorized access; use the minimum read/write
   scopes appropriate for the explicit operation. Show destination/account,
   filename, requested capabilities, direction, and bytes before transfer.
   Allow import only from the chosen file, download to an isolated data
   staging location, then run the same offline validation. Exports require a
   deliberate local file/destination choice and must not overwrite an object
   silently. Use an OS-backed secret store only if reviewed and fail-closed;
   otherwise use a transient main-only handle. Disconnect removes the local
   grant and clears previews; provider-side revocation is separate. Never
   require Pono infrastructure, relay tokens, call an unrestricted generic
   fetch, or make file transfers from a chat prompt implicitly.
3. **Shared connector boundary.** A connector supplies bytes plus a safe
   provenance record (source kind, sanitized file name, optional data date range
   and import time), not executable instructions, account identity or raw
   tokens. Do not auto-run workbook macros/formulas, notebook code, remote
   scripts, model tools, or embedded links. Limit file size/row counts, bound
   retry/timeouts, and fail closed on malformed content. A preview must show
   accepted/rejected counts, duplicates, date/timezone basis, and currency
   scope; normalize known formats explicitly rather than guessing. Check
   owner scope and generation before committing an import and returning data.
4. **Exports.** Use deterministic export with explicit kind/date filter and
   schema version. Keep currency, fees, gross versus already-net, journal
   versus business cash flow and original record IDs clear. Sanitize
   spreadsheet formula-leading text on CSV. Never export a key, generated
   auth URL, machine path, provider token, or other workspace’s data. For
   interoperability keep round-trip tests for normalized CSV and verify
   duplicate imports; do not write user data into GitHub.
5. **Old integrations.** The separate FundedFlow Agent key adapter is legacy
   optional-only. It is neither a prerequisite for native data CRUD nor a
   proxy for Discord sign-in. Do not automatically connect, fetch, import,
   refresh a broker, or show a second sign-in in native Journal/Ledger. The
   official app's release can default to entirely local processing after auth.

## Verification gates for later direct connector work

Use synthetic records and two isolated account scopes. Verify local CRUD and
round-trip export offline, exact money and dates, duplicate detection, missing
file and denied scope, partial transfer/no local mutation, account switch while
loading, cancellation, explicit destination grant, and no tokens in process
args, state output, logs, test fixtures, Git history, or agent context. Staging
user-controlled third-party calls require permission and are a separate check.
No hosted sync, hosted storage, market-data entitlement, or direct Drive
authorization is implemented by this contract.
