# Disposable index for local chart panning

For a selected normalized intraday CSV or Parquet file, the desktop can make one temporary SQLite time index and reuse it to read pages. It stays on the user's computer and is not a hosted cache. Initial validation and sort may take a moment. Subsequent queries range-scan the index without reading the source's contents. Nothing is installed, fetched, licensed or checked with providers.

```sh
python overlay/skills/finance/pono-bars/scripts/chart_index.py build chart.csv --index /absolute/user-temp/chart.sqlite3
python overlay/skills/finance/pono-bars/scripts/chart_index.py query chart.csv --index /absolute/user-temp/chart.sqlite3 --symbol NQH27 --seconds 60 --start 2026-12-22T13:30:00Z --end 2026-12-22T15:30:00Z
```

The index destination must be a fresh filename in a disposable owner-controlled folder. It is staged locally and published exclusively only when valid; this requires a filesystem with hard links. For manual CLI use, remove the scratch folder when done.

## Build evidence and query defaults

A ready manifest reports the first and last observed UTC timestamps, count/duplicates, a symbol inferred only from a consistent canonical symbol column (or explicitly supplied `--symbol`), and optional confirmed `--seconds`. No filename guesses. Its interval evidence gives the minimum positive sorted timestamp delta, the greatest common divisor of observed deltas, uniformity, and number of measured gaps. Those describe the observed grid; they do not prove a source interval, sessions, holidays, weekends, roll adjustment or coverage. A sparse series can look regular at a wider interval. When the native interval is not independently known from source metadata, ask for confirmation before using a suggested value. Query takes a symbol only when one wasn't known from build, and native seconds if not confirmed at build. Confirming metadata does not reread the input; the aggregate grid must agree with the stored timing evidence. Defaults may request a short recent window based on last observed time plus one **confirmed** native interval.

The `query` result has the same chart page contract as `chart_window.py`, with `mode:indexed`. It preserves aggregated first-open/max-high/min-low/last-close and explicit missing or partial coverage. Pagination remains in elapsed bucket slots. Duplicate checks at build cover the entire input, not just a page. UTC timestamps are authoritative, with optional New York labels in the display.

## Trusted desktop ownership

The desktop main process owns both selected source and per-grant temporary-index paths. Do not expose those paths or choose them from renderer input. File identity (device, inode, size, modification and change timestamps) is checked through the build and before/after each query. SQLite query opens the owner-created file read-only and checks its schema. Revoke/abort and remove the exact owned scratch dir when a grant is replaced, a chart closes, the account/workspace changes, app exits or source identity changes; also handle interrupted scratch state on next startup if owned and safely identifiable. The temporary copy is not an indefinite vault or backup. Keep platform file access entirely local and ensure file-cap/busy/cancellation controls remain at the main bridge. Preview-only CLI outputs never return the source or index path.

## Date-only chart follow-on

Date-only daily, weekly and monthly exports need a **separate session-date route**, not UTC-midnight coercion. Retain the supplied YYYY-MM-DD label exactly (including date-typed Parquet), and ask which native period the file contains if not explicitly supplied. Accept only one label per instrument/period, reconcile exact duplicates and reject conflicts or mixed datetime/label input. Page by an indexed date key; allow direct chart rendering of observed bars, and show date labels without UTC/ET conversion. Do not invent missing sessions or use calendar days to calculate expected coverage. A separate aggregate feature may group observed source sessions by an explicit calendar convention and mark it observed-only; exchange-specific complete aggregates require a provided session calendar or independently confirmed coverage. Future index metadata should explicitly tag this distinct schema so date labels can never be mistaken for intraday timestamps.
