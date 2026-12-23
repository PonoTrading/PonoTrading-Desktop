# Local prior-session and weekly dealing-range study

This is a deterministic offline research CLI, not a strategy simulator or a live market feed. It reuses the PonoBars normalized-price index and session schedule parser. It does not invoke an AI model, connect to a broker, infer sessions from observed prices, or infer exchange holidays.

Inputs:

- One previously normalized CSV or Parquet for an exact instrument/series, with offset-aware **bar-start** timestamps, OHLC, optional volume, and closed bars only. Do not mix contract/continuous series. Unfinished rows, conflicting duplicates, malformed OHLC, and off-grid timestamps are errors; exact duplicate bars count once and are reported.
- The existing explicit session schedule CSV with `session,start,end[,exclusions]`, unique ascending YYYY-MM-DD session labels, chronological nonoverlapping half-open windows and optional semicolon-separated excluded START/END intervals. Boundaries must align with the declared native bar interval and the actual offset for the selected IANA zone (default America/New_York). Futures sessions spanning midnight get the provided trading label, not an inferred calendar date. Omitted sessions are unknown, not presumed closed.
- A separate CSV with header `session` and one exact session label for each **confirmed first trading session** of a week. An opening declaration must be the first supplied session of its ISO week (Monday–Sunday by supplied session label). This is the user's explicit assertion of the actual first session, not a claim the schedule captures exchange holidays. Leave weeks with unconfirmed opening dates undeclared. In an abbreviated holiday week, explicitly declare the actual first session. If its data is incomplete, no later day substitutes for it.

Example:

```sh
python skills/finance/pono-bars/scripts/market_structure.py normalized.csv \
    --symbol NQ --source 'My exact local series' --seconds 300 \
    --schedule sessions.csv --week-openings openings.csv \
    --schedule-zone America/New_York --projection 0.5 --projection 1
```

Each session result includes observed OHLC, confirmed slot counts, excluded slots and duplicate count, plus distinct references:

- `prior_supplied_session`: immediately previous **supplied** session's OHLC and (high+low)/2. If prior is missing, incomplete, or current has incomplete coverage, comparisons are ineligible. It does not skip broken sessions or imply previous trading day was consecutive.
- `current_week_opening`: explicitly declared first session of the current week, available only after it completes. Its OHLC/H/L/M and price projections are fixed for later sessions; the opening session itself never uses its future completed range.
- `prior_week_opening`: declared first session of the immediately preceding ISO week only. Missing weeks are not bridged.
- Projection 0.5 means 50% of the opening range **beyond its high or low**, i.e. high + 0.5 × (high−low), low − 0.5 × (high−low). Up to eight distinct positive multiples, maximum 10×, opt-in. These are mechanical price projections, not forecasts. Price arithmetic uses floating-point normalized source values; no tick rounding is inferred.

For each eligible level and later session, count **distinct observed closed native bars**:

- `range_spans`: low ≤ level ≤ high (not proof a trade executed exactly at that price).
- `strict_straddles`: low < level < high, stricter than a span; no direction or order within the bar implied.
- `upper_excursion_close_below`: high exceeds level and close is strictly below it.
- `lower_excursion_close_above`: low is below level and close is strictly above it.

The last two are observable candle conditions useful for sweep/rejection research, **not** proof of the path, liquidity, a fill, a profitable trade, or whether an actual market participant swept orders. A bar and a level can satisfy multiple conditions, and overlapping reference levels are not independent observations. First occurrence is the **bar-start** timestamp, not exact event time. Excluded windows never count. Coverage incomplete means event counts are null, not zero. Eligible-session denominators, session occurrence counts and bar counts per level in `summary` use the entire supplied plan, including unshown pages; `--offset` and `--limit` only paginate detail (max 100). No posterior performance or edge claims. In a native PonoTrading build, Trading → Research → Market Structure Study offers the same local calculation with three native picker selections and explicit timezone/seconds/projection controls. Use the supplied schedule and weekly-openings files; no remote API or implicit data selection. App detail pages are ten sessions, with whole-plan denominators. The current UI accepts multiples 0.01–10 to two decimal places and UTC or America/New_York. An eligible reference now offers **Copy reference level set**. Paste it into Price History → Reference price levels; complete the exact chart source and contract/continuous series, review reference and target session/time, and explicitly apply. The Study has not verified the chart file identity. If other Research tools replace your picker grants, reselect all three files. The script is included in every desktop packaging variant; resource-only test coverage verifies the synthetic calculation.
