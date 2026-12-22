"""Run the real command-line entry point with synthetic inputs."""
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts/bars.py'
HEADER = 'timestamp,open,high,low,close\n'
FIRST = '2025-06-03T13:30:00Z,100,102,99,101\n'
SECOND = '2025-06-03T13:31:00Z,101,102,100,102\n'
THIRD = '2025-06-03T13:32:00Z,102,103,101,102\n'
START = '2025-06-03T13:30:00Z'
END = '2025-06-03T13:33:00Z'
WINDOW = ('--start', START, '--end', END, '--seconds', '60', '--level', '100')


def cli(text, *args, fmt='csv', file='-'):
    return subprocess.run([sys.executable, str(SCRIPT), str(file), '--format', fmt,
                           '--source', 'synthetic', '--symbol', 'DEMO', *args],
                          input=text, capture_output=True, text=True, check=False)


class BarsTest(unittest.TestCase):
    def payload(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def rejected(self, result, msg):
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn(msg, result.stderr)
        self.assertFalse(result.stdout)

    def test_existing_example(self):
        result = self.payload(cli(None, '--seconds', '60', '--level', '101',
                                  file=SCRIPT.parent.parent / 'example.csv'))
        self.assertEqual(result['mode'], 'snapshot')
        self.assertEqual(result['coverage']['status'], 'not_checked')
        self.assertEqual(result['count'], 2)
        self.assertEqual(result['range_points'], 3)
        self.assertIsNotNone(result['first_bar_spanning_level'])

    def test_reject_normalized_duplicate_and_alias(self):
        self.rejected(cli('time,open,high, High ,low,close\n'
                          '2025-06-03T13:30:00Z,100,102,109,99,101\n'), 'Duplicate')
        self.rejected(cli('time,open,high,h,low,close\n'
                          '2025-06-03T13:30:00Z,100,102,109,99,101\n'), 'Ambiguous')
        self.rejected(cli('{"t":"2025-06-03","o":100,"h":102," H ":109,"l":99,"c":101}',
                          fmt='jsonl'), 'Duplicate')

    def test_malformed_schema_and_offset(self):
        self.rejected(cli(HEADER + FIRST.strip() + ',3\n'), 'wrong field count')
        self.rejected(cli('time,open,high,low\n'), 'Missing field: close')
        self.rejected(cli(HEADER + FIRST.replace('Z,', ',')), 'UTC offset')

    def test_complete_unsorted_with_offset_duplicates(self):
        duplicate = FIRST.replace('13:30:00Z', '09:30:00-04:00')
        result = self.payload(cli(HEADER + THIRD + FIRST + duplicate + SECOND, *WINDOW))
        self.assertEqual(result['coverage']['status'], 'complete')
        self.assertEqual(result['duplicates'], 1)
        self.assertEqual(result['count'], 3)
        self.assertEqual(result['open'], 100)
        self.assertEqual(result['high'], 103)
        self.assertEqual(result['first_bar_spanning_level'], '2025-06-03T13:30:00+00:00')

    def test_conflicting_duplicate(self):
        self.rejected(cli(HEADER + FIRST + FIRST.replace('100,102', '100,109')), 'Conflicting')

    def test_missing_open_or_interior_never_claims_first_hit(self):
        for bars in [SECOND + THIRD, FIRST + THIRD, '']:
            with self.subTest(bars=bars):
                result = self.payload(cli(HEADER + bars, *WINDOW))
                self.assertEqual(result['coverage']['status'], 'incomplete')
                self.assertEqual(result['coverage']['missing_count'], 1 if bars else 3)
                self.assertIsNone(result['first_bar_spanning_level'])
                if bars:
                    self.assertIsNotNone(result['observed_first_bar_spanning_level'])

    def test_declared_break_and_exclusive_end(self):
        after = THIRD.replace('13:32:00Z', '13:33:00Z')
        result = self.payload(cli(HEADER + FIRST + SECOND + THIRD + after, *WINDOW,
                                  '--exclude', '2025-06-03T13:31:00Z', '2025-06-03T13:32:00Z'))
        self.assertEqual(result['coverage']['status'], 'complete')
        self.assertEqual(result['coverage']['expected_count'], 2)
        self.assertEqual(result['coverage']['outside_count'], 1)
        self.assertEqual(result['coverage']['excluded_count'], 1)

    def test_bad_grid_or_args(self):
        self.rejected(cli(HEADER + FIRST.replace('13:30:00Z', '13:30:01Z'), *WINDOW), 'Unaligned')
        self.rejected(cli(HEADER + FIRST, '--start', START), 'Coverage requires')
        self.rejected(cli(HEADER + FIRST, *WINDOW, '--exclude',
                          '2025-06-03T13:30:01Z', '2025-06-03T13:31:00Z'), 'Unaligned')

    def test_file_csv_many_rows(self):
        n = 20_000
        first = datetime(2025, 6, 3, 13, 30, tzinfo=timezone.utc)
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp) / 'bars.csv'
            with file.open('w', encoding='utf-8') as output:
                output.write(HEADER)
                for i in reversed(range(n)):
                    output.write(f'{(first + timedelta(minutes=i)).isoformat()},100,102,99,101\n')
            result = self.payload(cli(None, '--seconds', '60', '--start', first.isoformat(),
                                      '--end', (first + timedelta(minutes=n)).isoformat(), file=file))
        self.assertEqual(result['count'], n)
        self.assertEqual(result['coverage']['status'], 'complete')

    @unittest.skipUnless(importlib.util.find_spec('pyarrow'), 'optional PyArrow not installed')
    def test_parquet_matches_csv(self):
        import pyarrow as pa
        import pyarrow.parquet as pq
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'bars.parquet'
            table = pa.table(dict(timestamp=[datetime.fromisoformat(START),
                                             datetime.fromisoformat('2025-06-03T13:31:00Z'),
                                             datetime.fromisoformat('2025-06-03T13:32:00Z')],
                                  open=[100, 101, 102], high=[102, 102, 103],
                                  low=[99, 100, 101], close=[101, 102, 102]))
            pq.write_table(table, path, row_group_size=1)
            parquet = self.payload(cli(None, *WINDOW, file=path, fmt='parquet'))
        self.assertEqual(parquet, self.payload(cli(HEADER + FIRST + SECOND + THIRD, *WINDOW)))


if __name__ == '__main__':
    unittest.main()
