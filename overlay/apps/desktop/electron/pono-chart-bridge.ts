import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { saveNormalizedCopy } from './pono-normalized-copy.ts'

import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'

import {
  allowedLocalPath, buildBarsOptions, fail, mainDocumentAllowed, readSelection, runLocalJson, sameFile,
  type Analysis, type Failure, type FileGrant, type Runtime
} from './pono-bars-bridge.ts'

const defaultLimit = 1200
const maxLimit = 2000
const grantIdleMs = 30 * 60_000
const maxCachedPages = 4
const indexThresholdBytes = 8n * 1024n * 1024n
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
const nonPrintableLabel = /[\p{C}\p{Zl}\p{Zp}]/u

function chartLabel(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength &&
    value.trim() === value && !nonPrintableLabel.test(value)
}

type Index = { dir: string; file: string; manifest?: Record<string, unknown> }
type ConvertedCopy = { symbol:string; count:number; first:string; last:string; seconds:number; vendor:string; rangeStart:string|null; rangeEnd:string|null; sourceLabel:string|null }
type ChartGrant = FileGrant & {
  format: 'csv' | 'parquet'; cache: Map<string, Record<string, unknown>>
  owner: WebContents; release: () => void; timer?: ReturnType<typeof setTimeout>; index?: Index; retired?: boolean; managedDir?: string; displayName?: string; converted?: ConvertedCopy
}
type HistorySourceGrant = Omit<FileGrant, 'format'> & { kind: 'xlsx' | 'mapped-csv'; owner: WebContents; release: () => void; timer: ReturnType<typeof setTimeout> }
type ChartProgress = 'indexing' | 'loading' | 'idle'
type Selection = { ok: true; selection: { token: string; name: string; format: ChartGrant['format'] } } | Failure
type Row = Record<string, unknown>
const indicatorKeys = ['sma', 'ema', 'rsi', 'atr'] as const
type Periods = Record<(typeof indicatorKeys)[number], number>
type Params = { token: string; args: string[]; limit: number; seconds: number; aggregate: number; symbol: string; source: string; indicators?: Periods }

function obj(value: unknown): Row | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : null
}

function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function instant(value: unknown): value is string {
  return typeof value === 'string' && timestamp.test(value) && Number.isFinite(Date.parse(value))
}

export function chartOptions(raw: unknown): Params | null {
  const params = obj(raw)
  if (!params) return null
  const { token, symbol, source = 'local file', seconds, start, end, aggregateSeconds, limit = defaultLimit } = params
  if (typeof token !== 'string' || token.length !== 36 ||
      !chartLabel(symbol, 96) ||
      !chartLabel(source, 80) ||
      !integer(seconds, 1, 86_400) || !instant(start) || !instant(end) || Date.parse(start) >= Date.parse(end) ||
      !integer(limit, 1, maxLimit)) return null
  const aggregate = aggregateSeconds === undefined ? seconds : aggregateSeconds
  if (!integer(aggregate, seconds, 86_400 * 7) || aggregate % seconds !== 0) return null
  const args = ['--symbol=' + symbol, '--source=' + source, '--start=' + start, '--end=' + end,
    '--seconds=' + seconds, '--limit=' + limit]
  if (aggregateSeconds !== undefined) args.push('--aggregate-seconds=' + aggregate)
  let indicators: Periods | undefined
  if (params.indicators !== undefined) {
    const configured = obj(params.indicators)
    if (!configured || Object.keys(configured).length !== indicatorKeys.length) return null
    const { sma, ema, rsi, atr } = configured
    if (!integer(sma, 1, 2000) || !integer(ema, 1, 2000) || !integer(rsi, 1, 2000) || !integer(atr, 1, 2000)) return null
    indicators = { sma, ema, rsi, atr }
    args.push('--indicators=' + JSON.stringify(indicators))
  }
  return { token, args, limit, seconds, aggregate, symbol, source, ...(indicators ? { indicators } : {}) }
}

export function chartVendorOptions(raw: unknown) {
  const input = obj(raw)
  if (!input) return null
  const { vendor, symbol, seconds, timeLabel, timezone, closePolicy, priceType, volumeColumn } = input
  if (vendor === 'mapped-csv') {
    const { csvToken, delimiter, headerRow, timestampFormat, timestampColumn, openColumn, highColumn,
      lowColumn, closeColumn, symbolColumn, provisionalColumn, rangeStart, rangeEnd, sourceLabel } = input
    const allowed = ['vendor','symbol','seconds','timeLabel','timezone','closePolicy','volumeColumn','csvToken',
      'delimiter','headerRow','timestampFormat','timestampColumn','openColumn','highColumn','lowColumn',
      'closeColumn','symbolColumn','provisionalColumn','rangeStart','rangeEnd','sourceLabel']
    if (Object.keys(input).some(key => !allowed.includes(key)) ||
        typeof csvToken !== 'string' || !/^[0-9a-f-]{36}$/i.test(csvToken) ||
        (delimiter !== 'comma' && delimiter !== 'semicolon' && delimiter !== 'tab') ||
        !integer(headerRow, 1, 1000) || !integer(seconds, 1, 86_399) ||
        (timeLabel !== 'start' && timeLabel !== 'end') ||
        (closePolicy !== 'closed' && closePolicy !== 'drop-last' && closePolicy !== 'drop-marked') ||
        (timestampFormat !== 'iso' && timestampFormat !== 'us-24h' && timestampFormat !== 'us-12h') ||
        (timestampFormat !== 'iso' && !timezone) || (closePolicy === 'drop-marked' && !provisionalColumn) ||
        !chartLabel(sourceLabel, 80) ||
        ((rangeStart !== undefined || rangeEnd !== undefined) &&
          (!instant(rangeStart) || !instant(rangeEnd) || Date.parse(rangeStart) >= Date.parse(rangeEnd)))) return null
    const names = [timestampColumn, openColumn, highColumn, lowColumn, closeColumn,
      ...[volumeColumn, symbolColumn, provisionalColumn].filter(value => value !== undefined)]
    if (!names.every(name => chartLabel(name, 128)) ||
        new Set((names as string[]).map(name => name.toLowerCase())).size !== names.length) return null
    const checked = buildBarsOptions({ token: '00000000-0000-0000-0000-000000000000', vendor: 'tradingview', symbol,
      seconds, timeLabel, timezone, closedPolicy: 'confirmed-closed' })
    if (!checked || timezone === 'localtime' || timezone === 'posixrules' ||
        (typeof timezone === 'string' && /^(right|posix)\//.test(timezone))) return null
    const args = ['--symbol=' + symbol, '--source-label=' + sourceLabel, '--delimiter=' + delimiter,
      '--header-row=' + headerRow, '--seconds=' + seconds, '--time-label=' + timeLabel,
      '--timestamp-format=' + timestampFormat, '--timestamp-column=' + timestampColumn,
      '--open-column=' + openColumn, '--high-column=' + highColumn, '--low-column=' + lowColumn, '--close-column=' + closeColumn,
      ...(timezone ? ['--timezone=' + timezone] : []), ...(volumeColumn ? ['--volume-column=' + volumeColumn] : []),
      ...(symbolColumn ? ['--symbol-column=' + symbolColumn] : []),
      ...(provisionalColumn ? ['--provisional-column=' + provisionalColumn] : []),
      ...(rangeStart && rangeEnd ? ['--range-start=' + rangeStart, '--range-end=' + rangeEnd] : []),
      closePolicy === 'closed' ? '--confirmed-closed' : closePolicy === 'drop-last' ? '--drop-last' : '--drop-marked']
    return { vendor, csvToken, args, seconds, inputTimeLabel: timeLabel, timezone, closePolicy, volumeColumn,
      priceType: undefined, delimiter, headerRow, timestampFormat, provisionalColumn, rangeStart: rangeStart as string | undefined, rangeEnd: rangeEnd as string | undefined, sourceLabel } as const
  }
  if (vendor === 'xlsx') {
    const { workbookToken, sheet, headerRow, timestampFormat, dateSystem,
      timestampColumn, openColumn, highColumn, lowColumn, closeColumn } = input
    const allowed = ['vendor', 'symbol', 'seconds', 'timeLabel', 'timezone', 'closePolicy', 'volumeColumn',
      'workbookToken', 'sheet', 'headerRow', 'timestampFormat', 'dateSystem',
      'timestampColumn', 'openColumn', 'highColumn', 'lowColumn', 'closeColumn']
    if (Object.keys(input).some(key => !allowed.includes(key)) ||
        typeof workbookToken !== 'string' || !/^[0-9a-f-]{36}$/i.test(workbookToken) ||
        !chartLabel(sheet, 31) || !integer(headerRow, 1, 1_048_576) ||
        !integer(seconds, 1, 86_399) || (timeLabel !== 'start' && timeLabel !== 'end') ||
        (closePolicy !== 'closed' && closePolicy !== 'drop-last') ||
        (timestampFormat !== 'excel-serial' && timestampFormat !== 'iso') ||
        (dateSystem !== undefined && dateSystem !== '1900' && dateSystem !== '1904') ||
        (timestampFormat === 'excel-serial' && (!dateSystem || !timezone))) return null
    const names = [timestampColumn, openColumn, highColumn, lowColumn, closeColumn,
      ...(volumeColumn === undefined ? [] : [volumeColumn])]
    if (!names.every(name => chartLabel(name, 128)) ||
        new Set((names as string[]).map(name => name.toLowerCase())).size !== names.length) return null
    // Let the existing narrow vendor validator enforce symbol/timezone syntax.
    const checked = buildBarsOptions({ token: '00000000-0000-0000-0000-000000000000',
      vendor: 'tradingview', symbol, seconds, timeLabel, timezone, closedPolicy: closePolicy === 'closed' ? 'confirmed-closed' : 'drop-last' })
    if (!checked || timezone === 'localtime' || timezone === 'posixrules' ||
        (typeof timezone === 'string' && /^(right|posix)\//.test(timezone))) return null
    const args = ['--symbol=' + symbol, '--sheet=' + sheet, '--header-row=' + headerRow,
      '--seconds=' + seconds, '--time-label=' + timeLabel, '--timestamp-format=' + timestampFormat,
      '--timestamp-column=' + timestampColumn, '--open-column=' + openColumn, '--high-column=' + highColumn,
      '--low-column=' + lowColumn, '--close-column=' + closeColumn,
      closePolicy === 'closed' ? '--confirmed-closed' : '--drop-last',
      ...(timezone ? ['--timezone=' + timezone] : []), ...(dateSystem ? ['--date-system=' + dateSystem] : []),
      ...(volumeColumn ? ['--volume-column=' + volumeColumn] : [])]
    return { vendor, workbookToken, args, seconds, inputTimeLabel: timeLabel, timezone, closePolicy,
      sheet, headerRow, timestampFormat, dateSystem, volumeColumn, priceType: undefined } as const
  }
  if (vendor !== 'tradingview' && vendor !== 'ninjatrader-minute') return null
  const tradingview = vendor === 'tradingview'
  const allowed = tradingview
    ? ['vendor', 'symbol', 'seconds', 'timeLabel', 'timezone', 'closePolicy', 'volumeColumn']
    : ['vendor', 'symbol', 'priceType']
  if (Object.keys(input).some(key => !allowed.includes(key))) return null
  if (tradingview && (!integer(seconds, 1, 86_400) || (closePolicy !== 'closed' && closePolicy !== 'drop-last'))) return null
  if (timezone === 'localtime' || timezone === 'posixrules' ||
      (typeof timezone === 'string' && /^(right|posix)\//.test(timezone))) return null
  const checked = buildBarsOptions({ token: '00000000-0000-0000-0000-000000000000',
    vendor, symbol, ...(tradingview ? {
      seconds, timeLabel, timezone, volumeColumn, closedPolicy: closePolicy === 'closed' ? 'confirmed-closed' : 'drop-last'
    } : { priceType }) })
  if (!checked) return null
  return { vendor: vendor as 'tradingview' | 'ninjatrader-minute', args: checked.args, seconds: tradingview ? seconds : 60,
    inputTimeLabel: tradingview ? timeLabel : 'end', timezone, closePolicy, priceType, volumeColumn }
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function chartReport(raw: Row, params: Params): Analysis {
  const invalid = () => fail('invalid-output', 'The local chart tool did not return a valid bounded chart.')
  const { symbol, source, start, end_exclusive, base_seconds, bucket_seconds, bars, next_start } = raw
  const coverage = obj(raw.coverage)
  if (!chartLabel(symbol, 96) || !chartLabel(source, 80) ||
      !instant(start) || !instant(end_exclusive) || Date.parse(start) >= Date.parse(end_exclusive) ||
      base_seconds !== params.seconds || bucket_seconds !== params.aggregate ||
      !Array.isArray(bars) || bars.length > params.limit || !coverage ||
      (next_start !== null && (!instant(next_start) || Date.parse(next_start) <= Date.parse(start)))) return invalid()
  const { status, observed_count, expected_count, missing_count, duplicates } = coverage
  if ((status !== 'complete' && status !== 'incomplete' && status !== 'empty') ||
      !integer(observed_count, 0) || !integer(expected_count, 0) || !integer(missing_count, 0) ||
      observed_count + missing_count !== expected_count || (duplicates !== undefined && !integer(duplicates, 0))) return invalid()
  const points: Row[] = []
  let last = -Infinity
  for (const entry of bars) {
    const bar = obj(entry)
    if (!bar) return invalid()
    const { timestamp, open, high, low, close, volume, observed_count, expected_count, complete, partial, first_observed, last_observed } = bar
    if (!instant(timestamp) || !finite(open) || !finite(high) || !finite(low) || !finite(close) ||
        low > Math.min(open, close) || high < Math.max(open, close) ||
        (volume !== null && (!finite(volume) || volume < 0)) ||
        !integer(observed_count, 1) || !integer(expected_count, 1) || observed_count > expected_count ||
        typeof complete !== 'boolean' || (complete && observed_count !== expected_count) ||
        (partial !== undefined && typeof partial !== 'boolean')) return invalid()
    const time = Date.parse(timestamp)
    if (time <= last || time < Date.parse(start) || time >= Date.parse(end_exclusive)) return invalid()
    if (first_observed !== undefined || last_observed !== undefined) {
      if (!instant(first_observed) || !instant(last_observed) || Date.parse(first_observed) < time ||
          Date.parse(last_observed) < Date.parse(first_observed) ||
          Date.parse(last_observed) >= Math.min(Date.parse(end_exclusive), time + params.aggregate * 1000)) return invalid()
    }
    last = time
    points.push({ timestamp, open, high, low, close, volume, observed_count, expected_count, complete,
      ...(partial === undefined ? {} : { partial }),
      ...(first_observed === undefined ? {} : { first_observed, last_observed }) })
  }
  let indicators: Row | undefined
  if (params.indicators) {
    const report = obj(raw.indicators)
    const periods = obj(report?.periods)
    const series = obj(report?.series)
    if (!report || !periods || !series ||
        report.history !== 'window-local' || report.input_start !== start || report.visible_start !== start ||
        report.preceding_complete !== 0 || report.bucket_seconds !== bucket_seconds ||
        report.gap_policy !== 'reset-on-missing-incomplete-or-partial' ||
        report.volume_policy !== 'unused; missing volume stays unknown') return invalid()
    const cleanSeries: Row = {}
    for (const key of indicatorKeys) {
      const rows = series[key]
      if (periods[key] !== params.indicators[key] || !Array.isArray(rows) || rows.length !== points.length) return invalid()
      const clean: Row[] = []
      for (let index = 0; index < rows.length; index++) {
        const point = obj(rows[index])
        if (!point || point.timestamp !== points[index].timestamp ||
            (point.status === 'ready' ? !finite(point.value)
              : !['warmup', 'incomplete'].includes(String(point.status)) || point.value !== null)) return invalid()
        clean.push({ timestamp: point.timestamp, value: point.value, status: point.status })
      }
      cleanSeries[key] = clean
    }
    indicators = { series: cleanSeries, periods: params.indicators, history: report.history,
      input_start: start, visible_start: start, preceding_complete: 0, bucket_seconds,
      gap_policy: report.gap_policy, volume_policy: report.volume_policy }
  }
  return { ok: true, result: {
    ...(indicators ? { indicators } : {}),
    symbol, source, start, end_exclusive, base_seconds, bucket_seconds, bars: points,
    coverage: { status, observed_count, expected_count, missing_count, ...(duplicates === undefined ? {} : { duplicates }) }, next_start,
    ...(raw.mode === 'indexed' ? { mode: 'indexed' } : {})
  } }
}

function childError(stderr: string): Failure {
  if (/pyarrow/i.test(stderr)) return fail('parquet-runtime', 'Parquet needs PyArrow in the local Python runtime. CSV works without it.')
  if (/duplicate|conflict|invalid.*ohlc|mixed instrument|timezone|offset|off-grid|not aligned|interval|missing.*column|normalized|wrong field count/i.test(stderr)) {
    return fail('invalid-bars', 'Check the normalized CSV or Parquet columns, bar interval, symbol and timestamp offsets.')
  }
  if (/changed.*(source|file)|(?:source|file).*changed|no longer matches the chart index/i.test(stderr)) return fail('file-changed', 'The selected file changed. Reload it explicitly before charting.')
  return fail('analysis-failed', 'Local charting could not read this window. Check the selected file and times.')
}

async function unchanged(grant: Pick<FileGrant, 'file' | 'identity'>): Promise<boolean> {
  try {
    const info = await lstat(grant.file, { bigint: true })
    return info.isFile() && sameFile(grant.identity, info) && (await realpath(grant.file)) === grant.file
  } catch {
    return false
  }
}

export function registerPonoChartIpc(
  ipc: Pick<IpcMain, 'handle'>,
  options: {
    expectedUrl: () => string
    isWindowTrusted: (event: IpcMainInvokeEvent) => boolean
    pick: (event: IpcMainInvokeEvent) => Promise<string | null>
    saveCopy?: (event: IpcMainInvokeEvent, suggestedName: string) => Promise<string | null>
    pickMappedCsv?: (event: IpcMainInvokeEvent) => Promise<string | null>
    pickWorkbook?: (event: IpcMainInvokeEvent) => Promise<string | null>
    pickVendor?: (event: IpcMainInvokeEvent, vendor: 'tradingview' | 'ninjatrader-minute') => Promise<string | null>
    skillDir: () => string
    runtime: () => Promise<Runtime | null>
    onProgress?: (owner: WebContents, state: ChartProgress) => void
    indexThresholdBytes?: bigint
  }
): () => void {
  const grants = new WeakMap<WebContents, ChartGrant>()
  const pending = new WeakMap<WebContents, ChartGrant>()
  const workbooks = new WeakMap<WebContents, HistorySourceGrant>()
  const liveWorkbooks = new Set<HistorySourceGrant>()
  const liveGrants = new Set<ChartGrant>()
  let context = 0
  let selecting = false
  let normalization: { owner: WebContents; controller: AbortController; workbook?: HistorySourceGrant } | undefined
  let active: { owner: WebContents; controller: AbortController; grant: ChartGrant } | undefined
  const permitted = (event: IpcMainInvokeEvent) =>
    options.isWindowTrusted(event) && mainDocumentAllowed(event, options.expectedUrl)
  const denied = () => fail('not-allowed', 'Use the main desktop chart workspace to open market history.')
  const busy = () => fail('busy', 'Wait for the current chart operation to finish.')
  const expired = () => fail('selection-expired', 'Choose the source file again in this workspace.')
  const changed = () => fail('file-changed', 'The selected file changed. Reload it explicitly before charting.')

  function progress(owner: WebContents, state: ChartProgress) {
    try { options.onProgress?.(owner, state) } catch { /* The renderer may have closed. */ }
  }
  async function clearIndex(grant: ChartGrant) {
    const owned = grant.index
    grant.index = undefined
    if (owned) await rm(owned.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => undefined)
  }
  async function cleanup(grant: ChartGrant) {
    await clearIndex(grant)
    if (grant.managedDir) await rm(grant.managedDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => undefined)
  }
  function assignGrant(owner: WebContents, grant: FileGrant & { format: 'csv' | 'parquet' }, managedDir?: string, displayName?: string, staged = false) {
    const preview = pending.get(owner)
    if (preview) dispose(preview)
    if (!staged) {
      const prior = grants.get(owner)
      if (prior) dispose(prior)
    }
    const selected: ChartGrant = {
      ...grant, cache: new Map(), owner, release: () => dispose(selected), managedDir, displayName
    }
    if (staged) pending.set(owner, selected)
    else grants.set(owner, selected)
    liveGrants.add(selected)
    owner.once('destroyed', selected.release)
    touch(selected)
    return selected
  }
  function chartGrant(owner: WebContents, token: unknown) {
    if (typeof token !== 'string') return undefined
    const candidate = pending.get(owner)
    const selected = grants.get(owner)
    return candidate?.token === token ? candidate : selected?.token === token ? selected : undefined
  }
  function promote(grant: ChartGrant) {
    if (pending.get(grant.owner) !== grant) return
    pending.delete(grant.owner)
    const old = grants.get(grant.owner)
    if (old) dispose(old)
    grants.set(grant.owner, grant)
  }
  function dispose(grant: ChartGrant) {
    if (grant.retired) return
    grant.retired = true
    liveGrants.delete(grant)
    if (grants.get(grant.owner) === grant) grants.delete(grant.owner)
    if (pending.get(grant.owner) === grant) pending.delete(grant.owner)
    grant.owner.removeListener('destroyed', grant.release)
    if (grant.timer) clearTimeout(grant.timer)
    grant.cache.clear()
    if (active?.grant === grant) active.controller.abort()
    else void cleanup(grant)
  }
  function touch(grant: ChartGrant) {
    if (grant.retired) return
    grant.expires = Date.now() + grantIdleMs
    if (grant.timer) clearTimeout(grant.timer)
    grant.timer = setTimeout(() => dispose(grant), grantIdleMs)
    grant.timer.unref()
  }

  async function select(event: IpcMainInvokeEvent, reload: boolean, raw?: unknown): Promise<Selection> {
    if (!permitted(event)) return denied()
    if (active || selecting) return busy()
    const epoch = context
    selecting = true
    try {
      const prior = grants.get(event.sender)
      if (reload && (!prior || obj(raw)?.token !== prior.token || Date.now() >= prior.expires)) return expired()
      // Reload retains only the exact prior picker-granted file; if it has been
      // replaced by a link or moved, do not follow arbitrary new paths.
      if (reload && prior?.managedDir) {
        if (!await unchanged(prior)) return changed()
        if (context !== epoch || !permitted(event) || grants.get(event.sender) !== prior) return expired()
        touch(prior)
        return { ok: true, selection: { token: prior.token, name: prior.displayName ?? 'Normalized history', format: prior.format } }
      }
      const file = reload ? prior!.file : await options.pick(event)
      if (!file) return fail('cancelled', 'No chart data file selected.')
      const grant = await readSelection(file)
      if (!permitted(event) || context !== epoch) return expired()
      if (!grant || grant.format === 'txt' || (reload && grant.file !== prior!.file)) {
        return fail('invalid-file', 'Choose a regular normalized CSV or Parquet file no larger than 2 GiB.')
      }
      const selected = assignGrant(event.sender, { ...grant, format: grant.format })
      return { ok: true, selection: { token: selected.token, name: path.basename(file), format: selected.format } }
    } catch {
      return fail('invalid-file', 'The chart data file could not be opened.')
    } finally {
      selecting = false
    }
  }

  async function ensureIndex(
    grant: ChartGrant, runtime: Runtime, controller: AbortController, current: () => boolean
  ): Promise<Analysis> {
    if (!await unchanged(grant)) { grant.cache.clear(); await clearIndex(grant); return changed() }
    if (!current()) return expired()
    if (controller.signal.aborted) return fail('cancelled', 'Chart loading stopped.')
    if (grant.index?.manifest) return { ok: true, result: grant.index.manifest }
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pono-chart-index-'))
    grant.index = { dir, file: path.join(dir, 'bars.sqlite3') }
    if (!current()) return expired()
    if (controller.signal.aborted) return fail('cancelled', 'Chart loading stopped.')
    progress(grant.owner, 'indexing')
    const built = await runLocalJson({
      runtime, script: path.join(options.skillDir(), 'scripts', 'chart_index.py'),
      args: ['build', grant.file, '--index=' + grant.index.file], signal: controller.signal,
      ms: 180_000, limit: 128 * 1024, failure: childError, trustedSiblingImport: true
    })
    if (!current()) return expired()
    if (!built.ok) return built
    if (!await unchanged(grant)) { grant.cache.clear(); await clearIndex(grant); return changed() }
    if (!current()) return expired()
    const { mode, state, symbol, source, base_seconds, count, duplicates, first, last } = built.result
    const stats = obj(built.result.interval_evidence)
    if (mode !== 'indexed' || state !== 'ready' || (symbol !== null && !chartLabel(symbol, 96)) ||
        !chartLabel(source, 80) ||
        (base_seconds !== null && !integer(base_seconds, 1, 86_400)) ||
        !integer(count, 1) || !integer(duplicates, 0) || !instant(first) || !instant(last) ||
        (Date.parse(first) > Date.parse(last)) || !stats || !integer(stats.count_deltas, 0) ||
        (stats.min_positive_seconds !== null && (!finite(stats.min_positive_seconds) || stats.min_positive_seconds <= 0)) ||
        (stats.gcd_seconds !== null && (!finite(stats.gcd_seconds) || stats.gcd_seconds <= 0)) ||
        stats.uniform_delta !== null && typeof stats.uniform_delta !== 'boolean') {
      return fail('invalid-output', 'The local chart index did not finish successfully.')
    }
    const manifest = { mode, state, symbol, source, base_seconds, count, duplicates, first, last, interval_evidence: {
      min_positive_seconds: stats.min_positive_seconds, gcd_seconds: stats.gcd_seconds,
      uniform_delta: stats.uniform_delta, count_deltas: stats.count_deltas
    } }
    grant.index.manifest = manifest
    return { ok: true, result: manifest }
  }

  function disposeWorkbook(grant: HistorySourceGrant) {
    if (workbooks.get(grant.owner) === grant) workbooks.delete(grant.owner)
    liveWorkbooks.delete(grant)
    if (normalization?.workbook === grant) normalization.controller.abort()
    clearTimeout(grant.timer)
    grant.owner.removeListener('destroyed', grant.release)
  }

  async function pickHistorySource(event: IpcMainInvokeEvent, kind: 'xlsx' | 'mapped-csv') {
    if (!permitted(event)) return denied()
    if (active || selecting) return busy()
    const picker = kind === 'xlsx' ? options.pickWorkbook : options.pickMappedCsv
    const extension = kind === 'xlsx' ? '.xlsx' : '.csv'
    const maxBytes = kind === 'xlsx' ? 128n * 1024n * 1024n : 2n * 1024n * 1024n * 1024n
    if (!picker) return fail('unavailable', 'Local source selection is unavailable.')
    const controller = new AbortController()
    const job = { owner: event.sender, controller }
    normalization = job
    selecting = true
    const epoch = context
    const stop = () => controller.abort()
    event.sender.once('destroyed', stop)
    try {
      const file = await picker(event)
      if (context !== epoch || !permitted(event)) return expired()
      if (!file || controller.signal.aborted) return fail('cancelled', 'No source file selected.')
      if (!allowedLocalPath(file) || path.extname(file).toLowerCase() !== extension) return fail('invalid-file', 'Choose the correct local source file type.')
      const identity = await lstat(file, { bigint: true })
      const resolved = await realpath(file)
      if (!identity.isFile() || identity.isSymbolicLink() || identity.size === 0n ||
          identity.size > maxBytes || !allowedLocalPath(resolved) ||
          path.extname(resolved).toLowerCase() !== extension || !await unchanged({ file: resolved, identity })) {
        return fail('invalid-file', kind === 'xlsx' ? 'Choose a regular XLSX workbook no larger than 128 MiB.' : 'Choose a regular mapped CSV no larger than 2 GiB.')
      }
      if (context !== epoch || !permitted(event)) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'No source file selected.')
      const prior = workbooks.get(event.sender)
      if (prior) disposeWorkbook(prior)
      const grant: HistorySourceGrant = { kind, owner: event.sender, file: resolved, identity, token: randomUUID(),
        expires: Date.now() + grantIdleMs, release: () => disposeWorkbook(grant),
        timer: setTimeout(() => disposeWorkbook(grant), grantIdleMs) }
      grant.timer.unref()
      workbooks.set(event.sender, grant)
      liveWorkbooks.add(grant)
      event.sender.once('destroyed', grant.release)
      return { ok: true, selection: { token: grant.token, name: path.basename(resolved) } }
    } catch {
      return fail('invalid-file', 'The local source file could not be opened.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      if (normalization === job) normalization = undefined
      selecting = false
    }
  }
  ipc.handle('hermes:pono-chart:pick-workbook', event => pickHistorySource(event, 'xlsx'))
  ipc.handle('hermes:pono-chart:pick-mapped-csv', event => pickHistorySource(event, 'mapped-csv'))

  ipc.handle('hermes:pono-chart:workbook-metadata', async (event, raw) => {
    if (!permitted(event)) return denied()
    if (active || selecting) return busy()
    const input = obj(raw)
    if (!input || Object.keys(input).some(key => !['workbookToken', 'sheet', 'headerRow'].includes(key))) {
      return fail('invalid-options', 'Choose a workbook or its exact sheet and header row.')
    }
    const { workbookToken, sheet, headerRow } = input
    const headersRequested = sheet !== undefined || headerRow !== undefined
    if (typeof workbookToken !== 'string' || (headersRequested && (!chartLabel(sheet, 31) ||
        !integer(headerRow, 1, 1000)))) return fail('invalid-options', 'Header lookup supports rows 1–1000. Enter names manually for later rows.')
    const workbook = workbooks.get(event.sender)
    if (!workbook || workbook.kind !== 'xlsx' || workbook.token !== workbookToken || Date.now() >= workbook.expires) return expired()
    const controller = new AbortController()
    const job = { owner: event.sender, controller, workbook }
    normalization = job
    selecting = true
    const epoch = context
    const stop = () => controller.abort()
    event.sender.once('destroyed', stop)
    const current = () => permitted(event) && context === epoch && workbooks.get(event.sender) === workbook
    try {
      if (!await unchanged(workbook)) return changed()
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Workbook lookup stopped.')
      const runtime = await options.runtime()
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Workbook lookup stopped.')
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is unavailable.')
      if (!await unchanged(workbook)) return changed()
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Workbook lookup stopped.')
      const result = await runLocalJson({
        runtime, script: path.join(options.skillDir(), 'scripts', 'import_workbook_bars.py'),
        args: ['inspect-metadata', workbook.file,
          ...(headersRequested ? ['--sheet=' + sheet, '--header-row=' + headerRow] : [])],
        trustedSiblingImport: true, signal: controller.signal, ms: 12_000, limit: 128 * 1024,
        failure: stderr => /workbook changed/i.test(stderr) ? changed() :
          fail('metadata-unavailable', 'Could not read bounded workbook labels. Check the original workbook and enter exact names manually.')
      })
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Workbook lookup stopped.')
      if (!result.ok) return result
      if (!await unchanged(workbook)) return changed()
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Workbook lookup stopped.')
      const { sheets, date_system, headers } = result.result
      const labels = (values: unknown, maxLength: number): values is string[] =>
        Array.isArray(values) && values.length > 0 && values.length <= 128 &&
        values.every(value => chartLabel(value, maxLength)) &&
        new Set(values.map(value => value.toLowerCase())).size === values.length
      if (!labels(sheets, 31) || (date_system !== '1900' && date_system !== '1904') ||
          (headersRequested && (!labels(headers, 128) || result.result.sheet !== sheet ||
            result.result.header_row !== headerRow || !sheets.includes(sheet as string)))) {
        return fail('invalid-output', 'Workbook lookup returned invalid labels. Enter exact names manually.')
      }
      return { ok: true, metadata: { sheets, dateSystem: date_system,
        ...(headersRequested ? { sheet, headerRow, headers } : {}) } }
    } catch {
      return fail('metadata-unavailable', 'Workbook label lookup failed. Enter exact names manually.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      if (normalization === job) normalization = undefined
      selecting = false
    }
  })

  ipc.handle('hermes:pono-chart:mapped-csv-headers', async (event, raw) => {
    if (!permitted(event)) return denied()
    if (active || selecting) return busy()
    const input = obj(raw)
    if (!input || Object.keys(input).some(key => !['csvToken','delimiter','headerRow'].includes(key))) {
      return fail('invalid-options', 'Choose a CSV, delimiter and header row.')
    }
    const { csvToken, delimiter, headerRow } = input
    if (typeof csvToken !== 'string' || (delimiter !== 'comma' && delimiter !== 'semicolon' && delimiter !== 'tab') ||
        !integer(headerRow, 1, 1000)) return fail('invalid-options', 'Choose explicit delimiter and header row 1–1000.')
    const source = workbooks.get(event.sender)
    if (!source || source.kind !== 'mapped-csv' || source.token !== csvToken || Date.now() >= source.expires) return expired()
    const controller = new AbortController()
    const job = { owner: event.sender, controller, workbook: source }
    normalization = job
    selecting = true
    const epoch = context
    const stop = () => controller.abort()
    event.sender.once('destroyed', stop)
    const current = () => permitted(event) && context === epoch && workbooks.get(event.sender) === source
    try {
      if (!await unchanged(source)) return changed()
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Header lookup stopped.')
      const runtime = await options.runtime()
      if (!current()) return expired()
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is unavailable.')
      if (!await unchanged(source)) return changed()
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Header lookup stopped.')
      const result = await runLocalJson({ runtime, script: path.join(options.skillDir(), 'scripts', 'import_mapped_csv.py'),
        args: ['inspect-headers', source.file, '--delimiter=' + delimiter, '--header-row=' + headerRow],
        trustedSiblingImport: true, signal: controller.signal, ms: 12_000, limit: 512 * 1024,
        failure: stderr => /CSV file changed/i.test(stderr) ? changed() : fail('metadata-unavailable', 'Could not read bounded CSV labels. Enter exact headers manually.') })
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Header lookup stopped.')
      if (!result.ok) return result
      if (!await unchanged(source)) return changed()
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Header lookup stopped.')
      const { headers, delimiter: returnedDelimiter, header_row } = result.result
      if (!Array.isArray(headers) || headers.length < 1 || headers.length > 256 ||
          headers.some(value => !chartLabel(value, 128)) ||
          new Set(headers.map(value => value.toLowerCase())).size !== headers.length ||
          returnedDelimiter !== delimiter || header_row !== headerRow) return fail('invalid-output', 'CSV lookup returned invalid labels.')
      return { ok: true, metadata: { headers, delimiter, headerRow } }
    } catch {
      return fail('metadata-unavailable', 'CSV label lookup failed. Enter exact headers manually.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      if (normalization === job) normalization = undefined
      selecting = false
    }
  })

  ipc.handle('hermes:pono-chart:normalize', async (event, raw) => {
    if (!permitted(event)) return denied()
    if (active || selecting) return busy()
    const params = chartVendorOptions(raw)
    if (!params || (params.vendor !== 'xlsx' && params.vendor !== 'mapped-csv' && !options.pickVendor)) return fail('invalid-options', 'Choose a supported vendor mapping for local history.')
    const controller = new AbortController()
    const job: NonNullable<typeof normalization> = { owner: event.sender, controller }
    normalization = job
    selecting = true
    const epoch = context
    const stop = () => controller.abort()
    const current = () => permitted(event) && context === epoch
    event.sender.once('destroyed', stop)
    let owned: string | undefined
    try {
      let source: FileGrant | HistorySourceGrant
      let workbook: HistorySourceGrant | undefined
      if (params.vendor === 'xlsx' || params.vendor === 'mapped-csv') {
        workbook = workbooks.get(event.sender)
        if (!workbook || workbook.kind !== params.vendor || workbook.token !== (params.vendor === 'xlsx' ? params.workbookToken : params.csvToken) || Date.now() >= workbook.expires) return expired()
        source = workbook
        job.workbook = workbook
      } else {
        const file = await options.pickVendor!(event, params.vendor)
        if (!current()) return expired()
        if (!file || controller.signal.aborted) return fail('cancelled', 'No history file was converted.')
        const picked = await readSelection(file, 128n * 1024n * 1024n)
        if (!picked || picked.format !== (params.vendor === 'tradingview' ? 'csv' : 'txt') || picked.identity.size === 0n) {
          return fail('invalid-file', 'Choose the mapped vendor export format, up to 128 MiB.')
        }
        source = picked
      }
      const sourceCurrent = () => current() && (!workbook || workbooks.get(event.sender) === workbook)

      const runtime = await options.runtime()
      if (!sourceCurrent()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'No history file was converted.')
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is unavailable.')
      if (!await unchanged(source)) return changed()
      owned = await mkdtemp(path.join(os.tmpdir(), 'pono-chart-normalized-'))
      const target = path.join(owned, 'normalized.csv')
      if (!sourceCurrent()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'History conversion stopped.')
      const result = await runLocalJson({
        runtime, script: path.join(options.skillDir(), 'scripts', params.vendor === 'xlsx' ? 'import_workbook_bars.py' : params.vendor === 'mapped-csv' ? 'import_mapped_csv.py' : 'import_vendor_bars.py'),
        args: [source.file, ...params.args, '--output=' + target, ...(params.vendor === 'xlsx' || params.vendor === 'mapped-csv' ? [] : ['--max-output-rows=250000'])],
        trustedSiblingImport: true, signal: controller.signal, ms: params.vendor === 'mapped-csv' ? 300_000 : 120_000, limit: 64 * 1024,
        failure: stderr => /(?:vendor file|workbook|CSV file) changed/i.test(stderr) ? changed() : /ambiguous|nonexistent|timezone|tzdata|offset/i.test(stderr)
          ? fail('invalid-time', 'Check the export timezone and add explicit offsets for ambiguous or missing local times.')
          : /row limit|exceeds 2,000,000|2,001,000 physical rows/i.test(stderr)
            ? fail('source-limit', params.vendor === 'mapped-csv' ? 'The custom export exceeds two million input rows. Split the source explicitly.' : 'The export has more than 250,000 rows. Export a shorter history file.')
            : fail('invalid-vendor-data', 'The selected file does not match the vendor mapping.')
      })
      if (!sourceCurrent()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'History conversion stopped.')
      if (!result.ok) return result
      if (!await unchanged(source)) return changed()
      const { first, last, count } = result.result
      const imported = obj(result.result.import)
      if (params.vendor === 'xlsx' && (!imported || imported.vendor !== 'xlsx' ||
          imported.sheet !== params.sheet || imported.header_row !== params.headerRow ||
          imported.timestamp_format !== params.timestampFormat ||
          (imported.date_system !== '1900' && imported.date_system !== '1904') ||
          (params.dateSystem && imported.date_system !== params.dateSystem) ||
          imported.input_time_label !== params.inputTimeLabel || imported.output_time_label !== 'start' ||
          imported.output_timezone !== 'UTC' || imported.drop_last !== (params.closePolicy === 'drop-last') ||
          imported.normalized_csv_written !== true)) return fail('invalid-output', 'The workbook importer returned an invalid mapping receipt.')
      if (params.vendor === 'mapped-csv' && (!imported || imported.vendor !== 'mapped-csv' ||
          imported.delimiter !== params.delimiter || imported.header_row !== params.headerRow ||
          imported.timestamp_format !== params.timestampFormat || imported.input_time_label !== params.inputTimeLabel ||
          imported.output_time_label !== 'start' || imported.output_timezone !== 'UTC' ||
          imported.drop_last !== (params.closePolicy === 'drop-last') || imported.drop_marked !== (params.closePolicy === 'drop-marked') ||
          (imported.naive_timezone ?? undefined) !== params.timezone ||
          (imported.provisional_column ?? undefined) !== params.provisionalColumn ||
          imported.duplicate_scope !== 'all input data rows' || imported.normalized_csv_written !== true ||
          result.result.source !== params.sourceLabel || !integer(imported.input_rows, 1, 2_000_000) ||
          imported.selected_rows !== count || !integer(imported.outside_range_rows, 0, 2_000_000) ||
          !integer(imported.dropped_last_rows, 0, 1) || !integer(imported.dropped_marked_rows, 0, 2_000_000) ||
          imported.input_rows !== (count as number) + imported.outside_range_rows + imported.dropped_last_rows + imported.dropped_marked_rows ||
          (params.rangeStart ? !instant(imported.range_start) || Date.parse(imported.range_start) !== Date.parse(params.rangeStart) : imported.range_start !== null) ||
          (params.rangeEnd ? !instant(imported.range_end_exclusive) || Date.parse(imported.range_end_exclusive) !== Date.parse(params.rangeEnd as string) : imported.range_end_exclusive !== null))) {
        return fail('invalid-output', 'Mapped CSV importer returned an invalid receipt.')
      }
      if (!instant(first) || !instant(last) || Date.parse(last) < Date.parse(first) || !integer(count, 1, params.vendor === 'mapped-csv' ? 2_000_000 : 250_000)) {
        return fail('invalid-output', 'The vendor importer returned an invalid history receipt.')
      }
      if (process.platform !== 'win32') await chmod(target, 0o400)
      const grant = await readSelection(target, (params.vendor === 'mapped-csv' ? 2048n : 256n) * 1024n * 1024n)
      if (!await unchanged(source)) return changed()
      if (!grant || grant.format !== 'csv' || !sourceCurrent()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'History conversion stopped.')
      const originalName = path.basename(source.file)
      const name = originalName + ' (normalized)'
      const selected = assignGrant(event.sender, { ...grant, format: 'csv' }, owned, name, true)
      selected.converted = {symbol:String(params.args.find(arg=>arg.startsWith('--symbol='))?.slice(9)??'').toUpperCase(),
        count, first, last, seconds:Number(params.seconds), vendor:params.vendor,
        rangeStart:params.vendor==='mapped-csv'?(params.rangeStart??null):null,
        rangeEnd:params.vendor==='mapped-csv'?(params.rangeEnd??null):null,
        sourceLabel:params.vendor==='mapped-csv'?String(params.sourceLabel):null}
      owned = undefined
      if (workbook) { job.workbook = undefined; disposeWorkbook(workbook) }
      return { ok: true, selection: { token: selected.token, name, format: 'csv' },
        normalization: { originalName, vendor: params.vendor, count, first, last, seconds: params.seconds,
          inputTimeLabel: params.inputTimeLabel, outputTimeLabel: 'start', outputTimezone: 'UTC',
          timezone: params.timezone, closePolicy: params.closePolicy, priceType: params.priceType,
          volumeColumn: params.volumeColumn, ...(params.vendor === 'mapped-csv' ? {
            delimiter: params.delimiter, headerRow: params.headerRow, timestampFormat: params.timestampFormat,
            provisionalColumn: params.provisionalColumn, sourceLabel: params.sourceLabel,
            rangeStart: imported!.range_start, rangeEnd: imported!.range_end_exclusive,
            inputRows: imported!.input_rows, outsideRangeRows: imported!.outside_range_rows,
            droppedLastRows: imported!.dropped_last_rows, droppedMarkedRows: imported!.dropped_marked_rows
          } : {}), ...(params.vendor === 'xlsx' ? { sheet: params.sheet, headerRow: params.headerRow, dateSystem: imported!.date_system, timestampFormat: params.timestampFormat } : {}) } }
    } catch {
      return fail('invalid-file', 'The vendor history file could not be converted locally.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      if (owned) await rm(owned, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => undefined)
      if (normalization === job) normalization = undefined
      selecting = false
    }
  })
  ipc.handle('hermes:pono-chart:save-copy', async (event, raw): Promise<Analysis> => {
    if (!permitted(event)) return denied()
    if (active || selecting) return busy()
    const args=obj(raw)
    if (!args || Object.keys(args).length!==1 || typeof args.token!=='string' || !options.saveCopy)
      return fail('invalid-options','Choose a confirmed converted history to save as a new local CSV.')
    // Only the promoted chart grant is eligible. A staged preview, normal
    // file picker, other window, or renderer path cannot create a copy.
    const grant=grants.get(event.sender)
    if (!grant || args.token!==grant.token || grant.retired || Date.now()>=grant.expires) return expired()
    if (!grant.managedDir || !grant.converted) return fail('invalid-options','Only successfully loaded converted history can be saved as a normalized copy.')
    const controller=new AbortController()
    const job={owner:event.sender,controller,grant}
    const epoch=context
    const current=()=>!grant.retired&&context===epoch&&permitted(event)&&grants.get(event.sender)===grant
    active=job
    touch(grant)
    const stop=()=>controller.abort()
    event.sender.once('destroyed',stop)
    try {
      if (!await unchanged(grant)) return changed()
      if (!current()) return expired()
      const suggested=grant.converted.symbol.replace(/[^A-Za-z0-9_-]/g,'_').slice(0,48)||'history'
      const destination=await options.saveCopy(event,suggested+'-normalized.csv')
      if (!current()) return expired()
      if (!destination || controller.signal.aborted) return fail('cancelled','No normalized copy was saved.')
      const timer=setTimeout(()=>controller.abort(),300_000)
      timer.unref()
      try {
        const result=await saveNormalizedCopy(grant,destination,current,controller.signal)
        if (!current()) return result.ok
          ? fail('save-scope-changed','The selected local copy was saved before the workspace changed. Check the destination selected in Save As before retrying.')
          : expired()
        if (!result.ok) return result
        const name=path.basename(destination).replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').slice(0,180)
        if(result.result.name!==name||result.result.bytes!==Number(grant.identity.size))
          return fail('save-receipt','The selected local copy may have been saved, but its receipt could not be verified. Check the Save As destination before retrying.')
        // Publication has already completed atomically. Return only the safe
        // filename, byte count and main-owned mapping receipt.
        return {ok:true,result:{name,bytes:Number(grant.identity.size),...grant.converted,outputTimezone:'UTC',outputTimeLabel:'start'}}
      } finally {clearTimeout(timer)}
    } catch {
      return fail('save-failed','The normalized history could not be saved locally.')
    } finally {
      event.sender.removeListener('destroyed',stop)
      if (grant.retired) await cleanup(grant)
      else touch(grant)
      if (active===job) active=undefined
    }
  })
  ipc.handle('hermes:pono-chart:release', async (event, token) => {
    if (!permitted(event)) return false
    const workbook = workbooks.get(event.sender)
    if (workbook && workbook.token === token) {
      disposeWorkbook(workbook)
      return true
    }
    const grant = chartGrant(event.sender, token)
    if (!grant) return false
    dispose(grant)
    return true
  })
  ipc.handle('hermes:pono-chart:pick', event => select(event, false))
  ipc.handle('hermes:pono-chart:reload', (event, raw) => select(event, true, raw))
  ipc.handle('hermes:pono-chart:cancel', event => {
    if (!permitted(event)) return false
    const job = active?.owner === event.sender ? active : normalization?.owner === event.sender ? normalization : undefined
    if (!job) return false
    job.controller.abort()
    return true
  })
  ipc.handle('hermes:pono-chart:inspect', async (event, raw): Promise<Analysis> => {
    if (!permitted(event)) return denied()
    if (active || selecting) return busy()
    const grant = grants.get(event.sender)
    if (!grant || obj(raw)?.token !== grant.token || Date.now() >= grant.expires) return expired()
    const controller = new AbortController()
    const job = { owner: event.sender, controller, grant }
    const current = () => permitted(event) && grants.get(event.sender) === grant
    active = job
    touch(grant)
    try {
      const runtime = await options.runtime()
      if (!current()) return expired()
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is not configured for this desktop build.')
      return await ensureIndex(grant, runtime, controller, current)
    } catch {
      return fail('analysis-failed', 'The chart source could not be inspected.')
    } finally {
      if (grant.retired) await cleanup(grant)
      else if (grant.index && !grant.index.manifest) await clearIndex(grant)
      progress(event.sender, 'idle')
      if (active === job) active = undefined
    }
  })
  ipc.handle('hermes:pono-chart:window', async (event, raw): Promise<Analysis> => {
    if (!permitted(event)) return denied()
    if (active || selecting) return busy()
    const params = chartOptions(raw)
    if (!params) return fail('invalid-options', 'Enter a symbol, interval and valid offset-aware time window.')
    const grant = chartGrant(event.sender, params.token)
    if (!grant || Date.now() >= grant.expires) return expired()

    const controller = new AbortController()
    const job = { owner: event.sender, controller, grant }
    active = job
    touch(grant)
    const stop = () => controller.abort()
    event.sender.once('destroyed', stop)
    const current = () => permitted(event) && chartGrant(event.sender, params.token) === grant
    try {
      if (!await unchanged(grant)) { grant.cache.clear(); await clearIndex(grant); return changed() }
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Chart loading stopped.')
      const key = JSON.stringify(params.args)
      const cached = grant.cache.get(key)
      if (cached) {
        grant.cache.delete(key)
        grant.cache.set(key, cached)
        touch(grant)
        return { ok: true, result: cached }
      }
      const runtime = await options.runtime()
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Chart loading stopped.')
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is not configured for this desktop build.')
      if (!await unchanged(grant)) { grant.cache.clear(); await clearIndex(grant); return changed() }
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Chart loading stopped.')
      const indexed = grant.index?.manifest || grant.identity.size >= (options.indexThresholdBytes ?? indexThresholdBytes)
      const scriptRoot = path.join(options.skillDir(), 'scripts')
      const child = {
        runtime, signal: controller.signal, ms: 120_000, limit: 2 * 1024 * 1024,
        failure: childError, trustedSiblingImport: true
      }
      let result: Analysis
      if (indexed) {
        const built = await ensureIndex(grant, runtime, controller, current)
        if (!built.ok) return built
        if (!current() || !grant.index) return expired()
        progress(grant.owner, 'loading')
        const queryArgs = params.args.filter(arg => /^--(?:symbol|seconds|start|end|aggregate-seconds|limit|indicators)=/.test(arg))
        result = await runLocalJson({
          ...child, script: path.join(scriptRoot, 'chart_index.py'),
          args: ['query', grant.file, '--index=' + grant.index.file, ...queryArgs]
        })
      } else {
        progress(grant.owner, 'loading')
        result = await runLocalJson({ ...child, script: path.join(scriptRoot, 'chart_window.py'), args: [grant.file, ...params.args] })
      }
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Chart loading stopped.')
      if (!result.ok) {
        if (indexed && result.error.code === 'file-changed') { grant.cache.clear(); await clearIndex(grant) }
        return result
      }
      if (!await unchanged(grant)) { grant.cache.clear(); await clearIndex(grant); return changed() }
      if (!current()) return expired()
      if (controller.signal.aborted) return fail('cancelled', 'Chart loading stopped.')
      const wire = chartReport(indexed ? { ...result.result, source: params.source } : result.result, params)
      if (wire.ok) {
        grant.cache.set(key, wire.result)
        if (grant.cache.size > maxCachedPages) grant.cache.delete(grant.cache.keys().next().value!)
        touch(grant)
        promote(grant)
      }
      return wire
    } catch {
      return fail('analysis-failed', 'The chart data window could not be opened.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      if (grant.retired) await cleanup(grant)
      else if (grant.index && !grant.index.manifest) await clearIndex(grant)
      progress(event.sender, 'idle')
      if (active === job) active = undefined
    }
  })
  return () => {
    context++
    normalization?.controller.abort()
    for (const workbook of liveWorkbooks) disposeWorkbook(workbook)
    for (const grant of liveGrants) dispose(grant)
  }
}
