import csv
from contextlib import closing
import hashlib
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace

SCRIPT = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-ledger/scripts/ledger_store.py'
HEADER = ('Trade number', 'Instrument', 'Account', 'Market pos.', 'Qty', 'Entry price', 'Exit price',
          'Entry time', 'Exit time', 'Profit', 'Commission', 'Clearing Fee', 'Exchange Fee', 'IP Fee', 'NFA Fee')
BASE = ('1', 'MNQ 03-27', 'SYNTHETIC-A', 'Long', '2', '22300.25', '22310.75',
        '12/22/2026 9:30:00 AM', '12/22/2026 9:33:00 AM', '$1,234.12345678', '$2.10', '0.1', '0.2', '0.05', '0.02')
OPTIONS = dict(namespace='synthetic-connection', zone='America/New_York', time_format='us-12h',
               currency='USD', profit_basis='net', fees='itemized')


class NT8Import(unittest.TestCase):
    def setUp(self):
        sandbox = tempfile.TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name)

    def put(self, rows, name='initial.csv', stable=True):
        path = self.root / name
        with path.open('w', newline='', encoding='utf-8-sig') as out:
            writer = csv.writer(out)
            writer.writerow(HEADER + (('Pono Stable Trade ID',) if stable else ()))
            writer.writerows(rows)
        return path

    def run_tool(self, command, selected=None, *, options=OPTIONS, want=0, flags=(), workspace='testing'):
        scope = ['--data-root', str(self.root / 'store'), '--account-id', 'local', '--workspace-id', workspace]
        args = [command, '--kind', 'trade', *flags]
        if selected:
            args += ['--file', str(selected), '--origin', 'local', '--nt8-options', json.dumps(options)]
        result = subprocess.run([sys.executable, str(SCRIPT), *scope, *args], text=True, capture_output=True)
        self.assertEqual(result.returncode, want, result.stderr)
        return result.stderr if want else json.loads(result.stdout)

    def test_analytics_source_identity_and_legacy_recovery(self):
        for namespace, profit in [('alpha', '100'), ('beta', '-100')]:
            b = list(BASE)
            b[2], b[9] = 'SIM', profit
            p = self.put([tuple(b) + ('same',)])
            options = {**OPTIONS, 'namespace': namespace, 'zone': 'UTC'}
            self.assertEqual(self.run_tool('import-csv', p, options=options)['imported'], 1)
            self.assertEqual(self.run_tool('import-csv', p, options=options)['duplicates'], 1)
        def analytics():
            return {g['identity']: g for g in self.run_tool('analytics')['groups']}
        groups = analytics()
        self.assertEqual([(groups[k]['net_pnl'], groups[k]['max_drawdown']) for k in ('nt8:alpha','nt8:beta')],
                         [('100','0'),('-100','100')])
        month = ('--month','2026-12','--basis','UTC')
        for key, amount in [('nt8:alpha','100'),('nt8:beta','-100')]:
            day = self.run_tool('calendar', flags=(*month,'--day','2026-12-22','--account-label','SIM',
                                                 '--currency','USD','--identity',key))
            self.assertEqual([r['net'] for r in day['trades']], [amount])
        self.assertEqual(len(self.run_tool('calendar', flags=month)['groups']), 2)
        self.assertEqual(self.run_tool('calendar', flags=month, workspace='other')['groups'], [])
        native_db = next((self.root / 'store').glob('*.sqlite3'))
        # Portable CSV keeps the external IDs, but deliberately omits trusted
        # source provenance. A cross-workspace restore must not guess accounts.
        export = self.root / 'portable.csv'
        self.assertEqual(self.run_tool('export-csv', flags=('--file', str(export)))['exported'], 2)
        self.assertEqual(self.run_tool('import-csv', flags=('--file', str(export), '--origin', 'local'),
                                       workspace='restored')['imported'], 2)
        restored = self.run_tool('analytics', workspace='restored')['groups']
        self.assertEqual(len(restored), 1)
        self.assertEqual((restored[0]['identity'], restored[0]['net_pnl'], restored[0]['count']), ('unknown', '0', 2))
        self.assertIsNone(restored[0]['max_drawdown'])
        self.assertEqual(restored[0]['equity'], [])
        # Simulate rows predating the source-account stamp and one renamed legacy label.
        with closing(sqlite3.connect(native_db)) as db, db:
            for id_, body, source in db.execute('SELECT id,body,source FROM entries').fetchall():
                source, body = json.loads(source), json.loads(body)
                provenance = source['provider_provenance']
                del provenance['source_account']
                if provenance['settings']['namespace'] == 'beta':
                    body['account'] = 'Changed'
                db.execute('UPDATE entries SET body=?,source=? WHERE id=?',(json.dumps(body),json.dumps(source),id_))
        self.assertEqual(set(analytics()), {'nt8:alpha','unknown'})
        self.assertEqual(analytics()['unknown']['account'], 'Changed')
        self.assertIsNone(analytics()['unknown']['max_drawdown'])
        self.assertEqual(analytics()['unknown']['equity'], [])
        self.assertEqual(analytics()['unknown']['equity_point_count'], 0)

    def test_cross_kind_windows_ctime_and_same_kind_mutations(self):
        sys.path.insert(0, str(SCRIPT.parent))
        self.addCleanup(sys.path.pop, 0)
        import ledger_store as store
        p = self.put([BASE + ('id-only',)])
        original = hashlib.sha256(p.read_bytes()).hexdigest()
        path_identity = (1, 7, p.stat().st_size, 11, 20)
        fd_identity = (1, 7, p.stat().st_size, 11, 11)
        # path, raw fd/path, after-hash fd/path, decoded fd/path,
        # after-decode fd/path. Unlike ctime values are normal on Windows.
        snapshots = [path_identity, fd_identity, path_identity,
                     fd_identity, path_identity, fd_identity, path_identity,
                     fd_identity, path_identity]
        with patch.object(store, 'os', SimpleNamespace(name='nt', fstat=store.os.fstat)), patch.object(store, 'file_identity', side_effect=snapshots):
            rows = list(store.nt8_rows(p, OPTIONS))
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0][-1]['sha256'], original)
        # Ctime-only changes in same-kind snapshots must still fail at every
        # hashing/decoding guard, as must a device/inode/size/mtime change.
        for index in (2, 3, 4, 5, 6, 7, 8):
            for field in (0, 1, 2, 3, 4):
                with self.subTest(snapshot=index, field=field):
                    changed = snapshots.copy()
                    value = list(changed[index])
                    value[field] += 1
                    changed[index] = tuple(value)
                    with patch.object(store, 'os', SimpleNamespace(name='nt', fstat=store.os.fstat)), patch.object(store, 'file_identity', side_effect=changed):
                        with self.assertRaisesRegex(ValueError, 'CSV changed'):
                            list(store.nt8_rows(p, OPTIONS))
        with patch.object(store, 'os', SimpleNamespace(name='posix', fstat=store.os.fstat)), patch.object(store, 'file_identity', side_effect=snapshots):
            with self.assertRaisesRegex(ValueError, 'CSV changed'):
                list(store.nt8_rows(p, OPTIONS))

    def test_native_exact_ledger_and_stable_duplicates(self):
        p = self.put([BASE + ('close-part-1',), BASE + ('close-part-2',)])
        preview = self.run_tool('preview-import', p)
        self.assertEqual((preview['imported'], preview['unmapped']), (2, 0))
        row = preview['sample'][0]
        self.assertEqual((row['net_pnl'], row['gross_pnl'], row['fees']), ('1234.12345678', '1236.59345678', '2.47'))
        self.assertEqual(row['timestamp'], '2026-12-22T14:33:00.000000+00:00')
        self.assertEqual(self.run_tool('list')['total'], 0)
        self.assertEqual(self.run_tool('import-csv', p)['imported'], 2)
        fresh = self.put([('999', *BASE[1:], 'close-part-2')], 'overlap.csv')
        self.assertEqual(self.run_tool('import-csv', fresh)['duplicates'], 1)
        correction = self.put([BASE + ('another',), (*BASE[:9], '11.22', *BASE[10:], 'close-part-1')], 'changed.csv')
        self.assertIn('different data', self.run_tool('import-csv', correction, want=2))
        store = self.run_tool('list')
        self.assertEqual(store['total'], 2)
        source = store['records'][0]['source']['provider_provenance']
        self.assertEqual(source['raw_commission'], '$2.10')
        self.assertEqual(len(source['sha256']), 64)

    def test_without_id_is_preview_only_and_distinct_accounts_are_distinct(self):
        p = self.put([BASE], stable=False)
        self.assertEqual(self.run_tool('preview-import', p)['unmapped'], 1)
        self.assertIn('stable trade ids', self.run_tool('import-csv', p, want=2).lower())
        p = self.put([BASE + ('same-id',), (*BASE[:2], 'SYNTHETIC-B', *BASE[3:], 'same-id')])
        self.assertEqual(self.run_tool('import-csv', p)['imported'], 2)

    def test_dst_requires_offset_when_clock_repeats_or_skips(self):
        for local in ('11/01/2026 1:10:00 AM', '03/08/2026 2:10:00 AM'):
            p = self.put([(*BASE[:7], local, local, *BASE[9:], 'dst')])
            self.assertIn('Ambiguous or nonexistent', self.run_tool('preview-import', p, want=2))
        row = (*BASE[:7], '2026-11-01T01:10:00-04:00', '2026-11-01T01:10:00-05:00', *BASE[9:], 'dst')
        p = self.put([row])
        out = self.run_tool('preview-import', p)['sample'][0]
        self.assertIn('T05:10', out['entry_timestamp'])
        self.assertIn('T06:10', out['timestamp'])

    def test_wrong_fee_mode_and_duplicate_stable_id_stop(self):
        p = self.put([BASE + ('same',), BASE + ('same',)])
        self.assertIn('Duplicate stable trade ID', self.run_tool('preview-import', p, want=2))
        self.assertIn('fee columns are present',
                      self.run_tool('preview-import', p, want=2, options={**OPTIONS, 'fees': 'commission-only'}))


if __name__ == '__main__':
    unittest.main()
