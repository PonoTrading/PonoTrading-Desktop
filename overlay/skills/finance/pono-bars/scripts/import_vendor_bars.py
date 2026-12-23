"""Map vendor historical exports to PonoBars without changing prices or sessions."""
import argparse
import csv
import json
import os
import re
import sqlite3
import stat
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from bars import analyze, column_names
from chart_window import identity, same_open_source

UTC = timezone.utc
OHLC = ('open', 'high', 'low', 'close')
COLUMNS = ('timestamp', *OHLC, 'volume', 'symbol', 'closed')
ISO = re.compile(r'\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})?\Z')
NT_MINUTE = re.compile(r'[0-9]{8} [0-9]{6}\Z')


def zone(name):
    if not name:
        return None
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError as err:
        raise ValueError('Unknown IANA --timezone or no timezone database; on Windows install tzdata, or export ISO timestamps with offsets') from err


def tv_time(raw, tz):
    if not ISO.fullmatch(raw):
        raise ValueError('Expected an intraday ISO timestamp; date-only and numeric epoch CSV are not supported')
    t = datetime.fromisoformat(raw.replace('Z', '+00:00'))
    if t.utcoffset() is not None:
        return t.astimezone(UTC)
    if tz is None:
        raise ValueError('Naive local timestamp needs an explicit IANA --timezone or an offset-aware re-export')
    possibilities = {t.replace(tzinfo=tz, fold=fold).astimezone(UTC) for fold in (0, 1)}
    valid = {x for x in possibilities if x.astimezone(tz).replace(tzinfo=None) == t}
    if len(valid) != 1:
        raise ValueError('Ambiguous or nonexistent DST timestamp; re-export with explicit UTC offsets')
    return valid.pop()


def tradingview(stream, args):
    reader = csv.reader(stream, strict=True)
    headers = column_names(next(reader, []))
    required = {'time', *OHLC}
    if not required.issubset(headers):
        raise ValueError('Expected TradingView chart CSV headers time, open, high, low, close')
    vol = None
    if args.volume_column:
        vol = args.volume_column.strip().lower()
        if vol not in headers or vol in required:
            raise ValueError('Named --volume-column must be an additional CSV column')
    tz = zone(args.timezone)
    shift = timedelta(seconds=args.seconds) if args.time_label == 'end' else timedelta()
    prior = None
    for vals in reader:
        if not vals:
            continue
        if len(vals) != len(headers):
            raise ValueError(f'CSV row {reader.line_num} has the wrong field count')
        fields = dict(zip(headers, (v.strip() for v in vals)))
        try:
            t = tv_time(fields['time'], tz) - shift
        except (ValueError, OverflowError) as err:
            raise ValueError(f'CSV row {reader.line_num}: {err}') from err
        row = dict(timestamp=t.isoformat(), symbol=args.symbol, closed=True,
                   volume=fields[vol] if vol else '', **{k: fields[k] for k in OHLC})
        if args.drop_last:
            if prior is not None:
                yield prior
            if prior is not None and row['timestamp'] <= prior['timestamp']:
                raise ValueError('--drop-last requires strictly chronological rows; use a verified closed-only export otherwise')
            prior = row
        else:
            yield row


def ninjatrader_minute(stream, args):
    reader = csv.reader(stream, delimiter=';', quoting=csv.QUOTE_NONE, strict=True)
    for vals in reader:
        if not vals:
            continue
        if len(vals) != 6 or not NT_MINUTE.fullmatch(vals[0]):
            raise ValueError(f'TXT row {reader.line_num}: expected native Minute UTC end timestamp followed by semicolon OHLCV; tick, day and orders exports are unsupported')
        try:
            end = datetime.strptime(vals[0], '%Y%m%d %H%M%S').replace(tzinfo=UTC)
            if end.second:
                raise ValueError('Minute end timestamp is not minute-aligned')
            t = end - timedelta(minutes=1)
        except (ValueError, OverflowError) as err:
            raise ValueError(f'TXT row {reader.line_num}: {err}') from err
        if not vals[5].strip():
            raise ValueError(f'TXT row {reader.line_num}: native Minute volume is required')
        yield dict(timestamp=t.isoformat(), symbol=args.symbol, closed=True, volume=vals[5].strip(),
                   **dict(zip(OHLC, (value.strip() for value in vals[1:5]))))


def write_new(rows, target, symbol, source, seconds, max_rows=None, validate_source=None):
    if target.suffix.lower() != '.csv':
        raise ValueError('--output must name a new .csv file')
    if target.exists() or target.is_symlink():
        raise ValueError('Output already exists; choose a new file')
    with tempfile.TemporaryDirectory(prefix='.pono-import-', dir=target.parent) as staging:
        temp = Path(staging) / 'staged.csv'
        with temp.open('x', encoding='utf-8', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=COLUMNS)
            writer.writeheader()

            def tee():
                for n, row in enumerate(rows, 1):
                    if max_rows is not None and n > max_rows:
                        raise ValueError('Normalized output row limit exceeded')
                    writer.writerow(row)
                    yield row

            result = analyze(tee(), symbol, source, seconds)
            json.dumps(result, allow_nan=False)
        if validate_source is not None:
            validate_source()
        # Same filesystem. Publish the validated file exclusively; never
        # replace an existing path or leave an invalid partial destination.
        try:
            os.link(temp, target)
        except FileExistsError as err:
            raise ValueError('Output already exists; choose a new file') from err
        except OSError as err:
            raise ValueError('Could not create the new output atomically; choose a writable local directory that supports hard links') from err
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('file', type=Path)
    p.add_argument('--vendor', choices=('tradingview', 'ninjatrader-minute'), required=True)
    p.add_argument('--symbol', required=True, help='Exact exported contract or continuous series, not inferred from filename')
    p.add_argument('--time-label', choices=('start', 'end'), help='Required for TradingView; NinjaTrader Minute uses UTC end')
    p.add_argument('--timezone', help='IANA timezone for naive TradingView timestamps; offsets take precedence')
    p.add_argument('--volume-column', help='Confirmed volume column in TradingView CSV; omitted volume is unknown')
    closed = p.add_mutually_exclusive_group()
    closed.add_argument('--confirmed-closed', action='store_true', help='TradingView export contains only closed bars')
    closed.add_argument('--drop-last', action='store_true', help='Drop potentially unfinished last TradingView row from chronological export')
    p.add_argument('--price-type', choices=('last', 'bid', 'ask'), help='Required NinjaTrader Historical Data export type')
    p.add_argument('--seconds', type=int, help='Actual fixed bar length, required for TradingView end-label conversion')
    p.add_argument('--start', help='Coverage window first expected bar start, with UTC offset')
    p.add_argument('--end', help='Coverage window exclusive end, with UTC offset')
    p.add_argument('--exclude', action='append', nargs=2, default=[], metavar=('START', 'END'))
    p.add_argument('--level', type=float)
    p.add_argument('--output', type=Path, help='Write all normalized rows to a new .csv instead of selecting a coverage window')
    p.add_argument('--max-output-rows', type=int)
    a = p.parse_args()
    if a.max_output_rows is not None and (not a.output or not 1 <= a.max_output_rows <= 250_000):
        p.error('--max-output-rows requires --output and a limit from 1 to 250000')
    a.symbol = a.symbol.strip().upper()
    if not re.fullmatch(r'[A-Z0-9][A-Z0-9._:/!& +\-]{0,95}', a.symbol):
        p.error('Use an explicit, valid instrument or contract identifier')
    if a.seconds is not None and a.seconds <= 0:
        p.error('--seconds must be positive')
    if a.output and (a.start or a.end or a.exclude or a.level is not None):
        p.error('--output writes the full export; run coverage/level analysis separately')
    if a.vendor == 'tradingview':
        if a.price_type or not a.time_label or not (a.confirmed_closed or a.drop_last):
            p.error('TradingView requires --time-label and either --confirmed-closed or --drop-last; omit --price-type')
        if a.time_label == 'end' and a.seconds is None:
            p.error('TradingView end labels require the actual fixed --seconds interval')
        if a.file.suffix.lower() != '.csv':
            p.error('TradingView requires a chart export .csv')
        mapping, source, label = tradingview, 'TradingView chart CSV', a.time_label
    else:
        if (a.time_label or a.timezone or a.confirmed_closed or a.drop_last or a.volume_column
                or a.seconds not in (None, 60) or not a.price_type or a.file.suffix.lower() != '.txt'):
            p.error('NinjaTrader requires native Historical Data Minute .txt and --price-type; UTC end label and 60 seconds are fixed')
        a.seconds = 60
        mapping, source, label = ninjatrader_minute, f'NinjaTrader Historical Minute ({a.price_type})', 'end'
    try:
        initial = a.file.lstat()
        if not stat.S_ISREG(initial.st_mode):
            raise ValueError('Choose a regular vendor export, not a symbolic link')
        before = identity(initial)
        def opener(name, flags):
            return os.open(name, flags | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
        with open(a.file, encoding='utf-8-sig', newline='', opener=opener) as f:
            opened = identity(os.fstat(f.fileno()))
            if not same_open_source(before, opened) or identity(a.file.lstat()) != before:
                raise ValueError('Vendor file changed before reading')
            def validate_source():
                if identity(os.fstat(f.fileno())) != opened or identity(a.file.lstat()) != before:
                    raise ValueError('Vendor file changed while reading')
            rows = mapping(f, a)
            if a.output:
                result = write_new(rows, a.output, a.symbol, source, a.seconds, a.max_output_rows, validate_source)
            else:
                result = analyze(rows, a.symbol, source, a.seconds, a.level,
                                 start=a.start, end=a.end, excludes=a.exclude)
                validate_source()
        result['import'] = dict(vendor=a.vendor, input_time_label=label, output_time_label='start',
                                output_timezone='UTC', naive_timezone=a.timezone,
                                drop_last=a.drop_last, price_type=a.price_type,
                                volume_column=a.volume_column,
                                normalized_csv_written=a.output is not None)
        print(json.dumps(result, allow_nan=False))
    except (ValueError, TypeError, OSError, OverflowError, csv.Error, sqlite3.Error) as err:
        p.error(str(err))


if __name__ == '__main__':
    main()
