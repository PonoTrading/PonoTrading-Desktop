"""Deterministic analytics over the current scoped local ledger snapshot."""
import json
from datetime import date
import re
from collections import deque
from decimal import Decimal, localcontext

from ledger_store import decimal_string, normalize, occurrence, reject_json_keys

ZERO = Decimal(0)
CAP = 1000
EQUITY_LIMIT = 100


def composed(value):
    return decimal_string(value.quantize(Decimal('0.00000001')))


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
    query = ("SELECT kind,occurrence,body FROM entries WHERE kind = 'trade'" if trade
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
                bucket = checked_bucket(trades, (body['account'], currency), trade_bucket, 200)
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
        for (account, currency), b in sorted(trades.items()):
            close_step(b)
            n = b['count']
            # Per-group series are capped, with an explicit full-history point
            # count; exact metrics and maximum drawdown still use all rows.
            results.append(dict(
                account=account, currency=currency, count=n, wins=b['wins'], losses=b['losses'],
                breakeven=n-b['wins']-b['losses'], win_rate=composed(Decimal(b['wins']) / n),
                gross_pnl=decimal_string(b['gross']), fees=decimal_string(b['fees']), net_pnl=decimal_string(b['net']),
                gross_expectancy=composed(b['gross'] / n), net_expectancy=composed(b['net'] / n),
                profit_factor=composed(b['gains'] / b['loss']) if b['loss'] else None,
                max_drawdown=decimal_string(b['maxdd']), equity_point_count=b['points'], equity=list(b['timeline'])))
        return dict(version=1, mode='trade', groups=results)


def read_report(root, account, workspace, kind, start=None, end=None):
    """Open the same scope in SQLite read-only mode; empty reports create nothing."""
    import sqlite3
    from ledger_store import ID, VERSION, digest, transaction

    if not root.is_absolute() or not ID.fullmatch(account) or not ID.fullmatch(workspace):
        raise ValueError('A trusted absolute data root, account ID and workspace ID are required')
    coverage = report_range(kind, start, end)
    scope = digest(['fundedflow-local-v1', account, workspace])
    location = root.resolve() / ('ledger-' + scope + '.sqlite3')
    if location.is_symlink():
        raise ValueError('Refusing a symbolic-link ledger database')
    if not location.exists():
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
            return analyze(db, kind, start, end)
    finally:
        db.close()
