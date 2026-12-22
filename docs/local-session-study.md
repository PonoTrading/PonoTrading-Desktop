# Reproducible local session study

Run against your own normalized intraday CSV/Parquet or the two synthetic files below. Python 3.11+ and standard library are enough for CSV. Parquet reuses the optional pinned PyArrow dependency. The study builds one temporary native chart index, then scans each nonoverlapping session range in chronological order; it does not recompute an index per session or load all bars into RAM. There are no data feeds, trades, account calls, or model requests.

```sh
python overlay/skills/finance/pono-bars/scripts/session_study.py examples/session-study/bars.csv --schedule examples/session-study/windows.csv --symbol DEMO --source synthetic --seconds 60 --schedule-zone America/New_York --output session-results.jsonl
```

## Supply the session plan explicitly

The plan columns are `session,start,end[,exclusions]`. `session` is your sortable YYYY-MM-DD session label, which need not be the civil date at the opening bell. Start and end are offset-aware ISO bar starts; start is inclusive, end is exclusive. If you know an actual break, list `START/END` (multiple delimited by semicolon). Windows must be in increasing, non-overlapping order, each with distinct labels. The two example dates deliberately straddle the spring DST transition. Optional `--schedule-zone America/New_York` verifies the stated offsets against IANA DST rules without deriving an exchange schedule. Windows Python may need tzdata for this optional validation; if omitted, explicit offsets are enough. No holiday, roll, price adjustments or session breaks are guessed.

Use the applicable actual fixed bar interval. Missing data, partial charts, omitted sessions and market closures are not treated as observations. Comparisons use the immediately previous **supplied** session, not an inferred previous calendar day. Provide a full sequence for the intended study. No comparisons cross an incomplete session.

## Outputs and interpretation

- Each row includes observed OHLC/range, slot coverage, duplicates, exclusions and explicit bounds. With missing slots, observations remain available but not authoritative for comparisons.
- On complete adjacent supplied sessions, the study reports gap direction and size from the previous close, previous high/low/midpoint/close, first bar spanning each level, and true range. A bar spanning the old closing level is not proof of a fill or intrabar sequence. A null time in a verified comparison means no bar spanned the level. A null comparison means coverage was insufficient or there was no supplied predecessor.
- Realized volatility is the square root of the sum of squared adjacent native close log returns within one covered session. It is unitless, not annualized, and does not bridge exclusions, missing bars or between-session periods. With nonpositive closes or no usable pair it is unavailable.
- The JSON reply returns a bounded page (`--limit` up to 500, `--offset`) and counts across the supplied plan. `--output` additionally writes all sessions to a **new** JSONL file using same-directory staging; never overwrites. Keep the original source, command, plan and interval next to the output to reproduce a study. The CSV/Parquet index is local temporary scratch; keep sufficient disk for one sorted copy.

## Use the results in your existing notebook

In Jupyter or a Python shell, open the exported file directly with whichever table library you already have. No AI tokens are used for the calculations:

```python
# Pandas (nested columns flattened)
import json
import pandas as pd
from pathlib import Path

with Path("session-results.jsonl").open() as f:
    sessions = pd.json_normalize(json.loads(line) for line in f)
verified = sessions[sessions["comparison.status"] == "verified_grid"]
print(verified[["session", "comparison.gap_points", "observed.range_points"]])
# Optional alternatives: polars.read_ndjson("session-results.jsonl")
# or DuckDB's read_json_auto('session-results.jsonl', format='newline_delimited').
```

Run `python -m unittest discover -s tests -p test_session_study.py` to check deterministic gap, prior midpoint, DST, coverage and export fixtures.
