"""Local single-instrument bar analysis. One closed bar per timestamp."""
import argparse
import csv
import json
import math
import sys
from datetime import date, datetime, timezone
from pathlib import Path


def records(stream, fmt, symbol):
    if fmt == 'csv':
        yield from csv.DictReader(stream)
    elif fmt == 'jsonl':
        for line in stream:
            if line.strip():
                yield json.loads(line)
    else:
        obj = json.load(stream)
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


def normalize(row, symbol):
    r = {k.strip().lower(): v for k, v in row.items() if k}
    if str(r.get('symbol', symbol)).upper() != symbol:
        raise ValueError('Mixed instruments')
    if str(r.get('closed', True)).lower() not in ('true','1'):
        raise ValueError('Unfinished bar')
    raw = str(next((r[k] for k in ('timestamp','time','date','t') if k in r), ''))
    if len(raw) == 10 and raw[4] == '-':
        key = date.fromisoformat(raw)
    else:
        key = datetime.fromisoformat(raw.replace('Z', '+00:00'))
        if key.tzinfo is None:
            raise ValueError('Intraday time requires UTC offset')
        key = key.astimezone(timezone.utc)
    o,h,l,c = (float(r.get(k, r.get(k[0]))) for k in ('open','high','low','close'))
    vol = r.get('volume', r.get('v'))
    v = None if vol in ('', None) else float(vol)
    if not all(map(math.isfinite,(o,h,l,c))) or not l <= min(o,c) <= max(o,c) <= h:
        raise ValueError('Invalid OHLC')
    if v is not None and (not math.isfinite(v) or v < 0):
        raise ValueError('Invalid volume')
    return key,(o,h,l,c,v)


def analyze(rows, symbol, source, seconds=None, level=None):
    if seconds is not None and seconds <= 0:
        raise ValueError('Invalid interval')
    if level is not None and not math.isfinite(level):
        raise ValueError('Invalid level')
    bars = {}
    duplicates = 0
    for row in rows:
        t, b = normalize(row, symbol)
        if bars and type(t) is not type(next(iter(bars))):
            raise ValueError('Mixed session dates and intraday timestamps')
        if t in bars:
            if bars[t] != b:
                raise ValueError('Conflicting bars at ' + t.isoformat())
            duplicates += 1
        bars[t] = b
    if not bars:
        raise ValueError('No bars')
    keys = sorted(bars)
    if seconds and type(keys[0]) is date:
        raise ValueError('Interval check requires intraday timestamps')
    high = max(x[1] for x in bars.values())
    low = min(x[2] for x in bars.values())
    result = dict(symbol=symbol, source=source, mode='snapshot', first=keys[0].isoformat(),
                  last=keys[-1].isoformat(), count=len(keys), duplicates=duplicates,
                  interval_seconds=seconds, irregular_steps=None if not seconds else
                  sum((b-a).total_seconds()!=seconds for a,b in zip(keys,keys[1:])),
                  open=bars[keys[0]][0], high=high, low=low, close=bars[keys[-1]][3],
                  range_points=round(high-low,10), missing_volume=sum(x[4] is None for x in bars.values()))
    if level is not None:
        result['level'] = level
        result['first_bar_spanning_level'] = next((k.isoformat() for k in keys if bars[k][2]<=level<=bars[k][1]), None)
    return result


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('file', help='CSV, JSON or JSONL file, or - for standard input')
    p.add_argument('--format', choices=['json','jsonl','csv'])
    p.add_argument('--source', required=True)
    p.add_argument('--symbol', required=True)
    p.add_argument('--seconds', type=int)
    p.add_argument('--level', type=float)
    a = p.parse_args()
    fmt = a.format or ('json' if a.file=='-' else Path(a.file).suffix.lower()[1:])
    if fmt not in ('json','jsonl','csv'):
        p.error('Specify --format')
    try:
        stream = sys.stdin if a.file=='-' else open(a.file, encoding='utf-8-sig', newline='')
        with stream:
            symbol = a.symbol.upper()
            print(json.dumps(analyze(records(stream,fmt,symbol),symbol,a.source,a.seconds,a.level),allow_nan=False))
    except (ValueError, KeyError, TypeError, AttributeError, OSError, OverflowError, csv.Error) as err:
        p.error(str(err))
