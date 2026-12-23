"""Compare two explicitly named, local normalized OHLC series on a common UTC grid."""
import argparse
import csv
import json
import math
import os
import sqlite3
import stat
import tempfile
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

from bars import normalize, parquet_records, records, timestamp
from chart_window import identity, same_open_source

EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
MAX_BYTES = 2 * 1024**3
MAX_ROWS = 2_000_000


def aligned_seconds(t, seconds):
    if not isinstance(t, datetime):
        raise ValueError('Use offset-aware intraday bar-start timestamps, not dates')
    elapsed, remainder = divmod(t - EPOCH, timedelta(seconds=seconds))
    if remainder:
        raise ValueError('Timestamp is off the declared UTC-epoch interval grid')
    return elapsed * seconds


def label(value, name, maximum):
    value = value.strip()
    if not value or len(value) > maximum or any(ord(c) < 32 or ord(c) == 127 for c in value):
        raise ValueError(f'{name} must be a nonempty, short explicit label')
    return value


def input_info(path):
    ext = path.suffix.lower()
    info = path.stat()
    if ext not in ('.csv', '.parquet') or not stat.S_ISREG(info.st_mode):
        raise ValueError('Choose regular normalized CSV or Parquet sources')
    if not 0 < info.st_size <= MAX_BYTES:
        raise ValueError('Each source must be no larger than 2 GiB and nonempty')
    return ext, identity(info)


def index(db, table, path, info, symbol, seconds):
    ext, before = info
    db.execute(f'CREATE TABLE {table} (t INTEGER PRIMARY KEY, o REAL, h REAL, l REAL, c REAL, v REAL)')
    opts = {} if ext == '.parquet' else dict(encoding='utf-8-sig', newline='')
    count = duplicates = 0
    with path.open('rb' if ext == '.parquet' else 'r', **opts) as file:
        opened = identity(os.fstat(file.fileno()))
        if not same_open_source(before, opened):
            raise ValueError('Selected source changed before reading')
        with closing(parquet_records(file) if ext == '.parquet' else records(file, 'csv', symbol)) as rows:
            for n, row in enumerate(rows, 1):
                if n > MAX_ROWS:
                    raise ValueError('Each input may contain at most 2,000,000 rows, including duplicates')
                try:
                    t, bar = normalize(row, symbol)
                    key = aligned_seconds(t, seconds)
                    if not db.execute(f'INSERT OR IGNORE INTO {table} VALUES (?,?,?,?,?,?)', (key, *bar)).rowcount:
                        existing = db.execute(f'SELECT o,h,l,c,v FROM {table} WHERE t=?', (key,)).fetchone()
                        if existing != bar:
                            raise ValueError('Conflicting duplicate bars at the same UTC start')
                        duplicates += 1
                    else:
                        count += 1
                except (ValueError, KeyError, TypeError, OverflowError) as err:
                    raise ValueError(f'{table} bar {n}: {err}') from err
        if identity(os.fstat(file.fileno())) != opened or identity(path.stat()) != before:
            raise ValueError('Selected source changed during reading')
    if not count:
        raise ValueError(f'{table} has no closed bars')
    first, last = db.execute(f'SELECT MIN(t), MAX(t) FROM {table}').fetchone()
    return dict(total_unique=count, identical_duplicates=duplicates, first=first, last=last)


def stamp(value):
    return (EPOCH + timedelta(seconds=value)).isoformat()


class PairedMoments:
    """Welford online centered sums, in deterministic ascending timestamp order."""
    def __init__(self):
        self.n = 0
        self.mx = self.my = self.xx = self.yy = self.xy = 0.0

    def add(self, x, y):
        self.n += 1
        dx, dy = x - self.mx, y - self.my
        self.mx += dx / self.n
        self.my += dy / self.n
        self.xx += dx * (x - self.mx)
        self.yy += dy * (y - self.my)
        self.xy += dx * (y - self.my)
        if not all(math.isfinite(v) for v in (self.mx, self.my, self.xx, self.yy, self.xy)):
            raise ValueError('Return statistics exceed finite numeric range')

    def result(self):
        if self.n < 2:
            r, status = None, 'insufficient_pairs'
        elif self.xx <= 0 or self.yy <= 0:
            r, status = None, 'zero_variance'
        else:
            r, status = max(-1.0, min(1.0, self.xy / math.sqrt(self.xx) / math.sqrt(self.yy))), 'defined'
        return dict(sample_size=self.n, pearson=r, status=status)


def compare(left_path, right_path, left_symbol, right_symbol, left_series, right_series, seconds, start=None, end=None, scratch_dir=None):
    left_symbol = label(left_symbol, 'Left symbol', 128).upper()
    right_symbol = label(right_symbol, 'Right symbol', 128).upper()
    left_series = label(left_series, 'Left series', 240)
    right_series = label(right_series, 'Right series', 240)
    if left_symbol == right_symbol:
        raise ValueError('Choose distinct exact symbols (include contract/month or continuous symbol as appropriate)')
    if not 1 <= seconds <= 86399:
        raise ValueError('Seconds must be a declared intraday interval, 1–86399')
    left_info, right_info = input_info(left_path), input_info(right_path)
    if os.path.samefile(left_path, right_path):
        raise ValueError('Select two distinct source files')
    if (start is None) != (end is None):
        raise ValueError('Supply both --start and --end or neither')
    if start is not None:
        lo, hi = aligned_seconds(timestamp(start), seconds), aligned_seconds(timestamp(end), seconds)
        if hi <= lo:
            raise ValueError('End must be strictly after start')
    with tempfile.TemporaryDirectory(prefix='pono-compare-', dir=scratch_dir) as temp, closing(sqlite3.connect(Path(temp) / 'compare.sqlite3')) as db:
        db.execute('PRAGMA cache_size=-8192')
        db.execute('PRAGMA journal_mode=OFF')
        db.execute('PRAGMA synchronous=OFF')
        left = index(db, 'left_bars', left_path, left_info, left_symbol, seconds)
        right = index(db, 'right_bars', right_path, right_info, right_symbol, seconds)
        db.commit()
        if start is None:
            lo = max(left['first'], right['first'])
            hi = min(left['last'], right['last']) + seconds
            if hi <= lo:
                raise ValueError('Sources have no overlapping UTC observed extent; supply a specific common window if needed')
        # Cursors stream only the observed rows in the half-open common window.
        # The absent wall-clock grid is never materialized or treated as a trading calendar.
        lc = db.execute('SELECT t,h,l,c FROM left_bars WHERE t>=? AND t<? ORDER BY t', (lo, hi))
        rc = db.execute('SELECT t,h,l,c FROM right_bars WHERE t>=? AND t<? ORDER BY t', (lo, hi))
        l, r = next(lc, None), next(rc, None)
        matched = left_only = right_only = contiguous = skipped_nonpositive = 0
        disagree = dict(left_higher_high_only=0, right_higher_high_only=0,
                        left_lower_low_only=0, right_lower_low_only=0)
        moments = PairedMoments()
        previous = None
        first_match = last_match = None
        while l is not None or r is not None:
            if r is None or (l is not None and l[0] < r[0]):
                left_only += 1
                l = next(lc, None)
            elif l is None or r[0] < l[0]:
                right_only += 1
                r = next(rc, None)
            else:
                matched += 1
                if first_match is None:
                    first_match = l[0]
                last_match = l[0]
                if previous is not None and l[0] - previous[0][0] == seconds:
                    contiguous += 1
                    pl, pr = previous
                    lh, rh = l[1] > pl[1], r[1] > pr[1]
                    ll, rl = l[2] < pl[2], r[2] < pr[2]
                    disagree['left_higher_high_only'] += lh and not rh
                    disagree['right_higher_high_only'] += rh and not lh
                    disagree['left_lower_low_only'] += ll and not rl
                    disagree['right_lower_low_only'] += rl and not ll
                    if min(l[3], r[3], pl[3], pr[3]) <= 0:
                        skipped_nonpositive += 1
                    else:
                        x, y = l[3] / pl[3] - 1, r[3] / pr[3] - 1
                        if not math.isfinite(x) or not math.isfinite(y):
                            raise ValueError('Return exceeds finite numeric range')
                        moments.add(x, y)
                previous = l, r
                l, r = next(lc, None), next(rc, None)
        if identity(left_path.stat()) != left_info[1] or identity(right_path.stat()) != right_info[1]:
            raise ValueError('Selected source changed during comparison')
    expected = (hi - lo) // seconds
    left_observed, right_observed = matched + left_only, matched + right_only
    for meta, symbol, series, count in [(left, left_symbol, left_series, left_observed), (right, right_symbol, right_series, right_observed)]:
        meta.update(symbol=symbol, series=series, first=stamp(meta['first']), last=stamp(meta['last']),
                    observed=count, outside_window=meta['total_unique']-count, missing_wall_clock_slots=expected-count)
    returns = moments.result()
    returns.update(method='simple close-to-close fractional returns on adjacent matched closed bars; positive closes only',
                   eligible_adjacent_pairs=contiguous, skipped_nonpositive_pairs=skipped_nonpositive)
    return dict(mode='explicit_window' if start is not None else 'intersect_observed_extents',
                start=stamp(lo), end_exclusive=stamp(hi), seconds=seconds,
                left=left, right=right, alignment=dict(expected_wall_clock_slots=expected, matched=matched,
                    left_only=left_only, right_only=right_only, neither=expected-matched-left_only-right_only,
                    first_matched=stamp(first_match) if first_match is not None else None,
                    last_matched=stamp(last_match) if last_match is not None else None),
                returns=returns, disagreement=dict(compared_adjacent_pairs=contiguous, **disagree),
                limitations=['Source labels and closed bar-start convention declared by user; symbol column checked when supplied.',
                    'UTC wall-clock grid only; absent slots may be scheduled breaks. No session, exchange calendar, rollover, adjustment or gap filling inferred.',
                    'No returns across missing timestamps or window boundaries. Nonpositive close pairs excluded from return statistic.',
                    'Descriptive co-movement and relative extrema against the prior adjacent matched bar only; not causation, liquidity sweeps, signals, trades or returns from a strategy.'])


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('left', type=Path)
    p.add_argument('right', type=Path)
    for side in ('left', 'right'):
        p.add_argument(f'--{side}-symbol', required=True)
        p.add_argument(f'--{side}-series', required=True, help='Explicit source, contract/continuous and adjustment label')
    p.add_argument('--seconds', type=int, required=True)
    p.add_argument('--start', help='Offset-aware UTC-grid aligned inclusive start')
    p.add_argument('--end', help='Offset-aware UTC-grid aligned exclusive end')
    p.add_argument('--scratch-dir', type=Path, help='Optional trusted owner temporary directory')
    args = p.parse_args()
    try:
        result = compare(args.left,args.right,args.left_symbol,args.right_symbol,args.left_series,args.right_series,args.seconds,args.start,args.end,args.scratch_dir)
        print(json.dumps(result, indent=2, allow_nan=False))
    except (ValueError, TypeError, KeyError, OverflowError, OSError, sqlite3.Error, csv.Error) as err:
        p.exit(2, f'Comparison refused: {err}\n')


if __name__ == '__main__':
    main()
