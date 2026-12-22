import csv
import json
import runpy
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-ledger/scripts/ledger_store.py'
TRADE = dict(timestamp='2026-12-22T09:30:00-05:00', symbol='MNQH27', side='long',
             quantity='2', gross_pnl='3.10000001', fees='0.30000001',
             currency='USD', notes='one trade')
EXPENSE = dict(date='2026-12-22', description='Market data', category='Tools',
               amount='12.34', currency='USD')
COLUMNS = 'timestamp,symbol,side,quantity,gross_pnl,fees,currency,notes,external_id\n'
ROW = '2026-12-22T09:30:00-05:00,MNQH27,long,2,3.10000001,0.30000001,USD,one trade,'


class StoreTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = self.root / 'scoped'

    def run_cli(self, op, *args, kind='trade', data=None, account='local-a', workspace='work-1'):
        return subprocess.run([sys.executable, str(SCRIPT), '--data-root', str(self.data),
                               '--account-id', account, '--workspace-id', workspace,
                               op, '--kind', kind, *map(str, args)],
                              input=json.dumps(data) if data is not None else None,
                              capture_output=True, text=True)

    def payload(self, call):
        self.assertEqual(call.returncode, 0, call.stderr)
        return json.loads(call.stdout)

    def reject(self, call, error):
        self.assertEqual(call.returncode, 2, call.stderr)
        self.assertIn(error, call.stderr)
        self.assertFalse(call.stdout)

    def put_csv(self, content, name='sample.csv'):
        file = self.root / name
        file.write_text(content, encoding='utf-8-sig')
        return file

    def imp(self, path, *args, op='import-csv', **kwargs):
        return self.run_cli(op, '--file', path, '--origin', 'local', *args, **kwargs)

    def test_durable_crud_revision_scope_and_exact_net(self):
        item = self.payload(self.run_cli('create', data=TRADE))['record']
        id_ = item['id']
        self.assertEqual(item['net_pnl'], '2.8')
        self.assertEqual(item['timestamp'], '2026-12-22T14:30:00.000000+00:00')
        self.assertEqual(item['revision'], 1)
        self.assertEqual(self.payload(self.run_cli('list'))['records'][0]['id'], id_)
        for scope in ({'account': 'local-b'}, {'workspace': 'work-2'}):
            self.assertEqual(self.payload(self.run_cli('list', **scope))['total'], 0)
            self.reject(self.run_cli('delete', '--id', id_, '--revision', 1, **scope), 'not found')
        new = self.payload(self.run_cli('update', '--id', id_, '--revision', 1,
                                        data={**TRADE, 'notes': 'edited'}))['record']
        self.assertEqual(new['revision'], 2)
        self.assertEqual(new['source']['origin'], 'manual')
        self.assertEqual(new['created_at'], item['created_at'])
        self.reject(self.run_cli('delete', '--id', id_, '--revision', 1), 'Record changed')
        self.assertTrue(self.payload(self.run_cli('delete', '--id', id_, '--revision', 2))['deleted'])
        self.assertEqual(self.payload(self.run_cli('list'))['records'], [])

    def test_separate_business_directions_and_totals_are_scope_wide(self):
        for obj in (EXPENSE, {**EXPENSE, 'amount': '0.01'}, {**EXPENSE, 'currency': 'EUR'}):
            self.payload(self.run_cli('create', data=obj, kind='expense'))
        self.payload(self.run_cli('create', data=EXPENSE, kind='income'))
        out = self.payload(self.run_cli('list', '--limit', 1, kind='expense'))
        self.assertEqual(len(out['records']), 1)
        self.assertEqual(out['total'], 3)
        self.assertEqual(out['totals_by_currency'], {'EUR': {'amount': '12.34', 'count': 1},
                                                     'USD': {'amount': '12.35', 'count': 2}})
        self.assertEqual(self.payload(self.run_cli('list', kind='income'))['total'], 1)

    def test_preview_dedupe_distinct_external_ids_and_failure_atomicity(self):
        path = self.put_csv(COLUMNS + ROW + 'fill-a\n' + ROW + 'fill-b\n')
        p = self.payload(self.imp(path, op='preview-import'))
        self.assertEqual((p['preview'], p['imported']), (True, 2))
        self.assertEqual(self.payload(self.run_cli('list'))['total'], 0)
        self.assertEqual(self.payload(self.imp(path))['imported'], 2)
        self.assertEqual(self.payload(self.imp(path))['duplicates'], 2)
        path = self.put_csv(COLUMNS + ROW + 'fill-c\n' +
                            ROW.replace('3.10000001', '4') + 'fill-a\n')
        self.reject(self.imp(path), 'different data')
        self.assertEqual(self.payload(self.run_cli('list'))['total'], 2)
        path = self.put_csv(COLUMNS + ROW + '\n' + ROW + '\n')
        self.assertEqual(self.payload(self.imp(path))['duplicates'], 2)

    def test_native_formula_shield_round_trip_scope_and_no_overwrite(self):
        body = {**EXPENSE, 'description': '=1+2', 'category': '-Cell', 'notes': "'Apostrophe"}
        item = self.payload(self.run_cli('create', data=body, kind='expense'))['record']
        path = self.root / 'export.csv'
        output = self.payload(self.run_cli('export-csv', '--file', path, kind='expense'))
        self.assertEqual(output, {'exported': 1})
        before = path.read_bytes()
        with path.open(encoding='utf-8-sig', newline='') as f:
            row = next(csv.DictReader(f))
        self.assertEqual(row['description'], "'=1+2")
        self.assertEqual(row['category'], "'-Cell")
        self.assertEqual(row['notes'], "''Apostrophe")
        self.reject(self.run_cli('export-csv', '--file', path, kind='expense'), 'never overwritten')
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(self.payload(self.imp(path, kind='expense'))['duplicates'], 1)
        self.reject(self.imp(path, kind='income'), 'record kind does not match')
        self.assertEqual(self.payload(self.imp(path, kind='expense', workspace='work-2'))['imported'], 1)
        copy = self.payload(self.run_cli('list', kind='expense', workspace='work-2'))['records'][0]
        self.assertEqual(copy['id'], item['id'])
        self.assertEqual(copy['description'], body['description'])
        self.assertEqual(copy['notes'], body['notes'])
        self.assertEqual(copy['source']['origin'], 'local')
        self.assertEqual(copy['source']['original']['origin'], 'manual')

    def test_all_record_types_reopen_and_restore_into_fresh_profile(self):
        records = [('trade', TRADE), ('expense', EXPENSE),
                   ('income', {**EXPENSE, 'description': 'Payout', 'amount': '98.76'})]
        for kind, item in records:
            original = self.payload(self.run_cli('create', data=item, kind=kind))['record']
            reopened = self.payload(self.run_cli('list', kind=kind))
            self.assertEqual(reopened['records'][0]['id'], original['id'])
            export = self.root / f'{kind}-backup.csv'
            self.assertEqual(self.payload(self.run_cli('export-csv', '--file', export, kind=kind)), {'exported': 1})
            before = self.payload(self.run_cli('list', kind=kind, account='fresh-profile'))
            self.assertEqual(before['total'], 0)
            preview = self.payload(self.imp(export, op='preview-import', kind=kind, account='fresh-profile'))
            self.assertEqual(preview['imported'], 1)
            self.assertEqual(self.payload(self.run_cli('list', kind=kind, account='fresh-profile'))['total'], 0)
            self.assertEqual(self.payload(self.imp(export, kind=kind, account='fresh-profile'))['imported'], 1)
            restored = self.payload(self.run_cli('list', kind=kind, account='fresh-profile'))
            self.assertEqual(restored['records'][0]['id'], original['id'])
            self.assertEqual(restored['totals_by_currency'], reopened['totals_by_currency'])
            self.assertEqual(self.payload(self.imp(export, kind=kind, account='fresh-profile'))['duplicates'], 1)
            self.assertEqual(self.payload(self.run_cli('list', kind=kind))['total'], 1)

    def test_only_cross_kind_windows_ctime_can_differ(self):
        mod = runpy.run_path(str(SCRIPT))
        before, opened = (1, 2, 3, 4, 5), (1, 2, 3, 4, 9)
        with patch.object(mod['os'], 'name', 'nt'):
            self.assertTrue(mod['same_open_csv'](before, opened))
            for field in range(4):
                changed = list(opened)
                changed[field] += 1
                self.assertFalse(mod['same_open_csv'](before, tuple(changed)))
        with patch.object(mod['os'], 'name', 'posix'):
            self.assertFalse(mod['same_open_csv'](before, opened))

    def test_csv_change_during_stream_is_rejected(self):
        mod = runpy.run_path(str(SCRIPT))
        path = self.put_csv(COLUMNS + ROW + 'a\n' + ROW + 'b\n')
        with self.assertRaisesRegex(ValueError, 'changed while reading'):
            rows = mod['csv_rows'](path, 'trade')
            next(rows)
            with path.open('a') as f:
                f.write('\n')
            list(rows)

    def test_validation_and_schema_version_guard(self):
        for modified, error in [({'gross_pnl': 0.1}, 'decimal string'),
                                ({'fees': '-1'}, 'nonnegative'),
                                ({'timestamp': '2026-12-22'}, 'UTC offset'),
                                ({'entry_timestamp': '2026-12-22T15:00:00Z'}, 'later'),
                                ({'hidden': 'foo'}, 'unknown')]:
            self.reject(self.run_cli('create', data={**TRADE, **modified}), error)
        self.reject(self.run_cli('list', account='../bad'), 'account ID')
        self.payload(self.run_cli('create', data=TRADE))
        path = next(self.data.glob('*.sqlite3'))
        with closing(sqlite3.connect(path)) as conn:
            conn.execute('PRAGMA user_version=99')
        self.reject(self.run_cli('list'), 'Unsupported ledger schema')
        with closing(sqlite3.connect(path)) as conn:
            self.assertEqual(conn.execute('PRAGMA user_version').fetchone()[0], 99)
            self.assertEqual(conn.execute('SELECT count(*) FROM entries').fetchone()[0], 1)

    def test_import_normalized_duplicate_header(self):
        sample = self.put_csv(COLUMNS.replace('gross_pnl', 'gross_pnl, GROSS_PNL ') + ROW + 'a\n')
        self.reject(self.imp(sample), 'Duplicate or blank')
        self.assertEqual(self.payload(self.run_cli('list'))['total'], 0)


if __name__ == '__main__':
    unittest.main()
