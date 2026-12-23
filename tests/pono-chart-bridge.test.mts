import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { chartOptions, registerPonoChartIpc } from '../overlay/apps/desktop/electron/pono-chart-bridge.ts'

const probe = spawnSync(process.env.PONO_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
  ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' })
const python = probe.stdout?.trim() || ''
assert.ok(path.isAbsolute(python), 'Set PONO_TEST_PYTHON to a Python 3.11+ runtime')
const skillDir = fileURLToPath(new URL('../overlay/skills/finance/pono-bars', import.meta.url))
const doc = 'file:///desktop/dist/index.html'
const frame = { url: doc + '#/trading' }
const opts = {
  symbol: 'MNQ', source: 'My historical export', seconds: 60,
  start: '2025-06-03T13:30:00Z', end: '2025-06-03T13:32:00Z', limit: 2
}

function client(ownFrame = frame) {
  return { sender: Object.assign(new EventEmitter(), { mainFrame: frame }), senderFrame: ownFrame }
}

function fixture(dir: string, file: string) {
  const handlers = new Map<string, Function>()
  const owner = client()
  const secondary = client()
  let nextPick = file
  let nextSave: string|null=null
  let beforeSave=()=>{}
  let beforeTrust=()=>{}
  let saves=0
  let picks = 0
  const progress: string[] = []
  let onProgress = (_state: string) => undefined
  let beforePickerReturns = () => undefined
  const invalidate = registerPonoChartIpc({ handle: (name, handler) => { handlers.set(name, handler) } }, {
    expectedUrl: () => doc,
    saveCopy: async () => {saves++;beforeSave();return nextSave},
    isWindowTrusted: event => {beforeTrust();return event.sender === owner.sender || event.sender === secondary.sender},
    pick: async () => { picks++; beforePickerReturns(); return nextPick },
    pickMappedCsv: async () => { picks++; beforePickerReturns(); return nextPick },
    pickWorkbook: async () => { picks++; beforePickerReturns(); return nextPick },
    pickVendor: async () => { picks++; beforePickerReturns(); return nextPick },
    skillDir: () => dir,
    runtime: async () => ({ python }),
    onProgress: (_owner, state) => { progress.push(state); onProgress(state) }
  })
  return {
    call: (name: string, options?: unknown, event = owner) =>
      handlers.get('hermes:pono-chart:' + name)!(event, options),
    setPick: (next: string) => { nextPick = next },
    setSave:(next:string|null)=>{nextSave=next},beforeSave:(fn:()=>void)=>{beforeSave=fn},saves:()=>saves,beforeTrust:(fn:()=>void)=>{beforeTrust=fn},
    beforePick: (callback: () => void) => { beforePickerReturns = callback },
    picks: () => picks, owner, secondary, invalidate, progress, afterProgress: (fn: typeof onProgress) => { onProgress = fn }
  }
}

const mockScript = String.raw`
import argparse, json
from pathlib import Path
p = argparse.ArgumentParser()
p.add_argument("file", type=Path)
for field in ("symbol","source","start","end","seconds","aggregate-seconds","limit"):
    p.add_argument("--"+field)
a = p.parse_args()
assert a.file.exists() and a.file.suffix in ('.csv','.parquet')
counter = Path(__file__).with_suffix(".count")
with counter.open("a",encoding="utf-8",newline="\n") as f:
    f.write("run\n")
row = dict(timestamp="2025-06-03T13:30:00+00:00",open=100,high=101,low=99,close=100,volume=20,observed_count=1,expected_count=1,complete=True,private_file=str(a.file))
print(json.dumps(dict(symbol=a.symbol, source=a.source, start=a.start, end_exclusive=a.end,
    base_seconds=int(a.seconds), bucket_seconds=int(a.aggregate_seconds or a.seconds), bars=[row],
    coverage=dict(status="incomplete",expected_count=2,observed_count=1,missing_count=1),next_start=None,
    private_file=str(a.file))))
`

test('validate chart arguments and restrict the child argv', () => {
  const token = 'eddc1356-4d78-4582-b4c3-ceed1100b51f'
  const valid = { ...opts, token }
  assert.ok(chartOptions(valid))
  for (const symbol of ['@NQ', '^GSPC', '$SPX', '日経225', '--help']) {
    const params = chartOptions({ ...valid, symbol, source: '# Local data (東京)' })
    assert.ok(params?.args.includes('--symbol=' + symbol))
    assert.ok(params?.args.includes('--source=# Local data (東京)'))
  }
  assert.equal(chartOptions({ ...valid, source: undefined })?.source, 'local file')
  for (const invalid of [
    { limit: 2001 }, { start: '2025-06-03T13:30:00' }, { seconds: '60' },
    { symbol: '@NQ\nnext' }, { symbol: 'X\u0000' }, { source: 'A\u2028B' },
    { source: 'A\u0085B' }, { source: 'A\u202eB' }, { symbol: 'x'.repeat(97) },
    { source: 'x'.repeat(81) }, { aggregateSeconds: 90 }, { end: opts.start }
  ]) assert.equal(chartOptions({ ...valid, ...invalid }), null)
  assert.equal(chartOptions({ ...valid, file: '/not-selected', command: 'exec' })?.args.some(arg => arg.includes('not-selected')), false)
})

test('native grant, exact-input cache, explicit reload, cross-window and auth invalidation', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-chart-test-'))
  try {
    const scripts = path.join(work, 'scripts')
    await mkdir(scripts)
    await writeFile(path.join(scripts, 'chart_window.py'), mockScript)
    const source = path.join(work, 'synthetic.csv')
    await writeFile(source, 'synthetic')
    const u = fixture(work, source)
    const subframe = { ...u.owner, senderFrame: { url: doc } }
    assert.equal((await u.call('pick', undefined, subframe)).error.code, 'not-allowed')
    assert.equal(u.picks(), 0)
    const picked = await u.call('pick')
    const params = { ...opts, token: picked.selection.token }
    assert.equal(picked.selection.name, 'synthetic.csv')
    assert.equal(picked.selection.format, 'csv')
    assert.equal((await u.call('window', params, u.secondary)).error.code, 'selection-expired')
    const report = await u.call('window', params)
    assert.equal(report.ok, true, JSON.stringify(report))
    assert.equal(report.result.bars[0].timestamp, '2025-06-03T13:30:00+00:00')
    assert.equal(report.result.coverage.missing_count, 1)
    assert.ok(!JSON.stringify(report).includes(work))
    assert.deepEqual(await u.call('window', params), report)
    const count = path.join(scripts, 'chart_window.count')
    assert.equal(await readFile(count, 'utf8'), 'run\n')
    await writeFile(source, 'altered source with a different byte size')
    assert.equal((await u.call('window', params)).error.code, 'file-changed')
    const reloaded = await u.call('reload', { token: picked.selection.token, file: '/untrusted' })
    assert.notEqual(reloaded.selection.token, picked.selection.token)
    assert.equal(u.picks(), 1)
    assert.equal((await u.call('window', params)).error.code, 'selection-expired')
    const fresh = { ...params, token: reloaded.selection.token }
    assert.equal((await u.call('window', fresh)).ok, true)
    assert.equal(await readFile(count, 'utf8'), 'run\nrun\n')
    u.invalidate()
    assert.equal((await u.call('window', fresh)).error.code, 'selection-expired')
    assert.equal((await u.call('reload', fresh)).error.code, 'selection-expired')
    const txt = path.join(work, 'unmapped.txt')
    await writeFile(txt, 'not normalized')
    u.setPick(txt)
    assert.equal((await u.call('pick')).error.code, 'invalid-file')
    u.setPick(source)
    u.beforePick(u.invalidate)
    assert.equal((await u.call('pick')).error.code, 'selection-expired')
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('real normalized fixture returns two exact historical chart bars', {
  skip: !existsSync(path.join(skillDir, 'scripts', 'chart_window.py'))
}, async () => {
  const u = fixture(skillDir, path.join(skillDir, 'example.csv'))
  const picked = await u.call('pick')
  const report = await u.call('window', { ...opts, token: picked.selection.token })
  assert.equal(report.ok, true, JSON.stringify(report))
  assert.equal(report.result.bars.length, 2)
  assert.equal(report.result.bars[0].open, 100)
  assert.equal(report.result.bars[1].close, 101)
  assert.equal(report.result.coverage.status, 'complete')
  assert.equal(report.result.indicators, undefined)
  const indicators = { sma: 2, ema: 2, rsi: 1, atr: 2 }
  const checked = await u.call('window', { ...opts, token: picked.selection.token, indicators })
  assert.equal(checked.ok, true, JSON.stringify(checked))
  assert.equal(checked.result.indicators.history, 'window-local')
  assert.deepEqual(checked.result.indicators.series.sma.map((x: { value: unknown }) => x.value), [null, 100.5])
  assert.equal((await u.call('window', { ...opts, token: picked.selection.token, indicators: { ...indicators, sma: 0 } })).error.code, 'invalid-options')

})

const indexMock = String.raw`
import argparse, json
from pathlib import Path
p = argparse.ArgumentParser()
p.add_argument("verb")
p.add_argument("file", type=Path)
p.add_argument("--index",type=Path)
for field in ("symbol","start","end","seconds","aggregate-seconds","limit"):
    p.add_argument("--"+field)
a=p.parse_args()
assert a.file.is_file()
log=Path(__file__).with_suffix(".calls")
with log.open("a",encoding="utf-8",newline="\n") as f:
    f.write(a.verb+" "+str(a.index)+"\n")
if a.verb=="build":
    a.index.write_text("fake private index",encoding="utf-8")
    print(json.dumps(dict(mode="indexed",state="ready",symbol=None,source="local file",base_seconds=None,
        count=2,duplicates=0,first="2025-06-03T13:30:00+00:00",last="2025-06-03T13:31:00+00:00",
        interval_evidence=dict(min_positive_seconds=60,gcd_seconds=60,uniform_delta=True,count_deltas=1),private_path=str(a.index))))
else:
    assert a.index.is_file()
    assert a.symbol=="MNQ" and a.seconds=="60"
    print(json.dumps(dict(mode="indexed",symbol=a.symbol,source="local file",start=a.start,end_exclusive=a.end,
        base_seconds=60,bucket_seconds=60,bars=[],coverage=dict(status="incomplete",expected_count=2,observed_count=0,missing_count=2),next_start=None,
        private_path=str(a.index))))
`

test('inspect and page query reuse only the private index for this grant, and remove it on invalidation', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-chart-index-test-'))
  try {
    const scripts = path.join(work, 'scripts')
    await mkdir(scripts)
    await writeFile(path.join(scripts, 'chart_index.py'), indexMock)
    const source = path.join(work, 'synthetic.csv')
    await writeFile(source, 'synthetic')
    const u = fixture(work, source)
    const picked = await u.call('pick')
    const request = { ...opts, token: picked.selection.token }
    const manifest = await u.call('inspect', { token: request.token, index: '/renderer-must-not-set-index' })
    assert.equal(manifest.ok, true, JSON.stringify(manifest))
    assert.equal(manifest.result.symbol, null)
    assert.equal(manifest.result.base_seconds, null)
    assert.equal(manifest.result.interval_evidence.min_positive_seconds, 60)
    assert.equal(manifest.result.private_path, undefined)
    const again = await u.call('inspect', { token: request.token })
    assert.deepEqual(again, manifest)
    const report = await u.call('window', request)
    assert.equal(report.ok, true, JSON.stringify(report))
    assert.equal(report.result.mode, 'indexed')
    assert.equal(report.result.source, request.source)
    assert.equal(report.result.private_path, undefined)
    const log = await readFile(path.join(scripts, 'chart_index.calls'), 'utf8')
    const calls = log.trim().split('\n')
    assert.equal(calls.length, 2)
    assert.ok(calls[0].startsWith('build '))
    const index = calls[0].slice(6)
    assert.equal(calls[1], 'query ' + index)
    assert.ok(existsSync(index))
    assert.deepEqual(u.progress, ['indexing','idle','idle','loading','idle'])
    u.invalidate()
    for (let attempts = 0; attempts < 30 && existsSync(index); attempts++) {
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.ok(!existsSync(index))
    assert.equal((await u.call('inspect', { token: request.token })).error.code, 'selection-expired')
  } finally {
    await rm(work, { force: true, recursive: true })
  }
})

test('real indexed inspect, recent and adjacent history reuse one normalized import', {
  skip: !existsSync(path.join(skillDir, 'scripts', 'chart_index.py'))
}, async (t) => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-chart-index-real-'))
  const source = path.join(work, 'synthetic-100k.csv')
  const starts = Date.parse('2025-01-02T14:30:00Z')
  const csv = ['time,open,high,low,close,volume,symbol']
  for (let i = 99_999; i >= 0; i--) {
    csv.push(new Date(starts + i * 60_000).toISOString() + ',100,101,99,100,20,@NQ')
  }
  await writeFile(source, csv.join('\n') + '\n')
  const u = fixture(skillDir, source)
  try {
    const picked = await u.call('pick')
    const token = picked.selection.token
    let time = performance.now()
    const metadata = await u.call('inspect', { token })
    const building = performance.now() - time
    assert.equal(metadata.ok, true, JSON.stringify(metadata))
    assert.equal(metadata.result.count, 100_000)
    assert.equal(metadata.result.symbol, '@NQ')
    assert.equal(metadata.result.base_seconds, null)
    assert.equal(metadata.result.interval_evidence.gcd_seconds, 60)
    const end = new Date(starts + 100_000 * 60_000).toISOString()
    const recent = new Date(starts + 97_600 * 60_000).toISOString()
    const params = { ...opts, token, symbol: '@NQ', source: '# Local (東京)', limit: 1200, start: recent, end,
      indicators: { sma: 2, ema: 2, rsi: 2, atr: 2 } }
    time = performance.now()
    const latest = await u.call('window', params)
    const firstPage = performance.now() - time
    assert.equal(latest.ok, true, JSON.stringify(latest))
    assert.equal(latest.result.mode, 'indexed')
    assert.equal(latest.result.symbol, '@NQ')
    assert.equal(latest.result.source, '# Local (東京)')
    assert.equal(latest.result.bars.length, 1200)
    time = performance.now()
    const second = await u.call('window', { ...params, start: latest.result.next_start })
    const secondPage = performance.now() - time
    assert.equal(second.ok, true, JSON.stringify(second))
    assert.equal(second.result.bars.length, 1200)
    assert.equal(second.result.next_start, null)
    assert.equal(u.progress.filter(state => state === 'indexing').length, 1)
    assert.equal(latest.result.indicators.history, 'window-local')
    assert.equal(latest.result.indicators.series.sma[0].status, 'warmup')
    assert.equal(latest.result.indicators.series.sma[1].value, 100)
    assert.equal(latest.result.indicators.series.rsi[2].value, 50)
    assert.equal(second.result.indicators.series.sma[0].status, 'warmup')
    assert.equal(latest.result.indicators.series.sma[1].timestamp, latest.result.bars[1].timestamp)
    const tmp = path.join(work, 'owned-test-temp')
    await mkdir(tmp)
    const originals = ['TMP', 'TEMP', 'TMPDIR'].map(key => [key, process.env[key]] as const)
    for (const [key] of originals) process.env[key] = tmp
    const cancellable = fixture(skillDir, source)
    try {
      const selection = await cancellable.call('pick')
      let requestCancel: Promise<boolean> | undefined
      cancellable.afterProgress(state => {
        if (state === 'indexing') requestCancel = new Promise(resolve =>
          setTimeout(async () => resolve(await cancellable.call('cancel')), 35))
      })
      const outcome = await cancellable.call('inspect', { token: selection.selection.token })
      assert.equal(await requestCancel, true)
      assert.equal(outcome.error.code, 'cancelled')
      assert.deepEqual(await readdir(tmp), [])
    } finally {
      cancellable.invalidate()
      for (const [key, value] of originals) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
    t.diagnostic('100k reversed CSV: build ' + building.toFixed(0) + 'ms, page 1 ' + firstPage.toFixed(0) + 'ms, page 2 ' + secondPage.toFixed(0) + 'ms')
  } finally {
    u.invalidate()
    await rm(work, { force: true, recursive: true })
  }
})

test('vendor mapping only reads picker-selected sources and issues disposable normal chart tokens', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-vendor-fixtures-'))
  const temp = path.join(work, 'owned')
  await mkdir(temp)
  const old = process.env.TMPDIR
  process.env.TMPDIR = temp
  const source = path.join(work, 'tv.csv')
  const nt = path.join(work, 'minute.txt')
  const original = 'time,open,high,low,close\n2025-06-03T09:31:00,100,102,99,101\n2025-06-03T09:32:00,101,103,99,102\n'
  await writeFile(source, original)
  await writeFile(nt, '20250603 133100;100;102;99;101;7\n')
  const u = fixture(skillDir, source)
  const tv = { vendor:'tradingview', symbol:'MNQ', seconds:60, timeLabel:'end', closePolicy:'drop-last', timezone:'America/New_York' }
  const ninja = { vendor:'ninjatrader-minute', symbol:'MNQ', priceType:'last' }
  try {
    const prior = await u.call('pick')
    assert.equal((await u.call('normalize', { ...tv, path: nt })).error.code, 'invalid-options')
    assert.equal((await u.call('normalize', ninja)).error.code, 'invalid-file')
    u.beforePick(() => { void u.call('cancel') })
    assert.equal((await u.call('normalize', tv)).error.code, 'cancelled')
    u.beforePick(() => {})
    assert.equal((await u.call('reload', { token: prior.selection.token })).ok, true)
    const result = await u.call('normalize', tv)
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual([result.normalization.first, result.normalization.last, result.normalization.count],
      ['2025-06-03T13:30:00+00:00', '2025-06-03T13:30:00+00:00', 1])
    assert.ok(!JSON.stringify(result).includes(work))
    assert.equal(await readFile(source, 'utf8'), original)
    const token = result.selection.token
    const report = await u.call('window', { ...opts, token })
    assert.equal(report.ok, true)
    assert.equal(report.result.bars[0].volume, null)
    assert.equal((await u.call('window', { ...opts, token }, u.secondary)).error.code, 'selection-expired')
    assert.equal(await u.call('release', token), true)
    assert.equal((await u.call('window', { ...opts, token })).error.code, 'selection-expired')
    await writeFile(source, 'time,open,high,low,close\n2025-11-02T01:30:00,100,102,99,101\n')
    assert.equal((await u.call('normalize', { ...tv, closePolicy: 'closed' })).error.code, 'invalid-time')
    u.setPick(nt)
    const other = await u.call('normalize', ninja)
    assert.equal(other.ok, true, JSON.stringify(other))
    assert.equal(other.normalization.first, result.normalization.first)
    assert.equal((await u.call('window', { ...opts, token: other.selection.token })).result.bars[0].volume, 7)
    u.invalidate()
    assert.equal((await u.call('window', { ...opts, token: other.selection.token })).error.code, 'selection-expired')
    if (process.platform !== 'win32') {
      for (let i = 0; i < 30 && (await readdir(temp)).length > 0; i++) await new Promise(resolve => setTimeout(resolve, 15))
      assert.deepEqual(await readdir(temp), [])
    }
  } finally {
    u.invalidate()
    if (old === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = old
    await rm(work, { recursive: true, force: true })
  }
})

test('converted history staging preserves an indexed chart until a successful first load', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-chart-swap-'))
  const a = path.join(work, 'a.csv'), b = path.join(work, 'b.csv')
  await writeFile(a, 'time,open,high,low,close,volume\n2025-06-03T13:30:00Z,100,102,99,101,10\n2025-06-03T13:31:00Z,101,103,100,102,20\n')
  await writeFile(b, 'time,open,high,low,close\n2025-06-03T13:30:00Z,200,202,199,201\n2025-06-03T13:31:00Z,201,203,200,202\n')
  const u = fixture(skillDir, a)
  const tv = { vendor: 'tradingview', symbol: 'MNQ', seconds: 60, timeLabel: 'start', closePolicy: 'closed' }
  try {
    const prior = await u.call('pick')
    const query = { ...opts, token: prior.selection.token, limit: 1 }
    assert.equal((await u.call('inspect', { token: query.token })).ok, true)
    const first = await u.call('window', query)
    assert.equal(first.result.bars[0].close, 101)
    const later = { ...query, start: first.result.next_start }
    const second = await u.call('window', later)
    assert.equal(second.result.bars[0].close, 102)
    u.setPick(b)
    const preview = await u.call('normalize', tv)
    assert.equal(preview.ok, true, JSON.stringify(preview))
    assert.deepEqual(await u.call('window', later), second, 'A must remain usable while B is staged')
    assert.equal((await u.call('window', { ...query, token: preview.selection.token }, u.secondary)).error.code, 'selection-expired')
    assert.equal(await u.call('release', preview.selection.token, u.secondary), false)
    assert.equal(await u.call('release', preview.selection.token), true)
    assert.deepEqual(await u.call('window', query), first, 'discard must preserve A and its cache')
    const next = await u.call('normalize', tv)
    const candidate = { ...query, token: next.selection.token }
    assert.equal((await u.call('window', { ...candidate, symbol: 'WRONG' })).ok, false)
    assert.deepEqual(await u.call('window', later), second, 'failed B load must preserve A')
    let cancelled: Promise<boolean> | undefined
    u.afterProgress(state => {
      if (state === 'loading') cancelled = u.call('cancel')
    })
    assert.equal((await u.call('window', candidate)).error.code, 'cancelled')
    assert.equal(await cancelled, true)
    u.afterProgress(() => {})
    assert.deepEqual(await u.call('window', later), second, 'cancelled B load must preserve A')
    const good = await u.call('window', candidate)
    assert.equal(good.ok, true, JSON.stringify(good))
    assert.equal(good.result.bars[0].close, 201)
    assert.equal((await u.call('window', query)).error.code, 'selection-expired')
    assert.equal((await u.call('window', { ...candidate, start: good.result.next_start })).result.bars[0].close, 202)
    assert.equal(u.progress.filter(state => state === 'indexing').length, 1)
    const staged = await u.call('normalize', tv)
    const replaced = await u.call('normalize', tv)
    assert.equal((await u.call('window', { ...candidate, token: staged.selection.token })).error.code, 'selection-expired')
    assert.equal((await u.call('window', candidate)).ok, true)
    u.invalidate()
    assert.equal((await u.call('window', candidate)).error.code, 'selection-expired')
    assert.equal((await u.call('window', { ...candidate, token: replaced.selection.token })).error.code, 'selection-expired')
  } finally {
    u.invalidate()
    await rm(work, { recursive: true, force: true })
  }
})

test('native XLSX picker grant and explicit mapping preserve A until successful first B load', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-workbook-chart-'))
  const a = path.join(work, 'a.csv'), b = path.join(work, 'b.xlsx')
  await writeFile(a, 'time,open,high,low,close,volume\n2025-06-03T13:30:00Z,100,102,99,101,10\n2025-06-03T13:31:00Z,101,103,100,102,20\n')
  const generator = String.raw`
import zipfile,sys
ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
dr='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
rel='http://schemas.openxmlformats.org/package/2006/relationships'
header='<row r="1">'+''.join(f'<c r="{c}1" t="inlineStr"><is><t>{n}</t></is></c>' for c,n in zip('ABCDEF',['When','O','H','L','C','V']))+'</row>'
def row(n,t,prices):
    return f'<row r="{n}"><c r="A{n}" t="str"><v>{t}</v></c>'+''.join(f'<c r="{c}{n}"><v>{v}</v></c>' for c,v in zip('BCDEF',prices))+'</row>'
with zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>')
    z.writestr('xl/workbook.xml',f'<workbook xmlns="{ns}" xmlns:r="{dr}"><sheets><sheet name="History" sheetId="1" r:id="s"/></sheets></workbook>')
    z.writestr('xl/_rels/workbook.xml.rels',f'<Relationships xmlns="{rel}"><Relationship Id="s" Type="{dr}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
    z.writestr('xl/worksheets/sheet1.xml',f'<worksheet xmlns="{ns}"><sheetData>'+header+row(2,'2025-06-03T09:31:00-04:00',[200,205,199,201,11])+row(3,'2025-06-03T09:32:00-04:00',[201,204,200,202,12])+'</sheetData></worksheet>')
`
  const generated = spawnSync(python, ['-c', generator, b], { encoding: 'utf8' })
  assert.equal(generated.status, 0, generated.stderr)
  const original = await readFile(b)
  const u = fixture(skillDir, a)
  const mapping = { vendor: 'xlsx', symbol: 'MNQ', seconds: 60, timeLabel: 'end', closePolicy: 'closed',
    sheet: 'History', headerRow: 1, timestampFormat: 'iso',
    timestampColumn: 'When', openColumn: 'O', highColumn: 'H', lowColumn: 'L', closeColumn: 'C', volumeColumn: 'V' }
  try {
    const prior = await u.call('pick')
    const query = { ...opts, token: prior.selection.token, limit: 1 }
    assert.equal((await u.call('inspect', { token: query.token })).ok, true)
    const first = await u.call('window', query)
    const secondQuery = { ...query, start: first.result.next_start }
    const second = await u.call('window', secondQuery)
    u.setPick(b)
    const picked = await u.call('pick-workbook')
    assert.equal(picked.ok, true, JSON.stringify(picked))
    assert.equal(picked.selection.name, 'b.xlsx')
    assert.ok(!JSON.stringify(picked).includes(work))
    const workbook = { ...mapping, workbookToken: picked.selection.token }
    const metadataQuery = { workbookToken: picked.selection.token }
    assert.equal((await u.call('workbook-metadata', metadataQuery, u.secondary)).error.code, 'selection-expired')
    assert.equal((await u.call('workbook-metadata', { ...metadataQuery, file: b })).error.code, 'invalid-options')
    assert.deepEqual(await u.call('workbook-metadata', metadataQuery), {
      ok: true, metadata: { sheets: ['History'], dateSystem: '1900' }
    })
    assert.deepEqual(await u.call('workbook-metadata', { ...metadataQuery, sheet: 'History', headerRow: 1 }), {
      ok: true, metadata: { sheets: ['History'], dateSystem: '1900', sheet: 'History', headerRow: 1, headers: ['When','O','H','L','C','V'] }
    })
    assert.equal((await u.call('workbook-metadata', { ...metadataQuery, sheet: 'History', headerRow: 2 })).ok, false)
    assert.equal((await u.call('workbook-metadata', { ...metadataQuery, sheet: 'History', headerRow: 1001 })).error.code, 'invalid-options')
    assert.deepEqual(await u.call('window', secondQuery), second)
    assert.equal((await u.call('normalize', workbook, u.secondary)).error.code, 'selection-expired')
    assert.equal((await u.call('normalize', { ...workbook, file: b })).error.code, 'invalid-options')
    assert.equal((await u.call('normalize', { ...workbook, sheet: 'Wrong' })).ok, false)
    assert.deepEqual(await u.call('window', secondQuery), second)
    const preview = await u.call('normalize', workbook)
    assert.equal(preview.ok, true, JSON.stringify(preview))
    assert.equal(preview.normalization.first, '2025-06-03T13:30:00+00:00')
    assert.equal(preview.normalization.dateSystem, '1900')
    assert.equal(preview.normalization.sheet, 'History')
    assert.equal(preview.normalization.count, 2)
    assert.deepEqual(await u.call('window', secondQuery), second)
    assert.equal(await u.call('release', preview.selection.token), true)
    assert.deepEqual(await u.call('window', query), first)
    assert.equal((await u.call('normalize', workbook)).error.code, 'selection-expired')
    const selected = await u.call('pick-workbook')
    const next = await u.call('normalize', { ...workbook, workbookToken: selected.selection.token })
    assert.equal(next.ok, true, JSON.stringify(next))
    const bQuery = { ...query, token: next.selection.token }
    assert.equal((await u.call('window', { ...bQuery, symbol: 'WRONG' })).ok, false)
    assert.deepEqual(await u.call('window', secondQuery), second)
    const good = await u.call('window', bQuery)
    assert.equal(good.ok, true, JSON.stringify(good))
    assert.equal(good.result.bars[0].high, 205)
    assert.equal(good.result.bars[0].volume, 11)
    assert.equal(good.result.bars[0].timestamp, '2025-06-03T13:30:00+00:00')
    assert.equal((await u.call('window', query)).error.code, 'selection-expired')
    const stale = await u.call('pick-workbook')
    await writeFile(b, Buffer.concat([original, Buffer.from('changed')]))
    assert.equal((await u.call('normalize', { ...workbook, workbookToken: stale.selection.token })).error.code, 'file-changed')
    assert.equal(await u.call('release', stale.selection.token), true)
    await writeFile(b, original)
    const invalidated = await u.call('pick-workbook')
    u.invalidate()
    assert.equal((await u.call('normalize', { ...workbook, workbookToken: invalidated.selection.token })).error.code, 'selection-expired')
    assert.deepEqual(await readFile(b), original)
  } finally {
    u.invalidate()
    await rm(work, { recursive: true, force: true })
  }
})

test('mapped wide CSV uses native selected grant, bounded headers, inclusive UTC window and transactional preview', async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'pono-wide-csv-chart-'))
  const a = path.join(work, 'a.csv'), b = path.join(work, 'wide.csv')
  await writeFile(a, 'time,open,high,low,close,volume\n2025-06-03T13:30:00Z,100,102,99,101,10\n2025-06-03T13:35:00Z,101,103,100,102,20\n')
  const headers = 'bar_index,time,open,high,low,close,volume,median,range,body,upper_wick,lower_wick,volume_per_range,is_provisional,daily_status,daily_atr_percent,daily_direction,prior_daily_median,daily_median_side,trading_day,trading_day_source,bar_start_new_york,bar_end_new_york'.split(',')
  const row = (i: number, start: string, end: string, mark: string) => [i,end+'.0000000',200,205,199,201,11,202,6,1,4,1,2,mark,'done',4,'up',200,'above','2025-06-03','fixture',start,end]
  await writeFile(b, '\uFEFF' + [headers,row(0,'2025-06-03T09:30:00','2025-06-03T09:35:00','0'),row(1,'2025-06-03T09:35:00','2025-06-03T09:40:00','0'),row(2,'2025-06-03T09:40:00','2025-06-03T09:45:00','1')]
    .map(values => values.map(value => '"' + value + '"').join(',')).join('\r\n')+'\r\n')
  const original = await readFile(b)
  const u = fixture(skillDir, a)
  const mapping = { vendor: 'mapped-csv', delimiter: 'comma', headerRow: 1, symbol: 'MNQ', seconds: 300,
    timestampFormat: 'iso', timestampColumn: 'bar_start_new_york', timeLabel: 'start', timezone: 'America/New_York',
    openColumn: 'open', highColumn: 'high', lowColumn: 'low', closeColumn: 'close', volumeColumn: 'volume',
    provisionalColumn: 'is_provisional', closePolicy: 'drop-marked', sourceLabel: 'Synthetic unadjusted',
    rangeStart: '2025-06-03T13:30:00Z', rangeEnd: '2025-06-03T13:40:00Z' }
  try {
    const prior = await u.call('pick')
    const query = { ...opts, seconds: 300, token: prior.selection.token, end: '2025-06-03T13:40:00Z', limit: 1 }
    assert.equal((await u.call('inspect', { token: query.token })).ok, true)
    const first = await u.call('window', query)
    const later = { ...query, start: first.result.next_start }
    const second = await u.call('window', later)
    assert.equal(second.result.bars[0].close,102)
    u.setPick(b)
    const selected = await u.call('pick-mapped-csv')
    assert.equal(selected.ok,true,JSON.stringify(selected))
    assert.equal(selected.selection.name,'wide.csv')
    assert.ok(!JSON.stringify(selected).includes(work))
    const csvToken = selected.selection.token
    const headerQuery = { csvToken, delimiter: 'comma', headerRow: 1 }
    assert.equal((await u.call('mapped-csv-headers', headerQuery, u.secondary)).error.code,'selection-expired')
    assert.equal((await u.call('mapped-csv-headers', { ...headerQuery, file: b })).error.code,'invalid-options')
    assert.deepEqual(await u.call('mapped-csv-headers',headerQuery),{ok:true,metadata:{headers,delimiter:'comma',headerRow:1}})
    assert.equal((await u.call('mapped-csv-headers',{...headerQuery,headerRow:2})).ok,false)
    assert.equal((await u.call('normalize',{...mapping,csvToken,file:b})).error.code,'invalid-options')
    assert.equal((await u.call('normalize',{...mapping,csvToken},u.secondary)).error.code,'selection-expired')
    const conversion = u.call('normalize',{...mapping,csvToken})
    assert.equal(await u.call('cancel'),true)
    assert.equal((await conversion).error.code,'cancelled')
    assert.deepEqual(await u.call('window',later),second)
    const preview = await u.call('normalize',{...mapping,csvToken})
    assert.equal(preview.ok,true,JSON.stringify(preview))
    assert.equal(preview.normalization.count,2)
    assert.equal(preview.normalization.inputRows,3)
    assert.equal(preview.normalization.droppedMarkedRows,1)
    assert.equal(preview.normalization.first,'2025-06-03T13:30:00+00:00')
    assert.deepEqual(await u.call('window',later),second)
    assert.equal(await u.call('release',preview.selection.token),true)
    assert.deepEqual(await u.call('window',query),first)
    const again = await u.call('pick-mapped-csv')
    const next = await u.call('normalize',{...mapping,csvToken:again.selection.token})
    assert.equal(next.ok,true,JSON.stringify(next))
    const bQuery = { ...query, token: next.selection.token }
    assert.equal((await u.call('window',{...bQuery,symbol:'WRONG'})).ok,false)
    assert.deepEqual(await u.call('window',later),second)
    const good = await u.call('window',bQuery)
    assert.equal(good.ok,true,JSON.stringify(good))
    assert.equal(good.result.bars[0].high,205)
    assert.equal(good.result.bars[0].volume,11)
    assert.equal((await u.call('window',query)).error.code,'selection-expired')
    const stale = await u.call('pick-mapped-csv')
    u.invalidate()
    assert.equal((await u.call('mapped-csv-headers',{...headerQuery,csvToken:stale.selection.token})).error.code,'selection-expired')
    assert.deepEqual(await readFile(b),original)
  } finally {
    u.invalidate()
    await rm(work,{recursive:true,force:true})
  }
})

test('Save normalized copy requires promoted conversion and a new native-selected filename, preserves original mapping bytes',async()=>{
  const work=await mkdtemp(path.join(os.tmpdir(),'pono-save-copy-fixtures-'))
  const source=path.join(work,'wide.csv'),dest=path.join(work,'converted.csv')
  const original='time,open,high,low,close,provisional\n2025-06-03T13:30:00Z,100,101,99,100,0\n2025-06-03T13:35:00Z,100,102,99,101,0\n2025-06-03T13:40:00Z,101,103,99,102,0\n2025-06-03T13:45:00Z,102,104,100,103,1\n'
  await writeFile(source,original)
  const u=fixture(skillDir,source)
  try{
    const plain=await u.call('pick')
    assert.equal((await u.call('save-copy',{token:plain.selection.token})).error.code,'invalid-options')
    const picked=await u.call('pick-mapped-csv')
    const preview=await u.call('normalize',{vendor:'mapped-csv',symbol:'MNQ',seconds:300,csvToken:picked.selection.token,
      delimiter:'comma',headerRow:1,timestampFormat:'iso',timestampColumn:'time',timeLabel:'end',
      openColumn:'open',highColumn:'high',lowColumn:'low',closeColumn:'close',provisionalColumn:'provisional',
      closePolicy:'drop-marked',sourceLabel:'Synthetic unadjusted',rangeStart:'2025-06-03T13:30:00Z',rangeEnd:'2025-06-03T13:40:00Z'})
    assert.equal(preview.ok,true,JSON.stringify(preview))
    const token=preview.selection.token
    assert.equal((await u.call('save-copy',{token})).error.code,'selection-expired')
    assert.equal(u.saves(),0)
    assert.equal((await u.call('window',{...opts,token,seconds:300,end:'2025-06-03T13:35:00Z',limit:1})).ok,true)
    assert.equal((await u.call('save-copy',{token,path:dest})).error.code,'invalid-options')
    assert.equal((await u.call('save-copy',{token},u.secondary)).error.code,'selection-expired')
    assert.equal((await u.call('save-copy',{token})).error.code,'cancelled')
    u.setSave(source)
    assert.equal((await u.call('save-copy',{token})).error.code,'destination-exists')
    assert.equal(await readFile(source,'utf8'),original)
    u.setSave(dest)
    const out=await u.call('save-copy',{token})
    assert.equal(out.ok,true,JSON.stringify(out))
    assert.ok(!JSON.stringify(out).includes(work))
    assert.deepEqual({name:out.result.name,count:out.result.count,seconds:out.result.seconds,first:out.result.first,last:out.result.last,
      rangeStart:out.result.rangeStart,rangeEnd:out.result.rangeEnd,outputTimezone:out.result.outputTimezone,outputTimeLabel:out.result.outputTimeLabel},
      {name:'converted.csv',count:2,seconds:300,first:'2025-06-03T13:30:00+00:00',last:'2025-06-03T13:35:00+00:00',
        rangeStart:'2025-06-03T13:30:00Z',rangeEnd:'2025-06-03T13:40:00Z',outputTimezone:'UTC',outputTimeLabel:'start'})
    const copy=await readFile(dest,'utf8')
    assert.equal(Buffer.byteLength(copy),out.result.bytes)
    assert.equal(copy.trim().split('\n').length,3) // entire converted range, not just the single visible chart bar
    assert.match(copy,/13:35:00/);assert.doesNotMatch(copy,/13:25:00|13:40:00/)
    assert.equal((await u.call('save-copy',{token})).error.code,'destination-exists')
    assert.equal(await readFile(dest,'utf8'),copy)
    const counterpart=path.join(work,'peer.csv')
    const peerOriginal=`time,open,high,low,close
2025-06-03T13:30:00Z,200,204,198,202
2025-06-03T13:35:00Z,202,206,198,204
`
    await writeFile(counterpart,peerOriginal)
    u.setPick(counterpart)
    const peerPreview=await u.call('normalize',{vendor:'tradingview',symbol:'NQ',seconds:300,timeLabel:'start',closePolicy:'closed'})
    assert.equal(peerPreview.ok,true,JSON.stringify(peerPreview))
    const peerToken=peerPreview.selection.token
    assert.equal((await u.call('window',{...opts,token:peerToken,symbol:'NQ',seconds:300,end:'2025-06-03T13:40:00Z'})).ok,true)
    const peerCopy=path.join(work,'peer-normalized.csv');u.setSave(peerCopy)
    assert.equal((await u.call('save-copy',{token:peerToken})).ok,true)
    const comparison=spawnSync(python,[path.join(skillDir,'scripts','compare_series.py'),dest,peerCopy,
      '--left-symbol','MNQ','--right-symbol','NQ','--left-series','mapped synthetic MNQ','--right-series','TV synthetic NQ','--seconds','300'],{encoding:'utf8'})
    assert.equal(comparison.status,0,comparison.stderr)
    assert.equal(JSON.parse(comparison.stdout).alignment.matched,2)
    assert.equal(JSON.parse(comparison.stdout).returns.sample_size,1)
    assert.equal(await readFile(counterpart,'utf8'),peerOriginal)
    const postedDest=path.join(work,'already-published.csv')
    u.setSave(postedDest)
    u.beforeTrust(()=>{if(existsSync(postedDest)){u.beforeTrust(()=>{});u.invalidate()}})
    const posted=await u.call('save-copy',{token:peerToken})
    assert.equal(posted.error.code,'save-scope-changed')
    assert.ok(!JSON.stringify(posted).includes('already-published'))
    assert.equal(await readFile(postedDest,'utf8'),await readFile(peerCopy,'utf8'))
    u.setPick(source)
    const again=await u.call('normalize',{vendor:'tradingview',symbol:'MNQ',seconds:300,timeLabel:'start',closePolicy:'drop-last'})
    assert.equal(again.ok,true,JSON.stringify(again))
    const againToken=again.selection.token
    assert.equal((await u.call('window',{...opts,token:againToken,seconds:300,end:'2025-06-03T13:35:00Z'})).ok,true)
    const revokedDest=path.join(work,'revoked.csv')
    u.setSave(revokedDest);u.beforeSave(()=>u.invalidate())
    assert.equal((await u.call('save-copy',{token:againToken})).error.code,'selection-expired')
    assert.equal(existsSync(revokedDest),false)
    assert.equal((await u.call('save-copy',{token})).error.code,'selection-expired')
    assert.equal(await readFile(source,'utf8'),original)
    assert.equal((await readdir(work)).some(v=>v.startsWith('.pono-copy-')),false)
  }finally{u.invalidate();await rm(work,{recursive:true,force:true})}
})
