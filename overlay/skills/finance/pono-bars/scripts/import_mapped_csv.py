"""Explicit, bounded local conversion of a custom wide intraday CSV to PonoBars."""
import argparse
import csv
import json
import os
import re
import sqlite3
import stat
import sys
import tempfile
import unicodedata
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path

from bars import normalize
from chart_window import identity, same_open_source
from import_vendor_bars import OHLC, tv_time, write_new, zone

MIB = 1024 * 1024
MAX_INPUT_BYTES = 2 * 1024 * MIB
MAX_INPUT_ROWS = 2_000_000
MAX_RECORD_BYTES = MIB
MAX_FIELDS = 1024
MAX_FIELD_CHARS = 65_536
NUMBER = re.compile(r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?\Z')
FORMATS = {
    'us-24h': (re.compile(r'\d{1,2}/\d{1,2}/\d{4} \d{1,2}:\d{2}:\d{2}\Z'), '%m/%d/%Y %H:%M:%S'),
    'us-12h': (re.compile(r'\d{1,2}/\d{1,2}/\d{4} \d{1,2}:\d{2}:\d{2} (?:AM|PM)\Z', re.I), '%m/%d/%Y %I:%M:%S %p'),
}
DELIMITERS = {'comma': ',', 'tab': '\t', 'semicolon': ';'}


def rows(stream, delimiter):
    # Market-history exports are one physical record per LF/CRLF line. Reject
    # multiline quoted cells and giant physical records, rather than buffering
    # arbitrary data or silently joining broken records.
    csv.field_size_limit(MAX_FIELD_CHARS)
    line_number = 0
    source_bytes = 0
    while True:
        line = stream.readline(MAX_RECORD_BYTES + 1)
        if not line:
            return
        line_number += 1
        source_bytes += len(line)
        if source_bytes > MAX_INPUT_BYTES or line_number > MAX_INPUT_ROWS + 1000:
            raise ValueError('CSV exceeds 2 GiB or 2,001,000 physical rows')
        if len(line) > MAX_RECORD_BYTES:
            raise ValueError(f'CSV row {line_number}: record exceeds 1 MiB')
        if b'\0' in line:
            raise ValueError(f'CSV row {line_number}: NUL bytes are unsupported')
        try:
            text = line.decode('utf-8-sig' if line_number == 1 else 'utf-8')
            fields = next(csv.reader([text], delimiter=delimiter, strict=True), [])
        except (UnicodeError, csv.Error) as err:
            raise ValueError(f'CSV row {line_number}: expected one UTF-8 CSV record per line') from err
        if len(fields) > MAX_FIELDS:
            raise ValueError(f'CSV row {line_number}: too many columns')
        yield line_number, fields


def literal_number(value):
    value = value.strip()
    if not value or len(value) > 64 or not NUMBER.fullmatch(value):
        raise ValueError('Expected literal decimal price or volume (no formatting, formulas or thousands separators)')
    return value


def input_time(value, fmt, tz):
    value = value.strip()
    if fmt != 'iso':
        pattern, parse = FORMATS[fmt]
        if not pattern.fullmatch(value):
            raise ValueError('Timestamp does not match explicitly chosen US date/time format')
        value = datetime.strptime(value, parse).isoformat()
    # The verified custom exporter can write seven fractional digits.
    # Remove only an extra trailing zero (exactly representable); never
    # round a timestamp or discard nonzero sub-microsecond precision.
    value = re.sub(r'(\.\d{6})0(?=(?:Z|[+-]\d{2}:\d{2})?$)', r'\1', value)
    return tv_time(value, tz)


def aligned(t, seconds):
    if t.microsecond or int(t.timestamp()) % seconds:
        raise ValueError('Timestamp is not aligned to declared UTC bar interval')


def range_bounds(args):
    if (args.range_start is None) != (args.range_end is None):
        raise ValueError('Provide both --range-start and --range-end, or neither for full history')
    if args.range_start is None:
        return None
    start, end = tv_time(args.range_start, None), tv_time(args.range_end, None)
    aligned(start, args.seconds)
    aligned(end, args.seconds)
    if start >= end:
        raise ValueError('Range end must follow range start')
    return start, end


def mapping_indexes(headers, args):
    names = [name.strip().casefold() for name in headers]
    if not names or not all(names) or len(set(names)) != len(names):
        raise ValueError('Blank or duplicate normalized CSV header')
    choices = {'timestamp': args.timestamp_column, **{key: getattr(args, key + '_column') for key in OHLC}}
    for key in ('symbol', 'volume', 'provisional'):
        if getattr(args, key + '_column'):
            choices[key] = getattr(args, key + '_column')
    choices = {key: name.strip().casefold() for key, name in choices.items()}
    if not all(choices.values()) or len(set(choices.values())) != len(choices):
        raise ValueError('Each mapped header must be distinct and nonblank')
    if not set(choices.values()).issubset(names):
        raise ValueError('Mapped header not present in specified CSV header row')
    return {key: names.index(name) for key, name in choices.items()}


def mapped_rows(stream, args, bounds, stats, seen):
    timezone = zone(args.timezone)
    shift = timedelta(seconds=args.seconds) if args.time_label == 'end' else timedelta()
    columns = None
    prior = None
    prior_time = None
    prior_provisional = False
    expected = None

    def keep(t, row):
        if bounds is not None and not bounds[0] <= t < bounds[1]:
            stats['outside_range_rows'] += 1
            return False
        stats['selected_rows'] += 1
        return True

    for row_number, values in rows(stream, DELIMITERS[args.delimiter]):
        if row_number < args.header_row:
            continue
        if row_number == args.header_row:
            columns = mapping_indexes(values, args)
            expected = len(values)
            continue
        if columns is None:
            raise ValueError('Specified CSV header row not found')
        if not values or (len(values) == 1 and not values[0].strip()):
            continue
        stats['input_rows'] += 1
        if stats['input_rows'] > MAX_INPUT_ROWS:
            raise ValueError('Input exceeds 2,000,000 data rows; split the source explicitly')
        if len(values) != expected:
            raise ValueError(f'CSV row {row_number}: wrong field count')
        try:
            t = input_time(values[columns['timestamp']], args.timestamp_format, timezone) - shift
            aligned(t, args.seconds)
            if 'symbol' in columns and values[columns['symbol']].strip().upper() != args.symbol:
                raise ValueError('Mixed or mismatched instrument in selected symbol field')
            provisional = False
            if 'provisional' in columns:
                status = values[columns['provisional']].strip()
                if status not in ('0', '1'):
                    raise ValueError('Provisional field must be explicit 0 or 1')
                provisional = status == '1'
                if provisional and args.confirmed_closed:
                    raise ValueError('Provisional row contradicts confirmed-closed declaration')
            row = dict(timestamp=t.isoformat(), symbol=args.symbol, closed=True,
                       volume=literal_number(values[columns['volume']]) if 'volume' in columns and values[columns['volume']].strip() else '',
                       **{key: literal_number(values[columns[key]]) for key in OHLC})
            # Validate all original records, even those outside the requested
            # range or deliberately dropped final bar. No skipped malformed bars.
            normalize(row, args.symbol)
            key = t.isoformat()
            if not seen.execute('INSERT OR IGNORE INTO timestamps VALUES (?)', (key,)).rowcount:
                raise ValueError('Duplicate normalized bar timestamp')
            if args.drop_last:
                if prior_time is not None and t <= prior_time:
                    raise ValueError('--drop-last requires strictly chronological rows')
                if prior_provisional:
                    raise ValueError('Provisional mark before final row contradicts --drop-last policy')
                if prior is not None and keep(prior_time, prior):
                    yield prior
                prior, prior_time, prior_provisional = row, t, provisional
            elif args.drop_marked and provisional:
                stats['dropped_marked_rows'] += 1
            elif keep(t, row):
                yield row
        except (ValueError, TypeError, OverflowError) as err:
            raise ValueError(f'CSV row {row_number}: {err}') from err
    if columns is None:
        raise ValueError('Specified CSV header row not found')
    if args.drop_last and prior is not None:
        stats['dropped_last_rows'] = 1


def inspect_headers():
    p = argparse.ArgumentParser(description='Read only explicit CSV text headers')
    p.add_argument('file', type=Path)
    p.add_argument('--delimiter', required=True, choices=tuple(DELIMITERS))
    p.add_argument('--header-row', required=True, type=int)
    args = p.parse_args(sys.argv[2:])
    if not 1 <= args.header_row <= 1000 or args.file.suffix.lower() != '.csv':
        p.error('Choose a CSV and header row from 1 to 1000')
    try:
        initial = args.file.lstat()
        if not stat.S_ISREG(initial.st_mode) or not 0 < initial.st_size <= MAX_INPUT_BYTES:
            raise ValueError('Choose a regular CSV file up to 2 GiB')
        before = identity(initial)
        def opener(name, flags):
            return os.open(name, flags | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
        with open(args.file, 'rb', opener=opener) as f:
            opened = identity(os.fstat(f.fileno()))
            if not same_open_source(before, opened) or identity(args.file.lstat()) != before:
                raise ValueError('CSV file changed before reading')
            selected = None
            for number, values in rows(f, DELIMITERS[args.delimiter]):
                # Bound this metadata read to 8 MiB of physical records even
                # with a user-selected preamble. No chart-price rows returned.
                if f.tell() > 8 * MIB:
                    raise ValueError('Header lookup exceeds 8 MiB budget; map names manually')
                if number == args.header_row:
                    selected = [value.strip() for value in values]
                    break
            if not selected or len(selected) > 256 or len(set(value.casefold() for value in selected)) != len(selected):
                raise ValueError('Header lookup requires unique text labels (up to 256); map names manually')
            for value in selected:
                if (not value or len(value) > 128 or NUMBER.fullmatch(value) or
                        re.match(r'^\d{4}-\d{2}-\d{2}|^\d{1,2}/\d{1,2}/\d{4}',value) or
                        any(unicodedata.category(ch).startswith('C') or unicodedata.category(ch) in ('Zl','Zp') for ch in value)):
                    raise ValueError('Selected row must contain literal text headers, not price/date values')
            if identity(os.fstat(f.fileno())) != opened or identity(args.file.lstat()) != before:
                raise ValueError('CSV file changed while reading')
        print(json.dumps(dict(headers=selected, delimiter=args.delimiter, header_row=args.header_row),allow_nan=False))
    except (ValueError, TypeError, OSError, OverflowError, csv.Error) as err:
        p.error(str(err))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('file', type=Path)
    p.add_argument('--output', required=True, type=Path)
    p.add_argument('--delimiter', choices=tuple(DELIMITERS), required=True)
    p.add_argument('--header-row', type=int, default=1, help='Physical CSV header line, default 1')
    p.add_argument('--symbol', required=True, help='Exact instrument, not inferred from file name')
    p.add_argument('--source-label', default='Explicit mapped CSV', help='Optional explicit export/rollover description')
    for key in ('timestamp', *OHLC, 'volume', 'symbol', 'provisional'):
        p.add_argument('--' + key + '-column', required=key in ('timestamp', *OHLC))
    p.add_argument('--timestamp-format', choices=('iso', *FORMATS), required=True)
    p.add_argument('--timezone', help='IANA zone for naive timestamps; explicit offsets take precedence')
    p.add_argument('--time-label', choices=('start', 'end'), required=True)
    p.add_argument('--seconds', type=int, required=True)
    closed = p.add_mutually_exclusive_group(required=True)
    closed.add_argument('--confirmed-closed', action='store_true')
    closed.add_argument('--drop-last', action='store_true')
    closed.add_argument('--drop-marked', action='store_true', help='Discard rows explicitly marked provisional (1); requires mapped provisional field')
    p.add_argument('--range-start', help='Inclusive normalized UTC/offset-aware bar start')
    p.add_argument('--range-end', help='Exclusive normalized UTC/offset-aware bar end')
    args = p.parse_args()
    args.symbol = args.symbol.strip().upper()
    if not re.fullmatch(r'[A-Z0-9][A-Z0-9._:/!& +\-]{0,95}', args.symbol):
        p.error('Use an explicit valid instrument identifier')
    if (not args.source_label or len(args.source_label) > 80 or args.source_label.strip() != args.source_label or
            any(unicodedata.category(ch).startswith('C') or unicodedata.category(ch) in ('Zl','Zp') for ch in args.source_label)):
        p.error('Source label must be a printable label up to 80 characters')
    if args.drop_marked and not args.provisional_column:
        p.error('--drop-marked requires --provisional-column')
    if not 1 <= args.seconds <= 86_399 or not 1 <= args.header_row <= 1000:
        p.error('Choose an intraday interval and CSV header row from 1 to 1000')
    if args.timestamp_format != 'iso' and not args.timezone:
        p.error('US date/time formats are naive and require explicit --timezone')
    if args.file.suffix.lower() != '.csv':
        p.error('Only .csv is supported')
    try:
        bounds = range_bounds(args)
        initial = args.file.lstat()
        if not stat.S_ISREG(initial.st_mode) or not 0 < initial.st_size <= MAX_INPUT_BYTES:
            raise ValueError('Choose a regular CSV file no larger than 2 GiB')
        before = identity(initial)
        def opener(name, flags):
            return os.open(name, flags | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
        stats = dict(input_rows=0, selected_rows=0, outside_range_rows=0, dropped_last_rows=0, dropped_marked_rows=0)
        with open(args.file, 'rb', opener=opener) as f:
            opened = identity(os.fstat(f.fileno()))
            if not same_open_source(before, opened) or identity(args.file.lstat()) != before:
                raise ValueError('CSV file changed before reading')
            def validate_source():
                if identity(os.fstat(f.fileno())) != opened or identity(args.file.lstat()) != before:
                    raise ValueError('CSV file changed while reading')
            with tempfile.TemporaryDirectory(prefix='pono-mapped-csv-') as tmp, closing(
                    sqlite3.connect(Path(tmp) / 'timestamps.sqlite3')) as seen:
                seen.execute('PRAGMA cache_size=-8192')
                seen.execute('PRAGMA journal_mode=OFF')
                seen.execute('PRAGMA synchronous=OFF')
                seen.execute('CREATE TABLE timestamps (t TEXT PRIMARY KEY) WITHOUT ROWID')
                normalized = mapped_rows(f, args, bounds, stats, seen)
                result = write_new(normalized, args.output, args.symbol, args.source_label, args.seconds,
                                   MAX_INPUT_ROWS, validate_source)
        result['import'] = dict(vendor='mapped-csv', delimiter=args.delimiter, header_row=args.header_row,
                                timestamp_format=args.timestamp_format, input_time_label=args.time_label,
                                output_time_label='start', output_timezone='UTC', naive_timezone=args.timezone,
                                drop_last=args.drop_last, drop_marked=args.drop_marked, provisional_column=args.provisional_column,
                                normalized_csv_written=True,
                                range_start=bounds[0].isoformat() if bounds else None,
                                range_end_exclusive=bounds[1].isoformat() if bounds else None,
                                duplicate_scope='all input data rows', **stats)
        print(json.dumps(result, allow_nan=False))
    except (ValueError, TypeError, OSError, OverflowError, csv.Error, sqlite3.Error) as err:
        p.error(str(err))


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'inspect-headers':
        inspect_headers()
    else:
        main()
