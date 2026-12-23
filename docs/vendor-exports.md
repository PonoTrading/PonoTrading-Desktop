# Import TradingView and NinjaTrader price history

Use `overlay/skills/finance/pono-bars/scripts/import_vendor_bars.py` from the checkout. It normalizes one explicitly named instrument into the existing [local analysis engine](local-research.md). It never connects to a provider, trades, applies roll adjustments, fills gaps, or resamples bars.

## TradingView chart CSV (intraday ISO only)

Use TradingView's **Export chart data** command on a standard time-based chart. For full-session futures research, choose the matching full/24-hour session on the source chart first (not daily data or a narrower session) and confirm the instrument/roll and time settings. TradingView's [export help](https://www.tradingview.com/support/solutions/43000537255-how-to-export-chart-data/) says the download covers chart data available to the loaded chart; the [Pine FAQ](https://www.tradingview.com/pine-script-docs/faq/indicators/#is-it-possible-to-export-indicator-data-to-a-file) describes time, OHLC and indicator columns. A CSV alone does not prove which session template, adjustment policy or time label was used.

```sh
python overlay/skills/finance/pono-bars/scripts/import_vendor_bars.py chart.csv --vendor tradingview --symbol CME_MINI:MNQU2026 --time-label start --seconds 300 --drop-last
```

This example assumes ISO data from a five-minute chart, where labels are confirmed to mark bar starts. `--drop-last` removes the final row from a strictly chronological export, in case it was still open. If the export is known to contain only completed bars, use `--confirmed-closed` instead. Explicit ISO offsets are honored; naive ISO requires the source's known IANA timezone, for example `--timezone America/New_York`. Ambiguous fall-back or nonexistent spring-forward local times are rejected without explicit offsets. Windows Python may need the optional `tzdata` package to resolve IANA names; offset-aware exports use the standard library alone. Numeric epochs and date-only rows are rejected because this adapter does not infer chart-export timestamp units or daily session labels. End-labeled fixed intervals require `--time-label end --seconds N`. Extra indicator columns are ignored; use `--volume-column Volume` only if it is confirmed to be the intended volume column. Otherwise volume remains unknown.

## NinjaTrader Historical Data Minute TXT

Use **Historical Data → Export**, select the instrument, **Minute**, and the intended price type (Last, Bid or Ask). The [export guide](https://static.ninjatrader.com/support/helpGuides/nt8/exporting.htm) specifies UTC end-of-bar timestamps; the [file-format guide](https://static.ninjatrader.com/support/helpGuides/nt8/importing.htm) gives the six semicolon-separated fields. Only the native headerless Minute export is supported here. Daily, tick, executions, account reports and custom-timezone files are not treated as Minute data.

```sh
python overlay/skills/finance/pono-bars/scripts/import_vendor_bars.py "MNQ 09-26.Last.txt" --vendor ninjatrader-minute --symbol "MNQ 09-26" --price-type last
```

Subtracting exactly one minute maps a UTC bar end to its start without changing the size or price data. Check that the typed contract and price type match the source; they are not inferred from a filename or row.

## Coverage and normalized output

Add `--start`, exclusive `--end`, and optional repeatable `--exclude START END` to check the intended grid and known breaks. Pass explicit offsets and bar-start boundaries. Without them the report is a snapshot. Coverage checks data availability, not whether a source's filter or roll is correct.

Use `--output NEW.csv` instead of coverage/level switches to save a clean file of all supplied completed rows in their original order. It is validated before publishing the new file, including conflicting duplicate checks; identical repeats remain in the export and are counted by the analyzer. The destination must be new, in a writable local folder on a filesystem supporting hard links; the adapter never overwrites a file. The UTC bar-start CSV can be analyzed by the standard Pono bar tool. Save the JSON report if you want the import options next to the export, and keep the original file and its vendor/session details. Inputs and outputs stay local.


### Windows acceptance check

Run the winter/summer cross-vendor opening-bar parity test in the same Python environment the native file picker invokes. The explicit-offset inputs should normalize identically to NinjaTrader UTC end stamps, so 09:30 ET remains 09:30 ET across seasonal offsets. Separately check `from zoneinfo import ZoneInfo; ZoneInfo("America/New_York")` in that exact Python runtime before relying on naive local-time exports. On Windows the [Python zoneinfo documentation](https://docs.python.org/3.14/library/zoneinfo.html#data-sources) recommends first-party tzdata if the system has no IANA database; the explicit-offset path needs no IANA lookup. Do not claim Windows naive-time support until tested.

### Native chart import contract

`ponoChartNormalize` accepts either `{vendor:"tradingview",symbol,seconds,timeLabel:"start"|"end",timezone?,closePolicy:"closed"|"drop-last",volumeColumn?}` or `{vendor:"ninjatrader-minute",symbol,priceType:"last"|"bid"|"ask"}`. TradingView must explicitly declare the actual fixed interval and whether to omit the last row. Naive times require a named IANA timezone; gaps/ambiguity at DST changes need explicit offsets. NinjaTrader uses native Minute UTC end stamps and converts them to UTC bar starts. The mapping does not support spreadsheets, resampling, or provider connections.

The request opens the vendor-specific system picker and checks the selected original before and after conversion. It accepts 128 MiB and 250,000 output rows at most. On success it returns the ordinary normalized chart selection and a bounded receipt with the original basename, first and last normalized starts, total counted bars, and declared convention. Neither the original nor disposable absolute path is returned. Confirm/load the result through the existing chart window selection; no data is uploaded. Failed or cancelled conversions preserve any current chart selection.

The managed output is a temporary read-only chart source, not a new file in the user's folders. Explicitly release using `ponoChartRelease(token)`; it is also removed upon successful re-selection, scope invalidation, owner close or grant expiry (a force-killed app may leave OS temporary files). Reload checks the managed copy only; repeat conversion to incorporate original-file changes.
