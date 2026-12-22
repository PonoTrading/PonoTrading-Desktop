# Local historical chart windows

PonoTrading Desktop renders historical OHLC candles or bars from files you select. It does not supply, download, host, redistribute or sell price data. No account, connector, cloud transfer, network call, model, or broker is invoked by the chart reader.

Use a normalized single-instrument CSV or Parquet with UTC-offset bar-start times, Open/High/Low/Close, optional Volume, and optional Symbol. The optional source label is descriptive only; files with the canonical columns work regardless of provider. The canonical [bar schema](local-research.md) is unchanged. Convert [TradingView and NinjaTrader exports](vendor-exports.md) locally first if needed. The chart route is for fixed-time intraday data; date-only session labels, epoch-only timestamps and inferred exchange sessions are not supported. Required Parquet package is the optional pinned PyArrow reader already documented for local research. Use the exact contract or continuous series, matching the source chart's own session and adjustment choices.

```sh
python overlay/skills/finance/pono-bars/scripts/chart_window.py overlay/skills/finance/pono-bars/example.csv --symbol DEMO --source synthetic --seconds 60 --start 2025-06-03T13:30:00Z --end 2025-06-03T13:32:00Z
```

- Start is inclusive, end exclusive; pass offset-aware boundaries aligned to native bar starts. Timestamp math runs in UTC. Use the app's UTC or New York display choice to format labels only; do not rewrite the underlying timestamps or shift bucket alignment.
- `--aggregate-seconds M`, a positive whole multiple of native seconds, uses first observed open, maximum high, minimum low and last observed close. Volume is summed only when known for every observed row; it is not an estimate for missing rows. A last bucket truncated by the requested end has `partial:true`.
- Gaps remain gaps. Empty buckets have no bar. Partially observed buckets return actual values but `complete:false`, observation counts and the first and last observed timestamps. A bucket's timestamp is its grid start, not proof an execution or observed bar occurred precisely there. Coverage reports missing slots on the supplied grid, and does not infer which are expected exchange breaks or holidays. An explicitly cut-down final bucket can cover its full requested portion while still being partial.
- `--limit` caps elapsed-time bucket slots (2000 maximum), not just rendered bars. Broader ranges can use the next-page UTC `next_start`, or a larger explicit bucket size. Continue with the same requested end and native/aggregate settings. Empty pages can still have a cursor. A page may not request over two million native slots.
- The first implementation streams the source each request and temporarily indexes only the requested page to sort unsorted input and reconcile duplicates. It does not save a permanent cache. Conflicting duplicate timestamps inside the page are rejected. For very large files, native Parquet batches reduce overhead; upstream acquisition and partition decisions belong to the file owner. A file changed during the current read is rejected. Reopen changed files before comparing pages; no cross-request immutability is promised.

Run `python -m unittest discover -s tests -p test_chart_window.py` to verify real CLI examples. The optional Parquet case runs when PyArrow is installed.
