"""Offline OHLC session, opening gap, prior levels and realized volatility study."""
import argparse
import csv
import json
import math
import os
import re
import sqlite3
import tempfile
from contextlib import closing
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from bars import Window
from chart_index import build, slot_key

MAX_SESSIONS = 10_000
MAX_PAGE = 500
MAX_SESSION_SLOTS = 200_000
LEVELS = ('previous_high', 'previous_low', 'previous_midpoint', 'previous_close')


def check_zone(raw, zone):
    if zone:
        t = datetime.fromisoformat(raw.replace('Z', '+00:00'))
        if t.utcoffset() is None or t.astimezone(zone).utcoffset() != t.utcoffset():
            raise ValueError('Boundary offset does not match the declared IANA timezone and date')


def schedule(path, seconds, zone):
    with path.open(encoding='utf-8-sig', newline='') as file:
        reader = csv.reader(file, strict=True)
        header = [k.strip().lower() for k in next(reader, ())]
        if set(header) not in ({'session','start','end'}, {'session','start','end','exclusions'}) or len(set(header)) != len(header):
            raise ValueError('Schedule must have distinct session,start,end and optional exclusions columns')
        last_label, last_end = None, None
        count = 0
        for row in reader:
            if not row:
                continue
            count += 1
            if count > MAX_SESSIONS:
                raise ValueError('Schedule exceeds 10,000 sessions')
            if len(row) != len(header):
                raise ValueError(f'Schedule row {reader.line_num}: wrong column count')
            try:
                d = dict(zip(header, (v.strip() for v in row)))
                label = d['session']
                if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', label):
                    raise ValueError('Session label requires YYYY-MM-DD, not inferred from midnight')
                date.fromisoformat(label)
                if last_label and label <= last_label:
                    raise ValueError('Session labels must be unique and ascending')
                breaks = [item.split('/') for item in d.get('exclusions','').split(';') if item.strip()]
                if any(len(b) != 2 for b in breaks):
                    raise ValueError('Use semicolon-separated START/END exclusions')
                for stamp in [d['start'], d['end'], *(s for pair in breaks for s in pair)]:
                    check_zone(stamp, zone)
                w = Window(d['start'], d['end'], seconds, breaks)
                if w.expected > MAX_SESSION_SLOTS:
                    raise ValueError('Session requests too many native slots')
                if last_end and w.start < last_end:
                    raise ValueError('Session windows must be ordered and must not overlap')
                last_label, last_end = label, w.end
            except (ValueError, OverflowError) as err:
                raise ValueError(f'Schedule row {reader.line_num}: {err}') from err
            yield label, w
        if not count:
            raise ValueError('Schedule has no sessions')


def study_window(db, label, window, prior):
    first = last = o = h = l = c = previous = None
    count = excluded = duplicates = returns = 0
    square_sum = 0.0
    nonpositive = False
    start, end = window.start, window.end
    levels = None
    if prior and prior['coverage'] == 'complete':
        prev = prior['observed']
        levels = dict(previous_high=prev['high'], previous_low=prev['low'],
                      previous_midpoint=prev['high']/2 + prev['low']/2, previous_close=prev['close'])
    hits = dict.fromkeys(LEVELS)
    for raw, opening, high, low, close, repeats in db.execute(
            'SELECT t,o,h,l,c,duplicates FROM physical WHERE t>=? AND t<? ORDER BY t',
            (slot_key(start), slot_key(end))):
        t = datetime.fromisoformat(raw)
        if window.inclusion(t) == 'excluded':
            excluded += 1
            continue
        if count == 0:
            first, o, h, l = t.isoformat(), opening, high, low
        h, l = max(h, high), min(l, low)
        if previous and t - previous == window.step and c > 0 and close > 0:
            log_change = math.log(close) - math.log(c)
            square_sum += log_change * log_change
            returns += 1
        nonpositive |= close <= 0
        c, previous, last = close, t, t.isoformat()
        duplicates += repeats
        count += 1
        if levels:
            for k, target in levels.items():
                if hits[k] is None and low <= target <= high:
                    hits[k] = last
    complete = count == window.expected
    coverage = 'complete' if complete else 'incomplete'
    observed = dict(first=first, last=last, open=o, high=h, low=l, close=c,
                    range_points=round(h - l, 10) if count else None)
    comparison = dict(status='verified_grid' if complete and levels else
                      'incomplete_current' if not complete else
                      'no_prior_supplied' if prior is None else 'incomplete_prior',
                      prior_session=prior['session'] if prior else None, levels=levels,
                      first_bar_spanning_levels=hits if complete and levels else None,
                      gap_points=None, gap_direction=None, first_gap_close_level_span=None,
                      true_range_points=None)
    if complete and levels:
        prev_close = levels['previous_close']
        gap = round(o - prev_close, 10)
        comparison.update(gap_points=gap, gap_direction='up' if gap > 0 else 'down' if gap < 0 else 'flat',
                          first_gap_close_level_span=hits['previous_close'] if gap else None,
                          true_range_points=round(max(h - l, abs(h - prev_close), abs(l - prev_close)), 10))
    vol_reason = ('incomplete_coverage' if not complete else 'nonpositive_close' if nonpositive
                  else 'no_contiguous_pairs' if not returns else 'computed')
    return dict(session=label, start=start.isoformat(), end_exclusive=end.isoformat(),
                exclusions=[[a.isoformat(),b.isoformat()] for a,b in window.excludes],
                coverage=coverage, expected_count=window.expected, observed_count=count,
                missing_count=window.expected-count, excluded_count=excluded, duplicates=duplicates,
                observed=observed, comparison=comparison,
                realized_volatility=dict(status=vol_reason, contiguous_positive_returns=returns,
                    realized_unannualized=math.sqrt(square_sum) if vol_reason == 'computed' else None))


def analyze(index, calendar, limit, offset, export=None):
    shown, previous = [], None
    summary = dict(sessions=0, complete=0, incomplete=0, compared=0, gap_up=0, gap_down=0,
                   gap_flat=0, gap_level_spanned=0, previous_midpoint_spanned=0)
    with closing(sqlite3.connect(index.as_uri() + '?mode=ro', uri=True)) as db:
        db.execute('PRAGMA query_only=ON')
        for i, (label, bounds) in enumerate(calendar):
            r = study_window(db, label, bounds, previous)
            previous = r
            summary['sessions'] += 1
            summary[r['coverage']] += 1
            c = r['comparison']
            if c['status'] == 'verified_grid':
                summary['compared'] += 1
                summary['gap_' + c['gap_direction']] += 1
                summary['gap_level_spanned'] += c['first_gap_close_level_span'] is not None
                summary['previous_midpoint_spanned'] += c['first_bar_spanning_levels']['previous_midpoint'] is not None
            if offset <= i < offset + limit:
                shown.append(r)
            if export is not None:
                export.write(json.dumps(r, allow_nan=False, separators=(',', ':')) + '\n')
    if offset >= summary['sessions']:
        raise ValueError('Page offset is outside the supplied schedule')
    return dict(sessions=shown, summary=summary, offset=offset,
                next_offset=offset+limit if offset+limit < summary['sessions'] else None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file', type=Path, help='Normalized CSV or Parquet')
    parser.add_argument('--schedule', type=Path, required=True, help='Explicit session windows CSV')
    parser.add_argument('--schedule-zone', help='Optional IANA timezone to validate offset-labelled windows, such as America/New_York')
    parser.add_argument('--symbol', required=True)
    parser.add_argument('--source', default='local file')
    parser.add_argument('--seconds', required=True, type=int, help='Confirmed native seconds')
    parser.add_argument('--scratch-dir', type=Path, help=argparse.SUPPRESS)
    parser.add_argument('--offset', type=int, default=0)
    parser.add_argument('--limit', type=int, default=100)
    parser.add_argument('--output', type=Path, help='Optional new JSONL file containing all session results')
    a = parser.parse_args()
    try:
        if not 1 <= a.limit <= MAX_PAGE or not 0 <= a.offset < MAX_SESSIONS:
            raise ValueError('Use a page limit of 1–500 and offset of 0–9999')
        zone = ZoneInfo(a.schedule_zone) if a.schedule_zone else None
        # Validate before building potentially large price indexes, and reuse
        # exactly this capped calendar even if the local plan is edited later.
        plan = list(schedule(a.schedule, a.seconds, zone)) if a.seconds > 0 else None
        if plan is None:
            raise ValueError('Native interval must be positive')
        if a.output and (a.output.suffix.lower() != '.jsonl' or a.output.exists() or a.output.is_symlink()):
            raise ValueError('Choose a new .jsonl output path')
        if a.scratch_dir and (not a.scratch_dir.is_absolute() or a.scratch_dir.is_symlink() or not a.scratch_dir.is_dir()):
            raise ValueError('Application-selected local scratch folder is unavailable')
        with tempfile.TemporaryDirectory(prefix='pono-session-study-', dir=a.scratch_dir) as scratch:
            index = Path(scratch).resolve() / 'study.sqlite3'
            manifest = build(a.file, index, a.symbol, a.source, a.seconds)
            metadata = dict(symbol=manifest['symbol'], source=manifest['source'], seconds=a.seconds,
                            native_source_count=manifest['count'], plan_zone=a.schedule_zone,
                            schema_version=1)
            if a.output:
                with tempfile.TemporaryDirectory(prefix='.pono-study-', dir=a.output.parent) as pub:
                    staged = Path(pub) / 'study.jsonl'
                    with staged.open('x', encoding='utf-8') as out:
                        result = analyze(index, plan, a.limit, a.offset, out)
                    payload = json.dumps(dict(**metadata, **result), allow_nan=False)
                    try:
                        os.link(staged, a.output)
                    except FileExistsError as err:
                        raise ValueError('Output already exists; choose a new path') from err
            else:
                result = analyze(index, plan, a.limit, a.offset)
                payload = json.dumps(dict(**metadata, **result), allow_nan=False)
        print(payload)
    except ZoneInfoNotFoundError:
        parser.error('IANA timezone data unavailable; use explicit offsets alone or install tzdata')
    except (ValueError, KeyError, TypeError, OverflowError, csv.Error) as err:
        parser.error(str(err))
    except (OSError, sqlite3.Error):
        parser.error('Could not read the selected files or complete the local study export')


if __name__ == '__main__':
    main()
