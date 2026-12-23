"""Local-only FundedFlow journal and business ledger for a trusted desktop scope."""
import argparse
import csv
import hashlib
import json
import os
import re
import sqlite3
import sys
import tempfile
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timezone
from decimal import Decimal, localcontext
from pathlib import Path

VERSION = 1
FORMAT = 'pono-ledger-v1'
MAX_CSV = 64 * 1024 * 1024
MAX_ROWS = 250_000
MAX_JSON = 16_384
KINDS = ('trade', 'expense', 'income')
ORIGINS = ('local', 'google-drive', 'plugin')
REQUIRED = {
    'trade': ('timestamp', 'symbol', 'side', 'quantity', 'gross_pnl', 'fees', 'currency'),
    'expense': ('date', 'description', 'category', 'amount', 'currency'),
    'income': ('date', 'description', 'category', 'amount', 'currency'),
}
OPTIONAL = {
    'trade': ('notes', 'account', 'entry_timestamp', 'entry_price', 'exit_price'),
    'expense': ('notes',),
    'income': ('notes',),
}
EXPORT_META = ('format_version', 'kind', 'record_id', 'external_id', 'source_origin', 'source_label')
SHIELDED = {'symbol', 'notes', 'account', 'description', 'category', 'external_id', 'source_label'}
ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}\Z')
NUMBER = re.compile(r'-?[0-9]{1,16}(?:\.[0-9]{1,8})?\Z')
ISO = re.compile(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})\Z')
SCHEMA = (
    'CREATE TABLE scope (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)',
    """CREATE TABLE entries (
        id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('trade','expense','income')),
        occurrence TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision > 0),
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )""",
    'CREATE INDEX entry_pages ON entries(kind, occurrence DESC, id DESC)',
    """CREATE TABLE fingerprints (
        entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        digest TEXT NOT NULL, PRIMARY KEY(entry_id, digest)
    ) WITHOUT ROWID""",
    'CREATE INDEX fingerprint_search ON fingerprints(digest)',
    """CREATE TABLE external_keys (
        digest TEXT PRIMARY KEY NOT NULL,
        entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE
    )""",
)


def stable(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(',', ':'), allow_nan=False)


def digest(value):
    return hashlib.sha256(stable(value).encode()).hexdigest()


def time_now():
    return datetime.now(timezone.utc).isoformat(timespec='microseconds')


def string(value, label, length, *, required=True, multiline=False):
    if not isinstance(value, str):
        raise ValueError(f'{label} must be text')
    if any(ord(c) < 32 and (not multiline or c not in '\n\r\t') or
           ord(c) == 127 or 0xD800 <= ord(c) <= 0xDFFF for c in value):
        raise ValueError(f'{label} contains unsupported characters')
    value = value.strip()
    if len(value) > length or (required and not value):
        raise ValueError(f'{label} must be {1 if required else 0}–{length} characters')
    return value


def money(value, label, *, positive=False, nonnegative=False):
    if not isinstance(value, str) or not NUMBER.fullmatch(value):
        raise ValueError(f'{label} requires a decimal string, up to 16 whole and 8 fractional digits')
    value = Decimal(value)
    if (positive and value <= 0) or (nonnegative and value < 0):
        raise ValueError(f'{label} must be {"positive" if positive else "nonnegative"}')
    return decimal_string(value)


def decimal_string(value):
    formatted = format(value, 'f')
    if '.' in formatted:
        formatted = formatted.rstrip('0').rstrip('.')
    return formatted if value else '0'


def timestamp(value, label):
    if not isinstance(value, str) or not ISO.fullmatch(value):
        raise ValueError(f'{label} requires ISO date and time with UTC offset')
    try:
        return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone(
            timezone.utc).isoformat(timespec='microseconds')
    except (ValueError, OverflowError) as err:
        raise ValueError(f'{label} is not a valid ISO timestamp') from err


def normalize(kind, raw):
    if not isinstance(raw, dict) or set(raw) - set(REQUIRED[kind] + OPTIONAL[kind]):
        raise ValueError('Entry contains unknown fields or is not a JSON object')
    if set(REQUIRED[kind]) - set(raw):
        raise ValueError('Missing required fields: ' + ', '.join(sorted(set(REQUIRED[kind]) - set(raw))))
    notes = string(raw.get('notes', ''), 'notes', 2000, required=False, multiline=True)
    currency = string(raw['currency'], 'currency', 3).upper()
    if not re.fullmatch(r'[A-Z]{3}', currency):
        raise ValueError('currency must be a three-letter currency code')
    if kind == 'trade':
        side = string(raw['side'], 'side', 5).lower()
        if side not in ('long', 'short'):
            raise ValueError('side must be long or short')
        body = dict(timestamp=timestamp(raw['timestamp'], 'timestamp'),
                    symbol=string(raw['symbol'], 'symbol', 120), side=side,
                    quantity=money(raw['quantity'], 'quantity', positive=True),
                    gross_pnl=money(raw['gross_pnl'], 'gross_pnl'),
                    fees=money(raw['fees'], 'fees', nonnegative=True),
                    currency=currency, notes=notes,
                    account=string(raw.get('account', ''), 'account', 120, required=False))
        for k in ('entry_timestamp', 'entry_price', 'exit_price'):
            if raw.get(k, '') != '':
                body[k] = timestamp(raw[k], k) if k == 'entry_timestamp' else money(raw[k], k)
        if body.get('entry_timestamp', body['timestamp']) > body['timestamp']:
            raise ValueError('Entry time must not be later than realized time')
        return body
    if not isinstance(raw['date'], str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', raw['date']):
        raise ValueError('date requires YYYY-MM-DD')
    try:
        day = date.fromisoformat(raw['date']).isoformat()
    except ValueError as err:
        raise ValueError('date must be a valid calendar date') from err
    return dict(date=day, description=string(raw['description'], 'description', 250),
                category=string(raw['category'], 'category', 80),
                amount=money(raw['amount'], 'amount', positive=True), currency=currency, notes=notes)


def source_record(origin, label='', external_id='', original=None):
    current = {'origin': origin, 'label': label, 'external_id': external_id}
    # Archived original provenance is historical and never used to authorize
    # access; the current import origin is retained separately.
    if original and original != {'origin': origin, 'label': label}:
        current['original'] = original
    return current


def scoped_db(root, account, workspace):
    if not root.is_absolute() or not ID.fullmatch(account) or not ID.fullmatch(workspace):
        raise ValueError('A trusted absolute data root, account ID and workspace ID are required')
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    scope = digest(['fundedflow-local-v1', account, workspace])
    path = root.resolve() / ('ledger-' + scope + '.sqlite3')
    if path.is_symlink():
        raise ValueError('Refusing a symbolic-link ledger database')
    # Exclusive creation sets restrictive mode on POSIX. Existing SQLite files
    # are opened normally; the OS profile grants their actual access boundary.
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        pass
    else:
        os.close(fd)
    db = sqlite3.connect(path, timeout=10, isolation_level=None)
    try:
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA busy_timeout=10000')
        with transaction(db, write=True):
            ver = db.execute('PRAGMA user_version').fetchone()[0]
            if ver == 0:
                if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' LIMIT 1").fetchone():
                    raise ValueError('Unrecognized existing ledger schema')
                for statement in SCHEMA:
                    db.execute(statement)
                db.execute('INSERT INTO scope VALUES (?,?)', ('identity', scope))
                db.execute(f'PRAGMA user_version={VERSION}')
            elif ver != VERSION:
                raise ValueError('Unsupported ledger schema version; this application will not rewrite it')
            elif db.execute('SELECT value FROM scope WHERE name=?', ('identity',)).fetchone() is None:
                raise ValueError('Missing ledger scope metadata')
            if db.execute('SELECT value FROM scope WHERE name=?', ('identity',)).fetchone()[0] != scope:
                raise ValueError('Ledger scope does not match this account and workspace')
        return db
    except BaseException:
        db.close()
        raise


@contextmanager
def transaction(db, *, write, rollback=False):
    db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
    try:
        yield
        db.execute('ROLLBACK' if rollback else 'COMMIT')
    except BaseException:
        if db.in_transaction:
            db.execute('ROLLBACK')
        raise


def add_fingerprint(db, id_, kind, body):
    db.execute('INSERT OR IGNORE INTO fingerprints VALUES (?,?)', (id_, digest([kind, body])))


def insert(db, id_, kind, body, source):
    t = time_now()
    db.execute('INSERT INTO entries VALUES (?,?,?,?,?,?,?,?)',
               (id_, kind, occurrence(kind, body), stable(body), stable(source), 1, t, t))
    add_fingerprint(db, id_, kind, body)


def occurrence(kind, body):
    return body['timestamp'] if kind == 'trade' else body['date']


def net(body):
    return Decimal(body['gross_pnl']) - Decimal(body['fees'])


def as_record(row):
    body = json.loads(row['body'])
    if row['kind'] == 'trade':
        body['net_pnl'] = decimal_string(net(body))
    return dict(id=row['id'], revision=row['revision'], created_at=row['created_at'],
                updated_at=row['updated_at'], source=json.loads(row['source']), **body)


def get(db, id_, kind):
    row = db.execute('SELECT * FROM entries WHERE id=? AND kind=?', (id_, kind)).fetchone()
    if not row:
        raise ValueError('Record not found in this workspace and kind')
    return row


def uuid_arg(value):
    try:
        obj = uuid.UUID(value)
    except (ValueError, AttributeError) as err:
        raise ValueError('Record ID must be a canonical UUID') from err
    if str(obj) != value or obj.version != 4:
        raise ValueError('Record ID must be a canonical UUID v4')
    return value


def reject_json_keys(items):
    fields = dict(items)
    if len(fields) != len(items):
        raise ValueError('Duplicate JSON field')
    return fields


def entry_stdin(kind):
    data = sys.stdin.buffer.read(MAX_JSON + 1)
    if len(data) > MAX_JSON:
        raise ValueError('Entry exceeds input limit')
    return normalize(kind, json.loads(data, object_pairs_hook=reject_json_keys))


def list_records(db, kind, limit, offset):
    if not 1 <= limit <= 500 or not 0 <= offset <= 2_147_483_647:
        raise ValueError('Use a limit of 1–500 and a nonnegative offset')
    rows = db.execute('SELECT * FROM entries WHERE kind=? ORDER BY occurrence DESC,id DESC LIMIT ? OFFSET ?',
                      (kind, limit, offset))
    records = [as_record(row) for row in rows]
    totals = {}
    total = 0
    fields = ('gross_pnl', 'fees', 'net_pnl') if kind == 'trade' else ('amount',)
    # Exact end-to-end even at the upper bound of SQLite's row counts.
    with localcontext() as context:
        context.prec = 50
        for row in db.execute('SELECT body FROM entries WHERE kind=?', (kind,)):
            body = json.loads(row['body'])
            target = totals.setdefault(body['currency'], dict(count=0, **dict.fromkeys(fields, Decimal(0))))
            target['count'] += 1
            total += 1
            for field in fields:
                target[field] += net(body) if field == 'net_pnl' else Decimal(body[field])
    for grouped in totals.values():
        for field in fields:
            grouped[field] = decimal_string(grouped[field])
    return dict(schema_version=VERSION, kind=kind, records=records, total=total,
                limit=limit, offset=offset, totals_by_currency=totals)


def shield(value):
    stripped = value.lstrip()
    if value.startswith(('\t', '\r', '\n', "'")) or stripped.startswith(('=', '+', '-', '@', '＝', '＋', '－', '＠')):
        return "'" + value
    return value


def unshield(value):
    if value.startswith("'") and shield(value[1:]) == value:
        return value[1:]
    return value


def file_identity(st):
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns


def same_open_csv(path_identity, fd_identity):
    # Windows path.stat and fstat do not consistently expose the same ctime source.
    # This exception is only for comparing unlike snapshots, not within each kind.
    return path_identity[:4] == fd_identity[:4] if os.name == 'nt' else path_identity == fd_identity


def csv_rows(path, kind):
    if path.suffix.lower() != '.csv' or not path.is_file():
        raise ValueError('Choose a regular .csv file of at most 64 MiB')
    expected = file_identity(path.stat())
    if expected[2] > MAX_CSV:
        raise ValueError('Choose a regular .csv file of at most 64 MiB')
    with path.open(encoding='utf-8-sig', newline='') as input_:
        opened = file_identity(os.fstat(input_.fileno()))
        if not same_open_csv(expected, opened):
            raise ValueError('CSV changed before reading; retry with a stable local file')
        reader = csv.reader(input_, strict=True)
        keys = [k.strip().lower() for k in next(reader, ())]
        if len(set(keys)) != len(keys) or '' in keys:
            raise ValueError('Duplicate or blank CSV header')
        fields = set(REQUIRED[kind] + OPTIONAL[kind])
        native = 'format_version' in keys
        allowed = fields | set(EXPORT_META if native else ('external_id',))
        required = set(REQUIRED[kind]) | ({'format_version', 'kind', 'record_id'} if native else set())
        if not required.issubset(keys) or set(keys) - allowed:
            raise ValueError('Unsupported CSV columns; use the normalized FundedFlow format for this record kind')
        count = 0
        for values in reader:
            if not values:
                continue
            count += 1
            if count > MAX_ROWS:
                raise ValueError('CSV exceeds the 250,000-row limit')
            if len(values) != len(keys):
                raise ValueError(f'CSV row {reader.line_num}: incorrect column count')
            raw = dict(zip(keys, values))
            try:
                if native and (raw['format_version'] != FORMAT or raw['kind'] != kind):
                    raise ValueError('CSV schema version or record kind does not match')
                if native:
                    raw = {k: unshield(v) if k in SHIELDED else v for k, v in raw.items()}
                body = normalize(kind, {k: v for k, v in raw.items() if k in fields})
                external = string(raw.get('external_id', ''), 'external_id', 180, required=False)
                original = None
                if native:
                    local_id = uuid_arg(raw['record_id'])
                    origin = raw.get('source_origin', '')
                    label = string(raw.get('source_label', ''), 'source_label', 160, required=False)
                    if origin and origin not in ('manual', *ORIGINS):
                        raise ValueError('Unsupported archived source origin')
                    original = {'origin': origin, 'label': label} if origin else None
                else:
                    local_id = None
            except ValueError as err:
                raise ValueError(f'CSV row {reader.line_num}: {err}') from err
            yield body, local_id, external, original
        if file_identity(os.fstat(input_.fileno())) != opened or file_identity(path.stat()) != expected:
            raise ValueError('CSV changed while reading; no rows imported')
        if count == 0 and not native:
            raise ValueError('CSV has no records')


def nt8_rows(path, settings):
    import nt8_trades as nt8

    options, zone = nt8.config(settings)
    if path.suffix.lower() != '.csv' or not path.is_file():
        raise ValueError('Choose a regular .csv file of at most 64 MiB')
    expected = file_identity(path.stat())
    if expected[2] > MAX_CSV:
        raise ValueError('Choose a regular .csv file of at most 64 MiB')
    count = 0
    seen = set()
    with path.open('rb') as raw_file:
        hashed = file_identity(os.fstat(raw_file.fileno()))
        if not same_open_csv(expected, hashed) or file_identity(path.stat()) != expected:
            raise ValueError('CSV changed before reading')
        checksum = nt8.file_sha(raw_file)
        if file_identity(os.fstat(raw_file.fileno())) != hashed or file_identity(path.stat()) != expected:
            raise ValueError('CSV changed while hashing; no rows imported')
    with path.open(encoding='utf-8-sig', newline='') as input_:
        opened = file_identity(os.fstat(input_.fileno()))
        # Both handles must identify the same unchanged bytes. Ctime is only
        # excluded for the unlike path-vs-handle comparison on Windows.
        if not same_open_csv(expected, opened) or opened != hashed or file_identity(path.stat()) != expected:
            raise ValueError('CSV changed before reading')
        reader = csv.reader(input_, strict=True)
        keys = [key.strip().casefold() for key in next(reader, ())]
        if len(set(keys)) != len(keys) or '' in keys:
            raise ValueError('Duplicate or blank CSV header')
        has_id = nt8.headers(keys, options)
        for values in reader:
            if not values:
                continue
            count += 1
            if count > MAX_ROWS or len(values) != len(keys):
                raise ValueError('Too many CSV rows or incorrect CSV column count')
            raw = dict(zip(keys, values))
            try:
                body = normalize('trade', nt8.convert(raw, options, zone, money))
                stable_id = string(raw.get('pono stable trade id', ''), 'Pono stable trade ID', 120, required=has_id)
                external = nt8.raw_identity(digest, body['account'], options['namespace'], stable_id) if stable_id else ''
                if external and external in seen:
                    raise ValueError('Duplicate stable trade ID in the same NinjaTrader account')
                if external:
                    seen.add(external)
            except (ValueError, OverflowError) as err:
                raise ValueError(f'CSV row {reader.line_num}: {err}') from err
            metadata = {'provider': 'nt8-trades', 'sha256': checksum, 'line': reader.line_num,
                        'stable_id': stable_id, 'source_account': body['account'], 'reported_trade_number': raw.get('trade number', '')[:120],
                        'raw_entry_time': raw['entry time'][:120], 'raw_exit_time': raw['exit time'][:120],
                        'raw_profit': raw['profit'][:120], 'raw_commission': raw['commission'][:120],
                        'raw_fees': {key: raw[key][:120] for key in nt8.ITEMIZED if key in raw},
                        'settings': options}
            yield body, None, external, None, metadata
        if file_identity(os.fstat(input_.fileno())) != opened or file_identity(path.stat()) != expected:
            raise ValueError('CSV changed while reading; no rows imported')
        if count == 0:
            raise ValueError('CSV has no records')


def import_records(db, kind, path, origin, label='', nt8=None, preview=False):
    if nt8 is not None and kind != 'trade':
        raise ValueError('NT8 import is available only in Journal')
    label = string('NinjaTrader 8 Trades' if nt8 is not None else label or path.name, 'source label', 160)
    inserted = duplicates = unmapped = 0
    sample = []
    rows = (nt8_rows(path, nt8) if nt8 is not None else
            ((*row, None) for row in csv_rows(path, kind)))
    for body, local_id, external, original, provenance in rows:
        if provenance is not None:
            if len(sample) < 5:
                sample.append({**body, 'net_pnl': decimal_string(net(body))})
            if not external:
                if not preview:
                    raise ValueError('Stable trade IDs are required to import NT8; report numbers are not durable')
                unmapped += 1
                continue
        fp = digest([kind, body])
        ns = original or {'origin': origin, 'label': label}
        ext = (digest([kind, 'nt8-trades', external]) if re.fullmatch(r'nt8:[0-9a-f]{64}', external) and
               ns['label'] == 'NinjaTrader 8 Trades' else
               digest([kind, ns['origin'], ns['label'], external]) if external else None)
        match_id = None
        if local_id:
            prior = db.execute('SELECT id,kind FROM entries WHERE id=?', (local_id,)).fetchone()
            if prior:
                if prior['kind'] != kind:
                    raise ValueError('Imported record ID conflicts with a different record kind')
                match_id = prior['id']
        if ext:
            prior = db.execute('SELECT entry_id FROM external_keys WHERE digest=?', (ext,)).fetchone()
            if prior:
                if match_id and match_id != prior[0]:
                    raise ValueError('Imported ID and external ID reference different records')
                match_id = prior[0]
        if match_id:
            known = db.execute('SELECT 1 FROM fingerprints WHERE entry_id=? AND digest=?',
                               (match_id, fp)).fetchone()
            if not known:
                raise ValueError('An imported record ID or external ID has different data; no rows imported')
            duplicates += 1
            if ext:
                db.execute('INSERT OR IGNORE INTO external_keys VALUES (?,?)', (ext, match_id))
            continue
        # Do not squash two legitimate identical trades with distinct explicit
        # identities. Without a trusted stable key, exact same content is the
        # conservative idempotency fallback.
        if not ext and not local_id and db.execute(
                'SELECT 1 FROM fingerprints WHERE digest=? LIMIT 1', (fp,)).fetchone():
            duplicates += 1
            continue
        id_ = local_id or str(uuid.uuid4())
        source = source_record(origin, label, external, original)
        if provenance is not None:
            source['provider_provenance'] = provenance
        insert(db, id_, kind, body, source)
        if ext:
            db.execute('INSERT INTO external_keys VALUES (?,?)', (ext, id_))
        inserted += 1
    result = dict(imported=inserted, duplicates=duplicates,
                  total=db.execute('SELECT COUNT(*) FROM entries WHERE kind=?', (kind,)).fetchone()[0])
    if nt8 is not None:
        result.update(provider='nt8-trades', unmapped=unmapped, sample=sample if preview else [])
    return result


def export_records(db, kind, path):
    if path.suffix.lower() != '.csv' or path.exists() or path.is_symlink():
        raise ValueError('Choose a new .csv export path; existing files are never overwritten')
    columns = (*EXPORT_META, *REQUIRED[kind], *OPTIONAL[kind])
    exported = 0
    with tempfile.TemporaryDirectory(prefix='.pono-ledger-', dir=path.parent) as staging:
        temp = Path(staging) / 'export.csv'
        with temp.open('x', encoding='utf-8-sig', newline='') as output:
            writer = csv.DictWriter(output, fieldnames=columns)
            writer.writeheader()
            for row in db.execute('SELECT * FROM entries WHERE kind=? ORDER BY occurrence,id', (kind,)):
                body, source = json.loads(row['body']), json.loads(row['source'])
                original = source.get('original', source)
                record = dict(format_version=FORMAT, kind=kind, record_id=row['id'],
                              external_id=source['external_id'], source_origin=original['origin'],
                              source_label=original['label'], **body)
                writer.writerow({k: shield(v) if k in SHIELDED else v for k, v in record.items()})
                exported += 1
            output.flush()
            os.fsync(output.fileno())
        try:
            os.link(temp, path)
        except FileExistsError as err:
            raise ValueError('Export output already exists') from err
        except OSError as err:
            raise ValueError('Could not create an exclusive export; choose a writable local folder supporting hard links') from err
    return dict(exported=exported)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-root', type=Path, required=True)
    parser.add_argument('--account-id', required=True)
    parser.add_argument('--workspace-id', required=True)
    actions = parser.add_subparsers(dest='command', required=True)
    for action in ('list', 'analytics', 'calendar', 'create', 'update', 'delete', 'preview-import', 'import-csv', 'export-csv'):
        p = actions.add_parser(action)
        p.add_argument('--kind', choices=KINDS, required=True)
        if action == 'analytics':
            p.add_argument('--start')
            p.add_argument('--end')
        if action == 'calendar':
            p.add_argument('--month', required=True)
            p.add_argument('--basis', choices=('UTC', 'ET'), required=True)
            p.add_argument('--day')
            p.add_argument('--account-label')
            p.add_argument('--identity', default='')
            p.add_argument('--currency')
            p.add_argument('--offset', type=int, default=0)
        if action == 'list':
            p.add_argument('--limit', type=int, default=100)
            p.add_argument('--offset', type=int, default=0)
        if action in ('update', 'delete'):
            p.add_argument('--id', required=True)
            p.add_argument('--revision', type=int, required=True)
        if action.endswith('-csv') or action == 'preview-import':
            p.add_argument('--file', type=Path, required=True)
        if action in ('import-csv', 'preview-import'):
            p.add_argument('--origin', choices=ORIGINS, required=True)
            p.add_argument('--source-label', default='')
            p.add_argument('--nt8-options', default='')
    a = parser.parse_args()
    db = None
    try:
        # Validate entry JSON before touching storage.
        body = entry_stdin(a.kind) if a.command in ('create', 'update') else None
        if a.command == 'calendar':
            from ledger_analytics import read_report
            print(stable(read_report(a.data_root, a.account_id, a.workspace_id, a.kind,
                                     calendar=(a.month, a.basis, a.day, a.account_label, a.currency, a.offset, a.identity))))
            return
        if a.command == 'analytics':
            from ledger_analytics import read_report
            print(stable(read_report(a.data_root, a.account_id, a.workspace_id, a.kind, a.start, a.end)))
            return
        db = scoped_db(a.data_root, a.account_id, a.workspace_id)
        if a.command == 'list':
            with transaction(db, write=False):
                output = list_records(db, a.kind, a.limit, a.offset)
        elif a.command == 'export-csv':
            with transaction(db, write=False):
                output = export_records(db, a.kind, a.file)
        elif a.command in ('import-csv', 'preview-import'):
            preview = a.command == 'preview-import'
            options = json.loads(a.nt8_options) if a.nt8_options else None
            if a.nt8_options and not isinstance(options, dict):
                raise ValueError('NT8 options must be an object')
            with transaction(db, write=True, rollback=preview):
                output = import_records(db, a.kind, a.file, a.origin, a.source_label,
                                        options, preview)
                if preview:
                    output['preview'] = True
        else:
            with transaction(db, write=True):
                if a.command == 'create':
                    id_ = str(uuid.uuid4())
                    insert(db, id_, a.kind, body, source_record('manual'))
                    output = {'record': as_record(get(db, id_, a.kind))}
                else:
                    id_ = uuid_arg(a.id)
                    prior = get(db, id_, a.kind)
                    if a.revision != prior['revision']:
                        raise ValueError('Record changed; reload before editing or deleting')
                    if a.command == 'delete':
                        db.execute('DELETE FROM entries WHERE id=?', (id_,))
                        output = {'id': id_, 'deleted': True}
                    else:
                        db.execute('UPDATE entries SET body=?, occurrence=?, updated_at=?, revision=revision+1 WHERE id=?',
                                   (stable(body), occurrence(a.kind, body), time_now(), id_))
                        add_fingerprint(db, id_, a.kind, body)
                        output = {'record': as_record(get(db, id_, a.kind))}
        print(stable(output))
    except (ValueError, csv.Error) as err:
        parser.error(str(err))
    except sqlite3.Error:
        parser.error('Local SQLite ledger operation failed; workspace storage may be locked or damaged')
    except OSError:
        parser.error('Local file operation failed; check the selected file and workspace permissions')
    finally:
        if db:
            db.close()


if __name__ == '__main__':
    main()
