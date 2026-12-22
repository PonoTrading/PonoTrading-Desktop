# FundedFlow desktop reader (mock-tested, not connected by default)

The Electron **main process** module `electron/pono-fundedflow.ts` implements a
temporary, read-only FundedFlow connector. It is not an agent tool or browser
extension, and does not connect until a local user explicitly provides a
dedicated key and requests a view. There is no server, provider, authentication,
or account change in this patch. The narrow preload IPC exposes the reader only to the exact trusted top-level
app document. The paired workspace UI initiates it via a masked input and clears the value when submitted.

## Source contract

Source checked in `puapwr/ponotrading`, commit `7189dc398bcb1460a05b5036747426d200582ad3`:
`docs/fundedflow-agent-api.md`, the FundedFlow agent v1 catch-all route,
`agentAuth.mjs`, `agentKeys.mjs`, `agentParityReads.mjs`, and the ledger SQL.
Adapter uses only fixed HTTPS `https://ponotrading.com/api/fundedflow/agent/v1`:

- `GET /me` must confirm API v1, owner scope, active unexpired key, exactly Read,
  and both write opt-ins off. Verify on Connect and again before each read.
- `GET /journal/calendar`: date-sorted account-day aggregates with
  `logDate`, `dayCount`, `realizedPnl`. Server supports limit/cursor, not dates.
  Enforce the requested inclusive window locally, stopping once a validated
  descending page passes the lower date. Require upstream `complete: true`.
  `dayCount` counts source account-day rows; it is not execution count.
  Never sum positions, trades, or cash with already-aggregated daily realized P&L.
- `GET /ledger/entries?type=expense&from=YYYY-MM-DD&to=YYYY-MM-DD`: date filters,
  cursor and provenance. Reject wrong type/date, duplicate stable IDs, cursor loops
  and incomplete results. Expenses are not combined with journal, cash receipts,
  or other business books. Rows omit merchant/account IDs and notes. Currency
  isn't guaranteed in these source rows, so the app must not present dollar signs
  or consolidated totals without separate authoritative currency information.
- Dates are source-stored calendar/ledger dates, not inferred local-time dates.
  Return source, view, read-only mode, requested interval, fetch time, pages, and
  projected records. Fetch time is not a guarantee that the underlying records
  were freshly synced. Server reads may be audited by FundedFlow.

At most 92 calendar days, 8 pages of at most 100 rows and 1 MiB per response.
There is no automatic polling. Individual requests time out after 12 seconds,
and Disconnect aborts any current read. A local 20/minute and 1,000/UTC-day cap is
stricter than the documented server read limits; HTTP 429 applies a cooldown.
No silent partial results, no cursor replay, no raw server message to renderer.

## UI/IPC contract

One main-process reader instance per trusted desktop window. A connection/profile
routing change, navigation to a new document, renderer crash, destruction or explicit disconnect
disposes it. Normal in-app route changes in the same verified document do not rotate credentials. Expose only `status`, `read(view, {from,to})`, `disconnect` and a
user-initiated **trusted Connect** action. Use your app's existing
verified top-level sender/frame gate for every IPC request. Never expose
arbitrary fetch/URLs/headers, raw keys, a general connect-with-token method
to renderer/plugins, or connector bindings inside an AI/agent context.

1. Initial card: **Not connected**. Explain owner-read-only access and
   local/session-only connection. An optional browser Help link may open
   https://ponotrading.com/fundedflow/agent (no credentials in URL).
2. User creates a **new** key, with *only Read* and both write opt-ins off.
   The website's default key is broader; do not re-use another application's
   key or accept its default scopes. Collect the key only in a dedicated masked
   field in the verified local app document, never in an embedded or remote view.
   Never put a key in chat, model prompt, command argument, environment,
   analytics, clipboard history automation, storage or preload-visible output.
   Clear prompt fields on handoff and dismiss. Pairing must not call setup
   exchange or rotate a token.
3. Main hands the input directly to `connect`; return structured status and
   expiry only. If no hardened credential input is available yet, leave
   Connect disabled while integrating the rest. No live/account test using
   anybody's existing key is needed to develop this.
4. Expose Journal and Expenses as explicit date-range reads, not automatic
   on startup. Render selected rows in local UI only; never insert them into
   Hermes chat by default. Clear rendered data on Disconnect and profile
   switch, and ignore superseded read requests.
5. `disconnect()` drops the in-memory credential and aborts current reads;
   it does **not** revoke the key remotely. Show the user how to revoke it
   in FundedFlow if they choose. No persistence; app quit clears the connection.
   Future OS credential storage requires explicit review and fail-closed
   platform tests (never Linux plaintext fallback).

This API does not authorize Market Currents feeds, broker allocations, writes,
or data from other members. The desktop still needs a separate entitlement-aware
market source and a reviewed secure user-initiated connection flow.

The preload methods are `ponoFundedFlowStatus()`, `ponoFundedFlowConnect(key)`,
`ponoFundedFlowRead(view, {from,to})`, and `ponoFundedFlowDisconnect()` on
`window.hermesDesktop`. Each returns `{ok: true, result}` or a fixed safe
`{ok: false, error: {code, message, retryAfterSeconds?}}` result. Never send
raw records or token material via additional IPC fields.

## Test

From the repository root, with Node 24+:
`node --experimental-strip-types --test tests/pono-fundedflow*.test.mts`.
Only mocked responses and synthetic keys are used; no network/member calls.
