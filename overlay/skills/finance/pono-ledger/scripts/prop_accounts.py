"""Local prop-account templates, observed account risk, and lifecycle archive.

No broker/API calls. The user supplies recorded balance/equity snapshots and fees
or actual payouts. Missing observations never prove compliance or eligibility.
"""
import argparse
import json
import sys
import sqlite3
import uuid
from datetime import date
from decimal import Decimal, localcontext
from pathlib import Path

from ledger_store import (decimal_string, money, normalize, scoped_db, stable, string,
                          time_now, timestamp, transaction, uuid_arg, reject_json_keys)

FORMAT = 'pono-prop-accounts-v1'
MAX_INPUT = 8 * 1024 * 1024
PHASES = ('evaluation', 'sim-funded', 'live-funded', 'personal')
STATES = ('active', 'passed', 'failed', 'closed')
MODES = ('static', 'eod-trailing', 'intraday-trailing')
SCHEMA = (
    'CREATE TABLE IF NOT EXISTS prop_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)',
    '''CREATE TABLE IF NOT EXISTS prop_templates (
        id TEXT PRIMARY KEY, archived INTEGER NOT NULL CHECK(archived IN (0,1)))''',
    '''CREATE TABLE IF NOT EXISTS prop_versions (
        template_id TEXT NOT NULL REFERENCES prop_templates(id), version INTEGER NOT NULL,
        body TEXT NOT NULL, PRIMARY KEY(template_id,version))''',
    '''CREATE TABLE IF NOT EXISTS prop_accounts (
        id TEXT PRIMARY KEY, template_id TEXT NOT NULL, version INTEGER NOT NULL,
        revision INTEGER NOT NULL, body TEXT NOT NULL,
        FOREIGN KEY(template_id,version) REFERENCES prop_versions(template_id,version))''',
    '''CREATE TABLE IF NOT EXISTS prop_events (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES prop_accounts(id),
        occurrence TEXT NOT NULL, body TEXT NOT NULL)''',
    '''CREATE TABLE IF NOT EXISTS prop_cash_links (
        event_id TEXT PRIMARY KEY NOT NULL REFERENCES prop_events(id) ON DELETE CASCADE,
        entry_id TEXT UNIQUE NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        linked_at TEXT NOT NULL)''',
    'CREATE INDEX IF NOT EXISTS prop_event_order ON prop_events(account_id,occurrence,id)',
)


def initialize(db):
    with transaction(db, write=True):
        for ddl in SCHEMA:
            db.execute(ddl)
        db.execute('INSERT OR IGNORE INTO prop_meta VALUES (?,?)', ('format', FORMAT))
        if db.execute("SELECT value FROM prop_meta WHERE name='format'").fetchone()[0] != FORMAT:
            raise ValueError('Unsupported prop-account archive schema')


def exact_fields(raw, required, optional=()):
    if not isinstance(raw, dict) or set(raw) - set(required) - set(optional) or set(required) - set(raw):
        raise ValueError('Missing or unknown fields')
    return raw


def enum(value, allowed, label):
    if value not in allowed:
        raise ValueError(f'Unknown {label}')
    return value


def optional_decimal(raw, key, **kwargs):
    value = raw.get(key)
    return None if value is None else money(value, key, **kwargs)


def integer(value, name, *, minimum=1, maximum=1000000):
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError(f'{name} requires an integer from {minimum} to {maximum}')
    return value


def day(value):
    if not isinstance(value, str) or len(value) != 10:
        raise ValueError('Source check date must be YYYY-MM-DD')
    return date.fromisoformat(value).isoformat()


def template_body(raw):
    exact_fields(raw, ('name','firm','phase','currency','starting_balance','drawdown_mode','drawdown_amount',
                       'breach_at_touch'), ('drawdown_cap','daily_loss_limit','profit_target','payout_minimum',
                        'payout_split_percent','setup_fee','recurring_fee','minimum_trading_days',
                        'consistency_percent','rules_notes','official_source','source_checked','source_kind'))
    currency = string(raw['currency'], 'currency', 3).upper()
    if len(currency) != 3 or not currency.isascii() or not currency.isalpha():
        raise ValueError('Currency must be a three-letter code')
    if type(raw['breach_at_touch']) is not bool:
        raise ValueError('breach_at_touch requires true or false')
    mode = enum(raw['drawdown_mode'], MODES, 'drawdown mode')
    out = dict(name=string(raw['name'],'name',120), firm=string(raw['firm'],'firm',120),
             phase=enum(raw['phase'],PHASES,'phase'),currency=currency,
             starting_balance=money(raw['starting_balance'],'starting_balance',nonnegative=True),
             drawdown_mode=mode,drawdown_amount=money(raw['drawdown_amount'],'drawdown_amount',positive=True),
             breach_at_touch=raw['breach_at_touch'],
             drawdown_cap=optional_decimal(raw,'drawdown_cap'),
             daily_loss_limit=optional_decimal(raw,'daily_loss_limit',positive=True),
             profit_target=optional_decimal(raw,'profit_target',positive=True),
             payout_minimum=optional_decimal(raw,'payout_minimum',nonnegative=True),
             payout_split_percent=optional_decimal(raw,'payout_split_percent',nonnegative=True),
             setup_fee=optional_decimal(raw,'setup_fee',nonnegative=True),
             recurring_fee=optional_decimal(raw,'recurring_fee',nonnegative=True),
             minimum_trading_days=None if raw.get('minimum_trading_days') is None else integer(raw['minimum_trading_days'],'minimum_trading_days'),
             consistency_percent=optional_decimal(raw,'consistency_percent',positive=True),
             rules_notes=string(raw.get('rules_notes',''),'rules_notes',3000,required=False,multiline=True),
             official_source=string(raw.get('official_source',''),'official_source',1000,required=False,multiline=True),
             source_checked=None if raw.get('source_checked') is None else day(raw['source_checked']),
             source_kind=enum(raw.get('source_kind','user-defined'),('user-defined','official-reference'),'source_kind'))
    with localcontext() as c:
        c.prec=50
        if out['drawdown_cap'] is not None and (mode=='static' or Decimal(out['drawdown_cap'])<Decimal(out['starting_balance'])-Decimal(out['drawdown_amount'])):
            raise ValueError('Drawdown cap is valid only for trailing mode, at or above the initial floor')
    for key in ('payout_split_percent','consistency_percent'):
        if out[key] is not None and Decimal(out[key])>100:
            raise ValueError(f'{key} cannot exceed 100')
    if out['source_kind']=='official-reference' and (not out['official_source'].startswith('https://') or not out['source_checked']):
        raise ValueError('Official reference requires a source URL and date; not automatically re-verified')
    return out


def examples():
    base = dict(firm='Editable example (not a firm plan)',phase='evaluation',currency='USD',
                starting_balance='50000',drawdown_amount='2000',breach_at_touch=True,
                profit_target='3000',rules_notes='Illustration only: confirm the actual rules, fees and thresholds before creating your account.')
    values = [dict(base,name='Example static evaluation',drawdown_mode='static'),
              dict(base,name='Example EOD trailing evaluation',drawdown_mode='eod-trailing',drawdown_cap='50000'),
              dict(base,name='Example intraday trailing evaluation',drawdown_mode='intraday-trailing'),
              dict(base,name='Example sim-funded account',phase='sim-funded',starting_balance='0',profit_target=None,drawdown_mode='static')]
    values.append(dict(name='Topstep standard $50K Trading Combine (evaluation only)',firm='Topstep',
        phase='evaluation',currency='USD',starting_balance='50000',drawdown_mode='eod-trailing',
        drawdown_amount='2000',drawdown_cap='50000',breach_at_touch=True,profit_target='3000',
        consistency_percent='55',minimum_trading_days=2,source_kind='official-reference',
        source_checked='2026-12-22',
        official_source='https://help.topstep.com/en/articles/8284197-trading-combine-parameters\nhttps://help.topstep.com/en/articles/8284204-what-is-the-maximum-loss-limit',
        rules_notes='Standard $50K evaluation only, not Static, Labs, Challenge or funded phase. EOD floor monitored intraday, including unrealized equity. Profit target increases with best day above consistency threshold. Optional DLL depends on checkout; fee and payout terms intentionally unspecified. Confirm current checkout and all other rules; observed balances alone do not determine passing.'))
    # Dated reference snapshots, not live account eligibility engines. A null
    # cap is intentionally uncapped only where the official plan says so;
    # unknown/optional fees, payout terms and rules are explicitly noted.
    reference = dict(phase='evaluation',currency='USD',starting_balance='50000',
                     drawdown_mode='eod-trailing',drawdown_amount='2000',
                     breach_at_touch=True,profit_target='3000',
                     source_kind='official-reference',source_checked='2026-12-22')
    apex_sources = ('https://apextraderfunding.com/help-center/eod-accounts/eod-evaluations/'
                    '\nhttps://apextraderfunding.com/help-center/eod-accounts/eod-drawdown-explained/')
    for platform,cap in (('Rithmic / WealthCharts','53000'),('Tradovate',None)):
        values.append(dict(reference,name=f'Apex EOD $50K evaluation — {platform}',firm='Apex Trader Funding',
            drawdown_cap=cap,daily_loss_limit='1000',official_source=apex_sources,
            rules_notes=f'New EOD evaluation only, {platform} platform; 30 calendar days. '
                        'No minimum days (one-day pass possible), no consistency. Daily loss limit is a soft pause, '
                        'separate from hard drawdown touch with intraday enforcement. '
                        'Rithmic/WealthCharts evaluation floor stops at $53,000; Tradovate has no trailing cap. '
                        'Fees and PA activation, payout, sizing and eligibility rules require manual confirmation.'))
    tpt_drawdown='https://takeprofittraderhelp.zendesk.com/hc/en-us/articles/15170265979165-Rule-3-Stay-Within-Your-Drawdown-and-Daily-Loss-Limit'
    for label,mode,spec in (
        ('Classic','eod-trailing','https://takeprofittraderhelp.zendesk.com/hc/en-us/articles/40866438124957-Classic-Plan-Overview-Specifications'),
        ('Intraday','intraday-trailing','https://takeprofittraderhelp.zendesk.com/hc/en-us/articles/40866422052125-Intraday-Plan-Overview-Specifications')):
        values.append(dict(reference,name=f'Take Profit Trader {label} $50K Test (Nov 23+)',firm='Take Profit Trader',
            drawdown_mode=mode,drawdown_cap='50000',minimum_trading_days=3,consistency_percent='50',
            official_source=spec+'\n'+tpt_drawdown,
            rules_notes='New Test only for plans purchased on/after 2026-11-23, not the EOD-with-DLL plan or PRO/PRO+. '
                        'No daily loss limit. Floor touch hard breach; 50% consistency and minimum three trading days. '
                        'Classic trails from EOD values and Intraday trails from unrealized peaks. '
                        'Confirm actual plan price, reset/activation costs and other rules; payouts not part of Test.'))
    tradeify_sources=('https://help.tradeify.co/en/articles/12853921-select-evaluation-accounts'
                      '\nhttps://help.tradeify.co/en/articles/10495897-rules-trailing-max-drawdowns')
    for percent,days in (('40',3),('30',4)):
        values.append(dict(reference,name=f'Tradeify SELECT $50K evaluation ({percent}% consistency)',firm='Tradeify',
            drawdown_cap=None,consistency_percent=percent,minimum_trading_days=days,official_source=tradeify_sources,
            rules_notes=f'New-dashboard SELECT evaluation with {percent}% consistency only, not the prior $2,500 target, '
                        '50% add-on, Growth Gauntlet, or funded phase. No DLL and no drawdown lock on evaluation; '
                        'floor touch hard breach on net liquidation value. Select Flex/Daily payout policy chosen after passing. '
                        'Purchase price and other rules must be confirmed; payouts not modeled during evaluation.'))
    lucid_sources=('https://support.lucidtrading.com/en/articles/12890029-lucidpro-evaluation-account'
                   '\nhttps://support.lucidtrading.com/en/articles/12890136-lucidpro-drawdown'
                   '\nhttps://support.lucidtrading.com/en/articles/16226068-lucidpro-customization')
    for label,dll in (('DLL ON','1200'),('DLL OFF',None)):
        values.append(dict(reference,name=f'LucidPro $50K evaluation ({label})',firm='Lucid Trading',
            drawdown_cap='50100',daily_loss_limit=dll,minimum_trading_days=1,official_source=lucid_sources,
            rules_notes=f'LucidPro evaluation only for {label} checkout configuration; EOD drawdown locks at $50,100 '
                        'and reaching it breaches. DLL ON is a session soft pause; DLL OFF has no daily limit. '
                        'A one-day pass is possible and the evaluation article does not specify a consistency threshold. '
                        'One-time purchase, no rebilling; actual fee and remaining rules require confirmation. '
                        'Funded payout terms are different and not modeled here.'))
    values.append(dict(reference,name='MyFundedFutures Rapid $50K Live (single transitioned account)',firm='MyFundedFutures',
        phase='live-funded',starting_balance='0',drawdown_cap='0',profit_target=None,payout_split_percent='90',
        official_source='https://help.myfundedfutures.com/en/articles/13134718-understanding-rapid-live',
        rules_notes='Single Rapid $50K Live account after firm-authorized transition, not evaluation or Sim Funded. '
                    'Live balance starts at $0; EOD trailing floor caps at $0; reaching the limit closes the account. '
                    'Daily payout frequency, 90% trader profit split, no buffer requirement; minimum payout, DLL and fees '
                    'not specified in the cited Live parameters. Multiple transitioning accounts may have combined terms. '
                    'Reserve, transition, payout and trading eligibility require separate manual verification.'))
    return [template_body(v) for v in values]


def latest(db, id_):
    row=db.execute('SELECT * FROM prop_templates WHERE id=?',(uuid_arg(id_),)).fetchone()
    if not row: raise ValueError('Template not found')
    return db.execute('SELECT MAX(version) FROM prop_versions WHERE template_id=?',(id_,)).fetchone()[0], bool(row['archived'])


def get_version(db,id_,version):
    row=db.execute('SELECT body FROM prop_versions WHERE template_id=? AND version=?',(uuid_arg(id_),integer(version,'version'))).fetchone()
    if not row: raise ValueError('Template version not found')
    return json.loads(row[0])


def create_template(db,raw):
    id_=str(uuid.uuid4())
    db.execute('INSERT INTO prop_templates VALUES (?,0)',(id_,))
    body=template_body(raw)
    db.execute('INSERT INTO prop_versions VALUES (?,?,?)',(id_,1,stable(body)))
    return dict(template_id=id_,version=1,body=body)


def revise_template(db,id_,expected,raw):
    version,archived=latest(db,id_)
    if archived or version!=integer(expected,'expected_version'):
        raise ValueError('Template archived or changed; reload')
    body=template_body(raw)
    # Personal edits cannot inherit an official verification claim automatically.
    old=get_version(db,id_,version)
    if body!=old and body['source_kind']=='official-reference':
        body.update(source_kind='user-defined')
    db.execute('INSERT INTO prop_versions VALUES (?,?,?)',(id_,version+1,stable(body)))
    return dict(template_id=id_,version=version+1,body=body)


def account_body(raw):
    exact_fields(raw,('label','status','opened_at'),('predecessor','notes','closed_at'))
    status=enum(raw['status'],STATES,'account status')
    opened=timestamp(raw['opened_at'],'opened_at')
    closed=None if raw.get('closed_at') is None else timestamp(raw['closed_at'],'closed_at')
    if (status=='active') != (closed is None) or (closed is not None and closed<opened):
        raise ValueError('Account closing time must match lifecycle status and follow opening')
    return dict(label=string(raw['label'],'label',120),status=status,opened_at=opened,
                predecessor=None if raw.get('predecessor') is None else uuid_arg(raw['predecessor']),
                notes=string(raw.get('notes',''),'notes',3000,required=False,multiline=True),closed_at=closed)


def account(db,id_):
    row=db.execute('SELECT * FROM prop_accounts WHERE id=?',(uuid_arg(id_),)).fetchone()
    if not row: raise ValueError('Account not found')
    return dict(id=row['id'],template_id=row['template_id'],version=row['version'],revision=row['revision'],
                body=json.loads(row['body']))


def check_predecessor(db,id_,version,body):
    if body['predecessor']:
        prev=account(db,body['predecessor'])
        old=get_version(db,prev['template_id'],prev['version'])
        rule=get_version(db,id_,version)
        if prev['body']['status']!='passed' or prev['body']['closed_at']>body['opened_at']:
            raise ValueError('Predecessor must be recorded as passed and closed before successor')
        if old['firm']!=rule['firm'] or old['currency']!=rule['currency'] or PHASES.index(old['phase'])>=PHASES.index(rule['phase']) or rule['phase']=='personal':
            raise ValueError('Successor requires the same firm/currency and a distinct template phase')


def create_account(db,id_,version,raw):
    current,archived=latest(db,id_)
    if archived: raise ValueError('Cannot open account with archived template')
    get_version(db,id_,version)
    body=account_body(raw)
    if body['status']!='active': raise ValueError('Open as active, then record lifecycle transition')
    check_predecessor(db,id_,version,body)
    account_id=str(uuid.uuid4())
    db.execute('INSERT INTO prop_accounts VALUES (?,?,?,?,?)',(account_id,id_,version,1,stable(body)))
    return account(db,account_id)


def update_account(db,id_,revision,raw):
    old=account(db,id_)
    if old['revision']!=integer(revision,'revision'): raise ValueError('Account changed; reload')
    body=account_body(raw)
    for key in ('opened_at','predecessor'):
        if old['body'][key]!=body[key]: raise ValueError('Account origin is immutable')
    if old['body']['status']!='active' and (old['body']['status'],old['body']['closed_at'])!=(body['status'],body['closed_at']):
        raise ValueError('Closed account cannot be reopened or reassigned; create successor or new account')
    last=db.execute("SELECT MAX(occurrence) FROM prop_events WHERE account_id=? AND json_extract(body,'$.type')='snapshot'",(id_,)).fetchone()[0]
    if body['closed_at'] and last and last>body['closed_at']: raise ValueError('Closing time precedes a recorded event')
    db.execute('UPDATE prop_accounts SET revision=revision+1,body=? WHERE id=?',(stable(body),id_))
    return account(db,id_)


def delete_account(db,id_,revision):
    old=account(db,id_)
    if old['revision']!=integer(revision,'revision'):
        raise ValueError('Account changed; reload')
    if db.execute('SELECT 1 FROM prop_events WHERE account_id=? LIMIT 1',(id_,)).fetchone():
        raise ValueError('Account has recorded history; close it instead')
    if db.execute("SELECT 1 FROM prop_accounts WHERE json_extract(body,'$.predecessor')=? LIMIT 1",(id_,)).fetchone():
        raise ValueError('Account has a successor; close it instead')
    db.execute('DELETE FROM prop_accounts WHERE id=?',(id_,))
    return dict(id=id_,deleted=True)


def event_body(raw):
    exact_fields(raw,('type','timestamp'),('balance','eod','session_start_equity','amount','gross_amount','notes'))
    kind=enum(raw['type'],('snapshot','fee','payout'),'event type')
    out=dict(type=kind,timestamp=timestamp(raw['timestamp'],'timestamp'),
             notes=string(raw.get('notes',''),'notes',1000,required=False,multiline=True))
    if kind=='snapshot':
        if 'balance' not in raw or type(raw.get('eod',False)) is not bool or set(raw)&{'amount','gross_amount'}:
            raise ValueError('Snapshot requires equity balance and optional EOD/session start')
        out.update(balance=money(raw['balance'],'balance'),eod=raw.get('eod',False),
                   session_start_equity=optional_decimal(raw,'session_start_equity'))
    else:
        if 'amount' not in raw or set(raw)&{'balance','eod','session_start_equity'}:
            raise ValueError('Fee/payout requires actual cash amount, independent of equity')
        out['amount']=money(raw['amount'],'amount',positive=True)
        if kind=='payout':
            out['gross_amount']=optional_decimal(raw,'gross_amount',positive=True)
            if out['gross_amount'] is not None and Decimal(out['amount'])>Decimal(out['gross_amount']):
                raise ValueError('Actual trader payout cannot exceed gross requested amount')
        elif raw.get('gross_amount') is not None:
            raise ValueError('Gross amount belongs to payouts only')
    return out


def add_event(db,id_,raw,event_id=None):
    old=account(db,id_)
    body=event_body(raw)
    if body['timestamp']<old['body']['opened_at'] or (body['type']=='snapshot' and old['body']['closed_at'] and body['timestamp']>old['body']['closed_at']):
        raise ValueError('Event outside account lifetime')
    if body['type']=='snapshot' and db.execute("SELECT 1 FROM prop_events WHERE account_id=? AND occurrence=? AND json_extract(body,'$.type')='snapshot'",(id_,body['timestamp'])).fetchone():
        raise ValueError('Only one equity observation per timestamp; correct the existing observation explicitly')
    event_id=uuid_arg(event_id) if event_id else str(uuid.uuid4())
    db.execute('INSERT INTO prop_events VALUES (?,?,?,?)',(event_id,id_,body['timestamp'],stable(body)))
    return dict(id=event_id,account_id=id_,body=body)


def risk(db,id_):
    a=account(db,id_)
    rule=get_version(db,a['template_id'],a['version'])
    with localcontext() as c:
        c.prec=50
        start=Decimal(rule['starting_balance']); dd=Decimal(rule['drawdown_amount'])
        floor=start-dd; high=start; last=None; breach=False; count=0; fees=Decimal(0); payout=Decimal(0)
        daily=None; daily_breach=None
        def breached(value,threshold):
            return value<=threshold if rule['breach_at_touch'] else value<threshold
        for row in db.execute('SELECT body FROM prop_events WHERE account_id=? ORDER BY occurrence,id',(id_,)):
            event=json.loads(row[0])
            if event['type']=='fee':
                fees+=Decimal(event['amount']); continue
            if event['type']=='payout':
                payout+=Decimal(event['amount']); continue
            count+=1; last=Decimal(event['balance'])
            if rule['drawdown_mode']=='intraday-trailing' or (rule['drawdown_mode']=='eod-trailing' and event['eod']):
                high=max(high,last)
                candidate=high-dd
                if rule['drawdown_cap'] is not None: candidate=min(candidate,Decimal(rule['drawdown_cap']))
                floor=max(floor,candidate)
            breach=breach or breached(last,floor)
            daily=None
            if rule['daily_loss_limit'] is not None and event['session_start_equity'] is not None:
                daily=last-(Decimal(event['session_start_equity'])-Decimal(rule['daily_loss_limit']))
                daily_breach=bool(daily_breach) or daily<=0
        remaining=None if last is None else last-floor
        progress=None if last is None else last-start
        needed=None if progress is None or rule['profit_target'] is None else max(Decimal(0),Decimal(rule['profit_target'])-progress)
        d=lambda value: None if value is None else decimal_string(value)
        return dict(account_id=id_,currency=rule['currency'],observations=count,last_observed_equity=d(last),
                    observed_floor=d(floor),observed_drawdown_room=d(remaining),
                    observed_daily_loss_room=d(daily),observed_daily_limit_touch=daily_breach,
                    observed_drawdown_breach=breach if count else None,base_profit_target_remaining=d(needed),
                    total_actual_fees=d(fees),total_actual_payouts=d(payout),net_cash=d(payout-fees),
                    coverage='observations-only',eligibility='not determined; missing observations and firm rules may change outcome')


def catalog(db):
    return dict(format=FORMAT,
        templates=[dict(id=r['id'],archived=bool(r['archived'])) for r in db.execute('SELECT * FROM prop_templates ORDER BY id')],
        versions=[dict(template_id=r['template_id'],version=r['version'],body=json.loads(r['body'])) for r in db.execute('SELECT * FROM prop_versions ORDER BY template_id,version')],
        accounts=[account(db,r['id']) for r in db.execute('SELECT id FROM prop_accounts ORDER BY id')])


def paged_events(db,id_,limit,offset):
    account(db,id_)
    integer(limit,'limit',maximum=500); integer(offset,'offset',minimum=0,maximum=2147483647)
    return dict(account_id=id_,limit=limit,offset=offset,
        total=db.execute('SELECT COUNT(*) FROM prop_events WHERE account_id=?',(id_,)).fetchone()[0],
        events=[dict(id=r['id'],account_id=r['account_id'],body=json.loads(r['body'])) for r in
                db.execute('SELECT * FROM prop_events WHERE account_id=? ORDER BY occurrence DESC,id DESC LIMIT ? OFFSET ?',(id_,limit,offset))])


CASH_PAGE = 25


def cash_event(db, id_):
    event = db.execute('SELECT * FROM prop_events WHERE id=?', (uuid_arg(id_),)).fetchone()
    if event is None:
        raise ValueError('Cash event not found')
    body = event_body(json.loads(event['body'], object_pairs_hook=reject_json_keys))
    kind = {'fee': 'expense', 'payout': 'income'}.get(body['type'])
    if kind is None:
        raise ValueError('Only actual fees or payouts can be matched to the ledger')
    old = account(db, event['account_id'])
    rule = get_version(db, old['template_id'], old['version'])
    return kind, rule['currency'], body['amount']


def cash_entry(row):
    body = normalize(row['kind'], json.loads(row['body'], object_pairs_hook=reject_json_keys))
    return dict(id=row['id'], revision=row['revision'], kind=row['kind'], date=body['date'],
                description=body['description'], category=body['category'],
                currency=body['currency'], amount=body['amount'])


def matches_cash(row, expected):
    return (row['kind'], row['currency'], row['amount']) == expected


def cash_status(db, id_, offset=0):
    integer(offset, 'offset', minimum=0, maximum=2147483647)
    kind, currency, amount = expected = cash_event(db, id_)
    prior = db.execute("""SELECT entries.*, prop_cash_links.linked_at
        FROM prop_cash_links JOIN entries ON entries.id=prop_cash_links.entry_id
        WHERE event_id=?""", (id_,)).fetchone()
    result = dict(event_id=id_, kind=kind, currency=currency, amount=amount, offset=offset,
                  candidates=[], has_more=False, linked=None, state='unlinked')
    if prior:
        linked = cash_entry(prior)
        return dict(result, linked=dict(linked, linked_at=prior['linked_at']),
                    state='linked' if matches_cash(linked, expected) else 'changed')
    rows = db.execute("""SELECT entries.* FROM entries
        WHERE kind=? AND json_extract(body, '$.currency')=? AND json_extract(body, '$.amount')=?
          AND NOT EXISTS (SELECT 1 FROM prop_cash_links WHERE entry_id=entries.id)
        ORDER BY occurrence DESC,id DESC LIMIT ? OFFSET ?""", (kind, currency, amount, CASH_PAGE + 1, offset)).fetchall()
    return dict(result, candidates=[cash_entry(row) for row in rows[:CASH_PAGE]], has_more=len(rows) > CASH_PAGE)


def link_cash(db, id_, entry_id, revision):
    expected = cash_event(db, id_)
    row = db.execute('SELECT * FROM entries WHERE id=?', (uuid_arg(entry_id),)).fetchone()
    if row is None or row['kind'] not in ('expense', 'income'):
        raise ValueError('Business ledger entry not found')
    target = cash_entry(row)
    if target['revision'] != integer(revision, 'revision'):
        raise ValueError('Business ledger entry changed; review it again')
    if not matches_cash(target, expected):
        raise ValueError('Business ledger entry does not match cash direction, currency and amount')
    prior = db.execute('SELECT entry_id FROM prop_cash_links WHERE event_id=?', (id_,)).fetchone()
    if prior and prior['entry_id'] == entry_id:
        return dict(linked=True, already_linked=True)
    if prior or db.execute('SELECT 1 FROM prop_cash_links WHERE entry_id=?', (entry_id,)).fetchone():
        raise ValueError('Cash link conflicts with an existing match; unlink it explicitly first')
    db.execute('INSERT INTO prop_cash_links VALUES (?,?,?)', (id_, entry_id, time_now()))
    return dict(linked=True, already_linked=False)


def unlink_cash(db, id_, entry_id):
    cash_event(db, id_)
    prior = db.execute('SELECT entry_id FROM prop_cash_links WHERE event_id=?', (id_,)).fetchone()
    if prior and prior['entry_id'] != uuid_arg(entry_id):
        raise ValueError('Cash link changed; review it again')
    if prior:
        db.execute('DELETE FROM prop_cash_links WHERE event_id=?', (id_,))
    return dict(unlinked=bool(prior))


def archive(db):
    out=catalog(db)
    out['events']=[dict(id=r['id'],account_id=r['account_id'],body=json.loads(r['body']))
                   for r in db.execute('SELECT * FROM prop_events ORDER BY occurrence,id')]
    if len(stable(out).encode())>MAX_INPUT:
        raise ValueError('Prop-account archive exceeds the 8 MiB portable archive limit; no truncated backup produced')
    return out


def import_archive(db,raw):
    exact_fields(raw,('format','templates','versions','accounts','events'))
    if raw['format']!=FORMAT or any(not isinstance(raw[k],list) for k in ('templates','versions','accounts','events')):
        raise ValueError('Unsupported archive')
    # Full scope restore only to an empty prop collection. Journal/ledger rows remain untouched.
    if any(db.execute(f'SELECT 1 FROM {table} LIMIT 1').fetchone() for table in ('prop_templates','prop_accounts','prop_events')):
        if raw==archive(db): return dict(imported=False,identical=True)
        raise ValueError('Restore requires empty prop-account collection; conflicting archive not merged')
    for x in raw['templates']:
        exact_fields(x,('id','archived'))
        if type(x['archived']) is not bool: raise ValueError('archived must be boolean')
        db.execute('INSERT INTO prop_templates VALUES (?,?)',(uuid_arg(x['id']),int(x['archived'])))
    for x in sorted(raw['versions'],key=lambda v:(v['template_id'],v['version'])):
        exact_fields(x,('template_id','version','body'))
        v=integer(x['version'],'version')
        current=db.execute('SELECT COALESCE(MAX(version),0) FROM prop_versions WHERE template_id=?',(uuid_arg(x['template_id']),)).fetchone()[0]
        if v!=current+1: raise ValueError('Template versions must be sequential')
        db.execute('INSERT INTO prop_versions VALUES (?,?,?)',(x['template_id'],v,stable(template_body(x['body']))))
    if db.execute('SELECT 1 FROM prop_templates t WHERE NOT EXISTS (SELECT 1 FROM prop_versions v WHERE v.template_id=t.id)').fetchone():
        raise ValueError('Template is missing its version')
    for x in raw['accounts']:
        exact_fields(x,('id','template_id','version','revision','body'))
        db.execute('INSERT INTO prop_accounts VALUES (?,?,?,?,?)',(uuid_arg(x['id']),uuid_arg(x['template_id']),
                   integer(x['version'],'version'),integer(x['revision'],'revision'),stable(account_body(x['body']))))
    for x in raw['accounts']:
        check_predecessor(db,x['template_id'],x['version'],account_body(x['body']))
    for x in raw['events']:
        exact_fields(x,('id','account_id','body'))
        add_event(db,x['account_id'],x['body'],x['id'])
    return dict(imported=True,identical=False)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--data-root',type=Path,required=True); p.add_argument('--account-id',required=True); p.add_argument('--workspace-id',required=True)
    p.add_argument('command',choices=('examples','list','create-template','revise-template','archive-template','create-account','update-account','delete-account','add-event','delete-event','events','risk','cash-status','link-cash','unlink-cash','export','import'))
    p.add_argument('--entry-id'); p.add_argument('--id'); p.add_argument('--version',type=int); p.add_argument('--revision',type=int); p.add_argument('--limit',type=int,default=100); p.add_argument('--offset',type=int,default=0)
    args=p.parse_args()
    db=None
    try:
        if args.command=='examples':
            print(stable({'examples':examples()})); return
        raw=None
        if args.command in ('create-template','revise-template','create-account','update-account','add-event','import'):
            data=sys.stdin.buffer.read(MAX_INPUT+1)
            if len(data)>MAX_INPUT: raise ValueError('Input exceeds 8 MiB')
            raw=json.loads(data,object_pairs_hook=reject_json_keys)
        db=scoped_db(args.data_root,args.account_id,args.workspace_id); initialize(db)
        with transaction(db,write=args.command not in ('list','events','risk','cash-status','export')):
            if args.command=='list': out=catalog(db)
            elif args.command=='export': out=archive(db)
            elif args.command=='events': out=paged_events(db,args.id,args.limit,args.offset)
            elif args.command=='create-template': out=create_template(db,raw)
            elif args.command=='revise-template': out=revise_template(db,args.id,args.version,raw)
            elif args.command=='archive-template':
                version,archived=latest(db,args.id)
                if version!=integer(args.version,'version'): raise ValueError('Template changed; reload')
                db.execute('UPDATE prop_templates SET archived=1 WHERE id=?',(args.id,)); out=dict(archived=True)
            elif args.command=='create-account': out=create_account(db,args.id,args.version,raw)
            elif args.command=='update-account': out=update_account(db,args.id,args.revision,raw)
            elif args.command=='delete-account': out=delete_account(db,args.id,args.revision)
            elif args.command=='add-event': out=add_event(db,args.id,raw)
            elif args.command=='delete-event':
                deleted=db.execute('DELETE FROM prop_events WHERE id=?',(uuid_arg(args.id),)).rowcount
                if not deleted: raise ValueError('Event not found')
                out=dict(deleted=True)
            elif args.command=='risk': out=risk(db,args.id)
            elif args.command=='cash-status': out=cash_status(db,args.id,args.offset)
            elif args.command=='link-cash': out=link_cash(db,args.id,args.entry_id,args.revision)
            elif args.command=='unlink-cash': out=unlink_cash(db,args.id,args.entry_id)
            else: out=import_archive(db,raw)
        print(stable(out))
    except (ValueError,TypeError,KeyError,IndexError) as err:
        p.error(str(err))
    except (OSError, sqlite3.Error):
        p.error('Local prop-account storage operation failed')
    finally:
        if db: db.close()


if __name__=='__main__':
    main()
