import csv
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

CLI = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-bars/scripts/compare_series.py'


class CompareSeries(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.left = Path(self.tmp.name) / 'left.csv'
        self.right = Path(self.tmp.name) / 'right.csv'

    def file(self, path, symbol, points):
        with path.open('w', newline='') as f:
            out = csv.writer(f)
            out.writerow(['timestamp', 'symbol', 'open', 'high', 'low', 'close', 'closed'])
            for point in points:
                t, c, *extras = point
                out.writerow([t, symbol, c, c+1, c-1, c, extras[0] if extras else 'true'])

    def invoke(self, *extra, ok=True):
        p = subprocess.run([sys.executable, str(CLI), str(self.left), str(self.right),
            '--left-symbol','ES','--right-symbol','NQ','--left-series','ES continuous unadjusted synthetic',
            '--right-series','NQ continuous unadjusted synthetic','--seconds','60', *extra],
            capture_output=True, text=True, check=False)
        if ok:
            self.assertEqual(p.returncode,0,p.stderr)
            return json.loads(p.stdout)
        self.assertEqual(p.returncode,2,p.stderr)
        self.assertEqual(p.stdout,'')
        return p.stderr

    def test_dst_gaps_duplicates_and_adjacent_paired_returns(self):
        # 01:59 EDT followed by 01:00 EST is adjacent in UTC.
        times = ['2026-11-01T01:59:00-04:00','2026-11-01T01:00:00-05:00',
                 '2026-11-01T06:01:00Z','2026-11-01T06:02:00Z','2026-11-01T06:03:00Z',
                 '2026-11-01T06:04:00Z','2026-11-01T06:05:00Z']
        self.file(self.left,'ES',[(times[i],v) for i,v in [(6,80),(4,90),(3,100),(2,110),(1,110),(0,100),(0,100)]])
        self.file(self.right,'NQ',[(times[i],v) for i,v in [(0,200),(1,220),(3,200),(4,180),(5,170),(6,160)]])
        before = self.left.read_bytes(),self.right.read_bytes()
        r = self.invoke('--start','2026-11-01T05:58:00Z','--end','2026-11-01T06:07:00Z')
        self.assertEqual(r['alignment'],dict(expected_wall_clock_slots=9,matched=5,left_only=1,right_only=1,neither=2,
                             first_matched='2026-11-01T05:59:00+00:00',last_matched='2026-11-01T06:05:00+00:00'))
        self.assertEqual(r['left']['identical_duplicates'],1)
        self.assertEqual(r['left']['missing_wall_clock_slots'],3)
        self.assertEqual(r['right']['missing_wall_clock_slots'],3)
        self.assertEqual(r['returns']['sample_size'],2)
        self.assertAlmostEqual(r['returns']['pearson'],1.0)
        self.assertEqual(r['disagreement']['compared_adjacent_pairs'],2)
        self.assertEqual(sum(v for k,v in r['disagreement'].items() if k!='compared_adjacent_pairs'),0)
        self.assertEqual(r,self.invoke('--start','2026-11-01T05:58:00Z','--end','2026-11-01T06:07:00Z'))
        self.assertEqual(before,(self.left.read_bytes(),self.right.read_bytes()))

    def test_intersection_no_cross_gap_and_symmetric_high_low_disagreement(self):
        t = [f'2026-01-01T00:{i:02}:00Z' for i in range(8)]
        self.file(self.left,'ES',[(t[i],c) for i,c in [(0,90),(1,100),(2,110),(4,120),(5,110),(6,100)]])
        self.file(self.right,'NQ',[(t[i],c) for i,c in [(1,200),(2,190),(3,180),(4,170),(5,180),(6,170),(7,160)]])
        r=self.invoke()
        self.assertEqual(r['mode'],'intersect_observed_extents')
        self.assertEqual((r['start'],r['end_exclusive']),('2026-01-01T00:01:00+00:00','2026-01-01T00:07:00+00:00'))
        self.assertEqual((r['left']['outside_window'],r['right']['outside_window']),(1,1))
        self.assertEqual(r['returns']['sample_size'],3)
        self.assertEqual(r['disagreement'],dict(compared_adjacent_pairs=3,left_higher_high_only=1,
            right_higher_high_only=1,left_lower_low_only=1,right_lower_low_only=1))
        self.assertLess(r['returns']['pearson'],0)

    def test_zero_variance_nonpositive_and_empty_windows(self):
        t=[f'2026-01-01T00:{i:02}:00Z' for i in range(5)]
        self.file(self.left,'ES',[(t[i],c) for i,c in enumerate([100,100,100,-1,100])])
        self.file(self.right,'NQ',[(t[i],c) for i,c in enumerate([100,101,102,103,104])])
        r=self.invoke()
        self.assertEqual(r['returns']['status'],'zero_variance')
        self.assertEqual(r['returns']['sample_size'],2)
        self.assertIsNone(r['returns']['pearson'])
        self.assertEqual(r['returns']['skipped_nonpositive_pairs'],2)
        empty=self.invoke('--start','2026-01-02T00:00:00Z','--end','2026-01-02T00:05:00Z')
        self.assertEqual(empty['alignment']['neither'],5)
        self.assertIsNone(empty['alignment']['first_matched'])
        self.assertEqual(empty['returns']['status'],'insufficient_pairs')

    def test_invalid_sources_and_window(self):
        t='2026-02-01T00:00:00Z'
        self.file(self.right,'NQ',[(t,100)])
        for symbol,points,expected in [
            ('MNQ',[(t,100)],'Mixed instruments'),
            ('ES',[(t,100),(t,101)],'Conflicting duplicate'),
            ('ES',[('2026-02-01T00:00:01Z',100)],'UTC-epoch'),
            ('ES',[('2026-02-01T00:00:00',100)],'UTC offset'),
            ('ES',[('2026-02-01',100)],'intraday'),
            ('ES',[(t,100,'false')],'Unfinished bar'),
        ]:
            self.file(self.left,symbol,points)
            self.assertIn(expected,self.invoke(ok=False))
        self.file(self.left,'ES',[(t,100)])
        self.assertIn('both --start and --end',self.invoke('--start',t,ok=False))
        self.assertIn('UTC-epoch',self.invoke('--start','2026-02-01T00:00:01Z','--end','2026-02-01T01:00:00Z',ok=False))
        self.assertIn('strictly after',self.invoke('--start',t,'--end',t,ok=False))
        self.assertIn('distinct exact symbols',self.invoke('--right-symbol','ES',ok=False))
        self.assertIn('distinct source files',subprocess.run([sys.executable,str(CLI),str(self.left),str(self.left),'--left-symbol','ES','--right-symbol','NQ',
                            '--left-series','x','--right-series','y','--seconds','60'],capture_output=True,text=True).stderr)

    def test_parquet_same_result_as_csv_when_optional_dependency_present(self):
        try:
            import pyarrow.csv as pc
            import pyarrow.parquet as pq
        except ImportError:
            self.skipTest('Optional PyArrow is unavailable')
        t=[f'2026-01-01T00:{i:02}:00Z' for i in range(3)]
        self.file(self.left,'ES',[(t[i],c) for i,c in enumerate([100,110,109])])
        self.file(self.right,'NQ',[(t[i],c) for i,c in enumerate([200,220,218])])
        expected=self.invoke()
        for side in ('left','right'):
            source=getattr(self,side)
            dest=source.with_suffix('.parquet')
            pq.write_table(pc.read_csv(source),dest)
            setattr(self,side,dest)
        self.assertEqual(self.invoke(),expected)

    def test_no_overlap_and_duplicate_headers(self):
        self.file(self.left,'ES',[('2026-02-01T00:00:00Z',100)])
        self.file(self.right,'NQ',[('2026-02-02T00:00:00Z',100)])
        self.assertIn('no overlapping',self.invoke(ok=False))
        self.left.write_text('timestamp,open,high, High ,low,close\n2026-02-01T00:00:00Z,100,101,101,99,100\n')
        self.assertIn('Duplicate normalized',self.invoke(ok=False))


if __name__ == '__main__':
    unittest.main()
