"""Deterministic prior-session and explicitly declared weekly dealing-range research."""
import argparse
import csv
import json
import math
import sqlite3
import tempfile
from contextlib import closing
from datetime import date, timedelta, datetime
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from chart_index import build, slot_key
from session_study import schedule, study_window, MAX_SESSIONS

MAX_PAGE = 100
MAX_BANDS = 8
EVENTS = ('range_spans', 'strict_straddles', 'upper_excursion_close_below',
          'lower_excursion_close_above')


def week(label):
    day = date.fromisoformat(label)
    return day - timedelta(days=day.weekday())


def opening_sessions(path, plan):
    first = {}
    for label, _ in plan:
        first.setdefault(week(label), label)
    result = {}
    with path.open(encoding='utf-8-sig', newline='') as f:
        rows = csv.reader(f, strict=True)
        if next(rows, []) != ['session']:
            raise ValueError('Week openings CSV must have a single session header')
        for row in rows:
            if len(row) != 1:
                raise ValueError('Each opening declaration requires one session label')
            label = row[0].strip()
            w = week(label)
            if first.get(w) != label:
                raise ValueError('Week opening must be the first supplied session of that ISO week')
            if w in result:
                raise ValueError('Duplicate weekly opening declaration')
            result[w] = label
    return result


def parse_bands(values):
    bands = sorted(float(v) for v in values)
    if (len(bands) > MAX_BANDS or len(set(bands)) != len(bands) or
            any(not math.isfinite(v) or not 0 < v <= 10 for v in bands)):
        raise ValueError('Choose up to 8 distinct positive range multiples, at most 10')
    return bands


def levels(record, bands=()):
    o = record['observed']
    h, l = o['high'], o['low']
    result = dict(open=o['open'], high=h, low=l, midpoint=h / 2 + l / 2, close=o['close'])
    span = h - l
    for b in bands:
        key = str(b)
        result['upper_' + key + 'x'] = h + span * b
        result['lower_' + key + 'x'] = l - span * b
    if not all(math.isfinite(x) for x in result.values()):
        raise ValueError('Nonfinite projected price; choose a valid series/range')
    return result


def reference(label, record, current_complete, bands=(), unavailable='no_reference_supplied'):
    status = (unavailable if record is None else
              'incomplete_reference' if record['coverage'] != 'complete' else
              'incomplete_current' if not current_complete else 'eligible')
    return dict(status=status, reference_session=label,
                levels=levels(record, bands) if record and record['coverage'] == 'complete' else None,
                events=None)


def scan(db, bounds, refs):
    active = [r for r in refs.values() if r['status'] == 'eligible']
    if not active:
        return
    targets = sorted({p for r in active for p in r['levels'].values()})
    counts = {p: {e: dict(bars=0, first_bar_start=None) for e in EVENTS} for p in targets}
    for raw, high, low, close in db.execute(
        'SELECT t,h,l,c FROM physical WHERE t>=? AND t<? ORDER BY t',
        (slot_key(bounds.start), slot_key(bounds.end))):
        when = datetime.fromisoformat(raw)
        if bounds.inclusion(when) != 'included':
            continue
        for p in targets:
            flags = (low <= p <= high, low < p < high,
                     high > p and close < p, low < p and close > p)
            for e, yes in zip(EVENTS, flags):
                if yes:
                    item = counts[p][e]
                    item['bars'] += 1
                    if item['first_bar_start'] is None:
                        item['first_bar_start'] = when.isoformat()
    for r in active:
        r['events'] = {k: counts[p] for k, p in r['levels'].items()}


def analyze(index, plan, declared, bands, offset, limit):
    summary = dict(sessions=0, complete=0, incomplete=0, references={})
    shown, prior, openings = [], None, {}
    with closing(sqlite3.connect(index.as_uri() + '?mode=ro', uri=True)) as db:
        db.execute('PRAGMA query_only=ON')
        for i, (label, bounds) in enumerate(plan):
            record = study_window(db, label, bounds, None)
            w = week(label)
            complete = record['coverage'] == 'complete'
            prev_week = w - timedelta(days=7)
            refs = {
                'prior_supplied_session': reference(prior['session'] if prior else None, prior, complete),
                'current_week_opening': reference(declared.get(w), openings.get(w), complete, bands,
                    'opening_not_yet_completed' if declared.get(w) == label else 'no_declared_opening'),
                'prior_week_opening': reference(declared.get(prev_week), openings.get(prev_week), complete, bands,
                    'no_declared_prior_week_opening'),
            }
            scan(db, bounds, refs)
            row = {k: record[k] for k in ('session', 'start', 'end_exclusive', 'exclusions',
                'coverage', 'expected_count', 'observed_count', 'missing_count', 'excluded_count',
                'duplicates', 'observed')}
            row['week_label_monday'] = w.isoformat()
            row['references'] = refs
            summary['sessions'] += 1
            summary[record['coverage']] += 1
            for name, r in refs.items():
                group = summary['references'].setdefault(name, dict(eligible_sessions=0, statuses={}, levels={}))
                status = r['status']
                group['statuses'][status] = group['statuses'].get(status, 0) + 1
                if status == 'eligible':
                    group['eligible_sessions'] += 1
                    for k, events in r['events'].items():
                        level = group['levels'].setdefault(k, {e: dict(sessions=0, bars=0) for e in EVENTS})
                        for e, hit in events.items():
                            level[e]['sessions'] += hit['bars'] > 0
                            level[e]['bars'] += hit['bars']
            if offset <= i < offset + limit:
                shown.append(row)
            # Only publish a weekly opening after its session has ended. Keep
            # incomplete openings explicitly rather than substituting a later day.
            if declared.get(w) == label:
                openings[w] = record
            prior = record
    if offset >= summary['sessions']:
        raise ValueError('Page offset is outside supplied schedule')
    return dict(sessions=shown, summary=summary, offset=offset,
                next_offset=offset + limit if offset + limit < summary['sessions'] else None)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('file', type=Path)
    p.add_argument('--schedule', type=Path, required=True)
    p.add_argument('--week-openings', type=Path, required=True)
    p.add_argument('--schedule-zone', default='America/New_York')
    p.add_argument('--symbol', required=True)
    p.add_argument('--source', default='local file')
    p.add_argument('--seconds', type=int, required=True)
    p.add_argument('--projection', type=float, action='append', default=[])
    p.add_argument('--scratch-dir', type=Path, help=argparse.SUPPRESS)
    p.add_argument('--offset', type=int, default=0)
    p.add_argument('--limit', type=int, default=25)
    a = p.parse_args()
    try:
        if not 0 < a.seconds < 86400 or not 1 <= a.limit <= MAX_PAGE or not 0 <= a.offset < MAX_SESSIONS:
            raise ValueError('Use positive intraday seconds, 1–100 page limit and 0–9999 offset')
        zone = ZoneInfo(a.schedule_zone)
        plan = list(schedule(a.schedule, a.seconds, zone))
        declared = opening_sessions(a.week_openings, plan)
        bands = parse_bands(a.projection)
        if a.scratch_dir and (not a.scratch_dir.is_absolute() or a.scratch_dir.is_symlink() or not a.scratch_dir.is_dir()):
            raise ValueError('Application-selected local scratch folder is unavailable')
        with tempfile.TemporaryDirectory(prefix='pono-structure-', dir=a.scratch_dir) as scratch:
            index = Path(scratch).resolve() / 'study.sqlite3'
            m = build(a.file, index, a.symbol, a.source, a.seconds)
            result = analyze(index, plan, declared, bands, a.offset, a.limit)
            print(json.dumps(dict(schema_version=1, symbol=m['symbol'], source=m['source'],
                seconds=a.seconds, native_source_count=m['count'], schedule_zone=a.schedule_zone,
                projection_multiples=bands, **result), allow_nan=False))
    except ZoneInfoNotFoundError:
        p.error('IANA timezone data unavailable; install tzdata')
    except (ValueError, KeyError, TypeError, OverflowError, csv.Error) as err:
        p.error(str(err))
    except (OSError, sqlite3.Error):
        p.error('Could not read selected files or complete local research')


if __name__ == '__main__':
    main()
