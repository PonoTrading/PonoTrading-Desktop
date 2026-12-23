import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

SCRIPT = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts/market_structure.py'
PLAN = """session,start,end,exclusions
2026-03-06,2026-03-06T09:30:00-05:00,2026-03-06T09:32:00-05:00,
2026-03-09,2026-03-09T09:30:00-04:00,2026-03-09T09:32:00-04:00,
2026-03-10,2026-03-10T09:30:00-04:00,2026-03-10T09:33:00-04:00,2026-03-10T09:31:00-04:00/2026-03-10T09:32:00-04:00
2026-03-11,2026-03-11T09:30:00-04:00,2026-03-11T09:32:00-04:00,
2026-03-12,2026-03-12T09:30:00-04:00,2026-03-12T09:32:00-04:00,
2026-03-16,2026-03-16T09:30:00-04:00,2026-03-16T09:32:00-04:00,
2026-03-23,2026-03-23T09:30:00-04:00,2026-03-23T09:32:00-04:00,
2026-03-30,2026-03-30T09:30:00-04:00,2026-03-30T09:32:00-04:00,
"""
BARS = """time,open,high,low,close,closed
2026-03-06T14:30:00Z,100,104,98,103,1
2026-03-06T14:31:00Z,103,106,102,105,1
2026-03-09T13:30:00Z,100,108,99,106,1
2026-03-09T13:31:00Z,106,110,100,102,1
2026-03-10T13:30:00Z,106,115,100,109,1
2026-03-10T13:31:00Z,100,150,50,100,1
2026-03-10T13:32:00Z,108,110,98,110,1
2026-03-11T13:30:00Z,108,110,100,109,1
2026-03-12T13:30:00Z,108,110,100,109,1
2026-03-12T13:31:00Z,109,110,107,108,1
2026-03-16T13:30:00Z,100,108,99,106,1
2026-03-16T13:31:00Z,106,110,100,102,1
2026-03-23T13:30:00Z,100,108,99,106,1
2026-03-30T13:30:00Z,100,108,99,106,1
2026-03-30T13:31:00Z,106,110,100,102,1
"""


class MarketStructure(unittest.TestCase):
    def setUp(self):
        try:
            ZoneInfo('America/New_York')
        except ZoneInfoNotFoundError:
            self.skipTest('IANA timezone unavailable')
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        root = Path(t.name)
        self.data, self.schedule, self.opens = [root / v for v in ('bars.csv', 'schedule.csv', 'opens.csv')]
        self.data.write_text(BARS)
        self.schedule.write_text(PLAN)
        self.opens.write_text('session\n2026-03-09\n2026-03-23\n')

    def cli(self, *extra, projection=True):
        args = ['--projection', '.5'] if projection else []
        return subprocess.run([sys.executable, str(SCRIPT), str(self.data), '--schedule',
            str(self.schedule), '--week-openings', str(self.opens), '--symbol', 'SYNTH', '--seconds', '60',
            *args, *extra], text=True, capture_output=True)

    def report(self, *args):
        r = self.cli(*args)
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout)

    def test_no_lookahead_and_exact_projection_events(self):
        r = self.report()
        first, monday, tue, wed, thu, next_monday, incomplete_opening, final = r['sessions']
        self.assertEqual(first['references']['current_week_opening']['status'], 'no_declared_opening')
        self.assertIsNone(monday['references']['current_week_opening']['events'])
        self.assertEqual(monday['references']['current_week_opening']['status'], 'opening_not_yet_completed')
        prev = monday['references']['prior_supplied_session']
        self.assertEqual(prev['levels']['midpoint'], 102)
        wr = tue['references']['current_week_opening']
        self.assertEqual(wr['reference_session'], '2026-03-09')
        self.assertEqual(wr['levels'], dict(open=100, high=110, low=99, midpoint=104.5, close=102,
            **{'upper_0.5x': 115.5, 'lower_0.5x': 93.5}))
        self.assertEqual(wr['events']['upper_0.5x']['range_spans']['bars'], 0) # excluded extreme ignored
        self.assertEqual(wr['events']['high']['range_spans']['bars'], 2)
        self.assertEqual(wr['events']['high']['strict_straddles']['bars'], 1)
        self.assertEqual(wr['events']['high']['upper_excursion_close_below'],
            dict(bars=1, first_bar_start='2026-03-10T13:30:00+00:00'))
        self.assertEqual(wr['events']['low']['lower_excursion_close_above']['bars'], 1)
        self.assertIsNone(wed['references']['current_week_opening']['events'])
        self.assertEqual(thu['references']['prior_supplied_session']['status'], 'incomplete_reference')
        self.assertEqual(next_monday['references']['prior_week_opening']['reference_session'], '2026-03-09')
        self.assertEqual(final['references']['prior_week_opening']['status'], 'incomplete_reference')
        self.assertEqual(r['summary']['references']['current_week_opening']['eligible_sessions'], 2)

    def test_pagination_keeps_whole_schedule_and_context(self):
        full = self.report()
        page = self.report('--offset', '2', '--limit', '1')
        self.assertEqual(page['sessions'], full['sessions'][2:3])
        self.assertEqual(page['summary'], full['summary'])
        self.assertEqual(page['next_offset'], 3)

    def test_only_explicit_first_supplied_session_can_open(self):
        self.opens.write_text('session\n2026-03-10\n')
        self.assertIn('first supplied', self.cli().stderr)

    def test_duplicate_projection_and_nonfinite_rejected(self):
        self.assertIn('distinct', self.cli('--projection', '.5').stderr)
        self.assertIn('distinct', self.cli('--projection', 'nan').stderr)
        self.assertIn('distinct', self.cli('--projection', '11').stderr)

    def test_unfinished_source_rejected(self):
        self.data.write_text(BARS.replace('100,104,98,103,1', '100,104,98,103,0'))
        self.assertIn('Unfinished bar', self.cli().stderr)

    def test_off_grid_and_dst_rejected(self):
        self.data.write_text(BARS.replace('2026-03-06T14:31:', '2026-03-06T14:31:').replace('14:31:00Z', '14:31:30Z'))
        self.assertIn('Unaligned timestamp', self.cli().stderr)
        self.data.write_text(BARS)
        self.schedule.write_text(PLAN.replace('2026-03-09T09:30:00-04:00', '2026-03-09T09:30:00-05:00'))
        self.assertIn('Boundary offset', self.cli().stderr)

if __name__ == '__main__':
    unittest.main()
