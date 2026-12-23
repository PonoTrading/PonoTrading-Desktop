"""Create and query a disposable sorted chart index for a user-selected local export."""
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
from chart_window import MAX_BUCKETS, MAX_NATIVE_SLOTS, identity, same_open_source, summarize_bucket

APP_ID = 0x504F4E43
VERSION = 1


def source_format(path):
    suffix = path.suffix.lower()
    if suffix not in ('.csv', '.parquet') or not path.is_file():
        raise ValueError('Choose a regular normalized CSV or Parquet file')
    return suffix


def check_index_path(index):
    if not index.is_absolute() or index.suffix.lower() != '.sqlite3' or index.is_symlink():
        raise ValueError('The chart index requires an absolute, application-selected .sqlite3 path')
    if not index.parent.is_dir():
        raise ValueError('The chart index owner temp folder is unavailable')


def slot_key(t):
    return t.isoformat(timespec='microseconds')


def open_index(build_path, path, symbol, source, seconds, before):
    symbol = symbol.strip().upper() if symbol else None
    source = source.strip()
    if seconds is not None:
        validate_seconds(seconds)
    if not source or (symbol is not None and (not symbol or len(symbol) > 128)) or len(source) > 240:
        raise ValueError('Symbol and source must be short labels')
    ext = source_format(path)
    mode = 'rb' if ext == '.parquet' else 'r'
    source_opts = {} if mode == 'rb' else dict(encoding='utf-8-sig', newline='')
    with closing(sqlite3.connect(build_path)) as db, path.open(mode, **source_opts) as file:
        opened = identity(os.fstat(file.fileno()))
        if not same_open_source(before, opened):
            raise ValueError('Selected source changed; reopen it to create a fresh chart index')
        db.execute('PRAGMA cache_size=-8192')
        db.execute('PRAGMA journal_mode=OFF')
        db.execute('PRAGMA synchronous=OFF')
        db.execute(f'PRAGMA application_id={APP_ID}')
        db.execute(f'PRAGMA user_version={VERSION}')
        db.execute('CREATE TABLE metadata (manifest TEXT NOT NULL)')
        db.execute('CREATE TABLE physical (t TEXT PRIMARY KEY NOT NULL, '
                   'o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL, '
                   'v REAL, duplicates INTEGER NOT NULL) WITHOUT ROWID')
        db.execute('BEGIN')
        with closing(parquet_records(file) if ext == '.parquet' else records(file, 'csv', symbol)) as rows:
            inferred, count, duplicates = None, 0, 0
            for n, row in enumerate(rows, 1):
                try:
                    symbols = [v for k, v in row.items()
                               if isinstance(k, str) and k.strip().lower() == 'symbol']
                    if symbols:
                        row_symbol = symbols[0]
                        if not isinstance(row_symbol, str) or not row_symbol.strip() or len(row_symbol.strip()) > 128:
                            raise ValueError('Invalid or missing canonical symbol in a source row')
                        canonical = row_symbol.strip().upper()
                        if inferred is None:
                            inferred = canonical
                        if canonical != inferred or (symbol and canonical != symbol):
                            raise ValueError('Mixed instruments or symbol does not match the selected file')
                    t, bar = normalize(row, symbol or inferred or 'UNLABELED')
                    if not isinstance(t, datetime):
                        raise ValueError('Indexed chart requires offset-aware intraday bar starts, not daily session labels')
                    k = slot_key(t)
                    inserted = db.execute('INSERT OR IGNORE INTO physical VALUES (?,?,?,?,?,?,0)', (k, *bar))
                    if inserted.rowcount:
                        count += 1
                    else:
                        prior = db.execute('SELECT o,h,l,c,v FROM physical WHERE t=?', (k,)).fetchone()
                        if prior != bar:
                            raise ValueError('Conflicting bars at the same timestamp')
                        db.execute('UPDATE physical SET duplicates=duplicates+1 WHERE t=?', (k,))
                        duplicates += 1
                except (ValueError, KeyError, TypeError, OverflowError) as err:
                    raise ValueError(f'Bar {n}: {err}') from err
        if not count:
            raise ValueError('No bars in selected source')
        if identity(os.fstat(file.fileno())) != opened or identity(path.stat()) != before:
            raise ValueError('Selected source changed during index build; reopen it')
        lo = db.execute('SELECT t FROM physical ORDER BY t ASC LIMIT 1').fetchone()[0]
        hi = db.execute('SELECT t FROM physical ORDER BY t DESC LIMIT 1').fetchone()[0]
        evidence, alignment_us = time_evidence(db)
        if seconds is not None and alignment_us % (seconds * 1_000_000):
            raise ValueError('Unaligned timestamp on native bar grid')
        manifest = dict(state='ready', mode='indexed', symbol=symbol or inferred, source=source,
                        base_seconds=seconds, count=count, duplicates=duplicates,
                        first=datetime.fromisoformat(lo).isoformat(),
                        last=datetime.fromisoformat(hi).isoformat(), interval_evidence=evidence)
        db.execute('INSERT INTO metadata VALUES (?)', (json.dumps(
            dict(manifest=manifest, source_identity=before, alignment_us=alignment_us), allow_nan=False),))
        db.commit()
    return manifest


def validate_seconds(seconds):
    if not 0 < seconds <= 31_536_000:
        raise ValueError('Native seconds must be a positive interval no greater than one year')


def time_evidence(db):
    prev, shortest, alignment_us, samples = None, None, 0, 0
    uniform = True
    for (raw,) in db.execute('SELECT t FROM physical ORDER BY t'):
        t = datetime.fromisoformat(raw)
        if prev is not None:
            diff = (t - prev) // timedelta(microseconds=1)
            if shortest is not None and diff != shortest:
                uniform = False
            shortest = diff if shortest is None else min(shortest, diff)
            alignment_us = math.gcd(alignment_us, diff)
            samples += 1
        prev = t
    return dict(min_positive_seconds=shortest / 1_000_000 if shortest is not None else None,
                gcd_seconds=alignment_us / 1_000_000 if samples else None,
                uniform_delta=uniform if samples else None, count_deltas=samples), alignment_us


def build(path, index, symbol, source, seconds):
    check_index_path(index)
    if index.exists():
        raise ValueError('Chart index already exists; select a fresh chart grant')
    source_format(path)
    before = identity(path.stat())
    with tempfile.TemporaryDirectory(prefix='.pono-chart-', dir=index.parent) as staging:
        staged = Path(staging) / 'page.sqlite3'
        result = open_index(staged, path, symbol, source, seconds, before)
        if identity(path.stat()) != before:
            raise ValueError('Selected source changed before index publish; reopen it')
        with staged.open('r+b') as finished:
            os.fsync(finished.fileno())
        try:
            os.link(staged, index)
        except FileExistsError as err:
            raise ValueError('Chart index already exists; select a fresh chart grant') from err
        except OSError as err:
            raise ValueError('Chart index owner temp folder must support exclusive file publication') from err
    return result


def query(path, index, start, end, aggregate_seconds, limit, symbol=None, seconds=None):
    check_index_path(index)
    source_format(path)
    expected = identity(path.stat())
    index_before = identity(index.stat())
    with closing(sqlite3.connect(index.as_uri() + '?mode=ro', uri=True)) as db:
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA trusted_schema=OFF')
        if (db.execute('PRAGMA application_id').fetchone()[0] != APP_ID or
                db.execute('PRAGMA user_version').fetchone()[0] != VERSION):
            raise ValueError('Unsupported chart index; reopen the selected source')
        metadata = json.loads(db.execute('SELECT manifest FROM metadata LIMIT 1').fetchone()[0])
        if tuple(metadata['source_identity']) != expected:
            raise ValueError('Selected source no longer matches the chart index; reopen it')
        m = metadata['manifest']
        interval = m['base_seconds'] if seconds is None else seconds
        if interval is None:
            raise ValueError('Confirm the actual native bar interval with --seconds')
        validate_seconds(interval)
        if (m['base_seconds'] is not None and interval != m['base_seconds']) or metadata['alignment_us'] % (interval * 1_000_000):
            raise ValueError('Native interval disagrees with the indexed file or verified grid')
        symbol = symbol.strip().upper() if symbol else m['symbol']
        if not symbol or len(symbol) > 128:
            raise ValueError('Provide the exact series symbol with --symbol')
        if m['symbol'] is not None and m['symbol'] != symbol:
            raise ValueError('Symbol does not match the indexed file')
        bucket = interval if aggregate_seconds is None else aggregate_seconds
        if bucket <= 0 or bucket % interval:
            raise ValueError('Aggregation interval must be a positive multiple of native seconds')
        if not 1 <= limit <= MAX_BUCKETS:
            raise ValueError(f'Chart page limit must be 1–{MAX_BUCKETS} bucket slots')
        requested = Window(start, end, interval, ())
        if (requested.start - datetime.fromisoformat(m['first'])) % requested.step:
            raise ValueError('Requested chart start is not aligned to the indexed source bar grid')
        scale = bucket // interval
        native_slots = min(requested.expected, scale * limit)
        if native_slots > MAX_NATIVE_SLOTS:
            raise ValueError('Too many native slots in this page; narrow the date window or reduce the bucket limit')
        page_end = requested.start + native_slots * requested.step
        read = db.execute('SELECT t,o,h,l,c,v,duplicates FROM physical WHERE t>=? AND t<? ORDER BY t',
                          (slot_key(requested.start), slot_key(page_end)))
        candles, observed, duplicates = [], 0, 0

        def bucket_number(r):
            return requested.slot(datetime.fromisoformat(r[0])) // scale

        for nth, grouped in groupby(read, key=bucket_number):
            slot = nth * scale
            expected_count = min(scale, native_slots - slot)

            def included():
                nonlocal duplicates
                for row in grouped:
                    duplicates += row[-1]
                    yield row[:-1]

            candle = summarize_bucket(included(), requested.start + slot * requested.step,
                                      expected_count, expected_count < scale)
            observed += candle['observed_count']
            candles.append(candle)
    if identity(path.stat()) != expected or identity(index.stat()) != index_before:
        raise ValueError('Source or index changed during chart read; reopen the selected export')
    return dict(mode='indexed', symbol=symbol, source=m['source'], start=requested.start.isoformat(),
                end_exclusive=page_end.isoformat(), base_seconds=interval, bucket_seconds=bucket,
                bars=candles, coverage=dict(status='complete' if native_slots == observed else 'incomplete',
                                            expected_count=native_slots, observed_count=observed,
                                            missing_count=native_slots - observed, duplicates=duplicates),
                next_start=page_end.isoformat() if page_end < requested.end else None)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest='operation', required=True)
    init = sub.add_parser('build')
    get = sub.add_parser('query')
    for action in (init, get):
        action.add_argument('file', type=Path)
        action.add_argument('--index', required=True, type=Path, help='Trusted main-process owner temp path')
    init.add_argument('--symbol', help='Optional exact series; infer only from canonical symbol column')
    init.add_argument('--source', default='local file')
    init.add_argument('--seconds', type=int, help='Optional confirmed native interval, not inferred')
    get.add_argument('--symbol', help='Required when file provided no series symbol')
    get.add_argument('--seconds', type=int, help='Required when native interval was not confirmed at build')
    get.add_argument('--start', required=True)
    get.add_argument('--end', required=True)
    get.add_argument('--aggregate-seconds', type=int)
    get.add_argument('--limit', type=int, default=1200)
    get.add_argument('--indicators')
    a = p.parse_args()
    try:
        if a.operation == 'build':
            result = build(a.file, a.index, a.symbol, a.source, a.seconds)
        else:
            result = query(a.file, a.index, a.start, a.end, a.aggregate_seconds, a.limit, a.symbol, a.seconds)
        if a.operation == 'query' and a.indicators is not None:
            from chart_indicators import indicators
            result['indicators'] = indicators(result, json.loads(a.indicators))
        print(json.dumps(result, allow_nan=False))
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, OverflowError, csv.Error) as err:
        p.error(str(err))
    except (OSError, sqlite3.Error):
        p.error('Could not access the selected source or its temporary chart index; reopen it')


if __name__ == '__main__':
    main()
