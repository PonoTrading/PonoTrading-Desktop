import { type FormEvent, useEffect, useRef, useState } from 'react'

import { type ChartBar, type ChartWindow, type ChartStyle, type DisplayZone, type IndicatorPeriods, PriceChartPlot } from './price-chart-plot'

import { ObservedChart } from './observed-chart'

type FileGrant = { token: string; name: string; format: 'csv' | 'parquet' }
type Failure = { ok: false; error: { code: string; message: string } }
type Pick = { ok: true; selection: FileGrant } | Failure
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

function readBridge(): Partial<ChartBridge> | undefined {
  return window.hermesDesktop as (typeof window.hermesDesktop & Partial<ChartBridge>) | undefined
}

export function PriceChart() {
  const native = readBridge()
  const [grant, setGrant] = useState<FileGrant | null>(null)
  const [hint, setHint] = useState<ReturnType<typeof chartHints>>(null)
  const [noAutomatic, setNoAutomatic] = useState(false)
  const [renderer, setRenderer] = useState<'strict' | 'observed'>('strict')
  const [style, setStyle] = useState<ChartStyle>('candles')
  const [zone, setZone] = useState<DisplayZone>('America/New_York')
  const [snapshot, setSnapshot] = useState<ChartWindow | null>(null)
  const [request, setRequest] = useState<Request | null>(null)
  const [previous, setPrevious] = useState<string[]>([])
  const [activity, setActivity] = useState<'pick' | 'load' | null>(null)
  const [progress, setProgress] = useState<'indexing' | 'loading' | 'idle'>('idle')
  const busy = Boolean(activity)
  const [error, setError] = useState<Failure['error'] | null>(null)
  const active = useRef(0)

  useEffect(() => {
    const stopProgress = native?.onPonoChartProgress?.(setProgress)
    const off = native?.onPonoChartInvalidated?.(() => {
      active.current++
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
      void native?.ponoChartCancel?.().catch(() => {})
    }
  }, [native])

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
        setSnapshot(response.result)
        setRequest(next)
        setPrevious(prior)
      } else if (response.error.code !== 'cancelled') {
        if (response.error.code === 'file-changed') {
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

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!grant || busy) return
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
        token: grant.token,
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
    setSnapshot(demo)
    setError(null)
    setRequest(null)
    setPrevious([])
  }
  const canPick = Boolean(native?.ponoChartPick && native.ponoChartWindow)

  return (
    <section className="pono-workbench-card pono-chart-card" aria-label="Chart your own data">
      <p className="pono-workbench-kicker">Local file · Not live</p>
      <h3>Chart your own data</h3>
      <p>Open a local OHLC file, or try a synthetic example. Files stay on this computer.</p>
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
      {grant && canPick && (
        <form key={grant.token} className="pono-workbench-form" aria-label="Chart window" onSubmit={submit}>
          <p>
            <strong>{grant.name}</strong> · {grant.format.toUpperCase()} · normalized OHLC file with bar-start
            timestamps
          </p>
          {hint && (
            <p>
              Found {hint.count} bars.{' '}
              {hint.confirmed
                ? `Confirmed file interval: ${hint.confirmed}s.`
                : hint.measured
                  ? `Smallest observed spacing: ${hint.measured}s. Confirm the actual interval the file was exported with.`
                  : 'The bar interval could not be identified.'}
            </p>
          )}
          {noAutomatic && (
            <p>
              Confirm the symbol and original bar interval, then load the suggested recent range or choose your own.
            </p>
          )}
          <div className="pono-workbench-fields">
            <label>
              Chart symbol{' '}
              <input
                name="symbol"
                defaultValue={hint?.symbol ?? ''}
                required
                maxLength={64}
                placeholder="e.g. MNQH27"
              />
            </label>
            <label>
              Source label (optional) <input name="source" maxLength={128} placeholder="Label this file's source" />
            </label>
            <label>
              File bar interval (seconds){' '}
              <input
                name="seconds"
                required
                type="number"
                inputMode="numeric"
                min={1}
                max={86400}
                step={1}
                defaultValue={hint?.confirmed ?? ''}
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
                placeholder="No grouping"
              />
            </label>
            <label>
              Start (inclusive, with offset){' '}
              <input name="start" defaultValue={hint?.start ?? ''} required placeholder="2026-12-21T09:30:00-05:00" />
            </label>
            <label>
              End (exclusive, with offset){' '}
              <input name="end" defaultValue={hint?.end ?? ''} required placeholder="2026-12-21T16:00:00-05:00" />
            </label>
            <label>SMA period <input name="sma" type="number" min={1} max={pageLimit} step={1} required defaultValue={defaultIndicators.sma} /></label>
            <label>EMA period <input name="ema" type="number" min={1} max={pageLimit} step={1} required defaultValue={defaultIndicators.ema} /></label>
            <label>RSI period <input name="rsi" type="number" min={1} max={pageLimit} step={1} required defaultValue={defaultIndicators.rsi} /></label>
            <label>ATR period <input name="atr" type="number" min={1} max={pageLimit} step={1} required defaultValue={defaultIndicators.atr} /></label>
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
            {error?.code === 'file-changed' && native?.ponoChartReload && (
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
