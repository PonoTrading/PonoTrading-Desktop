import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { registerPonoStoreIpc } from '../overlay/apps/desktop/electron/pono-store-bridge.ts'

const probe = spawnSync(process.env.PONO_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
  ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' })
const python = probe.stdout?.trim() || ''
assert.ok(path.isAbsolute(python), 'Set PONO_TEST_PYTHON to a Python 3.11+ runtime')
const realScript = fileURLToPath(new URL('../overlay/skills/finance/pono-ledger/scripts/ledger_store.py', import.meta.url))
const expectedUrl = 'file:///desktop/dist/index.html'
const frame = { url: expectedUrl + '#/trading' }

function client(ownFrame = frame) {
  return { sender: Object.assign(new EventEmitter(), { mainFrame: frame }), senderFrame: ownFrame }
}

const mockScript = String.raw`
import argparse, json, sys
from pathlib import Path
p = argparse.ArgumentParser()
for flag in ('data-root','account-id','workspace-id','kind','file','origin','limit','offset','id','revision'):
    p.add_argument('--'+flag)
p.add_argument('command')
a = p.parse_args()
assert a.workspace_id.startswith('desktop-profile-')
assert a.account_id in ('local-offline','verified-member','verified-other')
assert a.kind in ('trade','expense','income')
record = dict(id='550e8400-e29b-41d4-a716-446655440000',revision=1,source=dict(origin='manual',label='/hidden/report.csv',external_id=None))
if a.command in ('create','update'):
    record.update(json.load(sys.stdin))
    print(json.dumps(dict(record=record, internal_database='/private/database')))
elif a.command == 'delete':
    print(json.dumps(dict(id=a.id,deleted=True)))
elif a.command == 'list':
    print(json.dumps(dict(kind=a.kind,records=[],total=0,limit=int(a.limit),offset=int(a.offset),totals_by_currency={}, internal_database=a.data_root)))
elif a.command in ('preview-import','import-csv'):
    assert a.origin == 'local'
    assert Path(a.file).is_file()
    print(json.dumps(dict(imported=1,duplicates=0,total=1,origin=a.origin,private_file=a.file)))
elif a.command == 'export-csv':
    Path(a.file).write_text('synthetic export',encoding='utf-8')
    print(json.dumps(dict(exported=1,private_file=a.file)))
`

function register(work: string, script: string) {
  const handlers = new Map<string, Function>()
  const owner = client()
  let identity: { key: string; signedIn: boolean; generation: number } | null = null
  let profile = { profile: 'default', profileGeneration: 0 }
  let selection: string | null = null
  let save: string | null = null
  let afterNativePicker = () => undefined
  let picks = 0
  let notifications = 0
  const invalidate = registerPonoStoreIpc({ handle: (name, handler) => { handlers.set(name, handler) } }, {
    expectedUrl: () => expectedUrl,
    isWindowTrusted: event => event.sender === owner.sender,
    getIdentity: () => identity,
    getProfile: () => profile,
    notifySelectionChange: () => { notifications++ },
    script: () => script,
    dataRoot: () => path.join(work, 'store'),
    runtime: async () => ({ python }),
    importPick: async () => { picks++; afterNativePicker(); return selection },
    exportPick: async () => { picks++; afterNativePicker(); return save }
  })
  const invoke = (method: string, payload: unknown, event: typeof owner) =>
    handlers.get('hermes:pono-store:' + method)!(event, payload)
  return {
    call: (command: string, payload?: unknown, event = owner) => {
      if (command === 'scope' || command === 'select-scope') return invoke(command, payload, event)
      const generation = invoke('scope', undefined, event).generation
      return invoke(command, { scopeGeneration: generation, ...(payload as object) }, event)
    },
    identity: (next: typeof identity) => { identity = next; invalidate('account') },
    profile: (name: string) => { profile = { profile: name, profileGeneration: profile.profileGeneration + 1 }; invalidate('profile') },
    notifications: () => notifications,
    select: (next: string) => { selection = next },
    save: (next: string) => { save = next },
    afterNativePicker: (next: () => void) => { afterNativePicker = next },
    picks: () => picks
  }
}

const sampleEntry = {
  timestamp: '2026-12-22T10:30:00-05:00', symbol: 'MNQ', side: 'long', quantity: '1',
  gross_pnl: '12.75', fees: '0.55', currency: 'USD', notes: 'synthetic'
}

test('local store bridge accepts narrow commands and redacts process outputs', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-store-bridge-'))
  try {
    const script = path.join(work, 'mock.py')
    await writeFile(script, mockScript)
    const u = register(work, script)
    assert.deepEqual(await u.call('scope'), { available: true, signedIn: false, mode: 'local', memberAvailable: false, generation: 0 })
    assert.equal((await u.call('list', { kind: 'journal' }, client())).error.code, 'not-allowed')
    assert.equal((await u.call('create', { kind: 'journal', record: { ...sampleEntry, untrusted: 'field' } })).error.code, 'invalid-record')
    const created = await u.call('create', { kind: 'journal', record: sampleEntry, accountId: 'untrusted' })
    assert.equal(created.ok, true)
    assert.equal(created.result.record.symbol, 'MNQ')
    assert.equal(created.result.record.source.label, 'report.csv')
    assert.notEqual(created.result.internal_database, '/private/database')
    const dataset = path.join(work, 'in.csv')
    await writeFile(dataset, 'synthetic')
    u.select(dataset)
    const p = await u.call('preview-import', { kind: 'journal', file: '/untrusted' })
    assert.equal(p.result.preview, true)
    assert.equal(p.result.imported, 1)
    assert.ok(!JSON.stringify(p).includes(work))
    assert.equal(u.picks(), 1)
    await writeFile(dataset, 'changed')
    assert.equal((await u.call('confirm-import', { kind: 'journal', token: p.result.token })).error.code, 'file-changed')
    const valid = await u.call('preview-import', { kind: 'journal' })
    u.identity({ key: 'verified-member', signedIn: true, generation: 2 })
    assert.deepEqual(await u.call('scope'), { available: true, signedIn: true, mode: 'local', memberAvailable: true, generation: 0 })
    const member = await u.call('select-scope', 'member')
    assert.equal(member.mode, 'member')
    assert.equal(u.notifications(), 1)
    assert.equal((await u.call('confirm-import', { kind: 'journal', token: valid.result.token })).error.code, 'selection-expired')
    assert.equal((await u.call('create', { kind: 'journal', record: sampleEntry, scopeGeneration: 0 })).error.code, 'scope-changed')
    const validNext = await u.call('preview-import', { kind: 'journal' })
    const imported = await u.call('confirm-import', { kind: 'journal', token: validNext.result.token })
    assert.deepEqual(imported, { ok: true, result: { imported: 1, duplicates: 0, total: 1 } })
    assert.equal((await u.call('confirm-import', { kind: 'journal', token: validNext.result.token })).error.code, 'selection-expired')
    const accountChangesMidDialog = () => u.identity({ key: 'verified-other', signedIn: true, generation: 3 })
    u.afterNativePicker(accountChangesMidDialog)
    assert.equal((await u.call('preview-import', { kind: 'journal' })).error.code, 'scope-changed')
    const locked = await u.call('scope')
    assert.equal(locked.mode, 'member')
    assert.equal(locked.available, false)
    assert.equal(locked.memberAvailable, true)
    assert.equal((await u.call('list', { kind: 'journal' })).error.code, 'scope-unavailable')
    const local = await u.call('select-scope', 'local')
    assert.equal(local.available, true)
    u.afterNativePicker(() => u.identity(null))
    const offline = await u.call('preview-import', { kind: 'journal' })
    assert.equal(offline.ok, true)
    assert.equal((await u.call('scope')).generation, local.generation)
    assert.equal((await u.call('confirm-import', { kind: 'journal', token: offline.result.token })).ok, true)
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('untrusted tool senders cannot read or mutate the local workspace', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-store-untrusted-'))
  try {
    const u = register(work, realScript)
    const otherSender = client()
    const calls = [
      ['list', { kind: 'journal' }], ['create', { kind: 'journal', record: sampleEntry }],
      ['preview-import', { kind: 'journal' }], ['confirm-import', { kind: 'journal', token: 'not-a-grant' }],
      ['export', { kind: 'journal' }]
    ] as const
    for (const [command, input] of calls) {
      assert.equal((await u.call(command, input, otherSender)).error.code, 'not-allowed')
    }
    assert.deepEqual(await u.call('scope', undefined, otherSender), { available: false, signedIn: false, mode: 'local', memberAvailable: false, generation: 0 })
    assert.equal(u.picks(), 0)
    assert.equal((await u.call('list', { kind: 'journal' })).result.total, 0)
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('export stages a complete CSV and never overwrites a selected existing file', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-export-bridge-'))
  try {
    const script = path.join(work, 'mock.py')
    await writeFile(script, mockScript)
    const u = register(work, script)
    const dest = path.join(work, 'records.csv')
    u.save(dest)
    const exported = await u.call('export', { kind: 'income', file: '/ignored.csv' })
    assert.deepEqual(exported, { ok: true, result: { exported: 1 } })
    assert.equal(await readFile(dest, 'utf8'), 'synthetic export')
    await writeFile(dest, 'preserve')
    assert.equal((await u.call('export', { kind: 'income' })).error.code, 'export-exists')
    assert.equal(await readFile(dest, 'utf8'), 'preserve')
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('real local store CRUD stays separated by account and app profile', { skip: !existsSync(realScript) }, async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-store-real-'))
  try {
    const u = register(work, realScript)
    const created = await u.call('create', { kind: 'journal', record: sampleEntry })
    assert.equal(created.ok, true, JSON.stringify(created))
    const record = created.result.record
    const list = await u.call('list', { kind: 'journal' })
    assert.equal(list.ok, true, JSON.stringify(list))
    assert.equal(list.result.total, 1)
    assert.equal(list.result.records[0].id, record.id)
    assert.equal(list.result.totals_by_currency.USD.net_pnl, '12.2')
    const backup = path.join(work, 'records.csv')
    u.save(backup)
    assert.equal((await u.call('export', { kind: 'journal' })).result.exported, 1)
    u.identity({ key: 'verified-member', signedIn: true, generation: 2 })
    assert.equal((await u.call('list', { kind: 'journal' })).result.total, 1)
    assert.equal((await u.call('select-scope', 'member')).mode, 'member')
    assert.equal((await u.call('list', { kind: 'journal' })).result.total, 0)
    u.select(backup)
    const preview = await u.call('preview-import', { kind: 'journal' })
    assert.equal(preview.ok, true, JSON.stringify(preview))
    assert.equal(preview.result.imported, 1)
    assert.equal((await u.call('list', { kind: 'journal' })).result.total, 0)
    assert.equal((await u.call('confirm-import', { kind: 'journal', token: preview.result.token })).result.imported, 1)
    const duplicate = await u.call('preview-import', { kind: 'journal' })
    assert.equal(duplicate.result.duplicates, 1)
    assert.equal(duplicate.result.imported, 0)
    const memberA = await u.call('scope')
    u.identity(null)
    const expired = await u.call('scope')
    assert.equal(expired.mode, 'member')
    assert.equal(expired.available, false)
    assert.equal(expired.memberAvailable, false)
    assert.ok(expired.generation > memberA.generation)
    assert.equal((await u.call('select-scope', 'member')).available, false)
    assert.equal((await u.call('list', { kind: 'journal', scopeGeneration: memberA.generation })).error.code, 'scope-changed')
    u.identity({ key: 'verified-other', signedIn: true, generation: 3 })
    assert.equal((await u.call('scope')).available, false)
    assert.equal((await u.call('select-scope', 'member')).available, true)
    assert.equal((await u.call('list', { kind: 'journal' })).result.total, 0)
    u.identity({ key: 'verified-member', signedIn: true, generation: 4 })
    assert.equal((await u.call('scope')).available, false)
    assert.equal((await u.call('select-scope', 'member')).available, true)
    assert.equal((await u.call('list', { kind: 'journal' })).result.total, 1)
    assert.equal((await u.call('select-scope', 'local')).mode, 'local')
    u.profile('separate')
    assert.equal((await u.call('list', { kind: 'journal' })).result.total, 0)
    u.profile('default')
    assert.equal((await u.call('list', { kind: 'journal' })).result.total, 1)
    const edited = await u.call('update', { kind: 'journal', id: record.id, revision: 1, record: { ...sampleEntry, notes: 'updated' } })
    assert.equal(edited.result.record.revision, 2)
    const stale = await u.call('delete', { kind: 'journal', id: record.id, revision: 1 })
    assert.equal(stale.ok, false)
    assert.equal((await u.call('delete', { kind: 'journal', id: record.id, revision: 2 })).result.deleted, true)
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('NinjaTrader native preview is picker-owned, scope-bound and commits only mapped stable identities', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-nt8-native-'))
  try {
    const r = register(work, realScript)
    const selected = path.join(work, 'synthetic-trades.csv')
    const header = 'Trade number,Instrument,Account,Market pos.,Qty,Entry price,Exit price,Entry time,Exit time,Profit,Commission'
    const body = '1,MNQ,SYNTHETIC-A,Long,2,100,102,2026-12-22T09:30:00-05:00,2026-12-22T09:32:00-05:00,6.75,1.25'
    const nt8 = { namespace: 'synthetic', zone: 'UTC', time_format: 'iso', currency: 'USD',
      profit_basis: 'net', fees: 'commission-only' }
    const request = { kind: 'journal', nt8, file: path.join(work, 'renderer-path-rejected.csv') }
    await writeFile(selected, header + '\n' + body + '\n')
    r.select(selected)
    const inspect = await r.call('preview-import', request)
    assert.equal(inspect.ok, true)
    assert.equal(inspect.result.unmapped, 1)
    assert.equal(inspect.result.sample[0].net_pnl, '6.75')
    assert.equal(inspect.result.token, undefined)
    assert.ok(!JSON.stringify(inspect).includes('SYNTHETIC-A'))
    assert.ok(!JSON.stringify(inspect).includes(work))
    await writeFile(selected, header + ',Pono Stable Trade ID\n' + body + ',stable-a\n')
    const first = await r.call('preview-import', request)
    assert.equal(first.ok, true)
    assert.equal(first.result.imported, 1)
    assert.ok(first.result.token)
    const forged = await r.call('confirm-import', { kind: 'journal', token: first.result.token, nt8: { ...nt8, currency: 'CAD' } })
    assert.equal(forged.ok, false)
    r.profile('after-preview-switch')
    const stale = await r.call('confirm-import', { kind: 'journal', token: first.result.token })
    assert.equal(stale.ok, false)
    const next = await r.call('preview-import', request)
    assert.equal(next.ok, true)
    const done = await r.call('confirm-import', { kind: 'journal', token: next.result.token })
    assert.equal(done.ok, true)
    assert.equal(done.result.imported, 1)
    const current = await r.call('list', { kind: 'journal' })
    assert.equal(current.result.records[0].net_pnl, '6.75')
    assert.equal(current.result.records[0].gross_pnl, '8')
  } finally {
    await rm(work, { recursive: true, force: true })
  }
})
