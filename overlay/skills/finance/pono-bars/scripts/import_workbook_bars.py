"""Read a selected XLSX worksheet into a new, validated PonoBars CSV offline."""
import argparse
import csv
import json
import os
import re
import sqlite3
import stat
import sys
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_EVEN
from pathlib import Path, PurePosixPath

from chart_window import identity, same_open_source
from import_vendor_bars import OHLC, tv_time, write_new, zone

MIB = 1024 * 1024
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
REL = '{http://schemas.openxmlformats.org/package/2006/relationships}'
DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
NUMBER = re.compile(r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?\Z')
CELL = re.compile(r'([A-Z]{1,3})([1-9][0-9]{0,6})\Z')
MAX_ROWS = 250_000


class SafeXML:
    """Limit expanded bytes; reject DTD/entity declarations and UTF-16 XML."""
    def __init__(self, stream, limit):
        self.stream, self.limit, self.tail = stream, limit, b''

    def read(self, size=65536):
        chunk = self.stream.read(min(size if size >= 0 else 65536, self.limit + 1, 65536))
        self.limit -= len(chunk)
        if self.limit < 0:
            raise ValueError('Expanded XML exceeds limit')
        combined = self.tail + chunk
        if b'\0' in combined or b'<!DOCTYPE' in combined.upper() or b'<!ENTITY' in combined.upper():
            raise ValueError('Forbidden XML declaration or encoding')
        self.tail = combined[-16:]
        return chunk


def check_archive(book):
    infos = book.infolist()
    if len(infos) > 2048 or sum(i.file_size for i in infos) > 512 * MIB:
        raise ValueError('Workbook archive exceeds expansion limits')
    names = set()
    for i in infos:
        name = i.filename
        lower = name.lower()
        if (name in names or '\\' in name or name.startswith('/') or
                '..' in PurePosixPath(name).parts or i.flag_bits & 1 or
                i.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
            raise ValueError('Unsupported or duplicate archive member')
        if 'vbaproject' in lower or 'macrosheets' in lower or 'externallinks/' in lower:
            raise ValueError('Macro or external-link workbook is unsupported')
        names.add(name)
    ct = xml_root(book, '[Content_Types].xml')
    if ct.tag != '{http://schemas.openxmlformats.org/package/2006/content-types}Types':
        raise ValueError('Invalid XLSX content types')
    workbook_types = [el.get('ContentType', '') for el in ct if el.get('PartName') == '/xl/workbook.xml']
    if workbook_types != ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml']:
        raise ValueError('Only non-macro XLSX workbook content is supported')
    for el in ct:
        kind = el.get('ContentType', '').lower()
        if any(w in kind for w in ('macroenabled', 'vbaproject', 'macrosheet', 'externallink')):
            raise ValueError('Macro or external-link workbook content is unsupported')
    for name in names:
        if name.endswith('.rels'):
            relationships(book, name)


def xml_root(book, name, limit=2 * MIB):
    if book.getinfo(name).file_size > limit:
        raise ValueError('Workbook metadata exceeds limit')
    with book.open(name) as f:
        return ET.parse(SafeXML(f, limit)).getroot()


def relationships(book, name):
    root = xml_root(book, name)
    if root.tag != REL + 'Relationships':
        raise ValueError('Invalid workbook relationships')
    out = {}
    for item in root:
        if item.tag != REL + 'Relationship':
            continue
        rid, target, kind = (item.get(k, '') for k in ('Id', 'Target', 'Type'))
        if item.get('TargetMode', '').lower() == 'external' or 'externalLink' in kind or 'vbaProject' in kind:
            raise ValueError('External or macro workbook relationship is unsupported')
        if not rid or rid in out or not target or not kind:
            raise ValueError('Invalid workbook relationship')
        out[rid] = (target, kind)
    return out


def workbook_parts(book):
    # Check conventional package path and explicitly resolve workbook relation.
    root = xml_root(book, 'xl/workbook.xml')
    if root.tag != NS + 'workbook':
        raise ValueError('Only standard OOXML XLSX workbooks are supported')
    props = root.findall(NS + 'workbookPr')
    if len(props) > 1:
        raise ValueError('Duplicate workbook date-system metadata')
    date1904 = props[0].get('date1904', '0') if props else '0'
    if date1904 not in ('0', '1', 'true', 'false'):
        raise ValueError('Invalid workbook date system')
    system = '1904' if date1904 in ('1', 'true') else '1900'
    relations = relationships(book, 'xl/_rels/workbook.xml.rels')
    def member(target):
        name = target[1:] if target.startswith('/') else 'xl/' + target
        if not re.fullmatch(r'xl/[A-Za-z0-9_. /-]+\.xml', name) or '..' in PurePosixPath(name).parts:
            raise ValueError('Unsupported workbook member path')
        return name
    sheets = {}
    for entry in root.findall(NS + 'sheets/' + NS + 'sheet'):
        target, kind = relations.get(entry.get('{' + DOC_REL + '}id'), ('', ''))
        if kind != DOC_REL + '/worksheet':
            continue
        name = entry.get('name', '')
        if not safe_label(name, 31) or name.casefold() in {key.casefold() for key in sheets}:
            raise ValueError('Invalid or duplicate worksheet name')
        sheets[name] = member(target)
    shared = [member(t) for t, k in relations.values() if k == DOC_REL + '/sharedStrings']
    if len(shared) > 1:
        raise ValueError('Duplicate shared string relationships')
    return sheets, system, shared[0] if shared else None


def safe_label(value, max_length):
    return bool(value) and len(value) <= max_length and value.strip() == value and not any(
        unicodedata.category(ch).startswith('C') or unicodedata.category(ch) in ('Zl', 'Zp') for ch in value)


def worksheet(book, sheet, expected_system):
    sheets, system, shared = workbook_parts(book)
    if expected_system is not None and system != expected_system:
        raise ValueError('Declared Excel date system disagrees with workbook metadata')
    if sheet not in sheets:
        raise ValueError('Choose an exact, unique worksheet name')
    return sheets[sheet], system, shared


def elements(book, member, target, limit, partial=False):
    """Yield one row/string element at a time, releasing parsed siblings."""
    if not partial and book.getinfo(member).file_size > limit:
        raise ValueError('Workbook XML member exceeds expanded size limit')
    with book.open(member) as f:
        stack = []
        retained = 0
        for event, elem in ET.iterparse(SafeXML(f, limit), events=('start', 'end')):
            if event == 'start':
                if not stack:
                    root = NS + ('worksheet' if target == NS + 'row' else 'sst')
                    if elem.tag != root:
                        raise ValueError('Unexpected worksheet/shared-string XML root')
                stack.append(elem)
                if len(stack) > 64:
                    raise ValueError('XML nesting exceeds limit')
                if elem.tag == target:
                    if target == NS + 'row' and (len(stack) != 3 or stack[-2].tag != NS + 'sheetData'):
                        raise ValueError('Unexpected worksheet row location')
                    if target == NS + 'si' and len(stack) != 2:
                        raise ValueError('Unexpected shared-string location')
                    retained += 1
                    if retained != 1:
                        raise ValueError('Unexpected nested worksheet element')
                continue
            if elem.tag == target:
                yield elem
                retained -= 1
            if not retained:
                if len(stack) > 1:
                    stack[-2].remove(elem)
                elem.clear()
            stack.pop()


def text_value(node):
    return ''.join(t.text or '' for t in node.findall(NS + 't') + node.findall(NS + 'r/' + NS + 't'))


def shared_strings(book, member, max_index=None):
    if member is None:
        return []
    result, size = [], 0
    for node in elements(book, member, NS + 'si', (8 if max_index is not None else 32) * MIB, partial=max_index is not None):
        value = text_value(node)
        size += len(value)
        if len(result) >= 100_000 or len(value) > 4096 or size > 8 * MIB:
            raise ValueError('Shared strings exceed bounds')
        result.append(value)
        if max_index is not None and len(result) > max_index:
            break
    return result


def cell_value(cell, strings):
    if cell.find(NS + 'f') is not None:
        raise ValueError('Formula cells are unsupported; export literal values')
    kind = cell.get('t', 'n')
    vals = cell.findall(NS + 'v')
    if len(vals) > 1:
        raise ValueError('Duplicate cell value')
    value = (vals[0].text or '') if vals else ''
    if kind == 'inlineStr':
        inline = cell.find(NS + 'is')
        value = text_value(inline) if inline is not None else ''
    elif kind == 's':
        if not re.fullmatch(r'[0-9]{1,6}', value) or int(value) >= len(strings):
            raise ValueError('Invalid shared string index')
        value = strings[int(value)]
    elif kind not in ('n', 'str', 'd'):
        raise ValueError('Unsupported cell type in mapped field')
    if len(value) > 4096:
        raise ValueError('Cell value exceeds limit')
    return kind, value.strip()


def serial_time(value, system):
    if len(value) > 64 or not NUMBER.fullmatch(value):
        raise ValueError('Expected a numeric Excel date serial')
    d = Decimal(value)
    if not d.is_finite() or d < 0 or d >= 2_958_466:
        raise ValueError('Excel date serial outside supported range')
    whole = int(d)
    if system == '1900' and whole == 60:
        raise ValueError('Excel fictitious 1900-02-29 is unsupported')
    epoch = datetime(1904, 1, 1) if system == '1904' else datetime(1899, 12, 31)
    day = whole - (system == '1900' and whole > 60)
    seconds = (d - whole) * 86400
    snapped = seconds.to_integral_value(rounding=ROUND_HALF_EVEN)
    # Excel binary serials can be a few microseconds away from a whole
    # second. Never silently discard genuine subsecond timestamps.
    if abs(seconds - snapped) > Decimal('0.0001'):
        raise ValueError('Excel timestamp must be whole-second aligned')
    return (epoch + timedelta(days=day, seconds=int(snapped))).isoformat()


def numeric(value):
    if not value or len(value) > 64 or not NUMBER.fullmatch(value):
        raise ValueError('Expected literal decimal OHLC/volume, not formatted text')
    return value


def mapped_rows(book, path, strings, system, args):
    fields = {'timestamp': args.timestamp_column, **{key: getattr(args, key + '_column') for key in OHLC}}
    if args.volume_column:
        fields['volume'] = args.volume_column
    fields = {k: v.strip().casefold() for k, v in fields.items()}
    if not all(fields.values()) or len(set(fields.values())) != len(fields):
        raise ValueError('Each mapped header must be distinct and nonblank')
    cols = None
    prior = None
    row_number = 0
    data_rows = 0
    timezone = zone(args.timezone)
    for row in elements(book, path, NS + 'row', 128 * MIB):
        ref = row.get('r', '')
        if not re.fullmatch(r'[1-9][0-9]{0,6}', ref) or not row_number < int(ref) <= 1_048_576:
            raise ValueError('Invalid or non-increasing worksheet row number')
        row_number = int(ref)
        if row_number < args.header_row:
            continue
        cells = {}
        for c in row.findall(NS + 'c'):
            address = CELL.fullmatch(c.get('r', ''))
            if not address or int(address[2]) != row_number or address[1] > 'XFD' and len(address[1]) == 3:
                raise ValueError('Invalid worksheet cell address')
            col = address[1]
            if col in cells:
                raise ValueError('Duplicate worksheet cell')
            cells[col] = c
        if row_number == args.header_row:
            headers = {}
            for col, cell in cells.items():
                _, value = cell_value(cell, strings)
                key = value.casefold()
                if key and key in headers:
                    raise ValueError('Duplicate normalized worksheet header')
                if key:
                    headers[key] = col
            if not set(fields.values()).issubset(headers):
                raise ValueError('Mapped header not found in selected worksheet row')
            cols = {k: headers[v] for k, v in fields.items()}
            continue
        if cols is None:
            raise ValueError('Selected header row does not exist')
        values = {k: cell_value(cells[col], strings) if col in cells else ('n', '') for k, col in cols.items()}
        if not any(v[1] for v in values.values()):
            continue
        data_rows += 1
        if data_rows > MAX_ROWS:
            raise ValueError('Workbook input row limit exceeded')
        try:
            kind, timestamp = values['timestamp']
            if args.timestamp_format == 'excel-serial':
                if kind != 'n':
                    raise ValueError('Expected numeric timestamp cell for Excel serial mode')
                timestamp = serial_time(timestamp, system)
            elif kind == 'n':
                raise ValueError('Expected ISO text/date cell, not numeric serial')
            time = tv_time(timestamp, timezone)
            if args.time_label == 'end':
                time -= timedelta(seconds=args.seconds)
            if time.microsecond or int(time.timestamp()) % args.seconds:
                raise ValueError('Timestamp is not aligned to the declared UTC bar interval')
            normalized = dict(timestamp=time.isoformat(), symbol=args.symbol, closed=True,
                              volume=numeric(values['volume'][1]) if values.get('volume', ('', ''))[1] else '',
                              **{k: numeric(values[k][1]) for k in OHLC})
        except (ValueError, OverflowError, InvalidOperation) as err:
            raise ValueError(f'Worksheet row {row_number}: {err}') from err
        if args.drop_last:
            if prior is not None:
                if normalized['timestamp'] <= prior['timestamp']:
                    raise ValueError('--drop-last requires strictly chronological rows')
                yield prior
            prior = normalized
        else:
            yield normalized
    if cols is None:
        raise ValueError('Selected header row does not exist')


def metadata_headers(book, path, shared, row_number):
    """Read only the explicitly selected header row, near the start of XML."""
    if not 1 <= row_number <= 1000:
        raise ValueError('Header lookup is limited to the first 1000 worksheet rows; enter names manually')
    previous = 0
    cells = []
    found = False
    for row in elements(book, path, NS + 'row', 8 * MIB, partial=True):
        ref = row.get('r', '')
        if not re.fullmatch(r'[1-9][0-9]{0,6}', ref) or not previous < int(ref) <= 1_048_576:
            raise ValueError('Invalid worksheet row number')
        previous = int(ref)
        if previous > row_number:
            break
        if previous != row_number:
            continue
        seen = set()
        for cell in row.findall(NS + 'c'):
            address = CELL.fullmatch(cell.get('r', ''))
            if not address or int(address[2]) != row_number or address[1] in seen or (len(address[1]) == 3 and address[1] > 'XFD'):
                raise ValueError('Invalid or duplicate header cell')
            seen.add(address[1])
            if len(seen) > 128:
                raise ValueError('Header lookup is limited to 128 cells; enter names manually')
            # Retain just this bounded row's cells after iterator cleanup.
            cells.append(cell)
        found = True
        break
    if not found:
        raise ValueError('Selected header row does not exist')
    shared_indexes = []
    for cell in cells:
        if cell.find(NS + 'f') is not None:
            raise ValueError('Formula cells in selected header row are unsupported')
        if cell.get('t', 'n') == 's':
            raw = cell.findtext(NS + 'v', '')
            if not re.fullmatch(r'[0-9]{1,5}', raw):
                raise ValueError('Header string lookup exceeds budget')
            shared_indexes.append(int(raw))
    strings = shared_strings(book, shared, max(shared_indexes)) if shared_indexes else []
    names = []
    for cell in cells:
        kind, value = cell_value(cell, strings)
        if not value:
            continue
        # Only text labels; never return numeric or date cells, formula
        # results, obvious numeric text, or ISO date/time strings.
        if (kind not in ('inlineStr', 's', 'str') or NUMBER.fullmatch(value) or
                re.match(r'^\d{4}-\d{2}-\d{2}', value) or not safe_label(value, 128)):
            raise ValueError('Selected row must contain literal text headers only; enter names manually')
        if value.casefold() in {name.casefold() for name in names}:
            raise ValueError('Duplicate normalized worksheet header')
        names.append(value)
    if not names:
        raise ValueError('Selected row contains no text headers')
    return names


def inspect_metadata():
    p = argparse.ArgumentParser(description='Inspect only workbook sheet metadata or an explicit text header row')
    p.add_argument('file', type=Path)
    p.add_argument('--sheet')
    p.add_argument('--header-row', type=int)
    args = p.parse_args(sys.argv[2:])
    if (args.sheet is None) != (args.header_row is None):
        p.error('Provide sheet and header row together')
    if args.file.suffix.lower() != '.xlsx':
        p.error('Only .xlsx is supported')
    try:
        initial = args.file.lstat()
        if not stat.S_ISREG(initial.st_mode) or not 0 < initial.st_size <= 128 * MIB:
            raise ValueError('Choose a regular XLSX file no larger than 128 MiB')
        before = identity(initial)
        def opener(name, flags):
            return os.open(name, flags | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
        with open(args.file, 'rb', opener=opener) as f:
            opened = identity(os.fstat(f.fileno()))
            if not same_open_source(before, opened) or identity(args.file.lstat()) != before:
                raise ValueError('Workbook changed before reading')
            with zipfile.ZipFile(f) as book:
                check_archive(book)
                sheets, system, shared = workbook_parts(book)
                if not sheets or len(sheets) > 128:
                    raise ValueError('Worksheet metadata exceeds sheet count limit; enter names manually')
                result = dict(sheets=list(sheets), date_system=system)
                if args.sheet is not None:
                    if args.sheet not in sheets:
                        raise ValueError('Choose an exact worksheet name')
                    result.update(sheet=args.sheet, header_row=args.header_row,
                                  headers=metadata_headers(book, sheets[args.sheet], shared, args.header_row))
            if identity(os.fstat(f.fileno())) != opened or identity(args.file.lstat()) != before:
                raise ValueError('Workbook changed while reading')
        print(json.dumps(result, allow_nan=False))
    except (ValueError, TypeError, OSError, OverflowError, ET.ParseError,
            zipfile.BadZipFile, KeyError, InvalidOperation, NotImplementedError) as err:
        p.error(str(err))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('file', type=Path)
    p.add_argument('--output', required=True, type=Path)
    p.add_argument('--sheet', required=True)
    p.add_argument('--header-row', required=True, type=int)
    p.add_argument('--symbol', required=True)
    for key in ('timestamp', *OHLC, 'volume'):
        p.add_argument('--' + key + '-column', required=key != 'volume')
    p.add_argument('--timestamp-format', required=True, choices=('excel-serial', 'iso'))
    p.add_argument('--date-system', choices=('1900', '1904'))
    p.add_argument('--timezone', help='Explicit IANA zone for naive local timestamps')
    p.add_argument('--time-label', required=True, choices=('start', 'end'))
    p.add_argument('--seconds', required=True, type=int)
    closed = p.add_mutually_exclusive_group(required=True)
    closed.add_argument('--confirmed-closed', action='store_true')
    closed.add_argument('--drop-last', action='store_true')
    args = p.parse_args()
    args.symbol = args.symbol.strip().upper()
    if not re.fullmatch(r'[A-Z0-9][A-Z0-9._:/!& +\-]{0,95}', args.symbol):
        p.error('Use an explicit valid instrument identifier')
    if not 1 <= args.header_row <= 1_048_576 or not 1 <= args.seconds < 86400:
        p.error('Choose a valid header row and intraday interval')
    if args.timestamp_format == 'excel-serial' and (not args.date_system or not args.timezone):
        p.error('Excel serial mode requires --date-system and --timezone')
    if args.file.suffix.lower() != '.xlsx':
        p.error('Only .xlsx is supported')
    try:
        initial = args.file.lstat()
        if not stat.S_ISREG(initial.st_mode) or initial.st_size > 128 * MIB:
            raise ValueError('Choose a regular XLSX file no larger than 128 MiB')
        before = identity(initial)
        def opener(name, flags):
            return os.open(name, flags | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
        with open(args.file, 'rb', opener=opener) as f:
            opened = identity(os.fstat(f.fileno()))
            if not same_open_source(before, opened) or identity(args.file.lstat()) != before:
                raise ValueError('Workbook changed before reading')
            def validate_source():
                if identity(os.fstat(f.fileno())) != opened or identity(args.file.lstat()) != before:
                    raise ValueError('Workbook changed while reading')
            with zipfile.ZipFile(f) as book:
                check_archive(book)
                sheet, system, shared = worksheet(book, args.sheet, args.date_system)
                strings = shared_strings(book, shared)
                rows = mapped_rows(book, sheet, strings, system, args)
                result = write_new(rows, args.output, args.symbol, 'Explicit XLSX worksheet', args.seconds, MAX_ROWS, validate_source)
        result['import'] = dict(vendor='xlsx', sheet=args.sheet, header_row=args.header_row, date_system=system,
                                timestamp_format=args.timestamp_format, input_time_label=args.time_label,
                                output_time_label='start', output_timezone='UTC', naive_timezone=args.timezone,
                                drop_last=args.drop_last, normalized_csv_written=True)
        print(json.dumps(result, allow_nan=False))
    except (ValueError, TypeError, OSError, OverflowError, csv.Error, sqlite3.Error, ET.ParseError,
            zipfile.BadZipFile, KeyError, InvalidOperation, NotImplementedError) as err:
        p.error(str(err))


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'inspect-metadata':
        inspect_metadata()
    else:
        main()
