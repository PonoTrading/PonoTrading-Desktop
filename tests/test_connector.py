import unittest
from examples.connector import adapt, analyze


class ConnectorTest(unittest.TestCase):
    event = dict(instrument='DEMO', start='2025-06-03T13:30:00Z', final=True, prices=[100,102,99,101])

    def test_range(self):
        output = analyze(adapt([self.event], 'DEMO'), 'DEMO', 'synthetic')
        self.assertEqual(output['range_points'], 3)
        self.assertEqual(output['missing_volume'], 1)

    def test_wrong_series_or_unfinished(self):
        for event in (dict(self.event, instrument='OTHER'), dict(self.event, final=False)):
            with self.assertRaises(ValueError):
                list(adapt([event], 'DEMO'))
