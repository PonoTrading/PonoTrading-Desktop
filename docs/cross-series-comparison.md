# Local cross-series comparison

Compare your own normalized OHLC exports without a model, broker, or network.
For example, from the assembled desktop root, use two user-selected files and
explicit contract / continuous series / adjustment labels:

```bash
python skills/finance/pono-bars/scripts/compare_series.py ES.csv NQ.csv \
  --left-symbol ES --left-series "ES exact source continuous unadjusted" \
  --right-symbol NQ --right-series "NQ exact source continuous unadjusted" \
  --seconds 300 --start 2026-03-09T13:30:00Z --end 2026-03-09T20:00:00Z
```

This example is only a command template; no market data is supplied. Substitute
your actual symbols, source descriptions, contract names/roll adjustments, interval,
and bounds. Use offset-aware **bar starts** of closed intraday bars; when the optional
`closed` column is absent, invoking the command declares that the observations
are closed. Source symbols are validated if supplied in an optional `symbol`
column. CSV accepts the same canonical normalized columns as PonoBars; optional
Parquet requires the existing PyArrow dependency. Two separate physical files
and distinct exact symbols are required. An input timestamp must align to the same
UTC-epoch interval grid, even if the source expresses a different UTC offset.
No daily-session dates, timezone guesses, inferred roll conventions, or resampling.

The requested window is half-open `[start, end)`. Both bounds are required if
either is supplied. In their absence, use the intersection of each source's
observed first-to-last extents, ending one declared interval after the earlier
last bar. Non-overlapping extents require an explicit common window to quantify
missing slots. Neither mode infers exchange hours or expected active sessions.

- `alignment` reports the total possible wall-clock slots, timestamps matched
  in both sources, timestamps present in only the left/right source, and slots
  observed in neither. Per-source counts include observed, absent wall-clock
  slots, outside-window unique rows, and identical duplicate rows across the entire
  selected input. Conflicting duplicate rows, invalid OHLC, wrong embedded symbols,
  off-grid timestamps or provisional bars stop the calculation.
- `returns` uses simple fractional close-to-close returns on adjacent matched
  timestamps, with both closes strictly positive on both bars for both sources.
  No return may bridge a gap or use a prior observation outside the window.
  Nonpositive close pairs are separately counted. The paired sample size and
  Pearson correlation (online centered covariance) are reported, with an explicit
  null/undefined status for fewer than two pairs or zero variance.
- `disagreement` describes the symmetric counts of higher highs or lower lows
  in only one instrument versus its own previous **adjacent matched** bar.
  Ties do not count as higher/lower. This is an observed candle relationship,
  not proof of intrabar sequence, a liquidity sweep, a signal, or profitability.

The command reads at most 2 GiB and 2 million rows per selected file, using a
disposable local SQLite index with bounded cache and streaming ordered merge.
The original files are never modified. There are no model calls or remote
requests. In the desktop Research workspace, **Compare two price series** exposes the
same calculation through distinct native normalized file pickers. The main process
checks file identity, authorizes role-bound selection grants for a limited time,
invokes only the bundled script, validates its bounded output, and removes
scratch data on completion or cancellation. Editing the input options resets
confirmation, and an account/profile change invalidates prior selections.
No provider connection is created by this tool.

### Reuse converted chart history without CLI

After importing a vendor export, workbook, or custom mapped CSV in Price
History, review the conversion and successfully load its first chart window.
Choose **Save normalized copy…** in the loaded chart. The native Save As dialog
creates a new CSV with the original conversion's closed source bars and UTC
bar-start timestamps, not just the visible page or a chart aggregation. For a
range-limited mapped conversion the output contains only that selected range.
Dropped provisional bars remain omitted. Save As never overwrites existing
files, even if another process creates the filename during the copy; use a
local folder supporting exclusive hard-link publication (for example APFS, HFS+, NTFS or Linux local filesystems). Some removable or network filesystems do not support hard links; the operation fails safely rather than overwriting or exposing a partial copy. A copy is only made
after explicit native selection and can be cancelled while writing. Once the copy is atomically published, it remains at the selected destination even if the user signs out or changes workspace; no prior-account receipt is surfaced in the new workspace. The
original and temporary normalized source remain unchanged. Then select the saved
file in Compare two price series and explicitly supply the mapping's symbol,
source/series and interval. This does not infer matching contract or adjustment
conventions.
