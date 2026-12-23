"""Deterministic analytics over the current scoped local ledger snapshot."""
import json
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import re
from collections import deque
from decimal import Decimal, localcontext

from ledger_store import decimal_string, normalize, occurrence, reject_json_keys, string

ZERO = Decimal(0)
CAP = 1000
EQUITY_LIMIT = 100


def composed(value):
    return decimal_string(value.quantize(Decimal('0.00000001')))


def trade_identity(row, body):
    from ledger_store import digest
    from nt8_trades import raw_identity, NAMESPACE

    source = json.loads(row['source'], object_pairs_hook=reject_json_keys)
    provenance = source.get('provider_provenance', {})
    external = source.get('external_id', '')
    if provenance.get('provider') == 'nt8-trades':
        ns = provenance.get('settings', {}).get('namespace')
        segment = provenance.get('stable_id')
        original = provenance.get('source_account', body['account'])
        if (isinstance(ns, str) and NAMESPACE.fullmatch(ns) and isinstance(segment, str) and segment
                and isinstance(original, str) and original
                and raw_identity(digest, original, ns, segment) == external):
            return original, body['currency'], 'nt8:' + ns
        return body['account'], body['currency'], 'unknown'
    if isinstance(external, str) and re.fullmatch(r'nt8:[0-9a-f]{64}', external):
        return body['account'], body['currency'], 'unknown'
    return body['account'], body['currency'], ''


def trade_bucket():
    return dict(count=0, wins=0, losses=0, gross=ZERO, fees=ZERO, net=ZERO, gains=ZERO, loss=ZERO,
                equity=ZERO, high=ZERO, maxdd=ZERO, timeline=deque(maxlen=EQUITY_LIMIT), time=None,
                step=ZERO, points=0)


def close_step(bucket):
    bucket['equity'] += bucket['step']
    bucket['high'] = max(bucket['high'], bucket['equity'])
    dd = bucket['high'] - bucket['equity']
    bucket['maxdd'] = max(dd, bucket['maxdd'])
    bucket['timeline'].append([bucket['time'], decimal_string(bucket['equity']), decimal_string(dd)])
    bucket['points'] += 1
    bucket['step'] = ZERO


def entry_totals():
    return [0, ZERO, ZERO]


def add_entry(bucket, kind, amount):
    bucket[0] += 1
    bucket[1 if kind == 'income' else 2] += amount


def checked_bucket(collection, key, factory, cap=CAP):
    if key not in collection and len(collection) >= cap:
        raise ValueError('Too many analytics groups for a bounded report')
    return collection.setdefault(key, factory()) if key not in collection else collection[key]


def report_range(kind, start, end):
    if kind == 'trade' and (start is not None or end is not None):
        raise ValueError('Date filters apply only to the business ledger')
    for bound in (start, end):
        if bound is not None:
            if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', bound):
                raise ValueError('Ledger dates must use YYYY-MM-DD')
            try:
                date.fromisoformat(bound)
            except ValueError as err:
                raise ValueError('Ledger dates must be valid calendar dates') from err
    if start is not None and end is not None and start > end:
        raise ValueError('Ledger start date must not be after end date')
    return {'date_range': {'start': start, 'end': end}} if start is not None or end is not None else {}


def analyze(db, kind, start=None, end=None):
    coverage = report_range(kind, start, end)
    # Trade groups include the exact user-recorded account label. Blank account
    # is an unassigned group (not a claim that those rows came from one account).
    trade = kind == 'trade'
    trades = {}
    groups, days, categories = {}, {}, {}
    query = ("SELECT kind,occurrence,body,source FROM entries WHERE kind = 'trade'" if trade
             else "SELECT kind,occurrence,body FROM entries WHERE kind IN ('expense','income')")
    args = []
    if start is not None:
        query += ' AND occurrence >= ?'
        args.append(start)
    if end is not None:
        query += ' AND occurrence <= ?'
        args.append(end)
    query += ' ORDER BY occurrence,id'
    with localcontext() as context:
        context.prec = 64
        for row in db.execute(query, args):
            entry_kind = row['kind']
            body = normalize(entry_kind, json.loads(row['body'], object_pairs_hook=reject_json_keys))
            when = occurrence(entry_kind, body)
            if when != row['occurrence']:
                raise ValueError('Local ledger has a mismatched stored date or realized timestamp')
            currency = body['currency']
            if trade:
                bucket = checked_bucket(trades, trade_identity(row, body), trade_bucket, 200)
                if bucket['time'] is not None and bucket['time'] != when:
                    close_step(bucket)
                bucket['time'] = when
                gross, fees = Decimal(body['gross_pnl']), Decimal(body['fees'])
                net = gross - fees
                bucket['count'] += 1
                bucket['wins'] += net > 0
                bucket['losses'] += net < 0
                bucket['gross'] += gross
                bucket['fees'] += fees
                bucket['net'] += net
                bucket['gains'] += max(ZERO, net)
                bucket['loss'] += max(ZERO, -net)
                bucket['step'] += net
            else:
                amount = Decimal(body['amount'])
                add_entry(checked_bucket(groups, currency, entry_totals), entry_kind, amount)
                add_entry(checked_bucket(days, (currency, when), entry_totals), entry_kind, amount)
                add_entry(checked_bucket(categories, (currency, body['category']), entry_totals), entry_kind, amount)
        if not trade:
            def tally(bucket):
                count, income, expenses = bucket
                return dict(count=count, income=decimal_string(income), expenses=decimal_string(expenses),
                            net=decimal_string(income - expenses))

            return dict(version=1, mode='ledger', **coverage,
                        totals=[dict(currency=c, **tally(b)) for c, b in sorted(groups.items())],
                        by_date=[dict(currency=c, label=d, **tally(b)) for (c, d), b in sorted(days.items())],
                        by_category=[dict(currency=c, label=k, **tally(b)) for (c, k), b in sorted(categories.items())])

        results = []
        for (account, currency, identity), b in sorted(trades.items()):
            close_step(b)
            n = b['count']
            # Per-group series are capped, with an explicit full-history point
            # count; exact metrics and maximum drawdown still use all rows.
            results.append(dict(
                account=account, currency=currency, identity=identity, count=n, wins=b['wins'], losses=b['losses'],
                breakeven=n-b['wins']-b['losses'], win_rate=composed(Decimal(b['wins']) / n),
                gross_pnl=decimal_string(b['gross']), fees=decimal_string(b['fees']), net_pnl=decimal_string(b['net']),
                gross_expectancy=composed(b['gross'] / n), net_expectancy=composed(b['net'] / n),
                profit_factor=composed(b['gains'] / b['loss']) if b['loss'] else None,
                max_drawdown=None if identity == 'unknown' else decimal_string(b['maxdd']),
                equity_point_count=0 if identity == 'unknown' else b['points'],
                equity=[] if identity == 'unknown' else list(b['timeline'])))
        return dict(version=1, mode='trade', groups=results)


CALENDAR_PAGE = 25


def calendar_config(month, basis, day=None, account=None, currency=None, offset=0, identity=''):
    if not isinstance(month, str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}', month):
        raise ValueError('Journal calendar requires YYYY-MM')
    start = date.fromisoformat(month + '-01')
    if not 1900 <= start.year <= 9998:
        raise ValueError('Journal calendar year must be between 1900 and 9998')
    end = date(start.year + (start.month == 12), start.month % 12 + 1, 1)
    if basis not in ('UTC', 'ET'):
        raise ValueError('Journal calendar basis must be UTC or ET')
    try:
        zone = timezone.utc if basis == 'UTC' else ZoneInfo('America/New_York')
    except ZoneInfoNotFoundError as err:
        raise ValueError('Eastern Time zone data is unavailable; choose UTC or install Python tzdata') from err
    if not re.fullmatch(r'(?:unknown|nt8:[A-Za-z0-9][A-Za-z0-9_.:-]{0,79})?', identity):
        raise ValueError('Invalid journal source identity')
    if day is None:
        if identity:
            raise ValueError('Source selection applies to day details only')
        if account is not None or currency is not None or offset != 0:
            raise ValueError('Day details require a day, account label and currency')
    else:
        selected = date.fromisoformat(day)
        if selected.isoformat() != day or not start <= selected < end:
            raise ValueError('Choose a day in the requested month')
        if (string(account, 'account label', 120, required=False) != account or
                not isinstance(currency, str) or not re.fullmatch(r'[A-Z]{3}', currency)):
            raise ValueError('Day details require the exact account label and currency')
        if not 0 <= offset <= 2_147_483_647:
            raise ValueError('Invalid day page')
        start, end = selected, selected + timedelta(days=1)
    return start, end, zone


def analyze_calendar(db, month, basis, day, account, currency, offset, identity, window):
    start, end, zone = window
    def utc_boundary(label):
        return datetime.combine(label, time.min, zone).astimezone(timezone.utc).isoformat(timespec='microseconds')

    summary, details = {}, []
    detail_total = 0
    def tally(bucket, gross, fees):
        bucket[0] += 1
        bucket[1] += gross
        bucket[2] += fees

    def totals(bucket):
        n, gross, fees = bucket
        return dict(count=n, gross=decimal_string(gross), fees=decimal_string(fees), net=decimal_string(gross-fees))

    def bucket():
        return [0, ZERO, ZERO]

    selected_total = bucket()
    rows = () if db is None else db.execute(
        "SELECT occurrence,body,source FROM entries WHERE kind='trade' AND occurrence>=? AND occurrence<? ORDER BY occurrence,id",
        (utc_boundary(start), utc_boundary(end)))
    with localcontext() as ctx:
        ctx.prec = 64
        for row in rows:
            raw = normalize('trade', json.loads(row['body'], object_pairs_hook=reject_json_keys))
            when = raw['timestamp']
            if when != row['occurrence']:
                raise ValueError('Local journal has a mismatched realized timestamp')
            label = datetime.fromisoformat(when).astimezone(zone).date().isoformat()
            key = trade_identity(row, raw)
            gross, fees = Decimal(raw['gross_pnl']), Decimal(raw['fees'])
            if day is not None:
                if key != (account, currency, identity):
                    continue
                tally(selected_total, gross, fees)
                if offset <= detail_total < offset + CALENDAR_PAGE:
                    details.append(dict(timestamp=when, symbol=raw['symbol'], side=raw['side'], quantity=raw['quantity'],
                                        gross=raw['gross_pnl'], fees=raw['fees'], net=decimal_string(gross-fees), notes=raw['notes']))
                detail_total += 1
            else:
                month_bucket, days = checked_bucket(summary, key, lambda: (bucket(), {}), 100)
                tally(month_bucket, gross, fees)
                tally(days.setdefault(label, bucket()), gross, fees)
        result = dict(version=1, mode='journal-calendar', month=month, basis=basis)
        if day is not None:
            return dict(result, day=day, account=account, currency=currency, identity=identity, offset=offset,
                        totals=totals(selected_total), trades=details, has_more=offset+len(details)<detail_total)
        return dict(result, groups=[
            dict(account=a, currency=c, identity=identity_key, totals=totals(total),
                 days=[dict(day=d, **totals(b)) for d, b in sorted(days.items())])
            for (a, c, identity_key), (total, days) in sorted(summary.items())])


def read_report(root, account, workspace, kind, start=None, end=None, calendar=None):
    """Open the same scope in SQLite read-only mode; empty reports create nothing."""
    import sqlite3
    from ledger_store import ID, VERSION, digest, transaction

    if not root.is_absolute() or not ID.fullmatch(account) or not ID.fullmatch(workspace):
        raise ValueError('A trusted absolute data root, account ID and workspace ID are required')
    coverage = report_range(kind, start, end)
    if calendar is not None:
        if kind != 'trade':
            raise ValueError('Journal calendar is for closed trades only')
        window = calendar_config(*calendar)
        report = lambda db: analyze_calendar(db, *calendar, window)
    else:
        report = lambda db: analyze(db, kind, start, end)
    scope = digest(['fundedflow-local-v1', account, workspace])
    location = root.resolve() / ('ledger-' + scope + '.sqlite3')
    if location.is_symlink():
        raise ValueError('Refusing a symbolic-link ledger database')
    if not location.exists():
        if calendar is not None:
            return report(None)
        return (dict(version=1, mode='trade', groups=[]) if kind == 'trade'
                else dict(version=1, mode='ledger', **coverage, totals=[], by_date=[], by_category=[]))
    if not location.is_file():
        raise ValueError('Expected a regular local ledger database')
    db = sqlite3.connect(location.as_uri() + '?mode=ro', uri=True, timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    try:
        with transaction(db, write=False):
            if db.execute('PRAGMA user_version').fetchone()[0] != VERSION:
                raise ValueError('Unsupported ledger schema version')
            row = db.execute("SELECT value FROM scope WHERE name='identity'").fetchone()
            if row is None or row[0] != scope:
                raise ValueError('Ledger scope does not match this account and workspace')
            return report(db)
    finally:
        db.close()
