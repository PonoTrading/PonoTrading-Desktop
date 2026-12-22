import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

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
}

export type ChartStyle = 'candles' | 'ohlc'
export type DisplayZone = 'America/New_York' | 'UTC'
type View = [number, number]
type PlotBar = { raw: ChartBar; t: number; o: number; h: number; l: number; c: number }
const left = 16,
  right = 804,
  top = 14,
  bottom = 306,
  width = 900,
  height = 345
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
  setZone
}: {
  data: ChartWindow
  style: ChartStyle
  setStyle(style: ChartStyle): void
  zone: DisplayZone
  setZone(zone: DisplayZone): void
}) {
  const visiblePage = useMemo<View>(
    () => [Date.parse(data.start), Date.parse(data.end_exclusive)],
    [data.start, data.end_exclusive]
  )
  const span = visiblePage[1] - visiblePage[0]
  const [requested, setRequested] = useState<View>(visiblePage)
  const [pin, setPin] = useState<{ t: number; y: number } | null>(null)
  const pointer = useRef<{ x: number; original: View } | null>(null)
  const clip = useId()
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
  const lowest = values.length ? Math.min(...values.map((bar) => bar.l)) : 0
  const highest = values.length ? Math.max(...values.map((bar) => bar.h)) : 1
  const pad = highest === lowest ? Math.max(0.01, Math.abs(lowest) * 0.0005) : (highest - lowest) * 0.06
  const upper = highest + pad,
    lower = lowest - pad
  const x = (stamp: number) => left + ((stamp - start) * (right - left)) / windowSpan
  const y = (price: number) => top + ((upper - price) * (bottom - top)) / (upper - lower)
  const candle = Math.max(0.35, Math.min(9, (((right - left) * barMs) / windowSpan) * 0.31))
  const path: Record<'up' | 'down' | 'partial', string[]> = { up: [], down: [], partial: [] }
  const bodies: Record<'up' | 'down' | 'partial', string[]> = { up: [], down: [], partial: [] }
  const rounds = (value: number) => value.toFixed(2)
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
    if (style === 'ohlc') {
      path[group].push(`M${px} ${rounds(hi)}V${rounds(lo)}M${from} ${rounds(op)}H${px}M${px} ${rounds(cl)}H${to}`)
    } else {
      path[group].push(`M${px} ${rounds(hi)}V${rounds(lo)}`)
      const edge = Math.min(op, cl)
      bodies[group].push(`M${from} ${rounds(edge)}H${to}V${rounds(edge + Math.max(0.65, Math.abs(op - cl)))}H${from}Z`)
    }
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
    if (sx >= left && sx <= right && sy >= top && sy <= bottom) {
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
  const readout = pin ? focus?.raw : drawn.at(-1)?.raw
  const label = zone === 'America/New_York' ? 'ET' : 'UTC'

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
      <div className="pono-chart-readout">
        <strong>{detailClock.format(new Date(shownTime))}</strong>{' '}
        {readout ? (
          <span>
            {' '}
            O {readout.open} · H {readout.high} · L {readout.low} · C {readout.close}
            {readout.volume != null ? ` · Volume ${readout.volume}` : ''}
            {readout.complete && !readout.partial ? '' : ' · Partial bucket'}
          </span>
        ) : (
          <span>No observed bar at this time.</span>
        )}
      </div>
      <div className="pono-chart-scroll">
        <svg
          ref={plot}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          tabIndex={0}
          aria-label={`${data.symbol} ${style === 'candles' ? 'candlestick' : 'OHLC bar'} chart. ${label}. Use arrows to pan and plus or minus to zoom.`}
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
                <line className="pono-chart-grid" x1={x(stamp)} x2={x(stamp)} y1={top} y2={bottom} />
                <text x={x(stamp)} y={bottom + 21} textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}>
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
            {pin && (
              <g className="pono-chart-crosshair">
                <line x1={x(focus?.t ?? pin.t)} x2={x(focus?.t ?? pin.t)} y1={top} y2={bottom} />
                <line x1={left} x2={right} y1={pin.y} y2={pin.y} />
              </g>
            )}
          </g>
        </svg>
      </div>
      <p>
        Blank time means no bar in this file. Amber bars are incomplete or partial. Hover for values. Use Shift + wheel
        to zoom, then drag to pan.
      </p>
    </section>
  )
}
