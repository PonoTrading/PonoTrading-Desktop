# PonoTrading Desktop: financial chart engines without chart branding
Source review, December 22, 2026. No installation, runtime test, dependency
change, or code-integrity certification. Software terms do not license anyone's
market data. User files stay local; no source allowlist or license gate.

## Recommendation
Prototype TradeCanvas headless beside KLineChart core, not Pro. TradeCanvas
has the richer ready-made trading charts and clearest explicit no-logo
statement; KLineChart is the more established, slimmer financial core.
If we only need local candles, volume and simple Pono overlays, keep the
existing chart if adequate or use ECharts as a mature general-purpose fallback.
For no logo, do not add TradingView Lightweight Charts directly; the modern
upstream documentation asks for a TradingView link on a user-accessible page
and attribution (the built-in logo is one way to supply the link, not the only
way). That is separate from the historical code notice in KLineChart.

## TradeCanvas 3.16.0, 5cc41b4
- [Release](https://github.com/bonguynvan/tradecanvas/releases/tag/v3.16.0)
  and [exact MIT license](https://raw.githubusercontent.com/bonguynvan/tradecanvas/v3.16.0/LICENSE).
  Preserve the MIT copyright and permission text in distributed notices.
- The tagged manifests show [chart](https://raw.githubusercontent.com/bonguynvan/tradecanvas/v3.16.0/packages/library/package.json)
  depends only on in-repo MIT [core](https://raw.githubusercontent.com/bonguynvan/tradecanvas/v3.16.0/packages/core/package.json)
  and [commons](https://raw.githubusercontent.com/bonguynvan/tradecanvas/v3.16.0/packages/commons/package.json);
  core only depends on commons, commons has no third-party runtime dependency.
  This is a manifest/source-level finding, not a comprehensive asset or
  authorship audit of the published package.
- [Maintainer's no-logo and offline guidance](https://tradecanvas.dev/blog/a-self-hosted-trading-chart-with-no-attribution/):
  headless Chart has no watermark unless provided; the optional Widget draws
  a configurable symbol-name watermark, not vendor branding. No CDN/key needed.
  No remote URL should be configured: feed/adapter/symbol-logo URLs are opt-in
  in the headless API. React/Vue/Svelte wrappers can default to Binance when
  not given data or stream=false; skip those wrappers for our first pass.
- Tagged manifest lists 138 indicators and 76 drawing tools, candlesticks
  through Renko, with Canvas 2D/WebGL. Replay, depth, order UI are available
  but out of scope for local OHLC; no adapter, model, telemetry or order path.
  Smaller and newer than KLineChart, rapidly released; pin and retest.
  Headless also avoids the default widget's inline style injection.

## KLineChart core 10.1.1, 4a67cb9
- [Release](https://github.com/klinecharts/KLineChart/releases/tag/v10.1.1),
  [Apache-2.0](https://raw.githubusercontent.com/klinecharts/KLineChart/v10.1.1/LICENSE),
  [tag manifest](https://raw.githubusercontent.com/klinecharts/KLineChart/v10.1.1/package.json).
  No external runtime package dependencies. It does ship historical TradingView
  Lightweight Charts attribution: retain [NOTICE](https://raw.githubusercontent.com/klinecharts/KLineChart/v10.1.1/NOTICE)
  and the [additional Apache license](https://raw.githubusercontent.com/klinecharts/KLineChart/v10.1.1/licenses/LICENSE-lightweight-charts).
  These exact files do not require an on-chart mark; credit the listed authors
  in packaged notices. Do not claim there is no inherited code, or equate this
  with taking a direct dependency on a modern Lightweight Charts release.
- Native candlesticks with [built-in and custom studies](https://klinecharts.com/en-US/guide/indicator.html),
  custom overlays/drawings, pane/axis controls and a local data loader; build
  our own toolbar and wire only local bars. Established project; version 10
  had [breaking API changes](https://klinecharts.com/en-US/guide/v9-to-v10).
  No app runtime watermark test performed.

## KLineChart Pro 0.1.1, ff43b5d
- [Release](https://github.com/klinecharts/pro/releases/tag/v0.1.1) and
  [tagged manifest](https://raw.githubusercontent.com/klinecharts/pro/v0.1.1/package.json):
  Apache-2.0, lodash and Solid runtime deps, core peer constraint >=9.
  Its age and [reported compatibility issues](https://github.com/klinecharts/pro/issues/59)
  make that loose peer constraint poor proof of 10.x compatibility.
- [Tagged runtime UI source](https://raw.githubusercontent.com/klinecharts/pro/v0.1.1/src/KLineChartPro.tsx)
  passes a built-in SVG Logo as the default watermark unless explicitly
  replaced. That's a runtime default, not a visible-license condition.
  [DefaultDatafeed](https://raw.githubusercontent.com/klinecharts/pro/v0.1.1/src/DefaultDatafeed.ts)
  opens external Polygon calls, unsuitable as supplied; a local adapter could
  replace it. Extra UI/dependencies and a default logo are avoidable overhead.

## Prototype acceptance before adding a dependency
Pin exact package tarball and integrity in lockfile, inspect contents and
packaged notices, and use same synthetic ES/NQ files for both engines.
Confirm zero outbound requests, branding-free chart in ordinary and empty
states, DST/ET labels, gaps and contracts, plotted volume, drawing persistence,
Windows scaling, Mac/Linux rendering, bounded chart memory and parity against
the source bars. Use no real account/data; measures are implementation checks,
not a promise that a library or all imported data is unrestricted.
