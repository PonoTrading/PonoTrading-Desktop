"""NinjaTrader 8 Trade Performance > Trades CSV (not executions/orders)."""
import hashlib
import re
from datetime import datetime, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

REQUIRED = ('instrument', 'account', 'market pos.', 'qty', 'entry price', 'exit price',
            'entry time', 'exit time', 'profit', 'commission')
ITEMIZED = ('clearing fee', 'exchange fee', 'ip fee', 'nfa fee')
FORMATS = {'iso': '%Y-%m-%dT%H:%M:%S', 'us-12h': '%m/%d/%Y %I:%M:%S %p',
           'us-24h': '%m/%d/%Y %H:%M:%S'}
NAMESPACE = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}\Z')


def config(raw):
    if not isinstance(raw, dict) or set(raw) != {'namespace', 'zone', 'time_format', 'currency', 'profit_basis', 'fees'}:
        raise ValueError('NT8 requires explicit account namespace, timezone, format, currency, profit basis and fees')
    if any(not isinstance(value, str) or len(value) > 80 for value in raw.values()):
        raise ValueError('Invalid NT8 report settings')
    if (not NAMESPACE.fullmatch(raw['namespace']) or raw['time_format'] not in FORMATS or
            not re.fullmatch('[A-Z]{3}', raw['currency']) or
            raw['profit_basis'] not in ('gross', 'net') or raw['fees'] not in ('commission-only', 'itemized') or
            not re.fullmatch(r'[A-Za-z0-9_+-]+(?:/[A-Za-z0-9_+-]+)*', raw['zone']) or
            raw['zone'] in ('localtime', 'posixrules') or raw['zone'].startswith(('right/', 'posix/'))):
        raise ValueError('Invalid NT8 report settings')
    try:
        return raw, timezone.utc if raw['zone'] == 'UTC' else ZoneInfo(raw['zone'])
    except ZoneInfoNotFoundError as err:
        raise ValueError('Selected NT8 time zone is unavailable; install Python tzdata if needed') from err


def moment(value, patterns, zone):
    value = value.strip()
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})', value):
        instant = datetime.fromisoformat(value.replace('Z', '+00:00'))
        # The explicit offset is sufficient, including either repeated ET hour.
        return instant.isoformat()
    naive = datetime.strptime(value, patterns)
    matches = set()
    for fold in (0, 1):
        candidate = naive.replace(tzinfo=zone, fold=fold).astimezone(timezone.utc)
        if candidate.astimezone(zone).replace(tzinfo=None) == naive:
            matches.add(candidate)
    if len(matches) != 1:
        raise ValueError('Ambiguous or nonexistent NT8 local time; supply an explicit UTC offset')
    return matches.pop().isoformat()


def headers(keys, options):
    if not set(REQUIRED).issubset(keys):
        raise ValueError('Expected English NinjaTrader Trade Performance Trades headers, not Executions or Orders')
    if options['fees'] == 'itemized' and not set(ITEMIZED).issubset(keys):
        raise ValueError('Selected itemized NT8 fees require all four documented fee columns')
    if options['fees'] == 'commission-only' and any(key in keys for key in ITEMIZED):
        raise ValueError('NT8 fee columns are present; choose the complete itemized mapping')
    return 'pono stable trade id' in keys


def convert(raw, options, zone, money):
    currency = options['currency']
    def amount(key, nonnegative=False):
        value = raw[key].strip()
        # English-US grouping/decimal conventions only. Dollar signs are
        # accepted only when the user explicitly selected USD.
        negative = value.startswith('-') or (value.startswith('(') and value.endswith(')'))
        if value.startswith('-'):
            value = value[1:]
        elif negative:
            value = value[1:-1]
        if value.startswith(currency + ' '):
            value = value[4:]
        elif currency == 'USD' and value.startswith('$'):
            value = value[1:]
        if not re.fullmatch(r'(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?', value):
            raise ValueError(f'{key} requires an English-US decimal or matching currency amount')
        return Decimal(money(('-' if negative else '') + value.replace(',', ''), key, nonnegative=nonnegative))
    fees = amount('commission', True)
    if options['fees'] == 'itemized':
        fees += sum(amount(key, True) for key in ITEMIZED)
    gross = amount('profit') + (fees if options['profit_basis'] == 'net' else Decimal(0))
    date_format = FORMATS[options['time_format']]
    account = raw['account'].strip()
    if not account:
        raise ValueError('NT8 requires the source account identifier')
    quantity = raw['qty'].strip()
    if not re.fullmatch('[0-9]{1,16}', quantity):
        raise ValueError('This NT8 mapping accepts positive integer contracts/shares only')
    return dict(timestamp=moment(raw['exit time'], date_format, zone),
                entry_timestamp=moment(raw['entry time'], date_format, zone),
                symbol=raw['instrument'], side=raw['market pos.'], account=account, quantity=quantity,
                entry_price=raw['entry price'].strip(), exit_price=raw['exit price'].strip(),
                gross_pnl=format(gross, 'f'), fees=format(fees, 'f'), currency=currency)


def raw_identity(digest, account, namespace, stable_id):
    return 'nt8:' + digest([namespace, account, stable_id])


def file_sha(input_):
    h = hashlib.sha256()
    while block := input_.read(1024 * 1024):
        h.update(block)
    return h.hexdigest()
