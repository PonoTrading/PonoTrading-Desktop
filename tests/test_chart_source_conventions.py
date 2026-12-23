"""Synthetic exact source-convention and wall-clock coverage controls."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SKILL = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts'
HEADER = 'timestamp,open,high,low,close,volume,symbol\n'
SYMBOL = 'ES DEMO'


class SourceConventionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def cli(self, script, *args):
        answer = subprocess.run([sys.executable, str(SKILL / script), *map(str, args)], capture_output=True, text=True)
        self.assertEqual(answer.returncode, 0, answer.stderr)
        return json.loads(answer.stdout)

    def read(self, path, start, end):
        options = ('--start', start, '--end', end, '--seconds', '60')
        direct = self.cli('chart_window.py', path, '--symbol', SYMBOL, '--source', 'local file', *options)
        index = self.root / (path.stem + '.sqlite3')
        if not index.exists():
            self.cli('chart_index.py', 'build', path, '--index', index, '--symbol', SYMBOL, '--source', 'local file', '--seconds', '60')
        indexed = self.cli('chart_index.py', 'query', path, '--index', index, *options)
        self.assertEqual(indexed.pop('mode'), 'indexed')
        self.assertEqual(indexed, direct)
        return direct

    def test_known_one_minute_end_mapping_preserves_cash_open_high(self):
        start_file = self.root / 'start.csv'
        start_file.write_text(HEADER +
            '2026-12-22T14:30:00Z,100,105,99,102,5,ES DEMO\n' +
            '2026-12-22T14:31:00Z,101,102,100,101,4,ES DEMO\n')
        nt_file = self.root / 'native-minute.txt'
        nt_file.write_text('20261222 143100;100;105;99;102;5\n20261222 143200;101;102;100;101;4\n')
        converted = self.root / 'converted.csv'
        self.cli('import_vendor_bars.py', nt_file, '--symbol', SYMBOL, '--vendor', 'ninjatrader-minute',
                 '--price-type', 'last', '--output', converted)
        first, after = '2026-12-22T14:30:00Z', '2026-12-22T14:31:00Z'
        opening = self.read(start_file, first, after)
        self.assertEqual(opening['bars'][0]['high'], 105)
        self.assertEqual(self.read(converted, first, after)['bars'], opening['bars'])
        shifted = self.root / 'wrong-convention.csv'
        shifted.write_text(HEADER +
            '2026-12-22T14:31:00Z,100,105,99,102,5,ES DEMO\n' +
            '2026-12-22T14:32:00Z,101,102,100,101,4,ES DEMO\n')
        wrong = self.read(shifted, first, after)
        self.assertEqual(wrong['bars'], [])
        self.assertEqual(wrong['coverage']['missing_count'], 1)

    def test_wall_clock_coverage_does_not_claim_a_market_calendar(self):
        origin = datetime(2026, 12, 22, 21, 55, tzinfo=timezone.utc)  # 16:55 ET
        # 17:00–18:00 ET is an assumed scheduled maintenance interval for this fictional control.
        for omit, expected_observed in ((False, 10), (True, 9)):
            path = self.root / f'closure-{omit}.csv'
            slots = list(range(5)) + list(range(65, 70))
            if omit:
                slots.remove(67)
            path.write_text(HEADER + ''.join(
                f'{(origin + timedelta(minutes=i)).isoformat()},100,105,99,102,5,ES DEMO\n' for i in slots))
            out = self.read(path, origin.isoformat(), (origin + timedelta(minutes=70)).isoformat())
            self.assertEqual(out['coverage']['expected_count'], 70)
            self.assertEqual(out['coverage']['observed_count'], expected_observed)
            self.assertEqual(out['coverage']['missing_count'], 70-expected_observed)
            self.assertEqual(len(out['bars']), expected_observed)


if __name__ == '__main__':
    unittest.main()
