import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

SCRIPT = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts/session_study.py'
PLAN = """session,start,end,exclusions
2026-03-06,2026-03-06T09:30:00-05:00,2026-03-06T09:33:00-05:00,
2026-03-09,2026-03-09T09:30:00-04:00,2026-03-09T09:33:00-04:00,2026-03-09T09:31:00-04:00/2026-03-09T09:32:00-04:00
2026-03-10,2026-03-10T09:30:00-04:00,2026-03-10T09:33:00-04:00,
2026-03-11,2026-03-11T09:30:00-04:00,2026-03-11T09:32:00-04:00,
"""
BARS = """time,open,high,low,close
2026-03-09T13:32:00Z,112,115,101,102
2026-03-06T14:30:00Z,100,102,98,101
2026-03-06T14:31:00Z,101,104,100,103
2026-03-06T14:32:00Z,103,105,102,104
2026-03-09T13:30:00Z,110,113,108,112
2026-03-09T13:31:00Z,112,115,90,112
2026-03-10T13:31:00Z,110,115,107,112
2026-03-11T13:30:00Z,113,118,112,115
2026-03-11T13:31:00Z,115,116,110,111
"""


class Study(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        root = Path(td.name)
        self.plan = root / 'plan.csv'
        self.file = root / 'bars.csv'
        self.plan.write_text(PLAN)
        self.file.write_text(BARS)

    def cli(self, *args):
        return subprocess.run([sys.executable, str(SCRIPT), str(self.file), '--schedule',
                               str(self.plan), '--symbol', 'DEMO', '--seconds', '60', *args],
                              text=True, capture_output=True)

    def parse(self, out):
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)

    def test_exact_gaps_range_prior_touch_and_dont_bridge_break(self):
        report = self.parse(self.cli())
        a,b,c,d = report['sessions']
        self.assertAlmostEqual(a['realized_volatility']['realized_unannualized'],
                               math.hypot(math.log(103/101), math.log(104/103)))
        self.assertEqual(b['observed']['low'], 101)
        self.assertEqual(b['excluded_count'], 1)
        self.assertEqual(b['observed']['range_points'], 14)
        self.assertEqual(b['comparison']['gap_points'], 6)
        self.assertEqual(b['comparison']['levels']['previous_midpoint'], 101.5)
        self.assertEqual(b['comparison']['first_gap_close_level_span'], '2026-03-09T13:32:00+00:00')
        self.assertEqual(b['realized_volatility']['status'], 'no_contiguous_pairs')
        self.assertEqual(c['comparison']['status'], 'incomplete_current')
        self.assertIsNone(c['comparison']['first_bar_spanning_levels'])
        self.assertEqual(d['comparison']['status'], 'incomplete_prior')
        self.assertEqual(report['summary']['compared'], 1)

    def test_et_offset_validated_across_dst(self):
        try:
            ZoneInfo('America/New_York')
        except ZoneInfoNotFoundError:
            self.skipTest('IANA data unavailable')
        report = self.parse(self.cli('--schedule-zone', 'America/New_York'))
        self.assertEqual(report['sessions'][1]['start'], '2026-03-09T13:30:00+00:00')
        self.plan.write_text(PLAN.replace('2026-03-09T09:30:00-04:00', '2026-03-09T09:30:00-05:00'))
        self.assertIn('does not match', self.cli('--schedule-zone', 'America/New_York').stderr)

    def test_page_keeps_prior_context_and_export_exclusive(self):
        file = self.plan.with_suffix('.jsonl')
        report = self.parse(self.cli('--offset','1','--limit','1','--output',str(file)))
        self.assertEqual(report['next_offset'], 2)
        self.assertEqual(report['sessions'][0]['comparison']['prior_session'], '2026-03-06')
        before = file.read_bytes()
        self.assertEqual(len(before.splitlines()), 4)
        self.assertEqual(self.cli('--output',str(file)).returncode, 2)
        self.assertEqual(file.read_bytes(), before)

    def test_futures_label_is_supplied_and_calendar_gaps_are_not_invented(self):
        # A Sunday evening start is assigned to Monday by the supplied plan.
        # The next row deliberately omits Tuesday; the code must not claim
        # that Tuesday was closed, add a missing session, or infer a holiday.
        self.plan.write_text(
            'session,start,end\n'
            '2026-03-09,2026-03-08T18:00:00-04:00,2026-03-08T18:02:00-04:00\n'
            '2026-03-11,2026-03-10T18:00:00-04:00,2026-03-10T18:02:00-04:00\n')
        self.file.write_text(
            'time,open,high,low,close\n'
            '2026-03-08T22:00:00Z,100,104,99,103\n'
            '2026-03-08T22:01:00Z,103,107,101,106\n'
            '2026-03-10T22:00:00Z,105,106,103,104\n'
            '2026-03-10T22:01:00Z,104,108,102,107\n')
        result = self.parse(self.cli())
        a, b = result['sessions']
        self.assertEqual(a['session'], '2026-03-09')
        self.assertEqual(a['start'], '2026-03-08T22:00:00+00:00')
        self.assertEqual(result['summary']['sessions'], 2)
        self.assertEqual(b['comparison']['prior_session'], '2026-03-09')
        self.assertEqual(b['comparison']['gap_points'], -1)
        self.assertEqual(b['comparison']['true_range_points'], 6)
        self.assertEqual(b['comparison']['first_gap_close_level_span'], '2026-03-10T22:00:00+00:00')

    def test_label_order_and_missing_open(self):
        self.plan.write_text(PLAN.replace('2026-03-10,', '2026-03-09,'))
        self.assertIn('unique and ascending', self.cli().stderr)
        self.plan.write_text(PLAN)
        self.file.write_text(BARS.replace('2026-03-09T13:30:00Z,110,113,108,112\n',''))
        b = self.parse(self.cli())['sessions'][1]
        self.assertEqual(b['missing_count'], 1)
        self.assertIsNone(b['comparison']['gap_points'])


if __name__ == '__main__':
    unittest.main()
