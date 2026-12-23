import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'

import {
  fail, mainDocumentAllowed, readSelection, runLocalJson, sameFile,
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
type ChartGrant = FileGrant & {
  format: 'csv' | 'parquet'; cache: Map<string, Record<string, unknown>>
  owner: WebContents; release: () => void; timer?: ReturnType<typeof setTimeout>; index?: Index; retired?: boolean
}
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

async function unchanged(grant: ChartGrant): Promise<boolean> {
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
    skillDir: () => string
    runtime: () => Promise<Runtime | null>
    onProgress?: (owner: WebContents, state: ChartProgress) => void
    indexThresholdBytes?: bigint
  }
): () => void {
  const grants = new WeakMap<WebContents, ChartGrant>()
  const liveGrants = new Set<ChartGrant>()
  let context = 0
  let selecting = false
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
  function dispose(grant: ChartGrant) {
    if (grant.retired) return
    grant.retired = true
    liveGrants.delete(grant)
    if (grants.get(grant.owner) === grant) grants.delete(grant.owner)
    grant.owner.removeListener('destroyed', grant.release)
    if (grant.timer) clearTimeout(grant.timer)
    grant.cache.clear()
    if (active?.grant === grant) active.controller.abort()
    else void clearIndex(grant)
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
      const file = reload ? prior!.file : await options.pick(event)
      if (!file) return fail('cancelled', 'No chart data file selected.')
      const grant = await readSelection(file)
      if (!permitted(event) || context !== epoch) return expired()
      if (!grant || grant.format === 'txt' || (reload && grant.file !== prior!.file)) {
        return fail('invalid-file', 'Choose a regular normalized CSV or Parquet file no larger than 2 GiB.')
      }
      if (prior) dispose(prior)
      const selected: ChartGrant = {
        ...grant, format: grant.format, cache: new Map(), owner: event.sender, release: () => dispose(selected)
      }
      grants.set(event.sender, selected)
      liveGrants.add(selected)
      event.sender.once('destroyed', selected.release)
      touch(selected)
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

  ipc.handle('hermes:pono-chart:pick', event => select(event, false))
  ipc.handle('hermes:pono-chart:reload', (event, raw) => select(event, true, raw))
  ipc.handle('hermes:pono-chart:cancel', event => {
    if (!permitted(event) || active?.owner !== event.sender) return false
    active.controller.abort()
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
      if (grant.retired || (grant.index && !grant.index.manifest)) await clearIndex(grant)
      progress(event.sender, 'idle')
      if (active === job) active = undefined
    }
  })
  ipc.handle('hermes:pono-chart:window', async (event, raw): Promise<Analysis> => {
    if (!permitted(event)) return denied()
    if (active || selecting) return busy()
    const params = chartOptions(raw)
    if (!params) return fail('invalid-options', 'Enter a symbol, interval and valid offset-aware time window.')
    const grant = grants.get(event.sender)
    if (!grant || grant.token !== params.token || Date.now() >= grant.expires) return expired()

    const controller = new AbortController()
    const job = { owner: event.sender, controller, grant }
    active = job
    touch(grant)
    const stop = () => controller.abort()
    event.sender.once('destroyed', stop)
    const current = () => permitted(event) && grants.get(event.sender) === grant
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
      }
      return wire
    } catch {
      return fail('analysis-failed', 'The chart data window could not be opened.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      if (grant.retired || (grant.index && !grant.index.manifest)) await clearIndex(grant)
      progress(event.sender, 'idle')
      if (active === job) active = undefined
    }
  })
  return () => {
    context++
    for (const grant of liveGrants) dispose(grant)
  }
}
