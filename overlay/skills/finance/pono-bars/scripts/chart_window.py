"""Read a bounded historical chart page from user-owned files, without network or model calls."""
import argparse
import csv
import json
import math
import os
import sqlite3
import tempfile
from contextlib import closing
from datetime import datetime, timedelta
from itertools import groupby
from pathlib import Path

from bars import Window, normalize, parquet_records, records

MAX_BUCKETS = 2_000
MAX_NATIVE_SLOTS = 2_000_000


def identity(st):
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns


def same_open_source(path_identity, fd_identity):
    # Windows can report creation time for a path but last-write time on an
    # opened handle. Compare these clocks only against the same kind of stat.
    return path_identity[:4] == fd_identity[:4] if os.name == 'nt' else path_identity == fd_identity


def summarize_bucket(rows, bucket_start, expected_count, partial):
    opening = high = low = close = first = last = None
    count = 0
    volume_known = True
    subtotal, residual = 0.0, 0.0
    for t, o, h, l, c, v in rows:
        if count == 0:
            opening, high, low, first = o, h, l, t
        high, low = max(high, h), min(low, l)
        close, last = c, t
        count += 1
        if v is None:
            volume_known = False
        elif volume_known:
            # Compensated sum (constant storage); fail closed if a finite
            # per-row volume cannot be represented as a finite bucket total.
            corrected = v - residual
            total = subtotal + corrected
            if not math.isfinite(total):
                raise ValueError('Aggregated volume exceeds supported range')
            residual = (total - subtotal) - corrected
            subtotal = total
    return dict(timestamp=bucket_start.isoformat(), open=opening, high=high, low=low,
                close=close, volume=subtotal if volume_known else None,
                first_observed=datetime.fromisoformat(first).isoformat(),
                last_observed=datetime.fromisoformat(last).isoformat(),
                observed_count=count, expected_count=expected_count,
                complete=count == expected_count, partial=partial)


def read_page(rows, symbol, source, start, end, seconds, aggregate_seconds=None, limit=1200):
    symbol = symbol.strip().upper()
    source = source.strip()
    if not symbol or not source or len(symbol) > 128 or len(source) > 240:
        raise ValueError('Symbol and source are required, and must be short labels')
    bucket_seconds = seconds if aggregate_seconds is None else aggregate_seconds
    if seconds <= 0 or bucket_seconds <= 0 or bucket_seconds % seconds:
        raise ValueError('Aggregation interval must be a positive multiple of native seconds')
    if not 1 <= limit <= MAX_BUCKETS:
        raise ValueError(f'Chart page limit must be 1–{MAX_BUCKETS} bucket slots')
    full = Window(start, end, seconds, ())
    per_bucket = bucket_seconds // seconds
    # Clip slot arithmetic before converting to timedelta, for extreme user
    # inputs. Paging is by grid buckets, not by number of observations.
    native_slots = min(full.expected, limit * per_bucket)
    if native_slots > MAX_NATIVE_SLOTS:
        raise ValueError('Too many native slots in this page; narrow the date window or reduce the bucket limit')
    page_end = full.start + native_slots * full.step
    duplicates = observed = 0
    with tempfile.TemporaryDirectory(prefix='pono-chart-') as scratch, closing(
            sqlite3.connect(Path(scratch) / 'page.sqlite3')) as db:
        db.execute('PRAGMA cache_size=-8192')
        db.execute('PRAGMA journal_mode=OFF')
        db.execute('PRAGMA synchronous=OFF')
        db.execute('CREATE TABLE page (slot INTEGER PRIMARY KEY, t TEXT NOT NULL, '
                   'o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, v REAL)')
        for n, row in enumerate(rows, 1):
            try:
                t, bar = normalize(row, symbol)
                if not isinstance(t, datetime):
                    raise ValueError('Chart windows require offset-aware intraday bar start timestamps, not daily session labels')
                if not full.start <= t < page_end:
                    continue
                slot = full.slot(t)
                inserted = db.execute('INSERT OR IGNORE INTO page VALUES (?,?,?,?,?,?,?)',
                                      (slot, t.isoformat(timespec='microseconds'), *bar))
                if inserted.rowcount == 0:
                    before = db.execute('SELECT o,h,l,c,v FROM page WHERE slot=?', (slot,)).fetchone()
                    if before != bar:
                        raise ValueError('Conflicting bars at the same timestamp in this chart page')
                    duplicates += 1
                else:
                    observed += 1
            except (ValueError, KeyError, TypeError, OverflowError) as err:
                raise ValueError(f'Bar {n}: {err}') from err
        chart = []
        ordered = db.execute('SELECT slot,t,o,h,l,c,v FROM page ORDER BY slot')
        for bucket, grouped in groupby(ordered, key=lambda record: record[0] // per_bucket):
            slot = bucket * per_bucket
            expected = min(per_bucket, native_slots - slot)
            chart.append(summarize_bucket((row[1:] for row in grouped), full.start + slot * full.step,
                                          expected, expected < per_bucket))
    return dict(symbol=symbol, source=source, start=full.start.isoformat(), end_exclusive=page_end.isoformat(),
                base_seconds=seconds, bucket_seconds=bucket_seconds, bars=chart,
                coverage=dict(status='complete' if observed == native_slots else 'incomplete',
                              expected_count=native_slots, observed_count=observed,
                              missing_count=native_slots - observed, duplicates=duplicates),
                next_start=page_end.isoformat() if page_end < full.end else None)


def read_file(path, symbol, source, start, end, seconds, aggregate_seconds, limit):
    ext = path.suffix.lower()
    if ext not in ('.csv', '.parquet') or not path.is_file():
        raise ValueError('Choose a regular normalized CSV or Parquet file')
    before = identity(path.stat())
    options = dict(symbol=symbol, source=source, start=start, end=end, seconds=seconds,
                   aggregate_seconds=aggregate_seconds, limit=limit)
    mode = 'rb' if ext == '.parquet' else 'r'
    kwargs = {} if mode == 'rb' else dict(encoding='utf-8-sig', newline='')
    with path.open(mode, **kwargs) as file:
        opened = identity(os.fstat(file.fileno()))
        if not same_open_source(before, opened):
            raise ValueError('Source changed before chart read; reopen the selected export')
        with closing(parquet_records(file) if ext == '.parquet' else records(file, 'csv', symbol)) as rows:
            result = read_page(rows, **options)
        if identity(os.fstat(file.fileno())) != opened or identity(path.stat()) != before:
            raise ValueError('Source changed during chart read; reopen the selected export')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file', type=Path, help='User-selected normalized CSV or Parquet')
    parser.add_argument('--symbol', required=True)
    parser.add_argument('--source', default='local file', help='Optional display label; no provider checks')
    parser.add_argument('--start', required=True, help='Inclusive native bar start with UTC offset')
    parser.add_argument('--end', required=True, help='Exclusive native bar boundary with UTC offset')
    parser.add_argument('--seconds', required=True, type=int, help='Native fixed bar interval in seconds')
    parser.add_argument('--aggregate-seconds', type=int, help='Fixed display bucket; integer multiple of native seconds')
    parser.add_argument('--limit', type=int, default=1200, help='Maximum page slots, up to 2000')
    parser.add_argument('--indicators')
    a = parser.parse_args()
    try:
        result = read_file(a.file, a.symbol, a.source, a.start, a.end, a.seconds, a.aggregate_seconds, a.limit)
        if a.indicators is not None:
            from chart_indicators import indicators
            result['indicators'] = indicators(result, json.loads(a.indicators))
        print(json.dumps(result, allow_nan=False))
    except (ValueError, KeyError, TypeError, AttributeError, OverflowError, csv.Error) as err:
        parser.error(str(err))
    except (OSError, sqlite3.Error):
        parser.error('Could not read the selected file or create the temporary chart index')


if __name__ == '__main__':
    main()
