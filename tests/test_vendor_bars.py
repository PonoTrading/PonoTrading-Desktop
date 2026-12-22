import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

SKILL = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars'
SCRIPT = SKILL / 'scripts/import_vendor_bars.py'
HEAD = 'time,open,high,low,close,Vol,Indicator\n'
ROW = '2026-06-01T09:30:00-04:00,100,103,99,102,57,21\n'
ROW2 = '2026-06-01T09:31:00-04:00,102,104,101,103,33,22\n'
TV = ('--vendor', 'tradingview', '--time-label', 'start', '--confirmed-closed')
NT = ('--vendor', 'ninjatrader-minute', '--price-type', 'last')


class VendorBars(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def run_adapter(self, text, *args, suffix='csv'):
        file = self.tmp / ('export.' + suffix)
        file.write_text(text, encoding='utf-8-sig')
        return subprocess.run([sys.executable, str(SCRIPT), str(file), '--symbol',
                               'MNQ U26', *args], text=True, capture_output=True)

    def parse(self, out):
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)

    def rejected(self, out, reason):
        self.assertEqual(out.returncode, 2, out.stderr)
        self.assertIn(reason, out.stderr)
        self.assertFalse(out.stdout)

    def test_tradingview_offset_indicator_and_volume(self):
        out = self.parse(self.run_adapter(HEAD + ROW + ROW2, *TV, '--volume-column', 'Vol',
                                         '--start', '2026-06-01T13:30:00Z', '--end',
                                         '2026-06-01T13:32:00Z', '--seconds', '60'))
        self.assertEqual(out['range_points'], 5)
        self.assertEqual(out['coverage']['status'], 'complete')
        self.assertEqual(out['missing_volume'], 0)
        self.assertEqual(out['first'], '2026-06-01T13:30:00+00:00')
        self.assertEqual(self.parse(self.run_adapter(HEAD + ROW, *TV))['missing_volume'], 1)

    def test_vendor_formats_agree_at_cash_open_in_winter_and_summer(self):
        for day, offset, utc_hour in (('2026-12-22', '-05:00', '14'),
                                      ('2026-07-21', '-04:00', '13')):
            with self.subTest(day=day):
                tv = (HEAD + f'{day}T09:30:00{offset},100,102,99,101,10,0\n'
                      + f'{day}T09:31:00{offset},101,105,100,104,12,0\n')
                nt_day = day.replace('-', '')
                nt = (f'{nt_day} {utc_hour}3100;100;102;99;101;10\n'
                      + f'{nt_day} {utc_hour}3200;101;105;100;104;12\n')
                options = ('--start', f'{day}T{utc_hour}:30:00Z', '--end',
                           f'{day}T{utc_hour}:32:00Z', '--seconds', '60', '--level', '104')
                left = self.parse(self.run_adapter(tv, *TV, '--volume-column', 'Vol', *options))
                right = self.parse(self.run_adapter(nt, *NT, *options, suffix='txt'))
                for report in (left, right):
                    self.assertEqual(report['count'], 2)
                    self.assertEqual(report['coverage']['status'], 'complete')
                    self.assertEqual(report['low'], 99)
                    self.assertEqual(report['high'], 105)
                    self.assertEqual(report['range_points'], 6)
                    self.assertEqual(report['first'], f'{day}T{utc_hour}:30:00+00:00')
                    self.assertEqual(report['first_bar_spanning_level'], f'{day}T{utc_hour}:31:00+00:00')

    def test_end_label_and_drop_realtime_tail(self):
        out = self.parse(self.run_adapter(HEAD + ROW + ROW2, '--vendor', 'tradingview',
                                         '--time-label', 'end', '--drop-last', '--seconds', '60'))
        self.assertEqual(out['first'], '2026-06-01T13:29:00+00:00')
        self.assertEqual(out['count'], 1)
        self.rejected(self.run_adapter(HEAD + ROW2 + ROW, '--vendor', 'tradingview',
                                      '--time-label', 'start', '--drop-last'), 'chronological')

    def test_tradingview_reject_unknown_timestamp_or_layout(self):
        self.rejected(self.run_adapter(HEAD + ROW.replace('2026-06-01T09:30:00-04:00', '1780320600'), *TV), 'numeric epoch')
        self.rejected(self.run_adapter(HEAD + ROW.replace('-04:00', ''), *TV), 'explicit IANA')
        self.rejected(self.run_adapter(HEAD.replace('Vol,Indicator', 'Vol, Vol ') + ROW, *TV), 'Duplicate')
        self.rejected(self.run_adapter(HEAD + ROW, '--vendor', 'tradingview'), 'requires --time-label')

    def test_tradingview_dst_requires_offset_if_ambiguous_or_missing(self):
        try:
            ZoneInfo('America/New_York')
        except ZoneInfoNotFoundError:
            self.skipTest('IANA database unavailable')
        for stamp in ('2026-11-01T01:30:00', '2026-03-08T02:30:00'):
            self.rejected(self.run_adapter(HEAD + ROW.replace('2026-06-01T09:30:00-04:00', stamp),
                                          *TV, '--timezone', 'America/New_York'), 'DST timestamp')
        out = self.parse(self.run_adapter(HEAD + ROW.replace('-04:00', ''), *TV,
                                         '--timezone', 'America/New_York'))
        self.assertEqual(out['first'], '2026-06-01T13:30:00+00:00')
        out = self.parse(self.run_adapter(HEAD + ROW.replace('2026-06-01T09:30:00-04:00',
                                                             '2026-11-01T01:30:00-05:00'), *TV))
        self.assertEqual(out['first'], '2026-11-01T06:30:00+00:00')

    def test_nt_minutes_end_in_utc_rolls_day(self):
        out = self.parse(self.run_adapter('20260602 000000;102;104;101;103;33\n', *NT,
                                         suffix='txt'))
        self.assertEqual(out['first'], '2026-06-01T23:59:00+00:00')
        self.assertEqual(out['interval_seconds'], 60)
        self.assertEqual(out['import']['price_type'], 'last')
        self.rejected(self.run_adapter('20260602 000001;102;104;101;103;33\n', *NT,
                                       suffix='txt'), 'minute-aligned')
        self.rejected(self.run_adapter('20260602 000000;102.25;1\n', *NT,
                                       suffix='txt'), 'expected native Minute')
        self.rejected(self.run_adapter('20260602;102;104;101;103;33\n', *NT,
                                       suffix='txt'), 'expected native Minute')

    def test_new_path_exclusivity_and_failure_no_partial_dest(self):
        out = self.tmp / 'converted.csv'
        self.rejected(self.run_adapter(HEAD + ROW + ROW2.replace('102,104', '102,1'), *TV,
                                       '--output', str(out)), 'Invalid OHLC')
        self.assertFalse(out.exists())
        extreme = HEAD + ROW.replace('100,103,99,102', '0,1e308,-1e308,0')
        self.rejected(self.run_adapter(extreme, *TV, '--output', str(out)), 'JSON compliant')
        self.assertFalse(out.exists())
        self.parse(self.run_adapter(HEAD + ROW, *TV, '--output', str(out)))
        stored = out.read_bytes()
        self.assertIn(b'MNQ U26', stored)
        replay = subprocess.run([sys.executable, str(SKILL / 'scripts/bars.py'), str(out),
                                 '--symbol', 'MNQ U26', '--source', 'fixture'],
                                text=True, capture_output=True)
        self.assertEqual(self.parse(replay)['range_points'], 4)
        self.rejected(self.run_adapter(HEAD + ROW2, *TV, '--output', str(out)), 'already exists')
        self.assertEqual(out.read_bytes(), stored)


if __name__ == '__main__':
    unittest.main()
