"""Deterministic local OHLCV analysis. No network, model, or broker required."""
import argparse
import csv
import json
import math
import re
import sqlite3
import sys
import tempfile
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ALIASES = (('timestamp', 'time', 'date', 't'), ('open', 'o'), ('high', 'h'),
           ('low', 'l'), ('close', 'c'), ('volume', 'v'))
JSON_LIMIT = 16 * 1024 * 1024
PARQUET_BATCH = 16_384


def column_names(names, required=False):
    normalized = [k.strip().lower() if isinstance(k, str) else '' for k in names]
    if not all(normalized):
        raise ValueError('Blank or invalid field name')
    if len(set(normalized)) != len(normalized):
        raise ValueError('Duplicate normalized field name')
    seen = set(normalized)
    for group in ALIASES:
        matches = seen.intersection(group)
        if len(matches) > 1:
            raise ValueError('Ambiguous aliases: ' + ', '.join(sorted(matches)))
        if required and group[0] != 'volume' and not matches:
            raise ValueError('Missing field: ' + group[0])
    return normalized


def json_pairs(pairs):
    # Preserve raw names for existing provider envelopes, but reject duplicates
    # before json.loads could silently keep the last value.
    names = [k for k, _ in pairs]
    if len(set(k.strip().lower() for k in names)) != len(names):
        raise ValueError('Duplicate normalized JSON field name')
    return dict(pairs)


def records(stream, fmt, symbol):
    if fmt == 'csv':
        reader = csv.reader(stream, strict=True)
        names = column_names(next(reader, []), required=True)
        for values in reader:
            if not values:
                continue
            if len(values) != len(names):
                raise ValueError(f'CSV row {reader.line_num} has the wrong field count')
            yield dict(zip(names, values))
    elif fmt == 'jsonl':
        while line := stream.readline(JSON_LIMIT + 1):
            if len(line) > JSON_LIMIT:
                raise ValueError('JSONL record too large')
            if line.strip():
                yield json.loads(line, object_pairs_hook=json_pairs)
    elif fmt == 'json':
        payload = stream.read(JSON_LIMIT + 1)
        if len(payload) > JSON_LIMIT:
            raise ValueError('JSON document exceeds 16 Mi characters; use CSV, JSONL, or Parquet')
        obj = json.loads(payload, object_pairs_hook=json_pairs)
        if isinstance(obj, dict):
            if obj.get('next_page_token'):
                raise ValueError('Incomplete provider page')
            if 'bars' in obj:
                obj = obj['bars']
                if isinstance(obj, dict):
                    obj = obj[symbol]
            else:
                obj = obj['data']
        if not isinstance(obj, list):
            raise ValueError('Expected a bar array')
        yield from obj
    else:
        raise ValueError('Unsupported text format')


def parquet_records(path):
    try:
        import pyarrow.parquet as pq
    except ImportError as err:
        raise ValueError('Parquet needs the optional PyArrow dependency; see docs/local-research.md') from err
    with pq.ParquetFile(path) as parquet:
        original = parquet.schema_arrow.names
        names = column_names(original, required=True)
        supported = {k for group in ALIASES for k in group} | {'symbol', 'closed'}
        columns = [k for k, normalized in zip(original, names) if normalized in supported]
        for batch in parquet.iter_batches(batch_size=PARQUET_BATCH, columns=columns,
                                          use_threads=False):
            yield from batch.to_pylist()


def timestamp(raw):
    if isinstance(raw, datetime):
        if getattr(raw, 'nanosecond', 0):
            raise ValueError('Sub-microsecond timestamp is unsupported')
        value = raw
    elif isinstance(raw, date):
        return raw
    else:
        raw = str(raw).strip()
        if len(raw) == 10 and raw[4] == '-':
            return date.fromisoformat(raw)
        if re.search(r'[.,][0-9]{7,}', raw):
            raise ValueError('Sub-microsecond timestamp is unsupported')
        value = datetime.fromisoformat(raw.replace('Z', '+00:00'))
    if value.utcoffset() is None:
        raise ValueError('Intraday time requires UTC offset')
    return value.astimezone(timezone.utc)


def normalize(row, symbol):
    if not isinstance(row, dict):
        raise ValueError('Expected a bar object')
    r = dict(zip(column_names(row, required=True), row.values()))
    if str(r.get('symbol', symbol)).strip().upper() != symbol:
        raise ValueError('Mixed instruments')
    if str(r.get('closed', True)).strip().lower() not in ('true', '1'):
        raise ValueError('Unfinished bar')
    t = timestamp(next(r[k] for k in ALIASES[0] if k in r))
    o, h, l, c = (float(r.get(k, r.get(k[0]))) for k in ('open', 'high', 'low', 'close'))
    vol = r.get('volume', r.get('v'))
    v = None if vol in ('', None) else float(vol)
    if not all(map(math.isfinite, (o, h, l, c))) or not l <= min(o, c) <= max(o, c) <= h:
        raise ValueError('Invalid OHLC')
    if v is not None and (not math.isfinite(v) or v < 0):
        raise ValueError('Invalid volume')
    return t, (o, h, l, c, v)


class Window:
    def __init__(self, start, end, seconds, excludes):
        self.start, self.end = self.bound(start), self.bound(end)
        self.step = timedelta(seconds=seconds)
        count = self.slot(self.end)
        if count <= 0:
            raise ValueError('Window end must be after start')
        self.excludes = sorted((self.bound(a), self.bound(b)) for a, b in excludes)
        last = self.start
        self.expected = count
        for a, b in self.excludes:
            if not last <= a < b <= self.end:
                raise ValueError('Breaks must be disjoint increasing ranges within the window')
            self.expected -= self.slot(b) - self.slot(a)
            last = b
        if not self.expected:
            raise ValueError('Window has no expected bars')

    @staticmethod
    def bound(value):
        t = timestamp(value)
        if type(t) is date:
            raise ValueError('Window timestamps require a time and UTC offset')
        return t

    def slot(self, t):
        s, extra = divmod(t - self.start, self.step)
        if extra:
            raise ValueError('Unaligned timestamp on requested bar grid: ' + t.isoformat())
        return s

    def inclusion(self, t):
        if not self.start <= t < self.end:
            return 'outside'
        if any(a <= t < b for a, b in self.excludes):
            return 'excluded'
        self.slot(t)
        return 'included'

    def status(self, count, outside, excluded):
        return dict(status='complete' if count == self.expected else 'incomplete',
                    start=self.start.isoformat(), end_exclusive=self.end.isoformat(),
                    expected_count=self.expected, missing_count=self.expected-count,
                    outside_count=outside, excluded_count=excluded,
                    excluded_windows=[[a.isoformat(), b.isoformat()] for a, b in self.excludes])


def analyze(rows, symbol, source, seconds=None, level=None, *, start=None, end=None, excludes=()):
    symbol = symbol.strip().upper()
    if not symbol or not source.strip():
        raise ValueError('Symbol and source are required')
    if seconds is not None and seconds <= 0:
        raise ValueError('Invalid interval')
    if level is not None and not math.isfinite(level):
        raise ValueError('Invalid level')
    if any(v is not None for v in (start, end)) or excludes:
        if start is None or end is None or seconds is None:
            raise ValueError('Coverage requires --start, --end and --seconds')
        window = Window(start, end, seconds, excludes)
    else:
        window = None

    # Disk-backed temporary sort and duplicate index. Cache stays bounded even
    # for unsorted exports; original inputs and no persistent cache are changed.
    with tempfile.TemporaryDirectory(prefix='pono-bars-') as tmp, closing(
            sqlite3.connect(Path(tmp) / 'bars.sqlite3')) as db:
        db.execute('PRAGMA cache_size=-8192')
        db.execute('PRAGMA journal_mode=OFF')
        db.execute('PRAGMA synchronous=OFF')
        db.execute('CREATE TABLE bars (t TEXT PRIMARY KEY, o REAL, h REAL, l REAL,'
                   ' c REAL, v REAL) WITHOUT ROWID')
        duplicates = outside = excluded = 0
        key_type = None
        for n, row in enumerate(rows, 1):
            try:
                t, bar = normalize(row, symbol)
            except (ValueError, TypeError, OverflowError) as err:
                raise ValueError(f'Bar {n}: {err}') from err
            if key_type is not None and type(t) is not key_type:
                raise ValueError('Mixed session dates and intraday timestamps')
            key_type = type(t)
            if seconds and key_type is date:
                raise ValueError('Interval check requires intraday timestamps')
            if window:
                relation = window.inclusion(t)
                if relation == 'outside':
                    outside += 1
                    continue
                if relation == 'excluded':
                    excluded += 1
                    continue
            k = t.isoformat(timespec='microseconds') if key_type is datetime else t.isoformat()
            inserted = db.execute('INSERT OR IGNORE INTO bars VALUES (?,?,?,?,?,?)', (k, *bar))
            if not inserted.rowcount:
                prior = db.execute('SELECT o,h,l,c,v FROM bars WHERE t=?', (k,)).fetchone()
                if prior != bar:
                    raise ValueError('Conflicting bars at ' + t.isoformat())
                duplicates += 1
        captured = summarize(db, key_type, seconds, level)
    if captured['count'] == 0 and window is None:
        raise ValueError('No bars')
    coverage = (window.status(captured['count'], outside, excluded) if window else
                dict(status='not_checked'))
    hit = captured.pop('observed_hit')
    result = dict(symbol=symbol, source=source, mode='window' if window else 'snapshot',
                  duplicates=duplicates, interval_seconds=seconds, coverage=coverage, **captured)
    if level is not None:
        result['level'] = level
        result['observed_first_bar_spanning_level'] = hit
        # Legacy snapshot field remains compatible. Its evidence is explicitly
        # observed-only. An incomplete window must not assert a first hit.
        result['first_bar_spanning_level'] = hit if coverage['status'] != 'incomplete' else None
    return result


def summarize(db, key_type, seconds, level):
    first = last = previous = opening = high = low = close = hit = None
    count = irregular = missing_volume = 0
    for k, o, h, l, c, v in db.execute('SELECT t,o,h,l,c,v FROM bars ORDER BY t'):
        t = key_type.fromisoformat(k)
        if count == 0:
            first, opening, high, low = t.isoformat(), o, h, l
        if seconds and previous is not None and t - previous != timedelta(seconds=seconds):
            irregular += 1
        previous, last, close = t, t.isoformat(), c
        high, low = max(high, h), min(low, l)
        count += 1
        missing_volume += v is None
        if level is not None and hit is None and l <= level <= h:
            hit = last
    return dict(first=first, last=last, count=count,
                irregular_steps=irregular if seconds else None,
                open=opening, high=high, low=low, close=close,
                range_points=round(high-low, 10) if count else None,
                missing_volume=missing_volume, observed_hit=hit)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('file', help='CSV, JSON, JSONL, or Parquet file, or - for text stdin')
    p.add_argument('--format', choices=['json', 'jsonl', 'csv', 'parquet'])
    p.add_argument('--source', required=True)
    p.add_argument('--symbol', required=True)
    p.add_argument('--seconds', type=int)
    p.add_argument('--level', type=float)
    p.add_argument('--start', help='Expected first bar start, with UTC offset')
    p.add_argument('--end', help='Exclusive window end, with UTC offset')
    p.add_argument('--exclude', action='append', nargs=2, default=[], metavar=('START', 'END'),
                   help='Optional exchange break to skip; may repeat')
    args = p.parse_args()
    fmt = args.format or ('json' if args.file == '-' else Path(args.file).suffix.lower()[1:])
    if fmt not in ('json', 'jsonl', 'csv', 'parquet'):
        p.error('Specify --format')
    if args.file == '-' and fmt == 'parquet':
        p.error('Parquet requires a local seekable file')
    kwargs = dict(seconds=args.seconds, level=args.level, start=args.start, end=args.end,
                  excludes=args.exclude)
    symbol = args.symbol.strip().upper()
    try:
        if fmt == 'parquet':
            with closing(parquet_records(args.file)) as rows:
                result = analyze(rows, symbol, args.source, **kwargs)
        elif args.file == '-':
            result = analyze(records(sys.stdin, fmt, symbol), symbol, args.source, **kwargs)
        else:
            with open(args.file, encoding='utf-8-sig', newline='') as stream:
                result = analyze(records(stream, fmt, symbol), symbol, args.source, **kwargs)
        print(json.dumps(result, allow_nan=False))
    except (ValueError, KeyError, TypeError, AttributeError, OSError, OverflowError,
            csv.Error, sqlite3.Error) as err:
        p.error(str(err))


if __name__ == '__main__':
    main()
