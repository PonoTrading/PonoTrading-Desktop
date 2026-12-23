import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { registerPonoStoreIpc } from '../overlay/apps/desktop/electron/pono-store-bridge.ts'
import { propCommand } from '../overlay/apps/desktop/electron/pono-prop-wire.ts'

const python = spawnSync(process.env.PONO_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
  ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).stdout.trim()
const script = (name: string) => fileURLToPath(new URL('../overlay/skills/finance/pono-ledger/scripts/' + name, import.meta.url))
const sample = { name: 'Test', firm: 'Generic', phase: 'evaluation', currency: 'USD',
  starting_balance: '50000', drawdown_mode: 'static', drawdown_amount: '2000', breach_at_touch: true }

test('prop allowlist rejects arbitrary actions, fields, ids and paths', () => {
  assert.equal(propCommand({ command: 'shell', scopeGeneration: 0 }), null)
  assert.equal(propCommand({ command: 'list', scopeGeneration: 0, path: '/private' }), null)
  assert.equal(propCommand({ command: 'create-template', scopeGeneration: 0, record: [] }), null)
  assert.equal(propCommand({ command: 'risk', id: '--script=evil' }), null)
  assert.equal(propCommand({ command: 'events', id: '550e8400-e29b-41d4-a716-446655440000', limit: 501, offset: 0 }), null)
})

test('prop IPC shares verified account and profile scope, stale generations fail', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-prop-bridge-'))
  try {
    const handlers = new Map<string, Function>()
    const url = 'file:///desktop/dist/index.html'
    const frame = { url }
    const owner = { sender: Object.assign(new EventEmitter(), { mainFrame: frame }), senderFrame: frame }
    let identity: { key: string, generation: number, signedIn: boolean } | null = null
    let profile = { profile: 'default', profileGeneration: 0 }
    const invalidate = registerPonoStoreIpc({ handle: (name, handler) => { handlers.set(name, handler) } }, {
      expectedUrl: () => url, isWindowTrusted: e => e.sender === owner.sender,
      getIdentity: () => identity, getProfile: () => profile,
      notifySelectionChange: () => {}, script: () => script('ledger_store.py'), propScript: () => script('prop_accounts.py'),
      dataRoot: () => path.join(work, 'store'), runtime: async () => ({ python }),
      importPick: async () => null, exportPick: async () => null
    })
    const scope = () => handlers.get('hermes:pono-store:scope')!(owner).generation
    const invoke = (command: string, args = {}, scopeGeneration = scope(), event = owner) =>
      handlers.get('hermes:pono-store:prop')!(event, { command, scopeGeneration, ...args })
    assert.equal((await invoke('list', { path: work })).error.code, 'invalid-options')
    assert.equal((await invoke('list', {}, scope(), { ...owner, senderFrame: { url } })).error.code, 'not-allowed')
    assert.equal((await invoke('list', {}, scope() + 1)).error.code, 'scope-changed')
    const local = await invoke('create-template', { record: sample })
    assert.equal(local.ok, true)
    assert.equal((await invoke('list')).result.templates.length, 1)
    assert.equal((await invoke('examples')).result.examples.length, 14)
    const opened = '2026-12-22T14:00:00Z'
    const prop = await invoke('create-account', { id: local.result.template_id, version: 1,
      record: { label: 'Synthetic', opened_at: opened, status: 'active' } })
    assert.equal(prop.ok, true, JSON.stringify(prop))
    const cash = await invoke('add-event', { id: prop.result.id,
      record: { type: 'fee', timestamp: opened, amount: '12.24' } })
    assert.equal(cash.ok, true, JSON.stringify(cash))
    const entry = await handlers.get('hermes:pono-store:create')!(owner, {
      scopeGeneration: scope(), kind: 'expenses',
      record: { date: '2026-12-22', description: 'Synthetic fee', category: 'Prop', currency: 'USD', amount: '12.24' }
    })
    assert.equal(entry.ok, true, JSON.stringify(entry))
    const status = await invoke('cash-status', { id: cash.result.id, offset: 0 })
    assert.equal(status.result.candidates[0].id, entry.result.record.id)
    const args = { id: cash.result.id, 'entry-id': entry.result.record.id, revision: 1 }
    assert.equal((await invoke('link-cash', { ...args, 'entry-id': work })).error.code, 'invalid-options')
    assert.equal((await invoke('link-cash', args)).result.linked, true)
    assert.equal((await invoke('link-cash', args)).result.already_linked, true)
    assert.equal((await invoke('cash-status', { id: cash.result.id, offset: 0 })).result.state, 'linked')

    identity = { key: 'verified-member', generation: 2, signedIn: true }
    invalidate('account')
    assert.equal((await invoke('list')).result.templates.length, 1)
    handlers.get('hermes:pono-store:select-scope')!(owner, 'member')
    assert.equal((await invoke('list')).result.templates.length, 0)
    assert.equal((await invoke('create-template', { record: sample })).ok, true)
    identity = { key: 'verified-other', generation: 3, signedIn: true }
    invalidate('account')
    assert.equal((await invoke('list')).error.code, 'scope-unavailable')
    handlers.get('hermes:pono-store:select-scope')!(owner, 'local')
    assert.equal((await invoke('list')).result.templates.length, 1)
    profile = { profile: 'another', profileGeneration: 1 }
    invalidate('profile')
    assert.equal((await invoke('list')).result.templates.length, 0)
    assert.equal((await invoke('cash-status', { id: cash.result.id, offset: 0 })).error.code, 'conflict')
  } finally { await rm(work, { recursive: true, force: true }) }
})
