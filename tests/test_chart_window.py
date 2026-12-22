"""Exercise the actual local chart CLI against synthetic normalized exports."""
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from datetime import datetime
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts/chart_window.py'
HEADER = 'time,open,high,low,close,volume,symbol\n'
START = '2026-12-22T09:30:00-05:00'
END = '2026-12-22T09:36:00-05:00'
R0 = '2026-12-22T14:30:00Z,100,102,98,101,7,DEMO\n'
R1 = '2026-12-22T14:31:00Z,101,105,100,103,8,DEMO\n'
R2 = '2026-12-22T14:32:00Z,103,106,102,104,9,DEMO\n'
R4 = '2026-12-22T14:34:00Z,104,107,99,103,,DEMO\n'


class ChartWindowTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'chart.csv'

    def cli(self, *args, start=START, end=END, path=None):
        return subprocess.run([sys.executable, str(SCRIPT), str(path or self.path), '--symbol',
                               'demo', '--source', 'synthetic', '--start', start,
                               '--end', end, '--seconds', '60', *args],
                              capture_output=True, text=True)

    def result(self, call):
        self.assertEqual(call.returncode, 0, call.stderr)
        self.assertNotIn(str(self.path), call.stdout)
        return json.loads(call.stdout)

    def fails(self, call, message):
        self.assertEqual(call.returncode, 2, call.stderr)
        self.assertFalse(call.stdout)
        self.assertIn(message, call.stderr)

    def write(self, rows):
        self.path.write_text(HEADER + rows, encoding='utf-8-sig')

    def test_true_ohlc_for_unsorted_data_with_gap(self):
        self.write(R4 + R1 + R0 + R2)
        out = self.result(self.cli('--aggregate-seconds', '120'))
        self.assertEqual(out['coverage']['status'], 'incomplete')
        self.assertEqual(out['coverage']['expected_count'], 6)
        self.assertEqual(out['coverage']['missing_count'], 2)
        a, b, c = out['bars']
        self.assertEqual((a['open'], a['high'], a['low'], a['close'], a['volume']), (100, 105, 98, 103, 15))
        self.assertEqual(a['timestamp'], '2026-12-22T14:30:00+00:00')
        self.assertTrue(a['complete'])
        self.assertFalse(b['complete'])
        self.assertEqual(b['observed_count'], 1)
        self.assertIsNone(c['volume'])

    def test_page_slots_skip_empty_pages_without_inventing_bars(self):
        self.write(R4)
        a = self.result(self.cli('--limit', '2'))
        self.assertEqual(a['bars'], [])
        self.assertEqual(a['next_start'], '2026-12-22T14:32:00+00:00')
        b = self.result(self.cli('--limit', '2', start=a['next_start']))
        self.assertEqual(b['bars'], [])
        self.assertEqual(b['next_start'], '2026-12-22T14:34:00+00:00')
        c = self.result(self.cli('--limit', '2', start=b['next_start']))
        self.assertEqual(len(c['bars']), 1)
        self.assertIsNone(c['next_start'])

    def test_final_partial_and_missing_lead(self):
        self.write(R1 + R2)
        a, b = self.result(self.cli('--aggregate-seconds', '120',
                                   end='2026-12-22T14:33:00Z'))['bars']
        self.assertEqual(a['timestamp'], '2026-12-22T14:30:00+00:00')
        self.assertEqual(a['first_observed'], '2026-12-22T14:31:00+00:00')
        self.assertFalse(a['complete'])
        self.assertTrue(b['complete'])
        self.assertTrue(b['partial'])

    def test_duplicate_and_exclusive_boundary(self):
        dup = R0.replace('14:30:00Z', '09:30:00-05:00')
        self.write(dup + R0 + R4)
        out = self.result(self.cli(end='2026-12-22T14:34:00Z'))
        self.assertEqual(len(out['bars']), 1)
        self.assertEqual(out['coverage']['duplicates'], 1)
        self.write(R0 + dup.replace('100,102', '100,109'))
        self.fails(self.cli(), 'Conflicting bars')

    def test_invalid_schema_grid_and_limits(self):
        self.path.write_text(HEADER.replace('high', 'high, High '), encoding='utf-8')
        self.fails(self.cli(), 'Duplicate normalized')
        self.write(R0.replace('14:30:00Z', '14:30:01Z'))
        self.fails(self.cli(), 'Unaligned')
        self.write(R0)
        self.fails(self.cli('--aggregate-seconds', '90'), 'multiple')
        self.fails(self.cli('--limit', '2001'), 'page limit')
        self.fails(self.cli(end='2026-12-22T14:35:59Z'), 'Unaligned')
        self.write(R0.replace('2026-12-22T14:30:00Z', '2026-12-22'))
        self.fails(self.cli(), 'not daily session labels')

    @unittest.skipUnless(importlib.util.find_spec('pyarrow'), 'optional PyArrow not installed')
    def test_parquet_parity(self):
        import pyarrow as pa
        import pyarrow.parquet as pq
        self.write(R2 + R0 + R1)
        path = self.path.with_suffix('.parquet')
        tbl = pa.table(dict(timestamp=[datetime.fromisoformat(x) for x in (
            '2026-12-22T14:32:00Z', '2026-12-22T14:30:00Z', '2026-12-22T14:31:00Z')],
            open=[103,100,101], high=[106,102,105], low=[102,98,100], close=[104,101,103],
            volume=[9,7,8], symbol=['DEMO']*3))
        pq.write_table(tbl, path, row_group_size=1)
        self.assertEqual(self.result(self.cli('--aggregate-seconds', '120')),
                         self.result(self.cli('--aggregate-seconds', '120', path=path)))


class SourceIdentityTest(unittest.TestCase):
    def test_cross_kind_windows_ctime_only(self):
        sys.path.insert(0, str(SCRIPT.parent))
        self.addCleanup(sys.path.pop, 0)
        import chart_window
        before = (1, 7, 100, 11, 20)
        opened = (1, 7, 100, 11, 11)
        with patch.object(chart_window.os, 'name', 'nt'):
            self.assertTrue(chart_window.same_open_source(before, opened))
            for field in range(4):
                mutated = list(opened)
                mutated[field] += 1
                self.assertFalse(chart_window.same_open_source(before, tuple(mutated)))
        with patch.object(chart_window.os, 'name', 'posix'):
            self.assertFalse(chart_window.same_open_source(before, opened))
            self.assertTrue(chart_window.same_open_source(before, before))


if __name__ == '__main__':
    unittest.main()
