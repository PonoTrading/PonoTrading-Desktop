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

### Session-date charts and CLI

The separate `session_date_index.py` route is available in the CLI and in
Trading → Price History → Daily / weekly / monthly. The desktop viewer uses an
independent native file selection and a disposable local index. It displays
up to 120 observed labels per page, with candles, OHLC bars or a close line,
volume where present, and a date/price readout. Confirm the exact instrument,
source, native period and closed bars before indexing. Its
normalized CSV accepts the existing time/date aliases and OHLCV fields; its
date field must be a literal valid `YYYY-MM-DD` (no datetime or whitespace).
The desktop date-only file picker accepts nonempty CSV or Parquet files up to
512 MiB. The separate Python index accepts regular files up to 2 GiB; both
routes enforce the index's 2 million input record limit (including duplicates).
CSV logical records are limited to 1 Mi characters and either format to 256
fields. Optional Parquet requires a native Arrow date column. A date column represented
as a string or datetime in Parquet is rejected. A canonical symbol/period column,
if present, must agree with the explicitly supplied values. All rows must be
closed. Supply the true native period; the route deliberately cannot determine
whether a given label is a week-start, week-end, month-start or month-end from
its spelling. It never adjusts labels for holidays or generates new dates.

### Import NinjaTrader's built-in Daily export

[NinjaTrader Historical Data Export](https://static.ninjatrader.com/support/helpGuides/nt8/exporting.htm)
can produce a headerless Day text file in its
[documented Daily format](https://static.ninjatrader.com/support/helpGuides/nt8/importing.htm):
six semicolon-separated fields, starting with a compact `yyyyMMdd` date.
The desktop date-only picker does not accept that TXT format directly.
Keep the original file and create a separate normalized comma CSV: add the
header shown below, expand each compact date to its literal `YYYY-MM-DD`
label, and preserve the five price/volume fields without rounding or
aggregation. Reject invalid dates, extra fields, and intraday timestamps
rather than silently converting them. Changing the extension alone is
not enough.

For example, these synthetic Daily TXT rows:

```text
20261222;100;105;99;104;10
20261223;104;108;103;107;12
```

become this new CSV:

```csv
date,open,high,low,close,volume
2026-12-22,100,105,99,104,10
2026-12-23,104,108,103,107,12
```

Select the new CSV in Daily / weekly / monthly, choose Daily, and confirm
the actual instrument, Last/Bid/Ask source and closed-bar status from the
export settings. The date is a label, not a time instant: do not subtract a
minute or apply a UTC/ET shift. Use the separate NinjaTrader Minute import
route for the built-in minute export. Do not infer weekly or monthly bars
from gaps in Daily data.

### CLI example

```sh
python overlay/skills/finance/pono-bars/scripts/session_date_index.py build chart.csv --index /absolute/user-temp/sessions.sqlite3 --period daily --symbol NQH27 --source "Local export"
python overlay/skills/finance/pono-bars/scripts/session_date_index.py query chart.csv --index /absolute/user-temp/sessions.sqlite3 --period daily --symbol NQH27 --source "Local export" --start 2024-02-01 --end 2024-03-31 --limit 360
```

Unlike intraday windows, **both date bounds are inclusive**. Pagination is by
observed rows (1–2,000 per query, default 360), not elapsed days. To get a next
page, keep the same end bound and pass `next_start_date` as the next start
bound; it is the first observed label omitted from the previous page, or null.
This also permits a final date such as 9999-12-31 without requiring an
impossible day after it.

For newest-first or adjacent observed-row navigation, opt in with
`--direction backward` or `--direction forward`. The default CLI behavior
above is unchanged. Backward with no cursor selects the last N observed
labels in the inclusive range; forward with no cursor selects the first N.
Both return bars in ascending label order, regardless of traversal direction.
Explicit-direction results additionally contain:

- `older_cursor`: the first returned observed label, or null when no older
  observed row exists within the original range.
- `newer_cursor`: the last returned observed label, or null when no newer
  observed row exists within the original range.

To navigate older, keep the exact original inclusive bounds and limit, pass
`--direction backward --cursor <older_cursor>`. To navigate newer, pass
`--direction forward --cursor <newer_cursor>`. A cursor is exclusive in
the requested direction, must be an observed label inside the range, and
requires an explicit direction. These indexed range queries never derive
a cursor from date arithmetic or a presumed exchange calendar. On an
empty page both cursors are null. `next_start_date` still identifies the
first observed successor after the page (or null); in explicit-direction
mode it can be non-null even when a backward page has fewer than limit
rows. Native consumers should use the two direction cursors, not treat
a short backward page as proof that there is no newer data. Neither cursor
field is included in a legacy query without direction.

The distinct build manifest (`schema: "pono-session-date-index-v1"`,
`mode: "session-date-indexed"`, `state: "ready"`) reports the explicit
symbol/source/period, unique `count`, exact-numeric duplicate count
`duplicates`, `first_date` and `last_date`, and
`coverage: "observed-only"`. Duplicate rows with numerically equal OHLCV
are collapsed; conflicting values reject the entire source, even if rounding
to a display float would make them appear equal. Source numbers must be
finite and representable in the chart's numeric format; numbers in the
result are ordinary JSON numbers, not exact-decimal annotations.

Each query returns the same schema/mode and symbol/source/period, with
`start_date`, `end_date_inclusive`, `first_date`, `last_date`,
`next_start_date`, an ordered `bars` array of
`{session_date, open, high, low, close, volume}` (volume may be null), and
`coverage: {status: "observed-only", observed_count, duplicates}`.
An empty page has no observed dates and no next page. No UTC timestamps,
seconds, calendar-based expected/missing counts, or assertions of complete
session coverage exist in this contract. The native viewer displays
these date strings directly, including in readouts and axis labels, without
constructing timezone-converted JS Dates. Intraday and date route types remain
disjoint. No aggregation, inferred roll/adjustment metadata, or verified
session calendar is supplied by this route.

The same exclusive-publication and owner-controlled scratch rules apply.
The separate SQLite application ID rejects intraday indices; build checks the
source throughout, and read-only queries check source/index identity before
and after. Index staging is removed on a normal exception or cooperative
cancellation. If the process is forcibly killed, the trusted owner must remove
its own disposable scratch directory before reuse. The file stays local; no
provider, model, credential, live data or original-file writes are required.
