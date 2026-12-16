import csv
import io
import json
from pathlib import Path
import runpy
import unittest

root = Path(__file__).resolve().parents[2] / 'skills/finance/pono-bars'
api = runpy.run_path(str(root / 'scripts/bars.py'))
rows = list(csv.DictReader(io.StringIO((root/'example.csv').read_text())))


class TestBars(unittest.TestCase):
    def test_formats(self):
        for fmt, text in [('csv',(root/'example.csv').read_text()), ('json',json.dumps({'data':rows})),
                          ('json',json.dumps({'bars':{'DEMO':rows}})),('jsonl','\n'.join(map(json.dumps,rows)))]:
            parsed = api['records'](io.StringIO(text),fmt,'DEMO')
            r = api['analyze'](parsed,'DEMO','demo',60,101)
            self.assertEqual((r['range_points'],r['count'],r['irregular_steps']),(3,2,0))
            self.assertEqual(r['first_bar_spanning_level'],r['first'])

    def test_rejections(self):
        for bad in [dict(high='nan'),dict(low=101),dict(symbol='XYZ'),dict(volume=-1),
                    dict(closed=False),dict(time='2025-06-03T09:30:00'),dict(close=101)]:
            with self.assertRaises(ValueError):
                api['analyze']([rows[0],dict(rows[0],**bad)],'DEMO','demo')

    def test_duplicate_and_gap(self):
        r = api['analyze']([rows[1],rows[0],rows[0]],'DEMO','demo',30,200)
        self.assertEqual((r['duplicates'],r['irregular_steps']),(1,1))
        self.assertIsNone(r['first_bar_spanning_level'])
