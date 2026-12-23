import importlib.util
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from datetime import date, timedelta, datetime, timezone
from pathlib import Path
from unittest.mock import patch

SKILL = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts'
INDEX = SKILL / 'session_date_index.py'
sys.path.insert(0, str(SKILL))
import session_date_index as sessions

META = ('--symbol', 'DEMO', '--source', 'fixture only', '--period', 'daily')
HEADER = 'date,open,high,low,close,volume,symbol,closed\n'
A = '2024-02-29,100,103,98,101,2,DEMO,true\n'
B = '2024-03-04,101,104,100,102,0,DEMO,true\n'
C = '2024-03-08,103,106,102,104,,DEMO,true\n'


class SessionDateTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source_file = self.root / 'source.csv'
        self.index = self.root / 'sessions.sqlite3'
        self.source(C + A + A.replace('100,103','100.0,1.03e2') + B)

    def source(self, rows, header=HEADER):
        self.source_file.write_text(header + rows, encoding='utf-8-sig')

    def run_cli(self, operation, *args, meta=META, script=INDEX):
        return subprocess.run([sys.executable, str(script), operation, str(self.source_file),
                               '--index', str(self.index), *meta, *args], capture_output=True, text=True)

    def query(self, start='2024-02-28', end='2024-03-10', *args, meta=META):
        return self.run_cli('query', '--start', start, '--end', end, *args, meta=meta)

    def result(self, run):
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertNotIn(str(self.root), run.stdout)
        return json.loads(run.stdout)

    def reject(self, run, reason):
        self.assertEqual(run.returncode, 2, run.stderr)
        self.assertFalse(run.stdout)
        self.assertIn(reason, run.stderr)
        self.assertNotIn(str(self.root), run.stderr)

    def test_leap_day_holiday_gap_duplicates_and_observed_pagination(self):
        ready = self.result(self.run_cli('build'))
        self.assertEqual(ready, dict(schema=sessions.SCHEMA, state='ready', mode='session-date-indexed',
                                    symbol='DEMO', source='fixture only', period='daily', count=3, duplicates=1,
                                    first_date='2024-02-29', last_date='2024-03-08', coverage='observed-only'))
        first = self.result(self.query('2024-02-29','2024-03-08','--limit','2'))
        self.assertEqual([b['session_date'] for b in first['bars']], ['2024-02-29','2024-03-04'])
        self.assertEqual(first['coverage'], dict(status='observed-only', observed_count=2, duplicates=1))
        self.assertEqual(first['bars'][1]['volume'], 0.0)
        self.assertEqual(first['next_start_date'], '2024-03-08')
        self.assertNotIn('timestamp', first['bars'][0])
        self.assertNotIn('expected_count', first['coverage'])
        self.assertNotIn('missing_count', first['coverage'])
        second = self.result(self.query(first['next_start_date'], '2024-03-08'))
        self.assertEqual([b['session_date'] for b in second['bars']], ['2024-03-08'])
        self.assertIsNone(second['bars'][0]['volume'])
        self.assertIsNone(second['next_start_date'])
        empty = self.result(self.query('2024-03-01', '2024-03-03'))
        self.assertEqual(empty['bars'], [])
        self.assertIsNone(empty['first_date'])
        self.assertIsNone(empty['last_date'])
        self.assertIsNone(empty['next_start_date'])

    def test_cursor_navigation_sparse_leap_day_and_page_duplicates(self):
        self.result(self.run_cli('build'))
        bounds = ('2024-02-29', '2024-03-08')
        legacy = self.result(self.query(*bounds, '--limit', '2'))
        self.assertNotIn('older_cursor', legacy)
        self.assertNotIn('newer_cursor', legacy)
        latest = self.result(self.query(*bounds, '--limit', '2', '--direction', 'backward'))
        self.assertEqual([bar['session_date'] for bar in latest['bars']], ['2024-03-04', '2024-03-08'])
        self.assertEqual(latest['older_cursor'], '2024-03-04')
        self.assertIsNone(latest['newer_cursor'])
        self.assertIsNone(latest['next_start_date'])
        self.assertEqual(latest['coverage'], dict(status='observed-only', observed_count=2, duplicates=0))
        older = self.result(self.query(*bounds, '--limit', '2', '--direction', 'backward',
                                       '--cursor', latest['older_cursor']))
        self.assertEqual([bar['session_date'] for bar in older['bars']], ['2024-02-29'])
        self.assertIsNone(older['older_cursor'])
        self.assertEqual(older['newer_cursor'], '2024-02-29')
        self.assertEqual(older['next_start_date'], '2024-03-04')
        self.assertEqual(older['coverage'], dict(status='observed-only', observed_count=1, duplicates=1))
        after = self.result(self.query(*bounds, '--limit', '2', '--direction', 'forward',
                                       '--cursor', older['newer_cursor']))
        self.assertEqual(after, latest)
        forward = self.result(self.query(*bounds, '--limit', '2', '--direction', 'forward'))
        self.assertEqual({k: v for k, v in forward.items() if k not in ('older_cursor','newer_cursor')}, legacy)
        self.assertIsNone(forward['older_cursor'])
        self.assertEqual(forward['newer_cursor'], '2024-03-04')

    def test_cursor_empty_one_full_and_invalid_requests(self):
        self.result(self.run_cli('build'))
        for direction in ('backward', 'forward'):
            with self.subTest(direction=direction):
                empty = self.result(self.query('2024-03-01','2024-03-03','--direction',direction))
                self.assertEqual(empty['bars'], [])
                self.assertIsNone(empty['older_cursor'])
                self.assertIsNone(empty['newer_cursor'])
                single = self.result(self.query('2024-02-29','2024-02-29','--limit','1','--direction',direction))
                self.assertEqual([b['session_date'] for b in single['bars']], ['2024-02-29'])
                self.assertIsNone(single['older_cursor'])
                self.assertIsNone(single['newer_cursor'])
                full = self.result(self.query('2024-02-29','2024-03-08','--limit','3','--direction',direction))
                self.assertEqual(len(full['bars']), 3)
                self.assertIsNone(full['older_cursor'])
                self.assertIsNone(full['newer_cursor'])
                self.assertIsNone(full['next_start_date'])
        empty = self.result(self.query('2024-02-29','2024-03-08','--direction','backward','--cursor','2024-02-29'))
        self.assertEqual(empty['bars'], [])
        self.assertIsNone(empty['older_cursor'])
        self.assertIsNone(empty['newer_cursor'])
        self.reject(self.query('2024-02-29','2024-03-08','--cursor','2024-03-04'), 'explicit direction')
        self.reject(self.query('2024-02-29','2024-03-08','--direction','sideways'), 'invalid choice')
        for cursor in ('2024-03-01', '2024-03-10'):
            self.reject(self.query('2024-02-29','2024-03-08','--direction','backward','--cursor',cursor),
                        'observed label inside')
        self.reject(self.query('2024-03-04','2024-03-08','--direction','forward','--cursor','2024-02-29'), 'observed label inside')
        self.reject(self.query('2024-02-29','2024-03-08','--direction','forward','--cursor','2024-03-04T00:00:00Z'), 'YYYY-MM-DD')

    def test_latest_120_then_older_five_and_back_exact_no_overlap(self):
        first = date(2023,11,1)
        labels = [(first + timedelta(days=2*i)).isoformat() for i in range(125)]
        self.source(''.join(f'{d},1,2,0,1,0,DEMO,true\n' for d in reversed(labels)))
        self.result(self.run_cli('build'))
        bounds = (labels[0], labels[-1])
        newest = self.result(self.query(*bounds,'--limit','120','--direction','backward'))
        self.assertEqual([b['session_date'] for b in newest['bars']],labels[5:])
        early = self.result(self.query(*bounds,'--limit','120','--direction','backward','--cursor',newest['older_cursor']))
        self.assertEqual([b['session_date'] for b in early['bars']],labels[:5])
        self.assertIsNone(early['older_cursor'])
        self.assertEqual(early['newer_cursor'],labels[4])
        self.assertEqual(early['next_start_date'],labels[5])
        later = self.result(self.query(*bounds,'--limit','120','--direction','forward','--cursor',early['newer_cursor']))
        self.assertEqual(later,newest)
        with self.source_file.open('a') as file:
            file.write(A)
        self.reject(self.query(*bounds,'--limit','120','--direction','backward','--cursor',newest['older_cursor']),
                    'no longer matches')

    def test_weekly_monthly_stated_labels_not_normalized(self):
        self.source('2024-01-12,1,2,0,1,,DEMO,true\n2024-02-29,1,2,0,1,,DEMO,true\n')
        for period in ('weekly', 'monthly'):
            with self.subTest(period=period):
                meta = META[:-1]+(period,)
                self.assertEqual(self.result(self.run_cli('build', meta=meta))['period'], period)
                payload = self.result(self.query('2024-01-01','2024-03-01',meta=meta))
                self.assertEqual([b['session_date'] for b in payload['bars']], ['2024-01-12','2024-02-29'])
                self.index.unlink()

    def test_bad_dates_headers_ohlcv_and_conflicts_leave_no_index(self):
        cases = [
            (A.replace('2024-02-29','2023-02-29'), HEADER, 'Invalid session date'),
            (A+B.replace('2024-03-04','2024-03-04T00:00:00Z'), HEADER, 'YYYY-MM-DD'),
            (A.replace('2024-02-29',' 2024-02-29'), HEADER, 'YYYY-MM-DD'),
            (A.replace('2024-02-29','2024-2-29'), HEADER, 'YYYY-MM-DD'),
            (A, HEADER.replace('close',' High '), 'Duplicate normalized'),
            (A, HEADER.replace('close',''), 'Blank or invalid field'),
            (A, HEADER.replace('close','time'), 'Ambiguous aliases'),
            (A.split(',true')[0]+'\n', HEADER, 'wrong field count'),
            (A.replace('100,103','100,99'), HEADER, 'Invalid OHLC'),
            (A.replace('100,103','NaN,103'), HEADER, 'Invalid OHLC'),
            (A.replace(',2,DEMO',',-1,DEMO'), HEADER, 'Invalid volume'),
            (A.replace(',true',',false'), HEADER, 'Unfinished bar'),
            (A+B.replace('DEMO','OTHER'), HEADER, 'Mixed instruments'),
            (A.rstrip() + ',weekly\n', HEADER.rstrip() + ',period\n', 'Mixed periods'),
            (A+A.replace('100,103','100,104'), HEADER, 'Conflicting bars'),
            ('2024-02-29,1000000000000000000,1000000000000000009,0,1000000000000000000,2,DEMO,true\n'
             '2024-02-29,1000000000000000001,1000000000000000009,0,1000000000000000000,2,DEMO,true\n',
             HEADER, 'Conflicting bars'),
            ('', HEADER, 'No bars'),
            (A, HEADER.rstrip() + ',' + ','.join('x'+str(i) for i in range(256))+'\n', 'field count exceeds limit'),
            (A.rstrip()+',' + 'x'*(1024*1024)+'\n',HEADER.rstrip()+',extra\n','record exceeds size limit')
        ]
        for rows, header, reason in cases:
            with self.subTest(reason=reason, rows=rows[:30]):
                self.source(rows, header)
                self.reject(self.run_cli('build'), reason)
                self.assertFalse(self.index.exists())
                self.assertEqual(list(self.root.glob('.pono-session-*')), [])

    def test_metadata_explicit_bounds_and_stale_source(self):
        self.reject(self.run_cli('build', meta=META[:-2]), '--period')
        self.reject(self.run_cli('build', meta=()), '--symbol')
        self.result(self.run_cli('build'))
        before = self.index.read_bytes()
        self.reject(self.run_cli('build'), 'already exists')
        self.assertEqual(self.index.read_bytes(),before)
        self.reject(self.query('2024-03-01','2024-02-28'), 'must not precede')
        self.reject(self.query('2024-02-28T00:00:00Z','2024-03-01'), 'YYYY-MM-DD')
        self.reject(self.query('2024-02-28','2024-03-01','--limit','0'), 'observed bars')
        self.reject(self.query('2024-02-28','2024-03-01','--limit','2001'), 'observed bars')
        self.reject(self.query(meta=META[:-1]+('weekly',)), 'disagrees')
        self.reject(self.query(meta=('--symbol','OTHER',*META[2:])), 'disagrees')
        self.reject(self.query(meta=(*META[:3],'other',*META[4:])), 'disagrees')
        replace = self.root / 'replaced.csv'
        replace.write_bytes(self.source_file.read_bytes())
        os.replace(replace,self.source_file)
        self.reject(self.query(), 'no longer matches')
        self.assertEqual(self.index.read_bytes(),before)

    def test_separate_schema_rejects_intraday_index_and_vice_versa(self):
        self.result(self.run_cli('build'))
        self.reject(self.run_cli('query','--start','2024-02-28T00:00:00Z','--end','2024-03-01T00:00:00Z',
                                 meta=('--symbol','DEMO','--seconds','60'),script=SKILL/'chart_index.py'), 'Unsupported chart index')
        with closing(sqlite3.connect(self.index)) as db:
            db.execute('PRAGMA application_id=0x504F4E43')
        self.reject(self.query(), 'Unsupported session-date index')

    def test_staging_cleaned_on_cancellation_and_changed_source(self):
        def cancelled(*args):
            args[0].write_bytes(b'incomplete index')
            raise KeyboardInterrupt()
        with patch.object(sessions,'create_index',side_effect=cancelled):
            with self.assertRaises(KeyboardInterrupt):
                sessions.build(self.source_file,self.index,'DEMO','fixture only','daily')
        self.assertFalse(self.index.exists())
        self.assertEqual(list(self.root.glob('.pono-session-*')), [])
        actual = sessions.create_index
        def changed(*args):
            res = actual(*args)
            with self.source_file.open('a') as file:
                file.write(B)
            return res
        with patch.object(sessions,'create_index',side_effect=changed):
            with self.assertRaisesRegex(ValueError,'changed before index publish'):
                sessions.build(self.source_file,self.index,'DEMO','fixture only','daily')
        self.assertFalse(self.index.exists())
        self.assertEqual(list(self.root.glob('.pono-session-*')), [])

    def test_bounded_file_and_record_counts_including_duplicates(self):
        def build():
            return sessions.build(self.source_file,self.index,'DEMO','fixture only','daily')
        # The fixture has four physical rows, including an exact duplicate.
        size = self.source_file.stat().st_size
        with patch.object(sessions,'MAX_SOURCE_BYTES',size-1):
            with self.assertRaisesRegex(ValueError,'file size limit'):
                build()
        with patch.object(sessions,'MAX_INPUT_ROWS',3):
            with self.assertRaisesRegex(ValueError,'input records limit'):
                build()
        self.assertFalse(self.index.exists())
        self.assertEqual(list(self.root.glob('.pono-session-*')), [])
        with patch.object(sessions,'MAX_SOURCE_BYTES',size), patch.object(sessions,'MAX_INPUT_ROWS',4):
            self.assertEqual(build()['count'],3)
        with patch.object(sessions,'MAX_SOURCE_BYTES',size-1):
            with self.assertRaisesRegex(ValueError,'file size limit'):
                sessions.query(self.source_file,self.index,'DEMO','fixture only','daily','2024-02-28','2024-03-10',10)

    def test_rejects_nonregular_source_and_index(self):
        directory = self.root / 'directory.csv'
        directory.mkdir()
        with self.assertRaisesRegex(ValueError,'regular normalized'):
            sessions.build(directory,self.index,'DEMO','fixture only','daily')
        self.index.mkdir()
        with self.assertRaisesRegex(ValueError,'regular owner-controlled'):
            sessions.query(self.source_file,self.index,'DEMO','fixture only','daily','2024-02-28','2024-03-10',10)
        self.index.rmdir()
        if hasattr(os,'mkfifo'):
            fifo = self.root / 'pipe.csv'
            os.mkfifo(fifo)
            with self.assertRaisesRegex(ValueError,'regular normalized'):
                sessions.build(fifo,self.index,'DEMO','fixture only','daily')
            # Descriptor check also rejects replacement between stat and open;
            # nonblocking open must not wait for a FIFO writer.
            old = sessions.source_identity(self.source_file)
            self.source_file.unlink()
            fifo.rename(self.source_file)
            with self.assertRaisesRegex(ValueError,'regular normalized'):
                with sessions.open_source(self.source_file,'r',{},old):
                    self.fail('Nonregular descriptor opened for reading')

    def test_reverse_ordered_10000_rows(self):
        first = date(1990,1,1)
        with self.source_file.open('w') as file:
            file.write(HEADER)
            for i in reversed(range(10000)):
                file.write(f'{first+timedelta(days=i)},1,2,0,1,0,DEMO,true\n')
        result = self.result(self.run_cli('build'))
        self.assertEqual(result['count'], 10000)
        page = self.result(self.query(first.isoformat(), (first+timedelta(days=10000)).isoformat(), '--limit','360'))
        self.assertEqual(len(page['bars']),360)
        self.assertEqual(page['first_date'], first.isoformat())
        self.assertEqual(page['next_start_date'], (first+timedelta(days=360)).isoformat())

    @unittest.skipUnless(importlib.util.find_spec('pyarrow'), 'optional PyArrow not installed')
    def test_date_typed_parquet_only(self):
        import pyarrow as pa
        import pyarrow.parquet as pq
        self.source_file = self.source_file.with_suffix('.parquet')
        common = dict(open=[101,100], high=[104,103], low=[100,98], close=[102,101], volume=[None,2],
                      symbol=['DEMO','DEMO'])
        for dtype in (pa.date32(), pa.date64()):
            tbl = pa.table(dict(date=pa.array([date(2024,3,4),date(2024,2,29)],type=dtype), **common))
            pq.write_table(tbl,self.source_file)
            with patch.object(sessions,'MAX_INPUT_ROWS',1):
                with self.assertRaisesRegex(ValueError,'input records limit'):
                    sessions.build(self.source_file,self.index,'DEMO','fixture only','daily')
            self.assertFalse(self.index.exists())
            self.result(self.run_cli('build'))
            result = self.result(self.query())
            self.assertEqual([b['session_date'] for b in result['bars']],['2024-02-29','2024-03-04'])
            self.index.unlink()
        for date_col in (['2024-03-04','2024-02-29'], [datetime(2024,3,4,tzinfo=timezone.utc),
                                                      datetime(2024,2,29,tzinfo=timezone.utc)]):
            pq.write_table(pa.table(dict(date=date_col,**common)),self.source_file)
            self.reject(self.run_cli('build'), 'requires an Arrow date column')
            self.assertFalse(self.index.exists())


if __name__ == '__main__':
    unittest.main()
