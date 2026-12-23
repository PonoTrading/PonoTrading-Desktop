import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { registerPonoStoreIpc } from '../overlay/apps/desktop/electron/pono-store-bridge.ts'
import { analyticsWire } from '../overlay/apps/desktop/electron/pono-analytics-wire.ts'

test('analytics output schema drops unknown fields and rejects numeric floats for money', () => {
  const row = { currency: 'USD', count: 2, income: '10', expenses: '1', net: '9', secret: '/private' }
  const result = { version: 1, mode: 'ledger', totals: [row], by_date: [], by_category: [] }
  const sanitized = analyticsWire('expense', result)
  assert.ok(sanitized)
  assert.equal((sanitized.totals as Record<string, unknown>[])[0].secret, undefined)
  assert.equal(analyticsWire('expense', { ...result, totals: [{ ...row, expenses: 1 }] }), null)
})

test('native scoped analytics reads actual CLI output and rejects stale or cross-frame requests', async () => {
  const python = spawnSync(process.env.PONO_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).stdout.trim()
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-analytics-'))
  try {
    const handlers = new Map<string, Function>()
    const url = 'file:///desktop/dist/index.html'
    const frame = { url }
    const owner = { sender: Object.assign(new EventEmitter(), { mainFrame: frame }), senderFrame: frame }
    let profile = { profile: 'default', profileGeneration: 0 }
    const invalidate = registerPonoStoreIpc({ handle: (name, handler) => { handlers.set(name, handler) } }, {
      expectedUrl: () => url, isWindowTrusted: e => e.sender === owner.sender,
      getIdentity: () => null, getProfile: () => profile, notifySelectionChange: () => {},
      script: () => fileURLToPath(new URL('../overlay/skills/finance/pono-ledger/scripts/ledger_store.py', import.meta.url)),
      dataRoot: () => path.join(work, 'store'), runtime: async () => ({ python }),
      importPick: async () => null, exportPick: async () => null
    })
    const scope = () => handlers.get('hermes:pono-store:scope')!(owner).generation
    const call = (method: string, args = {}, sender = owner) =>
      handlers.get('hermes:pono-store:' + method)!(sender, { kind: 'journal', scopeGeneration: scope(), ...args })
    assert.equal((await call('analytics', { path: work })).error.code, 'invalid-options')
    assert.equal((await call('analytics', { start: '2026-01-05' })).error.code, 'invalid-options')
    for (const invalid of [{ start: '2026-02-30' }, { end: null }, { start: '2026-02-02', end: '2026-02-01' }]) {
      assert.equal((await call('analytics', { kind: 'expenses', ...invalid })).error.code, 'invalid-options')
    }
    const range = await call('analytics', { kind: 'expenses', start: '2026-01-04', end: '2026-01-04' })
    assert.equal(range.ok, true, JSON.stringify(range))
    assert.deepEqual(range.result.date_range, { start: '2026-01-04', end: '2026-01-04' })
    assert.deepEqual(range.result.totals, [])
    assert.equal((await call('analytics', {}, { ...owner, senderFrame: { url } })).error.code, 'not-allowed')
    assert.equal((await call('analytics', { scopeGeneration: scope() + 1 })).error.code, 'scope-changed')
    assert.equal((await call('create', { record: {
      timestamp: '2026-01-05T15:00:00Z', symbol: 'MNQ', side: 'long', quantity: '1',
      gross_pnl: '10.1', fees: '0.3', currency: 'USD', account: 'Synthetic'
    } })).ok, true)
    const response = await call('analytics')
    assert.equal(response.ok, true, JSON.stringify(response))
    assert.equal(response.result.groups[0].net_pnl, '9.8')
    assert.equal(response.result.groups[0].profit_factor, null)
    assert.equal(response.result.groups[0].notes, undefined)
    const calendar = { month: '2026-01', basis: 'UTC' }
    const dates = await call('analytics', { calendar })
    assert.equal(dates.ok, true, JSON.stringify(dates))
    assert.equal(dates.result.groups[0].days[0].day, '2026-01-05')
    assert.equal(dates.result.groups[0].days[0].net, '9.8')
    const day = await call('analytics', { calendar: { ...calendar, day: '2026-01-05', account: 'Synthetic',
      currency: 'USD', offset: 0 } })
    assert.equal(day.ok, true)
    assert.equal(day.result.trades[0].net, '9.8')
    assert.equal(day.result.trades[0].account, undefined)
    assert.equal((await call('analytics', { kind: 'expenses', calendar })).error.code, 'invalid-options')
    assert.equal((await call('analytics', { calendar: { ...calendar, path: work } })).error.code, 'invalid-options')
    profile = { profile: 'other', profileGeneration: 1 }
    invalidate('profile')
    assert.deepEqual((await call('analytics')).result.groups, [])
  } finally { await rm(work, { recursive: true, force: true }) }
})
