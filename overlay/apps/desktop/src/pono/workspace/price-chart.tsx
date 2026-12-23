import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'

import { type ChartBar, type ChartWindow, type ChartStyle, type DisplayZone, type IndicatorPeriods, PriceChartPlot } from './price-chart-plot'

import { ObservedChart } from './observed-chart'

type FileGrant = { token: string; name: string; format: 'csv' | 'parquet' }
type Failure = { ok: false; error: { code: string; message: string } }
type Pick = { ok: true; selection: FileGrant } | Failure
type VendorMapping =
  | { vendor: 'tradingview'; symbol: string; seconds: number; timeLabel: 'start' | 'end'; closePolicy: 'closed' | 'drop-last'; timezone?: string; volumeColumn?: string }
  | { vendor: 'ninjatrader-minute'; symbol: string; priceType: 'last' | 'bid' | 'ask' }
type NormalizationReceipt = {
  originalName: string
  vendor: VendorMapping['vendor']
  count: number
  first: string
  last: string
  seconds: number
  inputTimeLabel: 'start' | 'end'
  outputTimeLabel: 'start'
  outputTimezone: 'UTC'
  timezone?: string
  closePolicy?: 'closed' | 'drop-last'
  priceType?: 'last' | 'bid' | 'ask'
  volumeColumn?: string
}
type Normalize = { ok: true; selection: FileGrant; normalization: NormalizationReceipt } | Failure
type Request = {
  token: string
  symbol: string
  source: string
  start: string
  end: string
  seconds: number
  aggregateSeconds?: number
  limit: number
  indicators?: IndicatorPeriods
}
type ChartMetadata = {
  state: 'ready'
  mode: 'indexed'
  symbol: string | null
  source: string
  base_seconds: number | null
  count: number
  duplicates: number
  first: string
  last: string
  interval_evidence: {
    min_positive_seconds: number | null
    gcd_seconds: number | null
    uniform_delta: boolean
    count_deltas: number
  }
}
type ChartBridge = {
  ponoChartInspect?(request: { token: string }): Promise<{ ok: true; result: ChartMetadata } | Failure>
  ponoChartPick(): Promise<Pick>
  ponoChartNormalize?(mapping: VendorMapping): Promise<Normalize>
  ponoChartRelease?(token: string): Promise<boolean>
  ponoChartReload(request: { token: string }): Promise<Pick>
  ponoChartWindow(request: Request): Promise<{ ok: true; result: ChartWindow } | Failure>
  ponoChartCancel(): Promise<boolean>
  onPonoChartProgress?(listener: (state: 'indexing' | 'loading' | 'idle') => void): () => void
  onPonoChartInvalidated?(listener: () => void): () => void
}

const startSample = Date.parse('2026-02-12T14:30:00Z')
const demo: ChartWindow = {
  symbol: 'DEMO',
  source: 'Synthetic example',
  start: new Date(startSample).toISOString(),
  end_exclusive: new Date(startSample + 72 * 60_000).toISOString(),
  base_seconds: 60,
  bucket_seconds: 60,
  next_start: null,
  coverage: { status: 'incomplete', expected_count: 72, observed_count: 67, missing_count: 5 },
  bars: Array.from({ length: 72 }, (_, i): ChartBar | null => {
    if (i >= 30 && i < 35) return null
    const rate = (n: number) =>
      Math.round((100 + n * 0.023 + Math.sin(n / 7) * 0.69 + Math.cos(n * 1.7) * 0.34) * 100) / 100
    const open = rate(i),
      close = rate(i + 1)
    return {
      timestamp: new Date(startSample + i * 60_000).toISOString(),
      open,
      close,
      high: +(Math.max(open, close) + 0.15 + (i % 4) * 0.03).toFixed(2),
      low: +(Math.min(open, close) - 0.12 - (i % 5) * 0.03).toFixed(2),
      volume: 120 + ((i * 4) % 80),
      complete: true
    }
  }).filter((bar): bar is ChartBar => Boolean(bar))
}
const action = 'pono-workbench-action'
const explicitIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/
const pageLimit = 360
const defaultIndicators: IndicatorPeriods = { sma: 10, ema: 20, rsi: 14, atr: 20 }
const pageTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'short'
})

function chartHints(metadata: ChartMetadata) {
  const first = Date.parse(metadata.first),
    last = Date.parse(metadata.last)
  if (!metadata.count || !Number.isFinite(first) || !Number.isFinite(last) || last < first) return null
  const base = metadata.base_seconds
  const confirmed = typeof base === 'number' && Number.isSafeInteger(base) && base >= 1 && base <= 86400 ? base : null
  const observed = metadata.interval_evidence?.min_positive_seconds
  const measured =
    typeof observed === 'number' && Number.isSafeInteger(observed) && observed >= 1 && observed <= 86400
      ? observed
      : null
  const span = confirmed ?? measured
  const start = span ? Math.max(first, last - (pageLimit - 1) * span * 1000) : first
  const end = span ? last + span * 1000 : last
  const iso = (stamp: number) => new Date(stamp).toISOString()
  return {
    symbol: metadata.symbol ?? '',
    confirmed,
    measured,
    start: iso(start),
    end: end > start ? iso(end) : '',
    count: metadata.count
  }
}

function normalizationHints(receipt: NormalizationReceipt, mapping: VendorMapping) {
  const seconds = mapping.vendor === 'tradingview' ? mapping.seconds : 60
  const first = Date.parse(receipt.first), last = Date.parse(receipt.last)
  if (receipt.vendor !== mapping.vendor || receipt.seconds !== seconds ||
      receipt.outputTimezone !== 'UTC' || receipt.outputTimeLabel !== 'start' ||
      receipt.inputTimeLabel !== (mapping.vendor === 'tradingview' ? mapping.timeLabel : 'end') ||
      !receipt.originalName || !Number.isSafeInteger(receipt.count) || receipt.count < 1 || receipt.count > 250000 ||
      !Number.isFinite(first) || !Number.isFinite(last) || last < first ||
      !explicitIso.test(receipt.first) || !explicitIso.test(receipt.last) ||
      !/(Z|\+00:00)$/.test(receipt.first) || !/(Z|\+00:00)$/.test(receipt.last) ||
      (mapping.vendor === 'tradingview' && (receipt.closePolicy !== mapping.closePolicy ||
        receipt.timezone !== mapping.timezone || receipt.volumeColumn !== mapping.volumeColumn)) ||
      (mapping.vendor === 'ninjatrader-minute' && receipt.priceType !== mapping.priceType)) return null
  const recent = Math.max(first, last - (pageLimit - 1) * seconds * 1000)
  return { symbol: mapping.symbol, confirmed: seconds, measured: seconds, start: new Date(recent).toISOString(),
    end: new Date(last + seconds * 1000).toISOString(), count: receipt.count }
}

function readBridge(): Partial<ChartBridge> | undefined {
  return window.hermesDesktop as (typeof window.hermesDesktop & Partial<ChartBridge>) | undefined
}

export function PriceChart() {
  const native = readBridge()
  const [grant, setGrant] = useState<FileGrant | null>(null)
  const [vendor, setVendor] = useState<VendorMapping['vendor'] | ''>('')
  const [normalization, setNormalization] = useState<NormalizationReceipt | null>(null)
  const [pending, setPending] = useState<{ grant: FileGrant; hint: NonNullable<ReturnType<typeof chartHints>>; normalization: NormalizationReceipt } | null>(null)
  const [hint, setHint] = useState<ReturnType<typeof chartHints>>(null)
  const [noAutomatic, setNoAutomatic] = useState(false)
  const [renderer, setRenderer] = useState<'strict' | 'observed'>('strict')
  const [style, setStyle] = useState<ChartStyle>('candles')
  const [zone, setZone] = useState<DisplayZone>('America/New_York')
  const [snapshot, setSnapshot] = useState<ChartWindow | null>(null)
  const [request, setRequest] = useState<Request | null>(null)
  const [previous, setPrevious] = useState<string[]>([])
  const [activity, setActivity] = useState<'pick' | 'load' | 'normalize' | null>(null)
  const [progress, setProgress] = useState<'indexing' | 'loading' | 'idle'>('idle')
  const busy = Boolean(activity)
  const [error, setError] = useState<Failure['error'] | null>(null)
  const active = useRef(0)
  const managed = useRef<string | null>(null)
  const pendingToken = useRef<string | null>(null)
  const releaseManaged = useCallback((token: string | null) => {
    if (token) void native?.ponoChartRelease?.(token).catch(() => {})
    if (managed.current === token) managed.current = null
    if (pendingToken.current === token) pendingToken.current = null
  }, [native])

  useEffect(() => {
    const stopProgress = native?.onPonoChartProgress?.(setProgress)
    const off = native?.onPonoChartInvalidated?.(() => {
      active.current++
      releaseManaged(managed.current)
      releaseManaged(pendingToken.current)
      setPending(null)
      setNormalization(null)
      setGrant(null)
      setHint(null)
      setNoAutomatic(false)
      setSnapshot(null)
      setRequest(null)
      setPrevious([])
      setError(null)
      setActivity(null)
      setProgress('idle')
    })
    return () => {
      stopProgress?.()
      off?.()
      active.current++
      releaseManaged(managed.current)
      releaseManaged(pendingToken.current)
      void native?.ponoChartCancel?.().catch(() => {})
    }
  }, [native, releaseManaged])

  async function choose(reload = false) {
    if (busy || !native?.ponoChartPick) return
    const current = ++active.current
    setActivity('pick')
    setError(null)
    try {
      const response =
        reload && grant && native.ponoChartReload
          ? await native.ponoChartReload({ token: grant.token })
          : await native.ponoChartPick()
      if (current !== active.current) return
      if (response.ok) {
        if (managed.current !== response.selection.token) {
          releaseManaged(managed.current)
          setNormalization(null)
        }
        releaseManaged(pendingToken.current)
        setPending(null)
        setSnapshot(null)
        setRequest(null)
        setPrevious([])
        let inspected: ReturnType<typeof chartHints> = null
        if (native.ponoChartInspect) {
          setActivity('load')
          setProgress('indexing')
          try {
            const metadata = await native.ponoChartInspect({ token: response.selection.token })
            if (current !== active.current) return
            if (metadata.ok) inspected = chartHints(metadata.result)
            else if (metadata.error.code !== 'cancelled') setError(metadata.error)
          } catch {
            if (current !== active.current) return
          }
        }
        setGrant(response.selection)
        setHint(inspected)
        setNoAutomatic(Boolean(native.ponoChartInspect && !(inspected?.confirmed && inspected.symbol)))
        if (inspected?.confirmed && inspected.symbol && inspected.end) {
          void load(
            {
              token: response.selection.token,
              symbol: inspected.symbol,
              source: 'Local file',
              start: inspected.start,
              end: inspected.end,
              seconds: inspected.confirmed,
              limit: pageLimit,
              indicators: defaultIndicators
            },
            []
          )
        }
      } else if (response.error.code !== 'cancelled') setError(response.error)
    } catch {
      if (current === active.current) setError({ code: 'unavailable', message: 'Could not open the local chart file.' })
    } finally {
      if (current === active.current) {
        setActivity(null)
        setProgress('idle')
      }
    }
  }

  async function normalize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !native?.ponoChartNormalize || !vendor) return
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const symbol = value('vendor-symbol')
    let mapping: VendorMapping
    if (!symbol) {
      setError({ code: 'invalid-options', message: 'Enter the exact symbol in this vendor export.' })
      return
    }
    if (vendor === 'tradingview') {
      const seconds = Number(value('vendor-seconds')), timeLabel = value('vendor-time-label'), closePolicy = value('vendor-close-policy')
      const timezone = value('vendor-timezone'), volumeColumn = value('vendor-volume-column')
      if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 86400 ||
          (timeLabel !== 'start' && timeLabel !== 'end') || (closePolicy !== 'closed' && closePolicy !== 'drop-last')) {
        setError({ code: 'invalid-options', message: 'Confirm the original interval, timestamp convention and treatment of an unfinished final bar.' })
        return
      }
      mapping = { vendor, symbol, seconds, timeLabel, closePolicy, ...(timezone ? { timezone } : {}), ...(volumeColumn ? { volumeColumn } : {}) }
    } else {
      const priceType = value('vendor-price-type')
      if (priceType !== 'last' && priceType !== 'bid' && priceType !== 'ask') {
        setError({ code: 'invalid-options', message: 'Choose the price type used by this NinjaTrader export.' })
        return
      }
      mapping = { vendor, symbol, priceType }
    }
    const current = ++active.current
    setActivity('normalize')
    setError(null)
    try {
      const response = await native.ponoChartNormalize(mapping)
      if (current !== active.current) {
        if (response.ok) releaseManaged(response.selection.token)
        return
      }
      if (!response.ok) {
        if (response.error.code !== 'cancelled') setError(response.error)
        return
      }
      // Native conversion stages a separate token. Keep the active chart and
      // its navigation until an explicit first window succeeds.
      releaseManaged(pendingToken.current)
      const preview = response.normalization && normalizationHints(response.normalization, mapping)
      if (!preview || response.selection.format !== 'csv') {
        releaseManaged(response.selection.token)
        setPending(null)
        setError({ code: 'invalid-output', message: 'The vendor history conversion returned an invalid preview.' })
        return
      }
      pendingToken.current = response.selection.token
      setPending({ grant: response.selection, hint: preview, normalization: response.normalization })
    } catch {
      if (current === active.current) setError({ code: 'unavailable', message: 'Could not convert this local vendor export.' })
    } finally {
      if (current === active.current) {
        setActivity(null)
        setProgress('idle')
      }
    }
  }

  function discardNormalization() {
    releaseManaged(pendingToken.current)
    setPending(null)
    setError(null)
  }

  async function load(next: Request, prior: string[]) {
    if (!native?.ponoChartWindow || busy) return
    const current = ++active.current
    setActivity('load')
    setProgress('loading')
    setError(null)
    try {
      const response = await native.ponoChartWindow(next)
      if (current !== active.current) return
      if (response.ok) {
        const start = Date.parse(response.result.start),
          end = Date.parse(response.result.end_exclusive)
        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          end <= start ||
          !Array.isArray(response.result.bars) ||
          response.result.bars.length > pageLimit ||
          !(response.result.bucket_seconds > 0)
        ) {
          setError({ code: 'invalid', message: 'The local reader returned an invalid chart window.' })
          return
        }
        if (pending?.grant.token === next.token) {
          releaseManaged(managed.current)
          managed.current = next.token
          pendingToken.current = null
          setGrant(pending.grant)
          setHint(pending.hint)
          setNormalization(pending.normalization)
          setNoAutomatic(false)
          setPending(null)
        }
        setSnapshot(response.result)
        setRequest(next)
        setPrevious(prior)
      } else if (response.error.code !== 'cancelled') {
        if (response.error.code === 'file-changed' && pending?.grant.token !== next.token) {
          setSnapshot(null)
          setRequest(null)
          setPrevious([])
        }
        setError(response.error)
      }
    } catch {
      if (current === active.current)
        setError({ code: 'unavailable', message: 'Could not read that local chart window.' })
    } finally {
      if (current === active.current) {
        setActivity(null)
        setProgress('idle')
      }
    }
  }

  const displayGrant = pending?.grant ?? grant
  const displayHint = pending?.hint ?? hint
  const displayNormalization = pending?.normalization ?? normalization
  const displayRequest = request && request.token === displayGrant?.token ? request : null
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!displayGrant || busy) return
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const symbol = value('symbol'),
      source = value('source') || 'Local file',
      start = value('start'),
      end = value('end')
    const seconds = Number(value('seconds')),
      aggregateSeconds = value('aggregate') ? Number(value('aggregate')) : undefined
    if (!symbol || !explicitIso.test(start) || !explicitIso.test(end) || !(Date.parse(start) < Date.parse(end))) {
      setError({
        code: 'invalid',
        message: 'Enter a symbol and valid start/end timestamps with an explicit UTC offset.'
      })
      return
    }
    if (
      !Number.isSafeInteger(seconds) ||
      seconds <= 0 ||
      (aggregateSeconds !== undefined &&
        (!Number.isSafeInteger(aggregateSeconds) || aggregateSeconds < seconds || aggregateSeconds % seconds !== 0))
    ) {
      setError({
        code: 'invalid',
        message: 'Enter the original interval in seconds. An optional grouping must be a whole multiple of it.'
      })
      return
    }
    const indicators: IndicatorPeriods = {
      sma: Number(value('sma')), ema: Number(value('ema')), rsi: Number(value('rsi')), atr: Number(value('atr'))
    }
    if (Object.values(indicators).some(period => !Number.isSafeInteger(period) || period < 1 || period > pageLimit)) {
      setError({ code: 'invalid', message: 'Enter indicator periods from 1 to 360 bars.' })
      return
    }
    const withSeconds = (stamp: string) => stamp.replace(/(T\d{2}:\d{2})(Z|[+-]\d{2}:\d{2})$/, '$1:00$2')
    void load(
      {
        token: displayGrant.token,
        symbol,
        source,
        start: withSeconds(start),
        end: withSeconds(end),
        seconds,
        ...(aggregateSeconds !== undefined ? { aggregateSeconds } : {}),
        limit: pageLimit,
        indicators
      },
      []
    )
  }

  const useDemo = () => {
    if (pending) discardNormalization()
    setSnapshot(demo)
    setError(null)
    setRequest(null)
    setPrevious([])
  }
  const canPick = Boolean(native?.ponoChartPick && native.ponoChartWindow)
  const canNormalize = Boolean(native?.ponoChartNormalize && native.ponoChartWindow)

  return (
    <section className="pono-workbench-card pono-chart-card" aria-label="Chart your own data">
      <p className="pono-workbench-kicker">Local file · Not live</p>
      <h3>Chart your own data</h3>
      <p>Open a normalized local OHLC CSV or Parquet file with bar-start timestamps, import a known vendor export, or try a synthetic example. Files stay on this computer.</p>
      <div className="pono-workbench-actions">
        {canPick && (
          <button
            className={`${action} pono-workbench-primary`}
            type="button"
            disabled={busy}
            onClick={() => void choose()}
          >
            Choose chart file
          </button>
        )}
        <button className={action} type="button" disabled={busy} onClick={useDemo}>
          View synthetic chart
        </button>
        {activity === 'pick' && <span role="status">Opening the file picker…</span>}
        {activity === 'normalize' && <>
          <span role="status">Choosing or converting the local vendor history…</span>
          {native?.ponoChartCancel && <button className={action} type="button" onClick={() => void native.ponoChartCancel?.().catch(() => false)}>Cancel conversion</button>}
        </>}
        {activity === 'load' && (
          <>
            <span role="status">
              {progress === 'indexing'
                ? 'Preparing this file for faster chart browsing…'
                : 'Reading local chart window…'}
            </span>
            {native?.ponoChartCancel && (
              <button
                className={action}
                type="button"
                onClick={() => void native.ponoChartCancel?.().catch(() => false)}
              >
                Cancel chart load
              </button>
            )}
          </>
        )}
      </div>
      {!canPick && <p>Opening a CSV or Parquet file requires the desktop app.</p>}
      {canNormalize && (
        <details>
          <summary>Import TradingView or NinjaTrader history</summary>
          <form className="pono-workbench-form" aria-label="Vendor history mapping" onSubmit={normalize}>
            <p>Use this mapping only for the matching original export. The app converts it locally into UTC bar starts before it can be charted. This converter accepts up to 128 MiB and 250,000 output rows. For larger data, export a normalized bar-start CSV or Parquet and use Choose chart file. Native workbooks and unknown formats are not supported by this importer.</p>
            <fieldset disabled={busy} className="pono-workbench-fields">
              <label>
                Vendor export <select value={vendor} onChange={event => setVendor(event.target.value === 'tradingview' ? 'tradingview' : event.target.value === 'ninjatrader-minute' ? 'ninjatrader-minute' : '')} required>
                  <option value="">Choose the original export type</option>
                  <option value="tradingview">TradingView chart CSV</option>
                  <option value="ninjatrader-minute">NinjaTrader Historical Minute TXT</option>
                </select>
              </label>
              {vendor && <label>Export symbol <input name="vendor-symbol" placeholder="e.g. MNQH27" required maxLength={64} /></label>}
              {vendor === 'tradingview' && <>
                <label>Original bar interval (seconds) <input name="vendor-seconds" type="number" min={1} max={86400} step={1} required placeholder="e.g. 60 for one minute" /></label>
                <label>Original timestamp convention <select name="vendor-time-label" required defaultValue="">
                  <option value="">Confirm the original convention</option>
                  <option value="start">Bar start</option>
                  <option value="end">Bar end</option>
                </select></label>
                <label>Timezone for naive times (optional) <input name="vendor-timezone" maxLength={64} placeholder="e.g. America/New_York" /></label>
                <label>Final bar treatment <select name="vendor-close-policy" required defaultValue="">
                  <option value="">Confirm whether the last bar is closed</option>
                  <option value="closed">All bars confirmed closed</option>
                  <option value="drop-last">Drop last bar (may be incomplete)</option>
                </select></label>
                <label>Exact volume column (optional) <input name="vendor-volume-column" maxLength={64} placeholder="Leave blank if unknown" /></label>
              </>}
              {vendor === 'ninjatrader-minute' && <label>Export price type <select name="vendor-price-type" required defaultValue="">
                  <option value="">Choose the exported price type</option>
                  <option value="last">Last</option>
                  <option value="bid">Bid</option>
                  <option value="ask">Ask</option>
              </select></label>}
            </fieldset>
            {vendor === 'tradingview' && <p>Use the actual interval and start/end convention of your export. An IANA timezone is needed for timestamps lacking explicit offsets; ambiguous daylight-saving times require explicit offsets. Leave volume blank if its source column is unknown.</p>}
            {vendor === 'ninjatrader-minute' && <p>NinjaTrader Historical Minute TXT uses fixed 60-second bars stamped at the UTC bar end. The app subtracts one minute before charting. Choose the price type used for this export.</p>}
            <button className={action} type="submit" disabled={busy || !vendor}>Choose vendor file and convert</button>
          </form>
        </details>
      )}
      {pending && (
        <section className="pono-workbench-form" aria-label="Vendor normalization preview">
          <h4>Review converted history</h4>
          <p><strong>{pending.normalization.originalName}</strong> · {pending.normalization.vendor === 'tradingview' ? 'TradingView chart CSV' : 'NinjaTrader Historical Minute TXT'}</p>
          <p>{pending.normalization.count} normalized bars · {pending.normalization.seconds}s interval · original bar {pending.normalization.inputTimeLabel} → UTC bar starts.</p>
          <p>First: {pending.normalization.first} · Last: {pending.normalization.last} (normalized UTC starts).</p>
          <p>{pending.normalization.closePolicy === 'drop-last' ? 'Last bar omitted.' : pending.normalization.closePolicy === 'closed' ? 'All bars declared closed.' : `Price type: ${pending.normalization.priceType}.`}
            {pending.normalization.timezone && ` Naive timestamps: ${pending.normalization.timezone}.`}{pending.normalization.volumeColumn && ` Volume: ${pending.normalization.volumeColumn}.`}
          </p>
          <p>The converted copy is temporary and read-only; the chart request below is prefilled with the most recent available interval (up to 360 wall-clock slots). Review it and choose Load chart window. Your working chart stays open until the new chart loads successfully. Repeat conversion to incorporate changes to the original export.</p>
          <button className={action} type="button" disabled={busy} onClick={discardNormalization}>Discard converted history</button>
        </section>
      )}
      {displayGrant && (canPick || canNormalize) && (
        <form key={displayGrant.token} className="pono-workbench-form" aria-label="Chart window" onSubmit={submit}>
          <p>
            <strong>{displayGrant.name}</strong> · {displayGrant.format.toUpperCase()} · normalized OHLC file with bar-start
            timestamps
          </p>
          {displayHint && (
            <p>
              Found {displayHint.count} bars.{' '}
              {displayHint.confirmed
                ? `Confirmed file interval: ${displayHint.confirmed}s.`
                : displayHint.measured
                  ? `Smallest observed spacing: ${displayHint.measured}s. Confirm the actual interval the file was exported with.`
                  : 'The bar interval could not be identified.'}
            </p>
          )}
          {!pending && noAutomatic && (
            <p>
              Confirm the symbol and original bar interval, then load the suggested recent range or choose your own.
            </p>
          )}
          <div className="pono-workbench-fields">
            <label>
              Chart symbol{' '}
              <input
                name="symbol"
                readOnly={Boolean(displayNormalization)}
                defaultValue={displayRequest?.symbol ?? displayHint?.symbol ?? ''}
                required
                maxLength={64}
                placeholder="e.g. MNQH27"
              />
            </label>
            <label>
              Source label (optional) <input name="source" maxLength={128} defaultValue={displayRequest?.source ?? (displayNormalization ? displayNormalization.vendor === 'tradingview' ? 'TradingView chart CSV' : `NinjaTrader Historical Minute (${displayNormalization.priceType})` : '')} placeholder="Label this file's source" />
            </label>
            <label>
              File bar interval (seconds){' '}
              <input
                name="seconds"
                readOnly={Boolean(displayNormalization)}
                required
                type="number"
                inputMode="numeric"
                min={1}
                max={86400}
                step={1}
                defaultValue={displayRequest?.seconds ?? displayHint?.confirmed ?? ''}
              />
            </label>
            <label>
              Group into seconds (optional){' '}
              <input
                name="aggregate"
                type="number"
                inputMode="numeric"
                min={1}
                max={604800}
                step={1}
                defaultValue={displayRequest?.aggregateSeconds ?? ''}
                placeholder="No grouping"
              />
            </label>
            <label>
              Start (inclusive, with offset){' '}
              <input name="start" defaultValue={displayRequest?.start ?? displayHint?.start ?? ''} required placeholder="2026-12-21T09:30:00-05:00" />
            </label>
            <label>
              End (exclusive, with offset){' '}
              <input name="end" defaultValue={displayRequest?.end ?? displayHint?.end ?? ''} required placeholder="2026-12-21T16:00:00-05:00" />
            </label>
            <label>SMA period <input name="sma" type="number" min={1} max={pageLimit} step={1} required defaultValue={displayRequest?.indicators?.sma ?? defaultIndicators.sma} /></label>
            <label>EMA period <input name="ema" type="number" min={1} max={pageLimit} step={1} required defaultValue={displayRequest?.indicators?.ema ?? defaultIndicators.ema} /></label>
            <label>RSI period <input name="rsi" type="number" min={1} max={pageLimit} step={1} required defaultValue={displayRequest?.indicators?.rsi ?? defaultIndicators.rsi} /></label>
            <label>ATR period <input name="atr" type="number" min={1} max={pageLimit} step={1} required defaultValue={displayRequest?.indicators?.atr ?? defaultIndicators.atr} /></label>
          </div>
          <p>Indicators are calculated locally over the loaded page; incomplete or absent bars reset the warm-up. EMA uses an SMA seed, not a claim of Pine parity. Choose periods and reload to recalculate.</p>
          <p>
            Use an explicit offset such as −05:00 in Eastern Standard Time or Z for UTC. Chart labels default to New
            York time. Grouping does not fill missing bars.
          </p>
          <div className="pono-workbench-actions">
            <button className={`${action} pono-workbench-primary`} type="submit" disabled={busy}>
              Load chart window
            </button>
            {error?.code === 'file-changed' && !displayNormalization && native?.ponoChartReload && (
              <button className={action} type="button" disabled={busy} onClick={() => void choose(true)}>
                Reload changed file
              </button>
            )}
          </div>
        </form>
      )}
      {error && <p role="alert">{error.message}</p>}
      {snapshot && (
        <>
          <div className="pono-chart-provenance">
            <strong>
              {snapshot.symbol} · {snapshot.source}
            </strong>
            <span>
              {snapshot.bucket_seconds}s bars
              {snapshot.bucket_seconds !== snapshot.base_seconds ? ` from ${snapshot.base_seconds}s input` : ''} ·{' '}
              {snapshot === demo ? 'Fictional prices' : grant?.name}
            </span>
            <span>
              {snapshot.coverage.observed_count} of {snapshot.coverage.expected_count} expected input slots observed ·{' '}
              {snapshot.coverage.missing_count} absent (may include breaks)
            </span>
          </div>
          <p>
            Page window: {pageTime.format(new Date(snapshot.start))} to{' '}
            {pageTime.format(new Date(snapshot.end_exclusive))} (end excluded).
          </p>
          {request?.indicators && !snapshot.indicators && <p role="status">Indicator results unavailable in this chart response.</p>}
          {snapshot.bars.length > 0 && <div className="pono-workbench-actions pono-chart-toolbar" aria-label="Chart time spacing">
            <button type="button" className={action} aria-pressed={renderer === 'strict'} onClick={() => setRenderer('strict')}>Strict-time chart</button>
            <button type="button" className={action} aria-pressed={renderer === 'observed'} onClick={() => setRenderer('observed')}>Observed bars (gaps compressed)</button>
          </div>}
          {snapshot.bars.length ? renderer === 'observed' ? (
            <ObservedChart data={snapshot} zone={zone} setZone={setZone} />
          ) : (
            <PriceChartPlot
              key={`${snapshot.symbol}:${snapshot.start}:${snapshot.end_exclusive}:${snapshot.bucket_seconds}:${snapshot.source}`}
              data={snapshot}
              style={style}
              setStyle={setStyle}
              zone={zone}
              setZone={setZone}
            />
          ) : (
            <p role="status">No bars in this page. Check the requested range or try the next page.</p>
          )}
          {request && (
            <div className="pono-workbench-actions" aria-label="Chart pages">
              <button
                className={action}
                type="button"
                disabled={busy || !previous.length}
                onClick={() => void load({ ...request, start: previous[previous.length - 1] }, previous.slice(0, -1))}
              >
                Earlier page
              </button>
              <button
                className={action}
                type="button"
                disabled={busy || !snapshot.next_start}
                onClick={() => {
                  if (snapshot.next_start)
                    void load({ ...request, start: snapshot.next_start }, [...previous, request.start])
                }}
              >
                Later page
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
