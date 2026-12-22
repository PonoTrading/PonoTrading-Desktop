# Local market research

Use Python 3.11+ to calculate ranges and level tests from your own completed bar exports. The same analyzer runs by itself or through the bundled **pono-bars** Hermes skill. It does not need a model, sign-in, data provider or network connection. Nothing here executes orders, streams prices or uploads files.

## Analyze an export

From the repository root:

```sh
python overlay/skills/finance/pono-bars/scripts/bars.py overlay/skills/finance/pono-bars/example.csv --source synthetic --symbol DEMO --seconds 60 --level 101
```

This returns a **snapshot**: two bars, high 102, low 99, and a three-point range. The earliest **observed** bar spans 101, but the snapshot does not prove the intended time window is complete. A span is not a fill, an intrabar sequence, or an exact touch.

For a coverage check, give the intended first bar start and the exclusive window end with explicit UTC offsets:

```sh
python overlay/skills/finance/pono-bars/scripts/bars.py overlay/skills/finance/pono-bars/example.csv --source synthetic --symbol DEMO --start 2025-06-03T13:30:00Z --end 2025-06-03T13:32:00Z --seconds 60 --level 101
```

- All expected bar-start slots in `[start, end)` must be present for `coverage.status: complete`. Off-grid included rows fail validation. Missing first/last/interior slots yield `incomplete` and a missing count. The reported OHLC and range still describe only the observed bars. A complete window refers to the supplied grid, not proof that a data vendor or market calendar is accurate.
- A known break may be declared as `--exclude START END`, repeatable. Both boundaries must align with the requested interval; breaks cannot overlap. Supply holidays, session boundaries and offsets yourself, including DST. The engine does not infer a venue schedule. Raw `irregular_steps` counts discontinuities between observed bars even when explained by an exclusion.
- Out-of-window and excluded rows are counted but do not contribute to analytics. All rows are validated. The window check expects offset-aware start times, not daily session labels or close timestamps.
- If a window is incomplete, `first_bar_spanning_level` is null even if the separate `observed_first_bar_spanning_level` contains a timestamp. The older `first_bar_spanning_level` key stays populated in snapshot mode for compatibility; treat it as observed-only when `coverage.status` is `not_checked`.

## Formats and scale

CSV, JSON Lines, and Parquet are processed incrementally, with a small SQLite cache and a temporary local disk index for chronological sorting and duplicate detection. The analyzer needs free temporary disk space proportional to the selected data. A clean exit removes the index; a forced kill can leave an OS temporary folder named `pono-bars-*`. For untrusted files, use a controlled scratch environment and retain your original export. Monolithic JSON is supported for small provider payloads only (16 Mi characters). Use JSON Lines or CSV for large text files. The analyzer works on a single instrument per run, and checks normalized field names before converting rows. Conflicts, repeated headers, ambiguous aliases, naive intraday times, open bars marked unfinished, and invalid OHLC/volume are reported as errors.

For Parquet only, install the pinned [PyArrow package](https://pypi.org/project/pyarrow/27.0.0/) in a dedicated Python environment:

```sh
python -m pip install --only-binary=:all: -r overlay/skills/finance/pono-bars/requirements-parquet.txt
```

Pass your local `.parquet` path in place of the CSV. The reader projects price, timestamp and recognized optional fields and processes batches. It is a local single-file reader, not a catalog, dataset download or persistent cache. Prefer a timezone-aware Arrow timestamp or an offset-aware ISO string; preserve date types for daily sessions.

## Use from your notebook

Create a starter research project from the [bundled notebook skill](../overlay/skills/finance/pono-notebooks/README.md):

```sh
python overlay/skills/finance/pono-notebooks/scripts/workbench.py create "./Market Research"
```

The generated notebook exposes a bounded data preview, provenance and a Pandas table when dependencies are installed. Open it in an existing local Jupyter or VS Code Python environment. Use the bars engine above for full-window deterministic checks; a prefix preview is not coverage validation. No model is needed for calculations. Keep real input files, credentials and notebook outputs out of the repository.

Run the automated CLI fixtures with `python -m unittest discover -s tests -p test_bars.py`. The Parquet fixture runs only when PyArrow is installed.
