import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { buildBarsOptions, registerPonoBarsIpc, runBars, sameAppDocument } from '../overlay/apps/desktop/electron/pono-bars-bridge.ts'

const skillDir = fileURLToPath(new URL('../overlay/skills/finance/pono-bars', import.meta.url))
const pythonProbe = spawnSync(process.env.PONO_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' })
const runtime = { python: pythonProbe.stdout?.trim() || '' }
assert.ok(path.isAbsolute(runtime.python), 'Set PONO_TEST_PYTHON to a Python 3.11+ runtime')

const url = 'file:///desktop/dist/index.html'
const frame = { url: url + '?session=2#/trading' }
const local = () => {
  const sender = Object.assign(new EventEmitter(), { mainFrame: frame })
  return { sender, senderFrame: frame }
}
const data = {
  token: 'd7b9103d-3486-49ff-befc-ae3bed75afd1',
  symbol: 'ES',
  source: 'Synthetic test'
}

test('validates exact renderer document and all option types', () => {
  assert.ok(sameAppDocument(frame.url, url))
  assert.ok(!sameAppDocument('file:///other/dist/index.html', url))
  assert.ok(!sameAppDocument('https://example.org/index.html', url))
  assert.ok(!sameAppDocument('http://localhost.attacker.invalid/foo', 'http://localhost/foo'))
  assert.ok(!sameAppDocument('http://someone@localhost/foo', 'http://localhost/foo'))
  assert.ok(!buildBarsOptions({ ...data, symbol: '--help' }))
  assert.ok(!buildBarsOptions({ ...data, source: 'test\n--help' }))
  assert.ok(!buildBarsOptions({ ...data, seconds: '60' }))
  assert.ok(!buildBarsOptions({ ...data, level: Infinity }))
  assert.ok(!buildBarsOptions({ ...data, start: '2025-06-03T09:30:00Z' }))
  assert.deepEqual(buildBarsOptions({ ...data, seconds: 60, level: 101 })?.args, [
    '--symbol=ES', '--source=Synthetic test', '--seconds=60', '--level=101'
  ])
})

test('native picker grants are local-window scoped; demo needs no provider', async () => {
  const handlers = new Map<string, Function>()
  let calls = 0
  let nextFile = path.join(skillDir, 'example.csv')
  registerPonoBarsIpc({ handle: (key, callback) => { handlers.set(key, callback) } }, {
    expectedUrl: () => url,
    skillDir: () => skillDir,
    pick: async () => { calls++; return nextFile },
    runtime: async () => runtime
  })
  const call = (name: string, event: ReturnType<typeof local>, options?: unknown) =>
    handlers.get('hermes:pono-bars:' + name)!(event, options)
  const owner = local()
  const other = local()
  assert.equal((await call('pick', { ...owner, senderFrame: { url } })).error.code, 'not-allowed')
  assert.equal(calls, 0)
  const sample = await call('example', owner)
  assert.equal(sample.selection.name, 'example.csv')
  const analyze = { ...data, token: sample.selection.token }
  assert.equal((await call('analyze', other, analyze)).error.code, 'selection-expired')
  const report = await call('analyze', owner, analyze)
  assert.equal(report.ok, true)
  assert.equal(report.result.count, 2)
  assert.equal(report.result.high, 102)
  assert.equal(report.result.low, 99)
  assert.equal(report.result.range_points, 3)
  const selected = await call('pick', owner)
  assert.equal(selected.selection.format, 'csv')
  assert.deepEqual(Object.keys(selected.selection).sort(), ['format', 'name', 'token'])
  assert.equal((await call('analyze', owner, analyze)).error.code, 'selection-expired')
  assert.equal(calls, 1)

  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-bars-identity-'))
  try {
    nextFile = path.join(work, 'selected.csv')
    await writeFile(nextFile, 'timestamp,open,high,low,close\n')
    const changed = await call('pick', owner)
    await writeFile(nextFile, 'replacement\n')
    assert.equal((await call('analyze', owner, { ...data, token: changed.selection.token })).error.code, 'file-changed')
    nextFile = path.join(work, 'disallowed.md')
    await writeFile(nextFile, 'x')
    assert.equal((await call('pick', owner)).error.code, 'invalid-file')
    if (process.platform !== 'win32') {
      nextFile = path.join(work, 'symlink.csv')
      await symlink(path.join(skillDir, 'example.csv'), nextFile)
      assert.equal((await call('pick', owner)).error.code, 'invalid-file')
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
})

test('subprocess is cancellable with capped output, duration and errors redacted', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-bars-test-'))
  try {
    const script = path.join(work, 'test.py')
    const config = { runtime, script, file: path.join(work, 'private.csv'), args: [] }
    await writeFile(script, 'import time\ntime.sleep(5)\n')
    let controller = new AbortController()
    const pending = runBars({ ...config, signal: controller.signal })
    controller.abort()
    assert.deepEqual(await pending, { ok: false, error: { code: 'cancelled', message: 'Analysis stopped.' } })
    controller = new AbortController()
    const timed = await runBars({ ...config, signal: controller.signal, ms: 20 })
    assert.ok(!timed.ok && timed.error.code === 'timeout')
    await writeFile(script, 'print("x" * 4096)\n')
    const capped = await runBars({ ...config, signal: controller.signal, limit: 256 })
    assert.ok(!capped.ok && capped.error.code === 'output-limit')
    await writeFile(script, 'import sys\nprint(sys.argv[1], file=sys.stderr)\nsys.exit(2)\n')
    const failed = await runBars({ ...config, signal: controller.signal })
    assert.ok(!failed.ok && failed.error.code === 'analysis-failed')
    assert.ok(!JSON.stringify(failed).includes('private.csv'))
    await writeFile(script, 'import sys\nprint("Parquet needs the optional PyArrow dependency", file=sys.stderr)\nsys.exit(2)\n')
    const parquet = await runBars({ ...config, signal: controller.signal })
    assert.ok(!parquet.ok && parquet.error.code === 'parquet-runtime')
  } finally {
    await rm(work, { recursive: true, force: true })
  }
})

test('vendor options cannot add output flags or mix export modes', () => {
  const tv = { ...data, vendor: 'tradingview', timeLabel: 'start', closedPolicy: 'drop-last' }
  const nt = { ...data, vendor: 'ninjatrader-minute', symbol: 'MNQ 09-26', priceType: 'last' }
  assert.ok(!buildBarsOptions({ ...tv, closedPolicy: 'guess' }))
  assert.ok(!buildBarsOptions({ ...tv, timeLabel: 'end' }))
  assert.ok(!buildBarsOptions({ ...tv, priceType: 'last' }))
  assert.ok(!buildBarsOptions({ ...tv, timezone: '../../secret' }))
  assert.ok(!buildBarsOptions({ ...nt, seconds: 300 }))
  assert.ok(!buildBarsOptions({ ...nt, timezone: 'America/New_York' }))
  assert.ok(!buildBarsOptions({ ...nt, closedPolicy: 'confirmed-closed' }))
  assert.ok(!buildBarsOptions({ ...data, symbol: 'MNQ 09-26' }))
  assert.deepEqual(buildBarsOptions({ ...nt, output: '/tmp/should-not-write.csv' })?.args,
    ['--symbol=MNQ 09-26', '--vendor=ninjatrader-minute', '--price-type=last'])
})

test('vendor native selections run both actual adapters without writes', async () => {
  const handlers = new Map<string, Function>()
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-bars-vendor-'))
  const tv = path.join(work, 'TradingView export.csv')
  const minute = path.join(work, 'MNQ 09-26.Last.txt')
  const bad = path.join(work, 'not-market-data.txt')
  const accidentalOutput = path.join(work, 'should-not-exist.csv')
  let selected = tv
  registerPonoBarsIpc({ handle: (key, callback) => { handlers.set(key, callback) } }, {
    expectedUrl: () => url, skillDir: () => skillDir,
    pick: async () => selected, runtime: async () => runtime
  })
  const owner = local()
  const call = (method: string, options?: unknown) =>
    handlers.get('hermes:pono-bars:' + method)!(owner, options)
  try {
    await writeFile(tv, [
      'time,Open,High,Low,Close,Volume',
      '2025-06-03T13:31:00Z,100,101,99,100,20',
      '2025-06-03T13:32:00Z,100,102,100,101,10',
      '2025-06-03T13:33:00Z,101,300,1,102,30'
    ].join('\n'))
    await writeFile(minute, [
      '20250603 133100;100;101;99;100;20',
      '20250603 133200;100;102;100;101;10'
    ].join('\n'))
    await writeFile(bad, 'not native Minute')
    const window = { start: '2025-06-03T13:30:00Z', end: '2025-06-03T13:32:00Z' }
    const tvSelection = await call('pick')
    assert.equal(tvSelection.selection.format, 'csv')
    const wrong = await call('analyze', {
      token: tvSelection.selection.token, vendor: 'ninjatrader-minute', symbol: 'MNQ 09-26', priceType: 'last'
    })
    assert.equal(wrong.error.code, 'vendor-file-mismatch')
    const chart = await call('analyze', {
      token: tvSelection.selection.token, vendor: 'tradingview', symbol: 'CME_MINI:MNQU2026',
      timeLabel: 'end', closedPolicy: 'drop-last', seconds: 60, volumeColumn: 'Volume', level: 101,
      output: accidentalOutput, ...window
    })
    assert.equal(chart.ok, true)
    assert.equal(chart.result.count, 2)
    assert.equal(chart.result.range_points, 3)
    assert.equal(chart.result.missing_volume, 0)
    assert.equal(chart.result.coverage.status, 'complete')
    assert.equal(chart.result.import.input_time_label, 'end')
    assert.equal(chart.result.import.drop_last, true)
    assert.equal(chart.result.import.normalized_csv_written, false)
    await assert.rejects(import('node:fs/promises').then(m => m.stat(accidentalOutput)), { code: 'ENOENT' })

    selected = minute
    const ntSelection = await call('pick')
    assert.equal(ntSelection.selection.format, 'txt')
    const otherWrong = await call('analyze', {
      token: ntSelection.selection.token, symbol: 'MNQ', source: 'synthetic'
    })
    assert.equal(otherWrong.error.code, 'vendor-file-mismatch')
    const nt = await call('analyze', {
      token: ntSelection.selection.token, vendor: 'ninjatrader-minute', symbol: 'MNQ 09-26',
      priceType: 'bid', ...window
    })
    assert.equal(nt.ok, true)
    assert.equal(nt.result.coverage.status, 'complete')
    assert.equal(nt.result.symbol, 'MNQ 09-26')
    assert.equal(nt.result.first, '2025-06-03T13:30:00+00:00')
    assert.equal(nt.result.import.price_type, 'bid')

    selected = bad
    const badSelection = await call('pick')
    const invalid = await call('analyze', {
      token: badSelection.selection.token, vendor: 'ninjatrader-minute', symbol: 'MNQ 09-26', priceType: 'last'
    })
    assert.equal(invalid.error.code, 'invalid-vendor-export')
    assert.ok(!JSON.stringify(invalid).includes(work))
  } finally {
    await rm(work, { recursive: true, force: true })
  }
})
