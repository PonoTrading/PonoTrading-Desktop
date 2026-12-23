# Local journal and ledger analytics

In Trading → Journal & ledger → Analytics, choose a report. It reads a snapshot of
the selected local workspace. It does not upload records, run a model, copy data
between workspaces or change journal or ledger entries.

- **Closed trades:** Separate exact account labels and currencies; unassigned rows
  stay labeled unassigned. Net P/L is gross P/L minus recorded fees. Win rate counts
  positive net trades divided by all closed trades, including breakeven. Expectancy
  is the respective gross or net sum divided by trade count. Net profit factor is
  net gains divided by absolute net losses; undefined without losing trades.
- **Realized drawdown:** Cumulative net P/L from zero in closed-trade UTC order.
  Simultaneous closes are aggregated because intra-timestamp sequence is unknown.
  Peak-to-trough drawdown uses the full observed history, including the zero
  starting point. Tables show the latest 100 timestamp groups per account/currency.
  Neither the equity series nor its drawdowns represent a live balance, intratrade
  losses, or unrecorded trades.
- **Business ledger:** Income, expenses and net separately by currency, stored date,
  and category. There is no exchange-rate conversion or merging of journal P/L.
  Business rows have no broker-account field; these are workspace ledger balances,
  not balances of any banking or brokerage account.

Money uses decimal arithmetic. Rates and expectancy are rounded to eight decimal
places. Missing fees or invalid timestamps in stored data fail the report rather
than silently substituting a value. Reports have explicit resource caps (200 trade
groups and 1,000 groups per business dimension); an oversized breakdown fails
instead of showing misleading partial totals. These are historical descriptions,
not predictions or tax advice.

Business ledger analytics accepts optional inclusive stored-calendar-date bounds. In the app, set **Start date**, **End date**, or both before clicking **Analyze business ledger**. The CLI supports `analytics --kind expense --start YYYY-MM-DD --end YYYY-MM-DD`. Every total and breakdown uses the exact same requested range; no rows or groups are silently omitted within it. A report above the 1,000-group bound still fails without partial results; choose a shorter range. The closed-trades report is not affected.

**Journal calendar:** In Analytics, open **Journal calendar**, pick a month and **Eastern Time (New York)** or **UTC**, and select **Review month**. Figures are recorded realized closes grouped by exact account label and currency. Unassigned labels stay separate, and no plan or broker-account identity is inferred. Days are calendar dates in the chosen timezone, not futures trading/business dates. An empty day means no closed trades recorded for that selection, not no market activity. Select a recorded day to read its exact totals and the local Journal notes; individual timestamps remain labeled UTC. Day rows page in groups of 25; totals always describe the whole selected day. A month with more than 100 account/currency groups fails with no partial report. If Python lacks Eastern timezone data, choose UTC or install `tzdata` into the local Python environment.

NinjaTrader native imports with verified provenance use the original source account and connection namespace as their analytics identity, separate from other sources and label-only entries. Older rows are attributed only when their stored external ID can verify the original account. If that evidence is missing (including some portable CSV restores), NinjaTrader rows appear separately as source unknown, grouped only by label; the engine omits their realized drawdown and equity series rather than presenting the unknown group as an account measurement. Manual and other rows without source identity remain explicitly label-only. Existing portable CSV fields are unchanged; portable exports are not a complete workspace backup.
