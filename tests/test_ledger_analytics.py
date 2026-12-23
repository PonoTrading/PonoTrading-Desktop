import csv
from datetime import date, timedelta
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-ledger/scripts/ledger_store.py'


class AnalyticsTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.data = Path(temp.name) / 'scope'

    def command(self, action, kind, body=None, account='local', workspace='current', failing=False, flags=()):
        p = subprocess.run([sys.executable, '-B', SCRIPT, '--data-root', self.data, '--account-id', account,
                            '--workspace-id', workspace, action, '--kind', kind, *flags],
                           text=True, input=json.dumps(body), capture_output=True)
        if failing:
            self.assertNotEqual(p.returncode, 0)
            self.assertEqual(p.stdout, "")
            return p.stderr
        self.assertEqual(p.returncode, 0, p.stderr)
        return json.loads(p.stdout)

    def trade(self, seconds, gross, fees, *, account='SIM', currency='USD', utc=True):
        return self.command('create', 'trade', dict(timestamp=f'2026-01-05T10:00:{seconds:02}' + ('-05:00' if utc else ''),
                            account=account, currency=currency, gross_pnl=gross, fees=fees, symbol='MNQ', side='long', quantity='1'))

    def test_empty_and_scope_separation(self):
        self.assertEqual(self.command('analytics', 'trade')['groups'], [])
        self.assertFalse(self.data.exists())
        self.trade(1, '1', '0')
        self.assertEqual(self.command('analytics', 'trade', account='member')['groups'], [])
        self.assertEqual(self.command('analytics', 'trade', workspace='another')['groups'], [])
        self.assertEqual(len(list(self.data.glob('*.sqlite3'))), 1)

    def test_closed_chronology_simultaneous_closes_exact_currency_and_account(self):
        self.trade(3, '-5', '1')
        self.trade(2, '5', '2')
        self.trade(2, '-10', '0')
        self.trade(1, '20.01', '1.01')
        self.trade(2, '10', '0', account='SECOND')
        self.trade(2, '1', '1', currency='JPY')
        self.trade(2, '3', '0', account='')
        by_key = {(r['account'], r['currency']): r for r in self.command('analytics', 'trade')['groups']}
        usd = by_key['SIM', 'USD']
        self.assertEqual((usd['gross_pnl'], usd['fees'], usd['net_pnl']), ('10.01', '4.01', '6'))
        self.assertEqual((usd['count'], usd['wins'], usd['losses'], usd['win_rate']), (4, 2, 2, '0.5'))
        self.assertEqual((usd['gross_expectancy'], usd['net_expectancy'], usd['profit_factor']), ('2.5025', '1.5', '1.375'))
        self.assertEqual(usd['equity_point_count'], 3)
        self.assertEqual([(p[1], p[2]) for p in usd['equity']], [('19', '0'), ('12', '7'), ('6', '13')])
        self.assertEqual(usd['max_drawdown'], '13')
        self.assertIsNone(by_key['SECOND', 'USD']['profit_factor'])
        self.assertEqual(by_key['SIM', 'JPY']['breakeven'], 1)
        self.assertIn(('', 'USD'), by_key)

    def test_business_dates_categories_and_debits_exactly(self):
        def entry(kind, currency, day, category, amount):
            self.command('create', kind, dict(currency=currency, date=day, category=category,
                          amount=amount, description='Synthetic'))
        entry('income', 'USD', '2026-01-01', 'Services', '1000000000000000.1')
        entry('expense', 'USD', '2026-01-01', 'Fees', '1000000000000000')
        entry('expense', 'USD', '2026-01-02', 'Fees', '0.08')
        entry('expense', 'JPY', '2026-01-02', 'Fees', '3')
        self.trade(1, '100', '0')
        report = self.command('analytics', 'expense')
        totals = {row['currency']: row for row in report['totals']}
        self.assertEqual(totals['USD']['net'], '0.02')
        self.assertEqual(totals['JPY']['net'], '-3')
        self.assertEqual(next(row for row in report['by_category'] if (row['currency'], row['label']) == ('USD', 'Fees'))['count'], 2)
        self.assertEqual(len(report['by_date']), 3)

    def test_date_range_recovers_complete_1000_bucket_report_and_rejects_1001(self):
        self.data.parent.mkdir(exist_ok=True)
        file = self.data.parent / 'dates.csv'
        start = date(2023, 1, 1)
        last = start + timedelta(days=1000)
        with file.open('w', newline='') as stream:
            writer = csv.writer(stream)
            writer.writerow(('date', 'description', 'category', 'amount', 'currency'))
            writer.writerows((start + timedelta(days=i), 'Synthetic', 'Data', '0.01', 'USD')
                             for i in range(1000))
        self.command('import-csv', 'expense', flags=('--file', str(file), '--origin', 'local'))
        full = self.command('analytics', 'expense')
        self.assertEqual((len(full['by_date']), full['totals'][0]['net']), (1000, '-10'))
        self.command('create', 'income', dict(currency='USD', date=str(last), category='Services',
                     amount='100', description='Synthetic boundary'))
        self.assertIn('Too many analytics groups', self.command('analytics', 'expense', failing=True))
        self.assertIn('Too many analytics groups', self.command('analytics', 'expense', failing=True,
                      flags=('--start', str(start), '--end', str(last))))
        end = last - timedelta(days=1)
        report = self.command('analytics', 'expense', flags=('--start', str(start), '--end', str(end)))
        self.assertEqual(report['date_range'], {'start': str(start), 'end': str(end)})
        self.assertEqual(report['totals'], full['totals'])
        self.assertEqual(report['by_date'], full['by_date'])
        self.assertEqual(report['by_category'], full['by_category'])
        tail = self.command('analytics', 'expense', flags=('--start', str(last)))
        self.assertEqual(tail['date_range'], {'start': str(last), 'end': None})
        self.assertEqual((tail['totals'][0]['count'], tail['totals'][0]['net']), (1, '100'))

    def test_invalid_ranges_rejected_before_storage_access(self):
        for flags in (('--start', '2025-02-29'), ('--start', '2025-02-28', '--end', '2025-02-27')):
            self.assertIn('date', self.command('analytics', 'expense', failing=True, flags=flags))
        self.assertIn('only to the business ledger', self.command('analytics', 'trade', failing=True,
                          flags=('--start', '2026-01-01')))
        empty = self.command('analytics', 'expense', flags=('--end', '2024-02-29'))
        self.assertEqual(empty['date_range'], {'start': None, 'end': '2024-02-29'})
        self.assertEqual(empty['totals'], [])
        self.assertFalse(self.data.exists())

    def test_journal_calendar_close_date_dst_exact_day_and_scope(self):
        def frame(kind='calendar', *flags, **kwargs):
            return self.command(kind, 'trade', flags=flags, **kwargs)

        month = ('--month', '2026-03', '--basis', 'ET')
        self.assertEqual(frame('calendar', *month)['groups'], [])
        self.assertFalse(self.data.exists())
        def record(instant, account='SIM', currency='USD', gross='0.00000003', fees='0.00000001'):
            return self.command('create', 'trade', dict(timestamp=instant, account=account, currency=currency,
                                gross_pnl=gross, fees=fees, symbol='MNQ', side='long', quantity='1',
                                notes='synthetic note'))
        # Midnight Eastern before/after the spring DST change: UTC cutoff moves 05:00 to 04:00.
        record('2026-03-08T04:59:59Z')
        record('2026-03-08T05:00:00Z')
        record('2026-03-09T03:59:59Z')
        record('2026-03-09T04:00:00Z')
        record('2026-03-08T05:00:00Z', currency='JPY')
        record('2026-03-08T05:00:00Z', account='OTHER')
        report = frame('calendar', *month)
        group = next(x for x in report['groups'] if (x['account'], x['currency']) == ('SIM', 'USD'))
        self.assertEqual([(x['day'], x['count']) for x in group['days']],
                         [('2026-03-07', 1), ('2026-03-08', 2), ('2026-03-09', 1)])
        self.assertEqual(group['totals'], dict(count=4, gross='0.00000012', fees='0.00000004', net='0.00000008'))
        self.assertEqual(len(report['groups']), 3)
        args = ('--day', '2026-03-08', '--account-label', 'SIM', '--currency', 'USD')
        day = frame('calendar', *month, *args)
        self.assertEqual(day['totals']['net'], '0.00000004')
        self.assertEqual([r['notes'] for r in day['trades']], ['synthetic note'] * 2)
        self.assertFalse(day['has_more'])
        self.assertEqual(frame('calendar', *month, *args, workspace='other')['totals']['count'], 0)
        utc = frame('calendar', '--month', '2026-03', '--basis', 'UTC', *args)
        self.assertEqual([r['timestamp'] for r in utc['trades']],
                         ['2026-03-08T04:59:59.000000+00:00', '2026-03-08T05:00:00.000000+00:00'])
        # Nov 1's repeated Eastern 01:30 labels share a date but distinct UTC times.
        record('2026-11-01T01:30:00-04:00')
        record('2026-11-01T01:30:00-05:00')
        fall = frame('calendar', '--month', '2026-11', '--basis', 'ET',
                     '--day', '2026-11-01', '--account-label', 'SIM', '--currency', 'USD')
        self.assertEqual([r['timestamp'][:16] for r in fall['trades']], ['2026-11-01T05:30', '2026-11-01T06:30'])

    def test_journal_calendar_day_page_totals_remain_complete(self):
        file = self.data.parent / 'many-trades.csv'
        with file.open('w', newline='') as stream:
            writer = csv.writer(stream)
            writer.writerow(('timestamp','symbol','side','quantity','gross_pnl','fees','currency','external_id'))
            writer.writerows(('2026-01-05T01:00:00Z','MNQ','long','1','1.01','0.01','USD', f'fixture-{i}')
                             for i in range(26))
        self.command('import-csv', 'trade', flags=('--file', str(file), '--origin', 'local'))
        args = ('--month','2026-01','--basis','UTC','--day','2026-01-05','--account-label','','--currency','USD')
        first = self.command('calendar', 'trade', flags=args)
        tail = self.command('calendar', 'trade', flags=(*args, '--offset', '25'))
        self.assertEqual((len(first['trades']), len(tail['trades'])), (25, 1))
        self.assertTrue(first['has_more'])
        self.assertFalse(tail['has_more'])
        self.assertEqual(first['totals'], tail['totals'])
        self.assertEqual(tail['totals']['net'], '26')

    def test_ambiguous_legacy_metadata_fails_closed(self):
        self.trade(1, '3', '0')
        db = sqlite3.connect(next(self.data.glob('*.sqlite3')))
        try:
            row_id, raw = db.execute('select id,body from entries').fetchone()
            raw = json.loads(raw)
            raw['timestamp'] = '2026-01-05T10:00:00'
            db.execute('update entries set body=? where id=?', (json.dumps(raw), row_id))
            db.commit()
            self.assertIn('UTC offset', self.command('analytics', 'trade', failing=True))
            raw['timestamp'] = '2026-01-05T10:00:01-05:00'
            raw.pop('fees')
            db.execute('update entries set body=? where id=?', (json.dumps(raw), row_id))
            db.commit()
            self.assertIn('fees', self.command('analytics', 'trade', failing=True))
        finally:
            db.close()
