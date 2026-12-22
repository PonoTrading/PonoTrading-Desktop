"""Synthetic native prop account lifecycle and exact risk math."""
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / 'skills/finance/pono-ledger/scripts'
sys.path.insert(0, str(SCRIPT))
import prop_accounts as prop
from ledger_store import scoped_db, transaction

DAY0='2026-12-22T13:00:00Z'
DAY1='2026-12-22T14:00:00Z'
DAY2='2026-12-22T15:00:00Z'
DAY3='2026-12-22T16:00:00Z'


class PropAccountTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.db=scoped_db(self.root,'acct','workspace')
        self.addCleanup(self.db.close)
        prop.initialize(self.db)

    def sample(self, mode='eod-trailing', **extra):
        return dict(name='Generic evaluation',firm='Example',phase='evaluation',currency='USD',
                    starting_balance='50000',drawdown_mode=mode,drawdown_amount='2000',
                    breach_at_touch=True,profit_target='3000', **extra)

    def setup_account(self, mode='eod-trailing', **extra):
        t=prop.create_template(self.db,self.sample(mode,**extra))
        a=prop.create_account(self.db,t['template_id'],1,dict(label='Sample only',status='active',opened_at=DAY0))
        return t,a

    def observe(self,a,when,balance,**extra):
        return prop.add_event(self.db,a['id'],dict(type='snapshot',timestamp=when,balance=balance,**extra))

    def test_templates_version_and_immutable_pinned_account(self):
        with transaction(self.db,write=True):
            t,a=self.setup_account(drawdown_cap='50000')
            revised=self.sample('static')
            prop.revise_template(self.db,t['template_id'],1,revised)
            self.assertEqual(prop.account(self.db,a['id'])['version'],1)
            self.assertEqual(prop.get_version(self.db,t['template_id'],1)['drawdown_mode'],'eod-trailing')
            self.assertEqual(prop.get_version(self.db,t['template_id'],2)['drawdown_mode'],'static')
            with self.assertRaisesRegex(ValueError,'reload'):
                prop.revise_template(self.db,t['template_id'],1,revised)

    def test_eod_floor_only_advances_on_eod_and_caps(self):
        with transaction(self.db,write=True):
            _,a=self.setup_account(drawdown_cap='50000',daily_loss_limit='1000')
            initial=prop.risk(self.db,a['id'])
            self.assertIsNone(initial['observed_drawdown_room'])
            self.assertIsNone(initial['observed_daily_limit_touch'])
            self.observe(a,DAY1,'53000',eod=False)
            self.assertEqual(prop.risk(self.db,a['id'])['observed_floor'],'48000')
            self.observe(a,DAY2,'52500',eod=True,session_start_equity='53000')
            result=prop.risk(self.db,a['id'])
            self.assertEqual(result['observed_floor'],'50000')
            self.assertEqual(result['observed_drawdown_room'],'2500')
            self.assertEqual(result['observed_daily_loss_room'],'500')
            self.observe(a,DAY3,'50000',session_start_equity='52500')
            result=prop.risk(self.db,a['id'])
            self.assertTrue(result['observed_drawdown_breach'])
            self.assertTrue(result['observed_daily_limit_touch'])
            self.assertEqual(result['eligibility'].split(';')[0],'not determined')

    def test_static_intraday_trailing_and_cash_are_distinct(self):
        with transaction(self.db,write=True):
            _,a=self.setup_account('static')
            self.observe(a,DAY1,'54500')
            self.observe(a,DAY2,'51000')
            prop.add_event(self.db,a['id'],dict(type='fee',timestamp=DAY1,amount='49.99'))
            prop.add_event(self.db,a['id'],dict(type='payout',timestamp=DAY2,amount='90.01',gross_amount='100.00'))
            result=prop.risk(self.db,a['id'])
            self.assertEqual(result['observed_floor'],'48000')
            self.assertEqual(result['net_cash'],'40.02')
            self.assertEqual(result['base_profit_target_remaining'],'2000')
            self.assertFalse(result['observed_drawdown_breach'])
            _,b=self.setup_account('intraday-trailing')
            self.observe(b,DAY1,'54500')
            self.observe(b,DAY2,'51000')
            result=prop.risk(self.db,b['id'])
            self.assertEqual(result['observed_floor'],'52500')
            self.assertTrue(result['observed_drawdown_breach'])

    def test_lifecycle_and_payout_after_closing(self):
        with transaction(self.db,write=True):
            t,a=self.setup_account()
            body=dict(a['body'],status='passed',closed_at=DAY2)
            prop.update_account(self.db,a['id'],1,body)
            with self.assertRaisesRegex(ValueError,'reload'):
                prop.update_account(self.db,a['id'],1,body)
            with self.assertRaisesRegex(ValueError,'reopened'):
                prop.update_account(self.db,a['id'],2,dict(body,status='active',closed_at=None))
            with self.assertRaisesRegex(ValueError,'outside'):
                self.observe(a,DAY3,'52000')
            prop.add_event(self.db,a['id'],dict(type='payout',timestamp=DAY3,amount='100'))
            funded=dict(self.sample(),phase='sim-funded',starting_balance='0',profit_target=None)
            ft=prop.create_template(self.db,funded)
            successor=prop.create_account(self.db,ft['template_id'],1,
                      dict(label='Funded successor',status='active',opened_at=DAY3,predecessor=a['id']))
            self.assertEqual(successor['body']['predecessor'],a['id'])
            self.assertEqual(prop.risk(self.db,a['id'])['total_actual_payouts'],'100')

    def test_roundtrip_scopes_and_restore_conflicts(self):
        with transaction(self.db,write=True):
            _,a=self.setup_account()
            self.observe(a,DAY1,'51000')
            original=prop.archive(self.db)
        other=scoped_db(self.root,'acct','other-workspace')
        self.addCleanup(other.close); prop.initialize(other)
        self.assertEqual(prop.archive(other)['accounts'],[])
        with transaction(other,write=True):
            self.assertTrue(prop.import_archive(other,original)['imported'])
            self.assertEqual(prop.archive(other),original)
            self.assertTrue(prop.import_archive(other,original)['identical'])
            with self.assertRaisesRegex(ValueError,'conflicting'):
                prop.import_archive(other,dict(original,events=[]))
            self.assertEqual(prop.archive(other),original)

    def test_verified_named_variants_and_floor_math(self):
        presets={x['name']: x for x in prop.examples()}
        self.assertEqual(len(presets),14)
        def match(prefix):
            return next(x for k,x in presets.items() if k.startswith(prefix))
        apex=match('Apex EOD $50K evaluation — Rithmic')
        tradovate=match('Apex EOD $50K evaluation — Tradovate')
        tpt=match('Take Profit Trader Classic')
        tpt_intraday=match('Take Profit Trader Intraday')
        select=match('Tradeify SELECT $50K evaluation (40%')
        select30=match('Tradeify SELECT $50K evaluation (30%')
        lucid=match('LucidPro $50K evaluation (DLL ON)')
        lucid_off=match('LucidPro $50K evaluation (DLL OFF)')
        rapid=match('MyFundedFutures Rapid $50K Live')
        self.assertEqual((apex['drawdown_cap'],tradovate['drawdown_cap']),('53000',None))
        self.assertEqual((apex['daily_loss_limit'],apex['consistency_percent'],apex['minimum_trading_days']),('1000',None,None))
        self.assertEqual((tpt['drawdown_mode'],tpt_intraday['drawdown_mode'],tpt['drawdown_cap']),('eod-trailing','intraday-trailing','50000'))
        self.assertEqual((select['consistency_percent'],select['minimum_trading_days'],select30['consistency_percent'],select30['minimum_trading_days']),('40',3,'30',4))
        self.assertIsNone(select['drawdown_cap'])
        self.assertEqual((lucid['daily_loss_limit'],lucid_off['daily_loss_limit'],lucid['drawdown_cap']),('1200',None,'50100'))
        self.assertEqual((rapid['phase'],rapid['starting_balance'],rapid['drawdown_cap'],rapid['payout_split_percent']),('live-funded','0','0','90'))
        for x in (apex,tradovate,tpt,tpt_intraday,select,select30,lucid,lucid_off,rapid):
            self.assertEqual(x['source_kind'],'official-reference')
            self.assertEqual(x['source_checked'],'2026-12-22')
            self.assertTrue(x['official_source'].startswith('https://'))
            self.assertTrue(x['breach_at_touch'])
            self.assertIsNone(x['setup_fee'])
            self.assertIsNone(x['recurring_fee'])
            self.assertIsNone(x['payout_minimum'])
        def account_for(template):
            t=prop.create_template(self.db,template)
            return prop.create_account(self.db,t['template_id'],1,dict(label='Synthetic '+template['firm'],status='active',opened_at=DAY0))
        with transaction(self.db,write=True):
            for variant,expected in ((apex,'53000'),(tradovate,'54000'),(tpt,'50000'),(select,'54000'),(lucid,'50100')):
                a=account_for(variant)
                self.observe(a,DAY1,'56000',eod=True)
                self.assertEqual(prop.risk(self.db,a['id'])['observed_floor'],expected,variant['name'])
                self.observe(a,DAY2,expected)
                self.assertTrue(prop.risk(self.db,a['id'])['observed_drawdown_breach'],variant['name'])
            a=account_for(tpt_intraday)
            self.observe(a,DAY1,'51500')
            self.assertEqual(prop.risk(self.db,a['id'])['observed_floor'],'49500')
            self.observe(a,DAY2,'49500')
            self.assertTrue(prop.risk(self.db,a['id'])['observed_drawdown_breach'])
            a=account_for(rapid)
            self.observe(a,DAY1,'2300',eod=True)
            self.assertEqual(prop.risk(self.db,a['id'])['observed_floor'],'0')
            self.observe(a,DAY2,'0')
            self.assertTrue(prop.risk(self.db,a['id'])['observed_drawdown_breach'])

    def test_validate_examples_and_unverified_edits(self):
        examples=prop.examples()
        top=next(x for x in examples if x['firm']=='Topstep')
        self.assertEqual(top['phase'],'evaluation')
        self.assertIsNone(top['daily_loss_limit'])
        self.assertIsNone(top['setup_fee'])
        self.assertEqual(top['source_checked'],'2026-12-22')
        with transaction(self.db,write=True):
            t=prop.create_template(self.db,top)
            v=prop.revise_template(self.db,t['template_id'],1,dict(top,profit_target='4000'))
            self.assertEqual(v['body']['source_kind'],'user-defined')
            with self.assertRaises(ValueError):
                prop.template_body(dict(top,payout_split_percent='101'))


if __name__=='__main__':
    unittest.main()
