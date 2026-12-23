# Local prop account templates and lifecycle

The account template library and account observations run locally in the same
selected FundedFlow profile/member SQLite scope as Journal and Ledger. It never
opens a real firm account, buys a plan, executes trades, or decides compliance.

- Start with a generic static, EOD trailing, intraday trailing, or sim-funded
  example; customize and save a new template. Version changes do not affect
  already-recorded accounts. Archive an obsolete template; accounts retain
  their pinned version.
- The Topstep standard $50K Trading Combine example is an evaluation-only
  reference checked on 2026-12-22 against the official [Combine parameters](https://help.topstep.com/en/articles/8284197-trading-combine-parameters)
  and [Maximum Loss Limit](https://help.topstep.com/en/articles/8284204-what-is-the-maximum-loss-limit)
  articles. The optional daily loss limit, fee, and payout terms are unspecified.
  Do not reuse as a Static, Labs, Challenge, or funded account template. User
  changes are explicitly user-defined, not re-verified against the firm.
- Additional first-party references checked 2026-12-22: Apex $50K EOD
  evaluation ([parameters](https://apextraderfunding.com/help-center/eod-accounts/eod-evaluations/),
  [drawdown](https://apextraderfunding.com/help-center/eod-accounts/eod-drawdown-explained/))
  is split by platform (Rithmic/WealthCharts cap $53K and Tradovate uncapped).
  Take Profit Trader [Classic](https://takeprofittraderhelp.zendesk.com/hc/en-us/articles/40866438124957-Classic-Plan-Overview-Specifications)
  and [Intraday](https://takeprofittraderhelp.zendesk.com/hc/en-us/articles/40866422052125-Intraday-Plan-Overview-Specifications)
  $50K Tests cover purchases on/after November 23, 2026, with a $50K floor cap.
  Tradeify [SELECT evaluation](https://help.tradeify.co/en/articles/12853921-select-evaluation-accounts)
  40%/30% variants use the current $3K target and no evaluation floor cap
  ([drawdown](https://help.tradeify.co/en/articles/10495897-rules-trailing-max-drawdowns)).
  LucidPro [$50K evaluation](https://support.lucidtrading.com/en/articles/12890029-lucidpro-evaluation-account)
  [DLL ON/OFF](https://support.lucidtrading.com/en/articles/16226068-lucidpro-customization) versions
  have the same [$50,100 floor cap](https://support.lucidtrading.com/en/articles/12890136-lucidpro-drawdown).
  MyFundedFutures [Rapid $50K Live](https://help.myfundedfutures.com/en/articles/13134718-understanding-rapid-live)
  applies only to one transitioned live account, not evaluation or simulated
  funding; its starting balance/floor cap are $0, and trader share is 90%.
  For all references, verify your actual variant, checkout and source date.
  Nullable fee and payout fields are unspecified, and a soft DLL is not a
  drawdown closure. The engine does not determine a provider's pass/payout
  eligibility. MFF evaluation/sim-funded exact-touch treatment was not clear
  enough in the reviewed references to add them as named templates.
- Record actual opening and closing timestamps, manual pass/fail/closed status,
  and optionally link a passed predecessor to a successor with a different
  phase. A new phase uses a new account and its own template/rules; no automatic
  broker reset, pass, promotion or payout. Terminal accounts cannot be reopened.
- Record equity observations, explicitly mark end-of-day observations, and add
  session-start equity when known. Exact decimal math calculates the observed
  static or trailing floor, distance to that floor, optional observed daily
  limit, base target remaining, and actual cash fees/payouts. These metrics
  cannot establish real compliance, payout eligibility or profitability; if
  observation coverage is incomplete, a breach may be missed. No assumptions
  are made about fees, payout rules, reset conditions, or daily loss behavior
  beyond the recorded template fields.
- Cash fees and payouts do not adjust the separately recorded equity snapshots.
  Do not add them again to the general business ledger if aggregating the same
  cash movements. The general trade/expense CSV import stays unchanged. These
  prop account observations are not automatically linked to imported trades.
- Download the separate portable account JSON and restore into an empty scoped
  account collection (or an exact identical archive). Conflicting archives are
  rejected atomically. No arbitrary input paths or shell actions are accepted.
  Only intentional file selections and explicit restore confirmation are used.
  Account export carries user-entered notes and account labels; keep it private.
  Portable JSON is limited to 8 MiB; no truncated archive is returned.

For local automation, use the bundled `prop_accounts.py` alongside
`ledger_store.py`. Supply the trusted scope and use the command allowlist with
normalized JSON on standard input. The Electron IPC supplies the trusted scope
and never accepts a renderer-provided data root, account ID, or script path.

### Match actual cash to an existing ledger entry

Open the account's observation and cash history. Next to a recorded **actual fee** or **actual payout**, choose **Match with Business Ledger**. Select the existing expense or income entry for that same movement and confirm. If there is no entry, record one in Business Ledger separately and then return to match it. The picker can show multiple identical amounts: only you can determine which row is the right one.

The app checks direction, the account's pinned currency, and exact actual amount (not the payout's requested gross). It validates the selected entry revision again on confirmation. Each event and each ledger entry can have only one match. Matching does not create a row, modify either amount, combine the two reports, or transmit anything. Unlinking keeps both records. Deleting either endpoint removes its match but leaves the other endpoint. If the linked ledger amount or currency changes, the link is marked **Not reconciled** until corrected or explicitly unlinked and rematched.

Match metadata (two local IDs and the link timestamp) lives in the same local workspace SQLite database. Separate portable prop JSON and ledger CSV exports do not carry links; after restore into another workspace, rematch intentionally. Ledger totals remain based only on Ledger rows, and prop cash totals remain based only on Prop events. Do not add both totals for the same movements.
