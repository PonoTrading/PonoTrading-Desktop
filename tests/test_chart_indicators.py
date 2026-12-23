from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
import sys
import unittest

DIR = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts'
sys.path.insert(0, str(DIR))
from chart_indicators import indicators

START = datetime(2026, 1, 1, tzinfo=timezone.utc)
def stamp(i):
    return (START + timedelta(minutes=i)).isoformat()

def candle(i, close, **flags):
    return dict(timestamp=stamp(i), high=close + 1, low=close - 1, close=close, volume=None,
                complete=flags.get('complete', True), partial=flags.get('partial', False))

def page(*bars):
    return dict(start=stamp(0), end_exclusive=stamp(10), bucket_seconds=60, bars=list(bars))

PERIODS = dict(sma=2, ema=2, rsi=2, atr=2)

class Fixture(unittest.TestCase):
    def test_known_values_and_prior_warmup_cli(self):
        data = page(candle(0, 10), candle(1, 12), candle(2, 11), candle(3, 14))
        output = subprocess.run([sys.executable, str(DIR / 'chart_indicators.py'), '--sma', '2', '--ema', '2',
                                 '--rsi', '2', '--atr', '2', '--visible-start', stamp(2)],
                                input=json.dumps(data), capture_output=True, text=True, check=True)
        result = json.loads(output.stdout)
        self.assertEqual(result['history'], 'preceding-bars')
        self.assertEqual(result['preceding_complete'], 2)
        expected = {'sma': 12.5, 'ema': 13, 'rsi': 800 / 9, 'atr': 3.125}
        for indicator, target in expected.items():
            result_row = result['series'][indicator][-1]
            self.assertEqual((result_row['timestamp'], result_row['status']), (stamp(3), 'ready'))
            self.assertAlmostEqual(result_row['value'], target)

    def test_missing_partial_incomplete_restart_window(self):
        data = page(candle(0, 10), candle(1, 11), candle(3, 12), candle(4, 13, partial=True),
                    candle(5, 14), candle(6, 15, complete=False), candle(7, 16))
        result = indicators(data, PERIODS)
        self.assertEqual(result['history'], 'window-local')
        self.assertEqual([p['status'] for p in result['series']['sma']],
                         ['warmup', 'ready', 'warmup', 'incomplete', 'warmup', 'incomplete', 'warmup'])
        self.assertTrue(all(p['value'] is None for p in result['series']['rsi']))
        self.assertIsNone(data['bars'][0]['volume'])

    def test_equal_bars_duplicates_and_alignment(self):
        data = page(candle(0, 10), candle(1, 10), candle(2, 10))
        self.assertEqual(indicators(data, PERIODS)['series']['rsi'][-1]['value'], 50)
        for invalid in (page(candle(0, 10), candle(0, 10)), page(candle(1, 10), candle(0, 10))):
            with self.assertRaisesRegex(ValueError, 'strictly increasing'):
                indicators(invalid, PERIODS)
        with self.assertRaisesRegex(ValueError, 'align'):
            indicators(data, PERIODS, '2026-01-01T00:00:30Z')
