"""Disposable observed-session date index, separate from UTC chart timestamps."""
import argparse
import csv
import json
import math
import os
import re
import signal
import sqlite3
import stat
import tempfile
from contextlib import closing, contextmanager
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

from bars import ALIASES, PARQUET_BATCH, column_names
from chart_index import check_index_path, source_format
from chart_window import identity, same_open_source

APP_ID = 0x504F4E44
VERSION = 1
SCHEMA = 'pono-session-date-index-v1'
PERIODS = ('daily', 'weekly', 'monthly')
MAX_PAGE = 2000
MAX_CSV_RECORD_CHARS = 1024 * 1024
MAX_COLUMNS = 256
MAX_SOURCE_BYTES = 2 * 1024**3
MAX_INPUT_ROWS = 2_000_000
DATE_PATTERN = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}')
NUMBER_PATTERN = re.compile(r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?')


def checked_source_stat(info):
    if not stat.S_ISREG(info.st_mode):
        raise ValueError('Choose a regular normalized CSV or Parquet file')
    if info.st_size > MAX_SOURCE_BYTES:
        raise ValueError('Session source exceeds 2 GiB file size limit')
    return identity(info)


def source_identity(path):
    source_format(path)
    return checked_source_stat(path.stat())


def index_identity(index):
    # check_index_path rejects symlinks and invalid owner paths; lstat also
    # rejects a directory, FIFO, socket, or other special-file index.
    check_index_path(index)
    info = index.lstat()
    if not stat.S_ISREG(info.st_mode):
        raise ValueError('Session index must be a regular owner-controlled file')
    return identity(info)


@contextmanager
def open_source(path, mode, opts, before):
    # O_NONBLOCK avoids hanging on a Unix FIFO substituted after path stat.
    # The opened descriptor is independently checked before content reads.
    flags = os.O_RDONLY | getattr(os, 'O_NONBLOCK', 0) | getattr(os, 'O_BINARY', 0)
    fd = os.open(path, flags)
    try:
        opened = checked_source_stat(os.fstat(fd))
        if not same_open_source(before, opened):
            raise ValueError('Selected source changed; reopen it')
        file = os.fdopen(fd, mode, **opts)
        fd = None
        with file:
            yield file, opened
    finally:
        if fd is not None:
            os.close(fd)


def session_date(value):
    # Do not trim a label, accept an ISO datetime, or convert timezones.
    if type(value) is date:
        value = value.isoformat()
    if not isinstance(value, str) or DATE_PATTERN.fullmatch(value) is None:
        raise ValueError('Expected exact YYYY-MM-DD session label, not a timestamp')
    try:
        if date.fromisoformat(value).isoformat() != value:
            raise ValueError
    except ValueError as err:
        raise ValueError('Invalid session date') from err
    return value


def labels(symbol, source, period):
    if not isinstance(symbol, str) or not isinstance(source, str):
        raise ValueError('Explicit symbol and source labels are required')
    symbol, source = symbol.strip().upper(), source.strip()
    if not symbol or len(symbol) > 128 or not source or len(source) > 240:
        raise ValueError('Explicit symbol and source must be short nonempty labels')
    if period not in PERIODS:
        raise ValueError('Confirm the native period: daily, weekly or monthly')
    return symbol, source, period


def number(value, field):
    if isinstance(value, bool) or value is None:
        raise ValueError('Invalid ' + field)
    raw = str(value).strip()
    if len(raw) > 128 or NUMBER_PATTERN.fullmatch(raw) is None:
        raise ValueError('Invalid ' + field)
    try:
        out = Decimal(raw)
        presented = float(out)
        if not out.is_finite() or not math.isfinite(presented) or (out and presented == 0):
            raise ValueError('Invalid ' + field)
        return out
    except (InvalidOperation, OverflowError) as err:
        raise ValueError('Invalid ' + field) from err


def numeric_key(value):
    # Numeric equality without ambient Decimal precision or float rounding.
    # Thus 1.0 and 1 are identical but 1e18 and 1e18+1 are conflicting.
    if value is None:
        return None
    if not value:
        return '0'
    sign, digits, exponent = value.as_tuple()
    length = len(digits)
    while digits[length - 1] == 0:
        length -= 1
        exponent += 1
    return ('-' if sign else '') + ''.join(map(str, digits[:length])) + 'e' + str(exponent)


def normalized(row, symbol, period):
    row = dict(zip(column_names(row, required=True), row.values()))
    if 'symbol' in row:
        supplied = row['symbol']
        if not isinstance(supplied, str) or supplied.strip().upper() != symbol:
            raise ValueError('Mixed instruments or symbol does not match selected file')
    if 'period' in row and (not isinstance(row['period'], str) or row['period'].strip().lower() != period):
        raise ValueError('Mixed periods or period does not match declared source')
    if str(row.get('closed', True)).strip().lower() not in ('true', '1'):
        raise ValueError('Unfinished bar')
    label = session_date(next(row[key] for key in ALIASES[0] if key in row))
    o, h, l, c = [number(row.get(k, row.get(k[0])), 'OHLC') for k in ('open', 'high', 'low', 'close')]
    if not l <= min(o, c) <= max(o, c) <= h:
        raise ValueError('Invalid OHLC')
    volume = row.get('volume', row.get('v'))
    v = None if volume in ('', None) else number(volume, 'volume')
    if v is not None and v < 0:
        raise ValueError('Invalid volume')
    return label, tuple(numeric_key(x) for x in (o, h, l, c, v))


def date_csv_records(file):
    # csv.reader can span physical lines for a quoted field; bound the
    # complete logical record, not just each individual field or line.
    class BoundedLines:
        used = 0

        def __iter__(self):
            return self

        def __next__(self):
            remaining = MAX_CSV_RECORD_CHARS - self.used
            row = file.readline(remaining + 1)
            if not row:
                raise StopIteration
            self.used += len(row)
            if self.used > MAX_CSV_RECORD_CHARS:
                raise ValueError('CSV logical record exceeds size limit')
            return row

    lines = BoundedLines()
    reader = csv.reader(lines, strict=True)
    header = next(reader, [])
    if len(header) > MAX_COLUMNS:
        raise ValueError('CSV field count exceeds limit')
    names = column_names(header, required=True)
    lines.used = 0
    for row in reader:
        lines.used = 0
        if not row:
            continue
        if len(row) != len(names):
            raise ValueError(f'CSV row {reader.line_num} has the wrong field count')
        yield dict(zip(names, row))


def date_parquet_records(file):
    try:
        import pyarrow as pa
        import pyarrow.parquet as pq
    except ImportError as err:
        raise ValueError('Parquet needs the optional PyArrow dependency; see docs/local-research.md') from err
    try:
        with pq.ParquetFile(file) as parquet:
            if parquet.metadata.num_rows > MAX_INPUT_ROWS:
                raise ValueError('Session source exceeds 2 million input records limit')
            schema = parquet.schema_arrow
            if len(schema.names) > MAX_COLUMNS:
                raise ValueError('Parquet field count exceeds limit')
            names = column_names(schema.names, required=True)
            date_index = next(i for i, k in enumerate(names) if k in ALIASES[0])
            dtype = schema.field(date_index).type
            if not pa.types.is_date32(dtype) and not pa.types.is_date64(dtype):
                raise ValueError('Session date Parquet requires an Arrow date column, not strings or timestamps')
            supported = {k for group in ALIASES for k in group} | {'symbol', 'closed', 'period'}
            columns = [k for k, normalized in zip(schema.names, names) if normalized in supported]
            for batch in parquet.iter_batches(batch_size=PARQUET_BATCH, columns=columns, use_threads=False):
                # date64 values must be exact whole days; PyArrow conversion
                # could otherwise discard fractional-day milliseconds.
                if pa.types.is_date64(dtype):
                    date_column = batch.column(batch.schema.get_field_index(schema.names[date_index]))
                    if any(x is not None and x % 86_400_000 for x in date_column.cast(pa.int64()).to_pylist()):
                        raise ValueError('Parquet date64 session labels must represent whole days')
                yield from batch.to_pylist()
    except (pa.ArrowException, OverflowError) as err:
        raise ValueError('Malformed or unsupported session-date Parquet file') from err


def create_index(staged, path, symbol, source, period, before):
    mode = 'rb' if source_format(path) == '.parquet' else 'r'
    opts = {} if mode == 'rb' else dict(encoding='utf-8-sig', newline='')
    with closing(sqlite3.connect(staged)) as db, open_source(path, mode, opts, before) as (file, opened):
        db.execute('PRAGMA cache_size=-8192')
        db.execute('PRAGMA journal_mode=OFF')
        db.execute('PRAGMA synchronous=OFF')
        db.execute(f'PRAGMA application_id={APP_ID}')
        db.execute(f'PRAGMA user_version={VERSION}')
        db.execute('CREATE TABLE metadata (manifest TEXT NOT NULL)')
        db.execute('CREATE TABLE session (d TEXT PRIMARY KEY NOT NULL, '
                   'o TEXT NOT NULL,h TEXT NOT NULL,l TEXT NOT NULL,c TEXT NOT NULL,v TEXT,'
                   'duplicates INTEGER NOT NULL) WITHOUT ROWID')
        count = duplicates = 0
        db.execute('BEGIN')
        with closing(date_parquet_records(file) if mode == 'rb' else date_csv_records(file)) as rows:
            for n, row in enumerate(rows, 1):
                if n > MAX_INPUT_ROWS:
                    raise ValueError('Session source exceeds 2 million input records limit')
                try:
                    label, bar = normalized(row, symbol, period)
                    inserted = db.execute('INSERT OR IGNORE INTO session VALUES (?,?,?,?,?,?,0)', (label, *bar))
                    if inserted.rowcount:
                        count += 1
                    else:
                        stored = db.execute('SELECT o,h,l,c,v FROM session WHERE d=?', (label,)).fetchone()
                        if stored != bar:
                            raise ValueError('Conflicting bars at the same session date')
                        db.execute('UPDATE session SET duplicates=duplicates+1 WHERE d=?', (label,))
                        duplicates += 1
                except (ValueError, KeyError, TypeError, OverflowError) as err:
                    raise ValueError(f'Bar {n}: {err}') from err
        if not count:
            raise ValueError('No bars in selected source')
        if checked_source_stat(os.fstat(file.fileno())) != opened or source_identity(path) != before:
            raise ValueError('Selected source changed during index build; reopen it')
        first, = db.execute('SELECT d FROM session ORDER BY d LIMIT 1').fetchone()
        last, = db.execute('SELECT d FROM session ORDER BY d DESC LIMIT 1').fetchone()
        manifest = dict(schema=SCHEMA, state='ready', mode='session-date-indexed', symbol=symbol, source=source,
                        period=period, count=count, duplicates=duplicates, first_date=first, last_date=last,
                        coverage='observed-only')
        db.execute('INSERT INTO metadata VALUES (?)', (json.dumps(
            dict(manifest=manifest, source_identity=before), allow_nan=False),))
        db.commit()
    return manifest


def build(path, index, symbol, source, period):
    symbol, source, period = labels(symbol, source, period)
    check_index_path(index)
    if index.exists():
        raise ValueError('Session index already exists; select a fresh chart grant')
    before = source_identity(path)
    with tempfile.TemporaryDirectory(prefix='.pono-session-', dir=index.parent) as staging:
        staged = Path(staging) / 'session.sqlite3'
        result = create_index(staged, path, symbol, source, period, before)
        if source_identity(path) != before:
            raise ValueError('Selected source changed before index publish; reopen it')
        with staged.open('r+b') as finished:
            os.fsync(finished.fileno())
        try:
            os.link(staged, index)
        except FileExistsError as err:
            raise ValueError('Session index already exists; select a fresh chart grant') from err
        except OSError as err:
            raise ValueError('Session index owner temp folder must support exclusive file publication') from err
    return result


def observed_page(db, start, end, limit, direction, cursor):
    if cursor is not None:
        if not start <= cursor <= end or db.execute(
                'SELECT 1 FROM session WHERE d=? LIMIT 1', (cursor,)).fetchone() is None:
            raise ValueError('Session cursor must be an observed label inside the requested range')
    backward = direction == 'backward'
    # Both clauses are selected exclusively from constants, never input SQL.
    predicate = (' AND d<?' if backward else ' AND d>?') if cursor is not None else ''
    order = ' DESC' if backward else ' ASC'
    bounds = (start, end, cursor) if cursor is not None else (start, end)
    rows = db.execute('SELECT d,o,h,l,c,v,duplicates FROM session WHERE d>=? AND d<=?' +
                      predicate + ' ORDER BY d' + order + ' LIMIT ?', (*bounds, limit)).fetchall()
    if backward:
        rows.reverse()
    if not rows:
        return rows, None, None, None
    first, last = rows[0][0], rows[-1][0]
    older = db.execute('SELECT d FROM session WHERE d>=? AND d<? ORDER BY d DESC LIMIT 1',
                       (start, first)).fetchone()
    newer = db.execute('SELECT d FROM session WHERE d>? AND d<=? ORDER BY d LIMIT 1',
                       (last, end)).fetchone()
    return rows, first if older else None, last if newer else None, newer[0] if newer else None


def query(path, index, symbol, source, period, start, end, limit, direction=None, cursor=None):
    symbol, source, period = labels(symbol, source, period)
    start, end = session_date(start), session_date(end)
    if start > end:
        raise ValueError('Session date range end must not precede start')
    if direction is not None and direction not in ('backward', 'forward'):
        raise ValueError('Session direction must be backward or forward')
    if cursor is not None:
        if direction is None:
            raise ValueError('Session cursor requires an explicit direction')
        cursor = session_date(cursor)
    if type(limit) is not int or not 1 <= limit <= MAX_PAGE:
        raise ValueError(f'Session page limit must be 1–{MAX_PAGE} observed bars')
    check_index_path(index)
    expected, index_before = source_identity(path), index_identity(index)
    with closing(sqlite3.connect(index.as_uri() + '?mode=ro', uri=True)) as db:
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA trusted_schema=OFF')
        if (db.execute('PRAGMA application_id').fetchone()[0] != APP_ID or
                db.execute('PRAGMA user_version').fetchone()[0] != VERSION):
            raise ValueError('Unsupported session-date index; reopen selected source')
        metadata = json.loads(db.execute('SELECT manifest FROM metadata LIMIT 1').fetchone()[0])
        if tuple(metadata['source_identity']) != expected:
            raise ValueError('Selected source no longer matches the session index; reopen it')
        m = metadata['manifest']
        if (m['schema'] != SCHEMA or m['mode'] != 'session-date-indexed' or m['state'] != 'ready' or
                (m['symbol'], m['source'], m['period']) != (symbol, source, period)):
            raise ValueError('Symbol, source or period disagrees with the selected session index')
        if direction is None:
            # Preserve the legacy forward inclusive-start paging response.
            rows = db.execute('SELECT d,o,h,l,c,v,duplicates FROM session '
                              'WHERE d>=? AND d<=? ORDER BY d LIMIT ?', (start, end, limit + 1)).fetchall()
            nxt = rows[limit][0] if len(rows) > limit else None
        else:
            rows, older_cursor, newer_cursor, nxt = observed_page(db, start, end, limit, direction, cursor)
        bars = []
        duplicates = 0
        for d, o, h, l, c, v, n in rows[:limit]:
            session_date(d)
            bars.append(dict(session_date=d, open=float(o), high=float(h), low=float(l), close=float(c),
                             volume=None if v is None else float(v)))
            duplicates += n
    if source_identity(path) != expected or index_identity(index) != index_before:
        raise ValueError('Source or index changed during session read; reopen the selected export')
    result = dict(schema=SCHEMA, mode='session-date-indexed', symbol=symbol, source=source, period=period,
                start_date=start, end_date_inclusive=end, first_date=bars[0]['session_date'] if bars else None,
                last_date=bars[-1]['session_date'] if bars else None, next_start_date=nxt, bars=bars,
                coverage=dict(status='observed-only', observed_count=len(bars), duplicates=duplicates))
    if direction is not None:
        result.update(older_cursor=older_cursor, newer_cursor=newer_cursor)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='operation', required=True)
    init = sub.add_parser('build')
    get = sub.add_parser('query')
    for op in (init, get):
        op.add_argument('file', type=Path)
        op.add_argument('--index', type=Path, required=True, help='Trusted owner-controlled scratch path')
        op.add_argument('--symbol', required=True)
        op.add_argument('--source', required=True)
        op.add_argument('--period', choices=PERIODS, required=True)
    get.add_argument('--start', required=True, help='Inclusive session date YYYY-MM-DD')
    get.add_argument('--end', required=True, help='Inclusive session date YYYY-MM-DD')
    get.add_argument('--limit', type=int, default=360)
    get.add_argument('--direction', choices=('backward', 'forward'),
                     help='Explicit observed-row traversal; backward without cursor opens latest page')
    get.add_argument('--cursor', help='Exclusive existing session-date label in requested range; requires direction')
    args = parser.parse_args()

    def cancel(_signum, _frame):
        raise KeyboardInterrupt

    # Cooperatively unwind staging on a normal termination signal when the
    # platform supports delivery; force-kill requires owner cleanup.
    signal.signal(signal.SIGTERM, cancel)
    try:
        common = (args.file, args.index, args.symbol, args.source, args.period)
        result = build(*common) if args.operation == 'build' else query(*common, args.start, args.end, args.limit, args.direction, args.cursor)
        print(json.dumps(result, allow_nan=False))
    except KeyboardInterrupt:
        parser.exit(130, 'Session index operation cancelled\n')
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, OverflowError, csv.Error) as err:
        parser.error(str(err))
    except (OSError, sqlite3.Error):
        parser.error('Could not access the selected source or temporary session index; reopen it')


if __name__ == '__main__':
    main()
