import csv
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from xml.sax.saxutils import escape

SCRIPT = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts/import_workbook_bars.py'
NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
DR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
TYPES = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>'


def serial(dt, system):
    base = datetime(1899, 12, 30) if system == '1900' else datetime(1904, 1, 1)
    delta = dt - base
    return str(Decimal(delta.days) + Decimal(delta.seconds) / 86400)


def row(n, timestamp, prices=(100, 105, 99, 101, 10), kind='n', formula=False):
    def cell(col, value, k):
        return f'<c r="{col}{n}" t="{k}">' + ('<f>1+2</f>' if formula and col == 'B' else '') + f'<v>{escape(str(value))}</v></c>'
    return f'<row r="{n}">' + cell('A', timestamp, kind) + ''.join(cell(col, value, 'n') for col, value in zip('BCDEF', prices)) + '</row>'


class WorkbookBars(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.book = self.folder / 'source.xlsx'
        self.output = self.folder / 'normalized.csv'

    def fixture(self, rows, system='1900', headers=('When','O','H','L','C','Vol'), extra=None, sheet_prefix=''):
        head = '<row r="2">' + ''.join(f'<c r="{col}2" t="s"><v>{idx}</v></c>' for idx,col in enumerate('ABCDEF')) + '</row>'
        workbook = f'<workbook xmlns="{NS}" xmlns:r="{DR}"><workbookPr date1904="{int(system=="1904")}"/><sheets><sheet name="Historical" sheetId="1" r:id="s"/></sheets></workbook>'
        links = f'<Relationships xmlns="{REL}"><Relationship Id="s" Type="{DR}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="ss" Type="{DR}/sharedStrings" Target="sharedStrings.xml"/></Relationships>'
        strings = f'<sst xmlns="{NS}">' + ''.join(f'<si><t>{escape(x)}</t></si>' for x in headers) + '</sst>'
        sheet = sheet_prefix + f'<worksheet xmlns="{NS}"><sheetData>' + head + ''.join(rows) + '</sheetData></worksheet>'
        with zipfile.ZipFile(self.book, 'w', zipfile.ZIP_DEFLATED) as z:
            for path, value in {'[Content_Types].xml':TYPES,'xl/workbook.xml':workbook,'xl/_rels/workbook.xml.rels':links,'xl/sharedStrings.xml':strings,'xl/worksheets/sheet1.xml':sheet, **(extra or {})}.items():
                z.writestr(path,value)

    def run_import(self, *extra, timestamp_format='excel-serial', system='1900', drop=False, output=None, sheet='Historical', timezone='America/New_York', label='end'):
        args = [sys.executable, str(SCRIPT), str(self.book),'--output',str(output or self.output),'--sheet',sheet,'--header-row','2','--symbol','MNQH27','--timestamp-column','When','--open-column','O','--high-column','H','--low-column','L','--close-column','C','--volume-column','Vol','--timestamp-format',timestamp_format,'--time-label',label,'--seconds','60','--drop-last' if drop else '--confirmed-closed']
        if system is not None: args += ['--date-system',system]
        if timezone is not None: args += ['--timezone',timezone]
        return subprocess.run(args+list(extra), capture_output=True, text=True)

    def success(self, proc):
        self.assertEqual(proc.returncode, 0,proc.stderr)
        return json.loads(proc.stdout)

    def reject(self, proc, reason):
        self.assertEqual(proc.returncode, 2,proc.stderr)
        self.assertIn(reason,proc.stderr)
        self.assertFalse(proc.stdout)
        self.assertFalse(self.output.exists())

    def test_both_date_systems_preserve_session(self):
        for system in ('1900','1904'):
            self.fixture([row(3,serial(datetime(2026,1,5,9,31), system)), row(4,serial(datetime(2026,1,5,9,32),system),(101,104,100,102,11))], system)
            digest=hashlib.sha256(self.book.read_bytes()).hexdigest()
            report=self.success(self.run_import(system=system))
            self.assertEqual(report['first'],'2026-01-05T14:30:00+00:00')
            self.assertEqual(report['high'],105)
            self.assertEqual(report['count'],2)
            self.assertEqual(report['import']['date_system'],system)
            with self.output.open() as f:
                self.assertEqual(next(csv.DictReader(f))['timestamp'],'2026-01-05T14:30:00+00:00')
            self.assertEqual(hashlib.sha256(self.book.read_bytes()).hexdigest(),digest)
            self.output.unlink()

    def test_iso_offset_and_drop_last(self):
        self.fixture([row(3,'2026-07-06T09:30:00-04:00',kind='str'),row(4,'2026-07-06T09:31:00-04:00',kind='str')])
        out=self.success(self.run_import(timestamp_format='iso',system=None,timezone=None,label='start',drop=True))
        self.assertEqual(out['first'],'2026-07-06T13:30:00+00:00')
        self.assertEqual(out['count'],1)

    def test_epoch_mismatch_1900_fake_day_dst_and_subsecond(self):
        self.fixture([row(3,'60.5')])
        self.reject(self.run_import(),'fictitious')
        self.reject(self.run_import(system='1904'),'disagrees')
        self.fixture([row(3,serial(datetime(2026,11,1,1,30),'1900'))])
        self.reject(self.run_import(),'DST')
        self.fixture([row(3,'46027.395839')])
        self.reject(self.run_import(),'whole-second')

    def test_bad_prices_formula_duplicate_mapping_and_missing_sheet(self):
        self.fixture([row(3,serial(datetime(2026,1,5,9,31),'1900'),formula=True)])
        self.reject(self.run_import(),'Formula')
        self.fixture([row(3,serial(datetime(2026,1,5,9,31),'1900'),(100,95,99,101,10))])
        self.reject(self.run_import(),'Invalid OHLC')
        self.reject(self.run_import(sheet='Other'),'worksheet name')
        self.fixture([row(3,serial(datetime(2026,1,5,9,31),'1900'))],headers=('When','O','H','L','C',' C '))
        self.reject(self.run_import(),'Duplicate normalized')

    def test_metadata_only_explicit_text_header_and_observed_date_system(self):
        self.fixture([row(3, serial(datetime(2026,1,5,9,31),'1904'))], system='1904')
        args = [sys.executable, str(SCRIPT), 'inspect-metadata', str(self.book)]
        def run(*extra):
            return subprocess.run(args + list(extra), capture_output=True, text=True)
        self.assertEqual(self.success(run()), {'sheets': ['Historical'], 'date_system': '1904'})
        self.assertEqual(self.success(run('--sheet','Historical','--header-row','2')),
                         {'sheets':['Historical'],'date_system':'1904','sheet':'Historical','header_row':2,
                          'headers':['When','O','H','L','C','Vol']})
        self.reject(run('--sheet','Historical','--header-row','3'), 'literal text headers')
        self.reject(run('--sheet','Historical','--header-row','1001'), 'first 1000')
        self.reject(run('--sheet','Other','--header-row','2'), 'worksheet name')
        self.assertFalse(self.output.exists())

    def test_external_macro_dtd_and_existing_output(self):
        valid=[row(3,serial(datetime(2026,1,5,9,31),'1900'))]
        self.fixture(valid,extra={'xl/vbaProject.bin':'x'})
        self.reject(self.run_import(),'Macro')
        self.fixture(valid,extra={'xl/worksheets/_rels/sheet1.xml.rels':f'<Relationships xmlns="{REL}"><Relationship Id="x" Type="{DR}/hyperlink" Target="https://example.com" TargetMode="External"/></Relationships>'})
        self.reject(self.run_import(),'External')
        self.fixture(valid,sheet_prefix='<!DOCTYPE worksheet [<!ENTITY x "x">]>')
        self.reject(self.run_import(),'Forbidden XML')
        self.fixture(valid)
        self.output.write_bytes(b'untouched')
        out=self.run_import()
        self.assertEqual(out.returncode,2)
        self.assertIn('already exists',out.stderr)
        self.assertEqual(self.output.read_bytes(),b'untouched')


if __name__=='__main__':
    unittest.main()
