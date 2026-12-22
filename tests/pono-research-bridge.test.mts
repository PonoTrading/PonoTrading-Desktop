import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { registerPonoResearchIpc } from '../overlay/apps/desktop/electron/pono-research-bridge.ts'

const finance = fileURLToPath(new URL('../overlay/skills/finance', import.meta.url))
const probe = spawnSync(process.env.PONO_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
  ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' })
const python = probe.stdout?.trim() || ''
assert.ok(path.isAbsolute(python), 'Set PONO_TEST_PYTHON to a Python 3.11+ runtime')
const url = 'file:///desktop/dist/index.html'
const top = { url: url + '#/trading' }

function client(frame = top) {
  return { sender: Object.assign(new EventEmitter(), { mainFrame: top }), senderFrame: frame }
}

function fixture() {
  const handlers = new Map<string, Function>()
  let selected: string | null = null
  const opens: string[] = []
  let pickerCalls = 0
  registerPonoResearchIpc({ handle: (key, callback) => { handlers.set(key, callback) } }, {
    expectedUrl: () => url,
    ledgerDir: () => path.join(finance, 'pono-ledger'),
    notebookDir: () => path.join(finance, 'pono-notebooks'),
    runtime: async () => ({ python }),
    openFolder: async file => { opens.push(file); return '' },
    pick: async () => { pickerCalls++; return selected }
  })
  return {
    call: (method: string, event: ReturnType<typeof client>, payload?: unknown) =>
      handlers.get('hermes:pono-' + method)!(event, payload),
    pick: (file: string | null) => { selected = file },
    opens,
    pickerCalls: () => pickerCalls
  }
}

test('journal and expenses samples run actual CLI with exact totals only', async () => {
  const { call, pickerCalls } = fixture()
  const owner = client()
  const other = client()
  const deny = await call('ledger:pick', client({ ...top }))
  assert.equal(deny.error.code, 'not-allowed')
  const sample = await call('ledger:example', owner, 'journal')
  assert.deepEqual(Object.keys(sample.selection).sort(), ['format', 'name', 'token'])
  assert.equal(sample.selection.format, 'csv')
  assert.equal(pickerCalls(), 0)
  const request = { token: sample.selection.token, kind: 'journal', currency: 'USD' }
  const wrongCaller = await call('ledger:analyze', other, request)
  assert.equal(wrongCaller.error.code, 'selection-expired')
  const wrongKind = await call('ledger:analyze', owner, { ...request, kind: 'expenses' })
  assert.equal(wrongKind.error.code, 'invalid-options')
  const wrongCurrency = await call('ledger:analyze', owner, { ...request, currency: 'EUR' })
  assert.equal(wrongCurrency.error.code, 'currency-mismatch')
  const call1 = call('ledger:analyze', owner, request)
  const concurrent = await call('ledger:analyze', owner, request)
  assert.equal(concurrent.error.code, 'busy')
  const report = await call1
  assert.deepEqual(report, { ok: true, result: {
    kind: 'journal', currency: 'USD', first_record_date: '2026-01-05', last_record_date: '2026-02-02',
    totals: { records: 3, gross_pnl: '62.25', fees: '9.40', net_pnl: '52.85' }
  } })
  const expense = await call('ledger:example', owner, 'expenses')
  assert.equal((await call('ledger:analyze', owner, request)).error.code, 'selection-expired')
  const expenseReport = await call('ledger:analyze', owner, {
    token: expense.selection.token, kind: 'expenses', currency: 'USD'
  })
  assert.deepEqual(expenseReport.result.totals, { records: 3, expenses: '39.89' })
  assert.equal(expenseReport.result.categories, undefined)
})

test('ledger refuses file swaps, non-CSV files, and path disclosure', async () => {
  const { call, pick } = fixture()
  const owner = client()
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-ledger-'))
  try {
    const csv = path.join(work, 'test.csv')
    await writeFile(csv, 'id,date,currency,gross_pnl,fees\ndemo,2026-01-01,USD,1.00,0.10\n')
    pick(csv)
    const sample = await call('ledger:pick', owner)
    assert.equal(sample.selection.name, 'test.csv')
    assert.ok(!JSON.stringify(sample).includes(work))
    await writeFile(csv, 'changed')
    const request = { token: sample.selection.token, kind: 'journal', currency: 'USD' }
    assert.equal((await call('ledger:analyze', owner, request)).error.code, 'file-changed')
    pick(path.join(work, 'no.parquet'))
    assert.equal((await call('ledger:pick', owner)).error.code, 'invalid-file')
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('notebook creates only the new starter inside the natively selected directory', async () => {
  const { call, pick, opens, pickerCalls } = fixture()
  const owner = client()
  const other = client()
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-notebook-'))
  try {
    pick(work)
    assert.equal((await call('notebook:create', client({ ...top }))).error.code, 'not-allowed')
    assert.equal(pickerCalls(), 0)
    const project = path.join(await import('node:fs/promises').then(m => m.realpath(work)), 'Pono Market Research')
    const response = await call('notebook:create', owner, { path: 'arbitrary-path-is-ignored' })
    assert.deepEqual(response, { ok: true, project: { name: 'Pono Market Research', notebook: 'market-research.ipynb' } })
    const notebook = path.join(project, 'market-research.ipynb')
    assert.ok(JSON.parse(await readFile(notebook, 'utf8')).cells.length > 0)
    assert.equal(await readFile(path.join(project, 'synthetic.csv'), 'utf8'), await readFile(path.join(finance, 'pono-notebooks/templates/synthetic.csv'), 'utf8'))
    await writeFile(notebook, 'user edits preserved')
    assert.equal((await call('notebook:create', owner)).error.code, 'folder-exists')
    assert.equal(await readFile(notebook, 'utf8'), 'user edits preserved')
    assert.equal(await call('notebook:open', other), false)
    assert.equal(await call('notebook:open', owner), true)
    assert.deepEqual(opens, [project])
    await rm(project, { recursive: true })
    if (process.platform !== 'win32') {
      await symlink(work, project)
      assert.equal(await call('notebook:open', owner), false)
      assert.equal((await call('notebook:create', owner)).error.code, 'folder-exists')
    }
    const plain = path.join(work, 'not-directory')
    await writeFile(plain, 'x')
    pick(plain)
    assert.equal((await call('notebook:create', owner)).error.code, 'invalid-folder')
    pick(null)
    assert.equal((await call('notebook:create', owner)).error.code, 'cancelled')
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})
