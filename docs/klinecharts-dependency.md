# KLineChart assembly dependency

The desktop assembly pins `klinecharts@10.1.1` (Apache-2.0), with no runtime dependencies, to the npm tarball integrity recorded in `prepare.py`. The verified upstream archive is the base; the assembly writes one package entry and its three lock entries. An unexpected upstream manifest or lock anchor fails closed. Use the workspace's pnpm 12.15.0 and `--frozen-lockfile`; do not regenerate or commit the expanded workspace's lockfile.

The release's unmodified Apache LICENSE, NOTICE and Lightweight Charts license are included under the desktop Vite `public/third-party-notices/klinecharts/` tree. Vite copies them into the built application. KLineChart and the bundled third-party notices are separate from market-data or TradingView service rights. No chart code is vendored in this patch.

## Chart modes

Strict-time chart remains the default (elapsed-time spacing, synchronized volume and local indicators). The optional **Observed bars (gaps compressed)** canvas uses KLineChart's actual observed-array index spacing: every observed candle is shown, but absent time does not consume horizontal space. Amber identifies incomplete/partial buckets and locked purple dashed lines flag internal gaps; gap timing and leading/trailing absent durations are listed separately, and the native wall-clock absent input count is not claimed as unscheduled data loss. The bounded loaded page cannot request network data or generate missing candles.

The canvas supports native pointer zoom/scroll, crosshair values at an observed candle, candles and OHLC bars, and page-local trend, horizontal, ray, and vertical drawings. Switching pages or chart modes clears those drawings. The chart's source-value readout preserves unknown versus zero volume; use strict-time mode to show synchronized volume and the independent deterministic studies. No built-in canvas indicator interpolation replaces the gap-aware native calculation policy. The original vendor notice is included in the distribution, not represented as provider endorsement.

Source tests cover exact-version engine data loading, observed-coordinate compression, real gap markers, cleanup and drawing behavior with a mocked DOM/canvas drawing surface. These tests are not native installer or screenshot verification.
