import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SKILL = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts'
INDEX = SKILL / 'chart_index.py'
WINDOW = SKILL / 'chart_window.py'
START, END = '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z'
A = '2026-01-01T00:00:00Z,100,103,98,101,2,DEMO\n'
B = '2026-01-01T00:01:00Z,101,104,100,102,3,DEMO\n'
C = '2026-01-01T00:04:00Z,103,106,102,104,,DEMO\n'


class IndexTests(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.root = Path(t.name)
        self.csv = self.root / 'source.csv'
        self.index = self.root / 'charts.sqlite3'
        self.source(C + A + A + B)

    def source(self, rows, symbol=True):
        header = 'time,open,high,low,close,volume'
        if not symbol:
            rows = rows.replace(',DEMO\n', '\n')
        self.csv.write_text(header + (',symbol' if symbol else '') + '\n' + rows,
                            encoding='utf-8-sig')

    def call(self, op, *args):
        return subprocess.run([sys.executable, str(INDEX), op, str(self.csv),
                               '--index', str(self.index), *args], text=True, capture_output=True)

    def get(self, *args, start=START, end=END):
        return self.call('query', '--start', start, '--end', end, *args)

    def payload(self, call):
        self.assertEqual(call.returncode, 0, call.stderr)
        self.assertNotIn(str(self.root), call.stdout)
        return json.loads(call.stdout)

    def rejects(self, call, match):
        self.assertEqual(call.returncode, 2, call.stderr)
        self.assertFalse(call.stdout)
        self.assertIn(match, call.stderr)
        self.assertNotIn(str(self.root), call.stderr)

    def test_indexed_page_parity_across_gaps(self):
        ready = self.payload(self.call('build', '--symbol', 'DEMO', '--seconds', '60'))
        self.assertEqual((ready['state'], ready['count'], ready['duplicates']), ('ready', 3, 1))
        self.assertEqual(ready['interval_evidence'], dict(min_positive_seconds=60, gcd_seconds=60,
                                                         uniform_delta=False, count_deltas=2))
        indexed = self.payload(self.get('--aggregate-seconds', '120', '--limit', '2'))
        self.assertEqual(indexed.pop('mode'), 'indexed')
        direct = self.payload(subprocess.run(
            [sys.executable, str(WINDOW), str(self.csv), '--symbol', 'DEMO', '--source', 'local file',
             '--start', START, '--end', END, '--seconds', '60', '--aggregate-seconds', '120',
             '--limit', '2'], text=True, capture_output=True))
        self.assertEqual(indexed, direct)
        nxt = self.payload(self.get('--aggregate-seconds', '120', start=indexed['next_start']))
        self.assertTrue(nxt['bars'][0]['partial'])
        self.assertIsNone(nxt['bars'][0]['volume'])

    def test_indicators_consume_actual_index_and_reset_after_missing_buckets(self):
        self.payload(self.call('build', '--symbol', 'DEMO', '--seconds', '60'))
        indexed = self.payload(self.get())
        engine = SKILL / 'chart_indicators.py'
        result = json.loads(subprocess.run([sys.executable, str(engine), '--sma', '2'],
                           input=json.dumps(indexed), text=True, capture_output=True, check=True).stdout)
        self.assertEqual([x['value'] for x in result['series']['sma']], [None, 101.5, None])
        self.assertEqual(indexed['coverage']['duplicates'], 1)
        self.assertIsNone(indexed['bars'][-1]['volume'])

    def test_inspection_infers_only_canonical_symbol_and_never_native_interval(self):
        data = self.payload(self.call('build'))
        self.assertEqual(data['symbol'], 'DEMO')
        self.assertIsNone(data['base_seconds'])
        self.rejects(self.get(), 'Confirm the actual native')
        self.rejects(self.get('--seconds', '90'), 'disagrees')
        self.rejects(self.get('--seconds', '60', '--symbol', 'OTHER'), 'does not match')
        self.assertEqual(self.payload(self.get('--seconds', '60'))['symbol'], 'DEMO')

    def test_unlabeled_source_requires_user_symbol_and_interval(self):
        self.source(A + B, symbol=False)
        data = self.payload(self.call('build'))
        self.assertIsNone(data['symbol'])
        self.assertTrue(data['interval_evidence']['uniform_delta'])
        self.rejects(self.get('--seconds', '60'), 'Provide the exact series')
        out = self.payload(self.get('--seconds', '60', '--symbol', 'ACTUAL'))
        self.assertEqual(out['symbol'], 'ACTUAL')

    def test_index_stale_on_source_replacement_and_no_overwrite(self):
        self.payload(self.call('build'))
        before = self.index.read_bytes()
        self.rejects(self.call('build'), 'already exists')
        self.assertEqual(before, self.index.read_bytes())
        replace = self.root / 'other.csv'
        replace.write_bytes(self.csv.read_bytes())
        os.replace(replace, self.csv)
        self.rejects(self.get('--seconds', '60'), 'no longer matches')
        self.assertEqual(before, self.index.read_bytes())

    def test_conflict_rejection_leaves_no_ready_index(self):
        self.source(A + A.replace('100,103', '100,106'))
        self.rejects(self.call('build'), 'Conflicting bars')
        self.assertFalse(self.index.exists())
        self.source(A + B.replace('DEMO', 'DIFFERENT'))
        self.rejects(self.call('build'), 'Mixed instruments')
        self.assertFalse(self.index.exists())

    @unittest.skipUnless(importlib.util.find_spec('pyarrow'), 'optional PyArrow not installed')
    def test_indexes_optional_parquet(self):
        import pyarrow as pa
        import pyarrow.parquet as pq
        path = self.csv.with_suffix('.parquet')
        tbl = pa.table(dict(timestamp=['2026-01-01T00:00:00Z','2026-01-01T00:01:00Z'],
                            open=[100,101], high=[103,104], low=[98,100], close=[101,102],
                            volume=[2,3], symbol=['DEMO','DEMO']))
        pq.write_table(tbl, path)
        self.csv = path
        m = self.payload(self.call('build'))
        self.assertEqual(m['count'], 2)
        self.assertEqual(self.payload(self.get('--seconds','60'))['bars'][0]['high'], 103)


if __name__ == '__main__':
    unittest.main()
