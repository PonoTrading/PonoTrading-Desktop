import csv
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts/import_mapped_csv.py'
WIDE = 'bar_index,time,open,high,low,close,volume,median,range,body,upper_wick,lower_wick,volume_per_range,is_provisional,daily_status,daily_atr_percent,daily_direction,prior_daily_median,daily_median_side,trading_day,trading_day_source,bar_start_new_york,bar_end_new_york'.split(',')


def record(idx, start, end, high='105', provisional='0'):
    return [idx, end + '.0000000','100',high,'99','102','12','101','6','2','3','1','2',provisional,'N/A','-','up','100','above','2026-06-01','fixture',start,end]


class MappedCSV(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / 'history.csv'
        self.output = self.root / 'normalized.csv'

    def fixture(self, rows, headers=WIDE, delimiter=','):
        with self.source.open('w', encoding='utf-8-sig', newline='') as f:
            writer = csv.writer(f, delimiter=delimiter, quoting=csv.QUOTE_ALL)
            writer.writerow(headers)
            writer.writerows(rows)

    def run_import(self, *extra, time_column='bar_start_new_york', label='start', timestamp_format='iso', timezone='America/New_York', delimiter='comma', policy='--confirmed-closed'):
        args = [sys.executable,str(SCRIPT),str(self.source),'--output',str(self.output),
                '--delimiter',delimiter,'--symbol','NQ','--source-label','NQ unadjusted continuous fixture',
                '--timestamp-column',time_column,'--open-column','open','--high-column','high','--low-column','low','--close-column','close',
                '--volume-column','volume','--provisional-column','is_provisional','--timestamp-format',timestamp_format,'--time-label',label,
                '--seconds','300',policy]
        if timezone is not None:
            args += ['--timezone',timezone]
        return subprocess.run(args+list(extra),capture_output=True,text=True)

    def success(self, proc):
        self.assertEqual(proc.returncode,0,proc.stderr)
        return json.loads(proc.stdout)

    def reject(self, proc, reason):
        self.assertEqual(proc.returncode,2,proc.stderr)
        self.assertIn(reason,proc.stderr)
        self.assertFalse(proc.stdout)
        self.assertFalse(self.output.exists())

    def test_wide_bom_starts_and_ends_have_same_candle(self):
        self.fixture([record(0,'2026-06-01T09:30:00','2026-06-01T09:35:00'),record(1,'2026-06-01T09:35:00','2026-06-01T09:40:00')])
        digest=hashlib.sha256(self.source.read_bytes()).hexdigest()
        for column,label in [('bar_start_new_york','start'),('bar_end_new_york','end'),('time','end')]:
            report=self.success(self.run_import(time_column=column,label=label))
            self.assertEqual(report['first'],'2026-06-01T13:30:00+00:00')
            self.assertEqual(report['count'],2)
            self.assertEqual(report['high'],105)
            self.assertEqual(report['source'],'NQ unadjusted continuous fixture')
            with self.output.open() as f:
                self.assertEqual(next(csv.DictReader(f))['timestamp'],'2026-06-01T13:30:00+00:00')
            self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(),digest)
            self.output.unlink()

    def test_range_and_provisional_policy(self):
        rows=[record(0,'2026-06-01T09:30:00','2026-06-01T09:35:00'),
              record(1,'2026-06-01T09:35:00','2026-06-01T09:40:00','110'),
              record(2,'2026-06-01T09:40:00','2026-06-01T09:45:00','115','1')]
        self.fixture(rows)
        self.reject(self.run_import(),'Provisional')
        for policy in ('--drop-last','--drop-marked'):
            out=self.success(self.run_import('--range-start','2026-06-01T13:35:00Z','--range-end','2026-06-01T13:45:00Z',policy=policy))
            self.assertEqual(out['count'],1)
            self.assertEqual(out['high'],110)
            self.assertEqual(out['import']['input_rows'],3)
            self.assertEqual(out['import']['outside_range_rows'],1)
            self.assertEqual(out['import']['selected_rows'],1)
            self.assertEqual(out['import']['dropped_last_rows']+out['import']['dropped_marked_rows'],1)
            self.output.unlink()
        self.fixture([rows[2], rows[1]])
        self.reject(self.run_import(policy='--drop-last'),'chronological')

    def test_duplicate_and_invalid_outside_range_rejected(self):
        a=record(0,'2026-06-01T09:30:00','2026-06-01T09:35:00')
        b=record(1,'2026-06-01T09:35:00','2026-06-01T09:40:00')
        args=('--range-start','2026-06-01T13:35:00Z','--range-end','2026-06-01T13:40:00Z')
        self.fixture([a,a,b])
        self.reject(self.run_import(*args),'Duplicate')
        a[3]='98'
        self.fixture([a,b])
        self.reject(self.run_import(*args),'Invalid OHLC')
        self.fixture([b])
        self.reject(self.run_import('--range-start','2026-06-01T13:35:01Z','--range-end','2026-06-01T13:40:00Z'),'aligned')

    def test_explicit_naive_dst_alignment_and_us_formats(self):
        self.fixture([record(0,'2026-11-01T01:30:00','2026-11-01T01:35:00')])
        self.reject(self.run_import(),'DST')
        self.fixture([record(0,'2026-06-01T09:31:00','2026-06-01T09:36:00')])
        self.reject(self.run_import(),'aligned')
        self.fixture([record(0,'6/1/2026 9:30:00 AM','unused')],delimiter=';')
        out=self.success(self.run_import(timestamp_format='us-12h',delimiter='semicolon'))
        self.assertEqual(out['first'],'2026-06-01T13:30:00+00:00')
        self.output.unlink()
        self.fixture([record(0,'2026-06-01T13:30:00Z','unused')],delimiter='\t')
        self.assertEqual(self.success(self.run_import(timezone=None,delimiter='tab'))['first'],'2026-06-01T13:30:00+00:00')

    def test_mapping_and_source_integrity(self):
        a=record(0,'2026-06-01T09:30:00','2026-06-01T09:35:00')
        self.fixture([a],headers=WIDE+['OPEN '])
        self.reject(self.run_import(),'duplicate')
        self.fixture([a])
        self.reject(self.run_import('--symbol-column','daily_status'),'Mixed')
        self.reject(self.run_import('--high-column','open'),'distinct')
        self.source.write_text('head\n' + 'a'*(1024*1024+1))
        self.reject(self.run_import(),'Mapped header')
        self.fixture([a])
        self.output.write_bytes(b'existing')
        out=self.run_import()
        self.assertEqual(out.returncode,2)
        self.assertEqual(self.output.read_bytes(),b'existing')

    def test_bounded_header_metadata_never_returns_price_row(self):
        self.fixture([record(0,'2026-06-01T09:30:00','2026-06-01T09:35:00')])
        args=[sys.executable,str(SCRIPT),'inspect-headers',str(self.source),'--delimiter','comma','--header-row']
        self.assertEqual(self.success(subprocess.run(args+['1'],capture_output=True,text=True)),
                         {'headers':WIDE,'delimiter':'comma','header_row':1})
        self.reject(subprocess.run(args+['2'],capture_output=True,text=True),'text labels')
        self.assertFalse(self.output.exists())

    def test_large_record_and_multiline_rejected(self):
        self.fixture([record(0,'2026-06-01T09:30:00','2026-06-01T09:35:00')])
        with self.source.open('ab') as f: f.write(b'x'*(1024*1024+1))
        self.reject(self.run_import(),'record exceeds')
        self.fixture([record(0,'2026-06-01T09:30:00','2026-06-01T09:35:00')])
        with self.source.open('ab') as f: f.write(b'"x\ny",z\n')
        self.reject(self.run_import(),'one UTF-8 CSV record')


if __name__=='__main__':
    unittest.main()
