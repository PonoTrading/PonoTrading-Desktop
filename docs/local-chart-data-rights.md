# Local chart viewer: code and data rights are separate

**Product scope.** Render user-selected historical OHLC files on this device
for personal viewing. Ship only original, synthetic examples. PonoTrading
does not supply, host, resell, or share exchange price data. The chart creates
no live feed, broker integration, automated signals, model prompt, upload,
or trade orders. Software rights, source-data rights, and a user's display or
non-display rights are three different questions.

## Chart code

- Keep the small local candlestick renderer where it meets the need. If richer
  interaction is necessary, [Apache ECharts](https://echarts.apache.org/en/download.html)
  is the general-purpose choice. It uses Apache-2.0; keep the pinned distribution's
  [NOTICE](https://github.com/apache/echarts/blob/master/NOTICE), license and
  applicable dependency notices with each release in accordance with
  [Apache-2.0 section 4](https://www.apache.org/licenses/LICENSE-2.0).
  Bundle locally rather than loading a CDN at runtime.
- [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts)
  is also Apache-2.0. Its [attribution instructions](https://tradingview.github.io/lightweight-charts/docs#license-and-attribution)
  call for the library NOTICE attribution and a visible TradingView link. Keep
  the pinned LICENSE and NOTICE and include visible attribution if used. This
  is the rendering library, not a data feed, hosted widget, Advanced Charts
  license, copied UI, or TradingView service entitlement.

## Market data

- [TradingView's CSV help](https://www.tradingview.com/support/solutions/43000537255-how-to-export-chart-data/)
  describes downloading the loaded chart data and opening it in a spreadsheet
  for analysis. It does not give blanket rights for any further use. Its
  [service terms §§3, 12 and 27](https://www.tradingview.com/policies/) separately
  govern platform/provider data, generally restrict it to display and prohibit
  scraping, unauthorized service replication and non-display uses. The narrow
  personal processing exception for its official MCP is not a CSV, model,
  automation or redistribution grant for this app. Do not add a scraper,
  advertise a sanctioned TradingView integration, or run analyses on a file
  merely because it was downloadable. Use your provider's applicable terms.
- CME's [DataMine setup](https://www.cmegroup.com/datamine.html) calls for a
  data license for historical datasets; [order guidance](https://www.cmegroup.com/tools-information/webhelp/data-services-portal/Content/Ordering-CME-Datamine-Products.html)
  distinguishes display, non-display, distribution and derived use. Data age
  does not grant rights. Check the specific dataset and provider license,
  rather than assuming a broker subscription or non-professional rate covers
  a second application, beyond-display processing, or redistribution.
- CME's [December 1, 2026 notice](https://www.cmegroup.com/market-data/files/market-data-license-agreement-updates-december-1-2026.pdf)
  sets Non-Professional licensing changes for **March 1, 2027** and Managed
  User Non-Display termination for **July 1, 2027**; its [FAQ](https://www.cmegroup.com/market-data/files/data-licensing-for-distribution-to-non-professionals.pdf)
  describes the limited transition for existing distributors moving to the
  updated Device category. The updated definition specifies a natural person,
  personal assets, and no profit sharing or trading pay. Do not infer eligibility
  for funded/prop activity, a business, or any individual from this summary.
  The notice distinguishes UI-dependent Device use from independent Datafeeds.
  The FAQ prohibits forwarding CME information from a Service or Device to
  outside LLM processing. The notice's subscriber-use language also restricts
  activity that informs trading decisions; do not use examples of covered use
  to substitute for confirmation by the provider on the actual agreement.
  These are conditions for relevant licensed services, not permission for Pono
  to distribute data or for every file to be re-used.

## In-app copy

**Local historical data · Not live**

This chart reads the file you select on this device. PonoTrading does not
supply, upload, or share market data through this viewer.

Show source label (user supplied, not verified), exact symbol/contract,
interval, data range, timestamp basis and known coverage gaps. Use **Unknown**
for missing provenance, not an inferred data vendor or timezone. Label demo
bars **Synthetic**. Never silently treat a continuous series as a dated contract,
fill gaps, claim a calculated touch was an execution, or label a file live.
Do not send this dataset to an agent/model or remote endpoint from the chart.
If a later workflow exports, runs a non-display study, or uses a direct feed,
confirm rights separately. This guidance is not a review of an individual
subscriber's contract.

The user is responsible for their source-data rights. Put provider references
in the documentation, not behind a viewer modal. Do not add attestations,
license gates, source allowlists, or forced legal warnings. File checks are
only for technical integrity; importing does not certify source rights.
