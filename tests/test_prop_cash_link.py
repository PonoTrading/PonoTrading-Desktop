import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / 'overlay/skills/finance/pono-ledger/scripts'
STAMP = '2026-12-22T10:00:00-05:00'


class CashLinkTest(unittest.TestCase):
    def setUp(self):
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.store = Path(work.name) / 'store'
        plan = self.prop('create-template', record=dict(name='Test', firm='Generic', phase='evaluation', currency='USD',
                         starting_balance='50000', drawdown_mode='static', drawdown_amount='2000', breach_at_touch=True))
        self.account = self.prop('create-account', '--id', plan['template_id'], '--version', '1',
                                 record=dict(label='SIM', opened_at=STAMP, status='active'))['id']

    def run_script(self, script, action, *flags, record=None, account='test', workspace='one', fail=False):
        out = subprocess.run([sys.executable, '-B', SCRIPTS / script, '--data-root', self.store,
                              '--account-id', account, '--workspace-id', workspace, action, *flags],
                             input=json.dumps(record), capture_output=True, text=True)
        self.assertEqual(out.returncode, 2 if fail else 0, out.stderr)
        if fail:
            self.assertEqual(out.stdout, '')
            return out.stderr
        return json.loads(out.stdout)

    def prop(self, *args, **kwargs):
        return self.run_script('prop_accounts.py', *args, **kwargs)

    def ledger(self, action, kind, *flags, **kwargs):
        return self.run_script('ledger_store.py', action, '--kind', kind, *flags, **kwargs)

    def cash(self, kind='payout'):
        body = dict(type=kind, timestamp=STAMP)
        if kind == 'snapshot':
            body.update(balance='50000')
        else:
            body.update(amount='0.12345678')
        if kind == 'payout':
            body.update(gross_amount='1.88')
        return self.prop('add-event', '--id', self.account, record=body)['id']

    def entry(self, kind='income', currency='USD', amount='0.12345678', account='test', workspace='one'):
        body = dict(date='2026-12-22', description='Synthetic', category='Prop', amount=amount, currency=currency)
        return self.ledger('create', kind, record=body, account=account, workspace=workspace)['record']

    def status(self, event, *flags, **kwargs):
        return self.prop('cash-status', '--id', event, *flags, **kwargs)

    def link(self, event, row, **kwargs):
        return self.prop('link-cash', '--id', event, '--entry-id', row['id'], '--revision',
                         str(row['revision']), **kwargs)

    def test_payout_selects_net_and_id_not_amount_only(self):
        event = self.cash()
        another = self.cash()
        first = self.entry()
        second = self.entry()
        wrong = [self.entry('expense'), self.entry(currency='JPY'), self.entry(amount='1.88')]
        self.assertEqual({r['id'] for r in self.status(event)['candidates']}, {first['id'], second['id']})
        for row in wrong:
            self.assertIn('does not match', self.link(event, row, fail=True))
        self.assertEqual(self.link(event, first), {'linked': True, 'already_linked': False})
        self.assertTrue(self.link(event, first)['already_linked'])
        self.assertIn('conflicts', self.link(event, second, fail=True))
        self.assertIn('conflicts', self.link(another, first, fail=True))
        self.assertEqual(self.status(another)['candidates'][0]['id'], second['id'])
        self.assertEqual(self.status(event)['linked']['id'], first['id'])
        self.assertEqual(self.ledger('list', 'income')['totals_by_currency']['USD']['amount'], '2.12691356')
        self.assertEqual(self.prop('risk', '--id', self.account)['total_actual_payouts'], '0.24691356')

    def test_fee_scope_update_unlink_and_both_deletions(self):
        event = self.cash('fee')
        row = self.entry('expense')
        foreign = self.entry('expense', workspace='two')
        self.assertIn('not found', self.link(event, foreign, fail=True))
        self.assertIn('not found', self.status(event, workspace='two', fail=True))
        self.assertEqual(self.status(event)['kind'], 'expense')
        self.link(event, row)
        record = dict(date='2026-12-22', description='Synthetic', category='Prop', amount='1', currency='USD')
        updated = self.ledger('update','expense', '--id', row['id'], '--revision', '1', record=record)['record']
        self.assertEqual(updated['revision'], 2)
        self.assertEqual(self.status(event)['state'], 'changed')
        self.assertIn('changed', self.link(event, row, fail=True))
        self.assertTrue(self.prop('unlink-cash','--id',event,'--entry-id',row['id'])['unlinked'])
        self.assertFalse(self.prop('unlink-cash','--id',event,'--entry-id',row['id'])['unlinked'])
        other = self.entry('expense')
        self.link(event, other)
        self.ledger('delete', 'expense', '--id', other['id'], '--revision', '1')
        self.assertEqual(self.status(event)['state'], 'unlinked')
        final = self.entry('expense')
        self.link(event, final)
        self.prop('delete-event', '--id', event)
        self.assertIn('not found', self.status(event, fail=True))
        self.assertEqual(self.status(self.cash('fee'))['candidates'][0]['id'], final['id'])
        self.assertIn('Only actual fees or payouts', self.status(self.cash('snapshot'), fail=True))


if __name__ == '__main__':
    unittest.main()
