import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import { levelColor, type Level } from './chart-levels'

export type ChartBar = {
  timestamp: string
  open: number | string
  high: number | string
  low: number | string
  close: number | string
  volume: number | string | null
  complete: boolean
  partial?: boolean
}

export type IndicatorKey = 'sma' | 'ema' | 'rsi' | 'atr'
export type IndicatorPeriods = Record<IndicatorKey, number>
export type IndicatorPoint = { timestamp: string; value: number | null; status: 'ready' | 'warmup' | 'incomplete' }
export type ChartIndicators = {
  periods: IndicatorPeriods
  series: Record<IndicatorKey, IndicatorPoint[]>
  history: 'window-local' | 'preceding-bars'
  preceding_complete: number
  bucket_seconds: number
}
const indicatorKeys: IndicatorKey[] = ['sma', 'ema', 'rsi', 'atr']
export type ChartWindow = {
  symbol: string
  source: string
  start: string
  end_exclusive: string
  base_seconds: number
  bucket_seconds: number
  bars: ChartBar[]
  coverage: { status: string; expected_count: number; observed_count: number; missing_count: number }
  next_start: string | null
  indicators?: ChartIndicators
}

export type ChartStyle = 'candles' | 'ohlc' | 'line'
export type DisplayZone = 'America/New_York' | 'UTC'
type View = [number, number]
type PlotBar = { raw: ChartBar; t: number; o: number; h: number; l: number; c: number }
const left = 16,
  right = 804,
  top = 14,
  bottom = 306,
  width = 900
const volumeTop = bottom + 15, volumeBottom = bottom + 96
const studyPaneHeight = 88
const minutes = 60_000
const getClock = (zone: DisplayZone, long = false) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(long ? { year: 'numeric', second: '2-digit', timeZoneName: 'short' } : {})
  })
const prices = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 9 })

export function PriceChartPlot({
  data,
  style,
  setStyle,
  zone,
  setZone, referenceLevels = [], replaying = false
}: {
  data: ChartWindow
  style: ChartStyle
  setStyle(style: ChartStyle): void
  zone: DisplayZone
  setZone(zone: DisplayZone): void
  referenceLevels?: Level[]
  replaying?: boolean
}) {
  const visiblePage = useMemo<View>(
    () => [Date.parse(data.start), Date.parse(data.end_exclusive)],
    [data.start, data.end_exclusive]
  )
  const span = visiblePage[1] - visiblePage[0]
  const [requested, setRequested] = useState<View>(visiblePage)
  const [showVolume, setShowVolume] = useState(true)
  const [visibleIndicators, setVisibleIndicators] = useState<Record<IndicatorKey, boolean>>({ sma: true, ema: true, rsi: false, atr: false })
  const study = data.indicators?.bucket_seconds === data.bucket_seconds ? data.indicators : undefined
  const enabled = (key: IndicatorKey) => Boolean(study && visibleIndicators[key])
  const oscillatorKeys = (['rsi', 'atr'] as const).filter(enabled)
  const [levelInput, setLevelInput] = useState('')
  const [levels, setLevels] = useState<number[]>([])
  const studiesTop = showVolume ? volumeBottom : bottom
  const axisBottom = studiesTop + oscillatorKeys.length * (studyPaneHeight + 14)
  const height = axisBottom + 39
  const [pin, setPin] = useState<{ t: number; y: number } | null>(null)
  const pointer = useRef<{ x: number; original: View } | null>(null)
  const clip = useId()
  const volumeClip = useId()
  const studyClip = useId()
  const plot = useRef<SVGSVGElement>(null)
  const clock = useMemo(() => getClock(zone), [zone])
  const detailClock = useMemo(() => getClock(zone, true), [zone])
  const barMs = Math.max(1, data.bucket_seconds) * 1000
  const [start, end] = requested
  const windowSpan = end - start
  const bars = useMemo<PlotBar[]>(
    () =>
      data.bars
        .map((raw) => ({
          raw,
          t: Date.parse(raw.timestamp) + barMs / 2,
          o: Number(raw.open),
          h: Number(raw.high),
          l: Number(raw.low),
          c: Number(raw.close)
        }))
        .filter((bar) => [bar.t, bar.o, bar.h, bar.l, bar.c].every(Number.isFinite)),
    [barMs, data.bars]
  )
  const drawn = bars.filter((bar) => bar.t >= start - barMs / 2 && bar.t < end + barMs / 2)
  const values = drawn.length ? drawn : bars
  const pointMaps = useMemo(() => Object.fromEntries(indicatorKeys.map(key => [key,
    new Map((study?.series?.[key] ?? []).map(point => [Date.parse(point.timestamp), point]))])) as Record<IndicatorKey, Map<number, IndicatorPoint>>, [study])
  const indicatorPoint = (key: IndicatorKey, bar: PlotBar) => pointMaps[key].get(Date.parse(bar.raw.timestamp))
  const indicatorValue = (key: IndicatorKey, bar: PlotBar): number | null => {
    const point = indicatorPoint(key, bar)
    return bar.raw.complete && !bar.raw.partial && point?.status === 'ready' &&
      typeof point.value === 'number' && Number.isFinite(point.value) ? point.value : null
  }
  const overlays = (['sma', 'ema'] as const).filter(enabled).flatMap(key => drawn.map(bar => indicatorValue(key, bar)).filter((value): value is number => value !== null))
  const lowest = values.length ? Math.min(...values.map((bar) => bar.l), ...overlays) : 0
  const highest = values.length ? Math.max(...values.map((bar) => bar.h), ...overlays) : 1
  const pad = highest === lowest ? Math.max(0.01, Math.abs(lowest) * 0.0005) : (highest - lowest) * 0.06
  const upper = highest + pad,
    lower = lowest - pad
  const x = (stamp: number) => left + ((stamp - start) * (right - left)) / windowSpan
  const y = (price: number) => top + ((upper - price) * (bottom - top)) / (upper - lower)
  const candle = Math.max(0.35, Math.min(9, (((right - left) * barMs) / windowSpan) * 0.31))
  const path: Record<'up' | 'down' | 'partial', string[]> = { up: [], down: [], partial: [] }
  const bodies: Record<'up' | 'down' | 'partial', string[]> = { up: [], down: [], partial: [] }
  const rounds = (value: number) => value.toFixed(2)
  const closeLine: string[] = []
  let previousComplete: PlotBar | null = null
  const volumes = drawn.map(bar => ({ bar, value: bar.raw.volume == null || String(bar.raw.volume).trim() === '' ? null : Number(bar.raw.volume) }))
    .map(item => ({ ...item, value: item.value != null && Number.isFinite(item.value) && item.value >= 0 ? item.value : null }))
  const knownVolumes = volumes.filter(item => item.value != null)
  const maxVolume = Math.max(0, ...knownVolumes.map(item => item.value ?? 0))
  const volumeY = (value: number) => volumeBottom - value * (volumeBottom - volumeTop - 10) / (maxVolume || 1)
  const parsedLevel = levelInput.trim() === '' ? NaN : Number(levelInput)
  const levelReady = Number.isFinite(parsedLevel) && !levels.includes(parsedLevel) && levels.length < 20
  for (const bar of drawn) {
    const group = !bar.raw.complete || bar.raw.partial ? 'partial' : bar.c >= bar.o ? 'up' : 'down'
    const cx = x(bar.t),
      op = y(bar.o),
      hi = y(bar.h),
      lo = y(bar.l),
      cl = y(bar.c)
    const px = rounds(cx),
      from = rounds(cx - candle),
      to = rounds(cx + candle)
    if (style === 'line') {
      const complete = bar.raw.complete && !bar.raw.partial
      if (complete) {
        const connect = previousComplete && bar.t - previousComplete.t === barMs
        closeLine.push(`${connect ? 'L' : 'M'}${px} ${rounds(cl)}`)
        // A single closed observation must remain visible as a point.
        if (!connect) closeLine.push(`l0.01 0`)
        previousComplete = bar
      } else {
        previousComplete = null
        path.partial.push(`M${from} ${rounds(cl)}H${to}`)
      }
    } else if (style === 'ohlc') {
      path[group].push(`M${px} ${rounds(hi)}V${rounds(lo)}M${from} ${rounds(op)}H${px}M${px} ${rounds(cl)}H${to}`)
    } else {
      path[group].push(`M${px} ${rounds(hi)}V${rounds(lo)}`)
      const edge = Math.min(op, cl)
      bodies[group].push(`M${from} ${rounds(edge)}H${to}V${rounds(edge + Math.max(0.65, Math.abs(op - cl)))}H${from}Z`)
    }
  }

  const indicatorPath = (key: IndicatorKey, transform: (value: number) => number) => {
    let previous: number | null = null
    const segments: string[] = []
    for (const bar of drawn) {
      const value = indicatorValue(key, bar)
      if (value === null) { previous = null; continue }
      const connect = previous !== null && bar.t - previous === barMs
      segments.push(`${connect ? 'L' : 'M'}${rounds(x(bar.t))} ${rounds(transform(value))}`)
      if (!connect) segments.push('l0.01 0')
      previous = bar.t
    }
    return segments.join('')
  }
  const minSpan = Math.min(barMs * 4, span)
  const panOrZoom = useCallback(
    (nextStart: number, nextSpan: number) => {
      const capped = Math.max(minSpan, Math.min(nextSpan, span))
      const offset = Math.min(Math.max(nextStart, visiblePage[0]), visiblePage[1] - capped)
      setRequested([offset, offset + capped])
      setPin(null)
    },
    [minSpan, span, visiblePage]
  )
  const zoom = (factor: number) => {
    const current = Math.max(minSpan, Math.min(windowSpan * factor, span))
    panOrZoom((start + end - current) / 2, current)
  }
  useEffect(() => {
    const svg = plot.current
    if (!svg) return
    const wheel = (event: WheelEvent) => {
      if (!event.shiftKey || !event.deltaY) return
      const bounds = svg.getBoundingClientRect()
      const px = ((event.clientX - bounds.left) * width) / bounds.width
      if (px < left || px > right) return
      event.preventDefault()
      const fraction = (px - left) / (right - left)
      const nextSpan = Math.max(minSpan, Math.min(windowSpan * (event.deltaY > 0 ? 1.22 : 0.82), span))
      panOrZoom(start + fraction * (windowSpan - nextSpan), nextSpan)
    }
    svg.addEventListener('wheel', wheel, { passive: false })
    return () => {
      svg.removeEventListener('wheel', wheel)
    }
  }, [minSpan, panOrZoom, span, start, windowSpan])
  const keyboard = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!['ArrowLeft', 'ArrowRight', '+', '=', '-', 'Home'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Home') panOrZoom(visiblePage[0], span)
    else if (event.key === '+' || event.key === '=') zoom(0.6)
    else if (event.key === '-') zoom(1.6)
    else panOrZoom(start + windowSpan * (event.key === 'ArrowLeft' ? -0.2 : 0.2), windowSpan)
  }
  const coordinates = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return { sx: ((e.clientX - box.left) * width) / box.width, sy: ((e.clientY - box.top) * height) / box.height }
  }
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const { sx, sy } = coordinates(e)
    const drag = pointer.current
    if (drag && Math.abs(drag.x - sx) >= 1) {
      panOrZoom(
        drag.original[0] + ((drag.x - sx) * (drag.original[1] - drag.original[0])) / (right - left),
        drag.original[1] - drag.original[0]
      )
      return
    }
    if (sx >= left && sx <= right && sy >= top && sy <= axisBottom) {
      setPin({ t: start + (windowSpan * (sx - left)) / (right - left), y: sy })
    } else setPin(null)
  }
  const nearest = pin
    ? drawn.reduce<PlotBar | null>(
        (nearest, bar) => (!nearest || Math.abs(bar.t - pin.t) < Math.abs(nearest.t - pin.t) ? bar : nearest),
        null
      )
    : null
  const focus = nearest && pin && Math.abs(nearest.t - pin.t) <= barMs / 2 ? nearest : null
  const shownTime = pin
    ? (focus?.raw.timestamp ?? new Date(pin.t).toISOString())
    : (drawn.at(-1)?.raw.timestamp ?? data.start)
  const readoutBar = pin ? focus : drawn.at(-1)
  const readout = readoutBar?.raw
  const label = zone === 'America/New_York' ? 'ET' : 'UTC'
  const cursorPrice = pin && pin.y <= bottom ? upper - ((pin.y - top) * (upper - lower)) / (bottom - top) : null

  return (
    <section className="pono-chart-panel" aria-label="Historical price chart">
      <div className="pono-chart-toolbar">
        <div className="pono-workbench-actions" aria-label="Chart format">
          <button
            className="pono-workbench-action"
            type="button"
            aria-pressed={style === 'candles'}
            onClick={() => setStyle('candles')}
          >
            Candles
          </button>
          <button
            className="pono-workbench-action"
            type="button"
            aria-pressed={style === 'ohlc'}
            onClick={() => setStyle('ohlc')}
          >
            OHLC bars
          </button>
          <button className="pono-workbench-action" type="button" aria-pressed={style === 'line'} onClick={() => setStyle('line')}>
            Close line
          </button>
          <button className="pono-workbench-action" type="button" aria-pressed={showVolume} onClick={() => { setShowVolume(!showVolume); setPin(null) }}>
            Volume pane
          </button>
        </div>
        <div className="pono-workbench-actions" aria-label="Chart display controls">
          <button
            className="pono-workbench-action"
            type="button"
            disabled={windowSpan <= Math.min(barMs * 4, span)}
            onClick={() => zoom(0.6)}
          >
            Zoom in
          </button>
          <button
            className="pono-workbench-action"
            type="button"
            disabled={windowSpan >= span}
            onClick={() => zoom(1.6)}
          >
            Zoom out
          </button>
          <button
            className="pono-workbench-action"
            type="button"
            disabled={start <= visiblePage[0]}
            onClick={() => panOrZoom(start - windowSpan * 0.35, windowSpan)}
          >
            Pan left
          </button>
          <button
            className="pono-workbench-action"
            type="button"
            disabled={end >= visiblePage[1]}
            onClick={() => panOrZoom(start + windowSpan * 0.35, windowSpan)}
          >
            Pan right
          </button>
          <button className="pono-workbench-action" type="button" onClick={() => panOrZoom(visiblePage[0], span)}>
            Reset view
          </button>
          <label>
            Time zone{' '}
            <select
              aria-label="Chart time zone"
              value={zone}
              onChange={(e) => setZone(e.target.value === 'UTC' ? 'UTC' : 'America/New_York')}
            >
              <option value="America/New_York">New York (ET)</option>
              <option value="UTC">UTC</option>
            </select>
          </label>
        </div>
      </div>
      {study && (
        <div className="pono-workbench-actions" aria-label="Native indicators">
          {indicatorKeys.map(key => <button key={key} type="button" className="pono-workbench-action" aria-pressed={visibleIndicators[key]} onClick={() => { setVisibleIndicators(current => ({ ...current, [key]: !current[key] })); setPin(null) }}>
            {key.toUpperCase()} {study.periods[key]}
          </button>)}
          <span>{study.history === 'window-local' ? 'Page-only warm-up · resets at gaps/partial bars' : `Warm-up uses ${study.preceding_complete} earlier complete bars; resets at gaps/partial bars`}</span>
        </div>
      )}
      {!replaying && <div className="pono-workbench-actions pono-chart-level-controls" aria-label="Manual price levels">
        <label>Price level <input aria-label="Price level" type="number" step="any" value={levelInput} onChange={event => setLevelInput(event.target.value)} /></label>
        <button type="button" className="pono-workbench-action" disabled={!levelReady} onClick={() => { setLevels(current => [...current, parsedLevel]); setLevelInput('') }}>Add level</button>
        {levels.map(level => <button type="button" className="pono-workbench-action" key={level} onClick={() => setLevels(current => current.filter(value => value !== level))} aria-label={`Remove level ${level}`}>{prices.format(level)}{level > upper || level < lower ? ' (outside view)' : ''} ×</button>)}
        {levels.length > 0 && <button type="button" className="pono-workbench-action" onClick={() => setLevels([])}>Clear levels</button>}
        <span>Levels apply to this chart page only.</span>
      </div>}
      <div className="pono-chart-readout">
        <strong>{detailClock.format(new Date(shownTime))}</strong>{' '}
        {readout ? (
          <span>
            {' '}
            O {readout.open} · H {readout.high} · L {readout.low} · C {readout.close}
            {readout.volume != null ? ` · Volume ${readout.volume}` : ' · Volume unavailable'}
            {readout.complete && !readout.partial ? '' : ' · Partial bucket'}
          </span>
        ) : (
          <span>No observed bar at this time.</span>
        )}
        {study && readoutBar && indicatorKeys.filter(enabled).map(key => {
          const value = indicatorValue(key, readoutBar)
          const status = indicatorPoint(key, readoutBar)?.status
          return <span key={key} className={`pono-study-readout pono-study-${key}`}> · {key.toUpperCase()} {study.periods[key]} {value !== null ? prices.format(value) : status === 'warmup' ? 'warming up' : 'unavailable'}</span>
        })}
        {cursorPrice !== null && <span> · Crosshair price {prices.format(cursorPrice)}</span>}
      </div>
      <div className="pono-chart-scroll">
        <svg
          ref={plot}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          tabIndex={0}
          aria-label={`${data.symbol} ${style === 'candles' ? 'candlestick' : style === 'ohlc' ? 'OHLC bar' : 'close line'} chart. ${label}. Use arrows to pan and plus or minus to zoom.`}
          onKeyDown={keyboard}
          onPointerMove={onMove}
          onPointerDown={(e) => {
            if (e.button !== 0 || windowSpan >= span) return
            pointer.current = { x: coordinates(e).sx, original: [start, end] }
            e.currentTarget.setPointerCapture?.(e.pointerId)
          }}
          onPointerUp={() => {
            pointer.current = null
          }}
          onPointerCancel={() => {
            pointer.current = null
            setPin(null)
          }}
          onPointerLeave={() => {
            if (!pointer.current) setPin(null)
          }}
        >
          <defs>
            <clipPath id={clip}>
              <rect x={left} y={top} width={right - left} height={bottom - top} />
            </clipPath>
            <clipPath id={volumeClip}>
              <rect x={left} y={volumeTop} width={right - left} height={volumeBottom - volumeTop + 1} />
            </clipPath>
            {oscillatorKeys.map((key, index) => <clipPath key={key} id={`${studyClip}-${key}`}>
              <rect x={left} y={studiesTop + index * (studyPaneHeight + 14) + 14} width={right-left} height={studyPaneHeight} />
            </clipPath>)}
          </defs>
          {Array.from({ length: 6 }, (_, i) => {
            const value = lower + ((upper - lower) * i) / 5
            return (
              <g key={i}>
                <line className="pono-chart-grid" x1={left} x2={right} y1={y(value)} y2={y(value)} />
                <text x={right + 7} y={y(value) + 4}>
                  {prices.format(value)}
                </text>
              </g>
            )
          })}
          {Array.from({ length: 5 }, (_, i) => {
            const stamp = start + (windowSpan * i) / 4
            return (
              <g key={i}>
                <line className="pono-chart-grid" x1={x(stamp)} x2={x(stamp)} y1={top} y2={axisBottom} />
                <text x={x(stamp)} y={axisBottom + 21} textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}>
                  {windowSpan < minutes * 3
                    ? detailClock.format(new Date(stamp)).split(', ').at(-1)
                    : clock.format(new Date(stamp))}
                </text>
              </g>
            )
          })}
          <g clipPath={`url(#${clip})`}>
            {(['up', 'down', 'partial'] as const).map((group) => (
              <g key={group} className={`pono-chart-${group}`}>
                <path d={path[group].join('')} fill="none" stroke="currentColor" />
                {style === 'candles' && <path d={bodies[group].join('')} fill="currentColor" />}
              </g>
            ))}
            {style === 'line' && <path className="pono-chart-close-line" data-testid="close-line" d={closeLine.join('')} fill="none" />}
            {(['sma', 'ema'] as const).filter(enabled).map(key => <path key={key} data-testid={`study-${key}`} className={`pono-study-line pono-study-${key}`} d={indicatorPath(key, y)} fill="none" />)}
            {!replaying && levels.map(level => level >= lower && level <= upper && <g key={level} className="pono-chart-level" data-level={level}>
              <line x1={left} x2={right} y1={y(level)} y2={y(level)} />
              <text x={left + 8} y={Math.max(top + 12, y(level) - 4)}>{prices.format(level)}</text>
            </g>)}
            {!replaying && referenceLevels.filter(level => level.price >= lower && level.price <= upper).map(level => <g key={level.label} data-testid="reference-level-line" data-level={level.price} className="pono-chart-reference-level">
              <line x1={left} x2={right} y1={y(level.price)} y2={y(level.price)} stroke={levelColor(level)} strokeDasharray="7 4" />
              <text x={left + 8} y={Math.max(top + 12, y(level.price) - 4)} style={{fill:levelColor(level)}}>{level.label} · {String(level.price)}</text>
            </g>)}
          </g>
          {showVolume && (
            <g aria-label="Volume pane" data-testid="chart-volume">
              <line className="pono-chart-grid" x1={left} x2={right} y1={volumeTop} y2={volumeTop} />
              <line className="pono-chart-grid" x1={left} x2={right} y1={volumeBottom} y2={volumeBottom} />
              <text x={left + 5} y={volumeTop + 12}>Volume · {knownVolumes.length} of {drawn.length} observed bars report volume</text>
              {knownVolumes.length > 0 ? <text x={right + 7} y={volumeTop + 12}>{prices.format(maxVolume)}</text> : <text x={left + 5} y={volumeTop + 31}>Volume unavailable</text>}
              <g clipPath={`url(#${volumeClip})`}>
                {knownVolumes.map(({bar, value}) => {
                  const group = !bar.raw.complete || bar.raw.partial ? 'partial' : bar.c >= bar.o ? 'up' : 'down'
                  const topY = volumeY(value ?? 0)
                  return <rect key={bar.raw.timestamp} className={`pono-chart-volume pono-chart-${group}`} data-volume={value} x={x(bar.t)-candle} y={value === 0 ? volumeBottom-1 : topY} width={candle*2} height={Math.max(1, volumeBottom-topY)} />
                })}
              </g>
            </g>
          )}
          {oscillatorKeys.map((key, index) => {
            const paneTop = studiesTop + index * (studyPaneHeight + 14) + 14
            const paneBottom = paneTop + studyPaneHeight
            const values = drawn.map(bar => indicatorValue(key, bar)).filter((value): value is number => value !== null)
            const scaleMax = key === 'rsi' ? 100 : Math.max(0, ...values)
            const transform = (value: number) => paneBottom - value * (studyPaneHeight - 18) / (scaleMax || 1)
            return <g key={key} aria-label={`${key.toUpperCase()} pane`} data-testid={`study-${key}-pane`}>
              <line className="pono-chart-grid" x1={left} x2={right} y1={paneTop} y2={paneTop} />
              <line className="pono-chart-grid" x1={left} x2={right} y1={paneBottom} y2={paneBottom} />
              <text x={left+5} y={paneTop+12}>{key.toUpperCase()} {study?.periods[key]} {key === 'rsi' ? '(0–100)' : '(price units)'}{values.length ? '' : ' · warming up or unavailable'}</text>
              <text x={right+7} y={paneTop+12}>{prices.format(scaleMax)}</text>
              <text x={right+7} y={paneBottom}>0</text>
              {key === 'rsi' && [30, 70].map(value => <line key={value} className="pono-chart-grid" x1={left} x2={right} y1={transform(value)} y2={transform(value)} strokeDasharray="3 3" />)}
              <g clipPath={`url(#${studyClip}-${key})`}>
                <path data-testid={`study-${key}`} className={`pono-study-line pono-study-${key}`} d={indicatorPath(key, transform)} fill="none" />
              </g>
            </g>
          })}
          {pin && (
            <g className="pono-chart-crosshair">
              <line x1={x(focus?.t ?? pin.t)} x2={x(focus?.t ?? pin.t)} y1={top} y2={axisBottom} />
              <line x1={left} x2={right} y1={pin.y} y2={pin.y} />
            </g>
          )}
        </svg>
      </div>
      <p>
        Blank time means no bar in this file. Amber marks are incomplete or partial. Close lines break at missing or partial bars. Missing volume is not zero. Hover for values. Use Shift + wheel
        to zoom, then drag to pan.
      </p>
    </section>
  )
}
