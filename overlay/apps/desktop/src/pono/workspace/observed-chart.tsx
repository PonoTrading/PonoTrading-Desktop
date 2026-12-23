import { useEffect, useMemo, useRef, useState } from 'react'
import { dispose, init, registerOverlay, type Chart, type KLineData, type Period } from 'klinecharts'
import type { ChartBar, ChartWindow, DisplayZone } from './price-chart-plot'

import { levelColor, type Level } from './chart-levels'

const REFERENCE = 'pono-reference-levels'
registerOverlay<Level>({ name: 'ponoReferenceLevel', totalStep: 2, needDefaultPointFigure: false,
  needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
  createPointFigures: ({coordinates, bounding, overlay}) => {
    const y = coordinates[0]?.y
    if (y === undefined || y < 0 || y > bounding.height) return []
    return [{type:'line', attrs:{coordinates:[{x:0,y},{x:bounding.width,y}]}, ignoreEvent:true},
      {type:'text', attrs:{x:8,y:Math.max(12,y-4),text:overlay.extendData.label + ' · ' + String(overlay.extendData.price),baseline:'bottom'},
        styles:{color:levelColor(overlay.extendData)}, ignoreEvent:true}]
  }
})
const DRAWINGS = 'pono-page-drawings'
const GAPS = 'pono-page-gaps'
const action = 'pono-workbench-action'
const UP = '#55bda0'
const DOWN = '#ec827b'
const PARTIAL = '#dcac65'
const GAP = '#c48bd8'
const MAX_BARS = 360
type Gap = { timestamp: number; from: number; until: number; milliseconds: number }
type Page = { bars: KLineData[]; originals: Map<number, ChartBar>; gaps: Gap[]; partial: number; leading: number; trailing: number }

// The strict-time reader owns the data. Never backfill, infer or fetch candles here.
export function observedPage(data: ChartWindow): Page | null {
  const start = Date.parse(data.start), end = Date.parse(data.end_exclusive)
  const bucket = data.bucket_seconds * 1000
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
      !Number.isSafeInteger(bucket) || bucket <= 0 || !Array.isArray(data.bars) ||
      data.bars.length === 0 || data.bars.length > MAX_BARS) return null
  const bars: KLineData[] = [], originals = new Map<number, ChartBar>(), gaps: Gap[] = []
  let partial = 0
  for (const raw of data.bars) {
    const timestamp = Date.parse(raw.timestamp)
    const prices = [raw.open, raw.high, raw.low, raw.close]
    const [open, high, low, close] = prices.map(Number)
    const prev = bars.at(-1)
    if (!Number.isFinite(timestamp) || timestamp < start || timestamp >= end ||
        (prev && timestamp - prev.timestamp < bucket) || prices.some(v => typeof v !== 'number' && (typeof v !== 'string' || !v.trim())) ||
        ![open, high, low, close].every(Number.isFinite) || high < Math.max(open, close, low) || low > Math.min(open, close) ||
        typeof raw.complete !== 'boolean' || (raw.partial !== undefined && typeof raw.partial !== 'boolean')) return null
    const isPartial = !raw.complete || !!raw.partial
    if (isPartial) partial++
    if (prev && timestamp - prev.timestamp > bucket) {
      gaps.push({ timestamp, from: prev.timestamp + bucket, until: timestamp, milliseconds: timestamp - prev.timestamp - bucket })
    }
    const volume = raw.volume == null ? undefined : Number(raw.volume)
    if (volume !== undefined && (!Number.isFinite(volume) || volume < 0 || (typeof raw.volume === 'string' && !raw.volume.trim()))) return null
    bars.push({ timestamp, open, high, low, close, ...(volume === undefined ? {} : { volume }), ponoPartial: isPartial })
    originals.set(timestamp, raw)
  }
  return { bars, originals, gaps, partial, leading: bars[0].timestamp - start, trailing: Math.max(0, end - bars.at(-1)!.timestamp - bucket) }
}

function periodFor(seconds: number): Period {
  if (seconds % 86400 === 0) return { type: 'day', span: seconds / 86400 }
  if (seconds % 3600 === 0) return { type: 'hour', span: seconds / 3600 }
  if (seconds % 60 === 0) return { type: 'minute', span: seconds / 60 }
  return { type: 'second', span: seconds }
}

// Preserve the number of decimal places present in the bounded page, rather than
// applying the library's two-decimal default to, for example, FX or micro prices.
function precision(values: number[]): number {
  return Math.min(15, Math.max(0, ...values.map(value => {
    const [mantissa, exponent] = Math.abs(value).toString().split('e')
    return (mantissa.split('.')[1]?.length ?? 0) - Number(exponent ?? 0)
  })))
}

function duration(ms: number) {
  const seconds = ms / 1000
  if (seconds % 3600 === 0) return `${seconds / 3600} h`
  if (seconds % 60 === 0) return `${seconds / 60} min`
  return `${seconds} s`
}

const tools = [
  { label: 'Trend line', name: 'segment' },
  { label: 'Horizontal level', name: 'horizontalStraightLine' },
  { label: 'Ray', name: 'rayLine' },
  { label: 'Vertical line', name: 'verticalStraightLine' }
] as const

/**
 * Observed-bar/index-space canvas. Strict-time SVG remains the truthful
 * elapsed-time/indicator view. The chart engine has no access to the bridge,
 * file grants, subscriptions or page navigation.
 */
type CanvasEngine = { init: typeof init; dispose: typeof dispose }
const nativeEngine: CanvasEngine = { init, dispose }

export function ObservedChart({ data, zone, setZone, referenceLevels, engine = nativeEngine }: {
  data: ChartWindow
  zone: DisplayZone
  referenceLevels?: Level[]
  setZone: (zone: DisplayZone) => void
  // Dependency seam for isolated component tests; PriceChart always uses the fixed packaged engine.
  engine?: CanvasEngine
}) {
  const page = useMemo(() => observedPage(data), [data])
  const element = useRef<HTMLDivElement>(null)
  const chart = useRef<Chart | null>(null)
  const pending = useRef<string | null>(null)
  const [style, setStyle] = useState<'candles' | 'ohlc'>('candles')
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const [drawing, setDrawing] = useState('')
  const clock = useMemo(() => new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit',
    minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short'
  }), [zone])

  useEffect(() => {
    const host = element.current
    if (!host || !page) return
    let mounted = true
    let instance: Chart | null = null
    const crosshair = (payload?: unknown) => {
      if (!mounted) return
      const value = payload as { x?: number; paneId?: string; timestamp?: number; realDataIndex?: number } | undefined
      // 10.1.1's real action reports x/y/paneId. Resolve the observed index,
      // not the clamped edge candle, when the pointer is in empty chart space.
      const position = typeof value?.x === 'number' && Number.isFinite(value.x) && value.paneId === 'candle_pane'
        ? instance?.convertFromPixel([{ x: value.x }], { paneId: 'candle_pane' })
        : undefined
      const index = Array.isArray(position) ? position[0]?.dataIndex : value?.realDataIndex
      setHover(typeof index === 'number' && Number.isInteger(index) ? page.bars[index]?.timestamp ?? null : null)
    }
    const release = () => {
      mounted = false
      if (instance) {
        instance.unsubscribeAction('onCrosshairChange', crosshair)
        engine.dispose(instance)
      }
      chart.current = null
      pending.current = null
    }
    setError('')
    setReady(false)
    setHover(null)
    setDrawing('')
    try {
      instance = engine.init(host, {
        styles: {
          grid: { horizontal: { color: '#32383d' }, vertical: { color: '#32383d' } },
          xAxis: { tickText: { color: '#cbd4dc' }, axisLine: { color: '#58626c' } },
          yAxis: { tickText: { color: '#cbd4dc' }, axisLine: { color: '#58626c' } },
          candle: {
            // No vendor tooltip; exact source values and unknown volume are read below.
            tooltip: { showRule: 'none' },
            priceMark: { last: { show: false } },
            bar: ({ current }) => {
              const color = current?.ponoPartial ? PARTIAL : current && current.close < current.open ? DOWN : UP
              return { color, borderColor: color, wickColor: color }
            }
          }
        },
        zoomAnchor: 'cursor',
        hotkey: { enabled: false }
      })
      if (!instance) throw new Error('Canvas chart unavailable')
      chart.current = instance
      instance.setDataLoader({
        getBars: ({ type, callback }) => callback(type === 'init' ? page.bars.map(bar => ({ ...bar })) : [], false)
      })
      instance.setPeriod(periodFor(data.bucket_seconds))
      instance.setSymbol({ ticker: data.symbol, pricePrecision: precision(page.bars.flatMap(({open, high, low, close}) => [open, high, low, close])) })
      if (page.gaps.length) {
        const ids = instance.createOverlay(page.gaps.map(gap => ({
          name: 'verticalStraightLine',
          groupId: GAPS,
          points: [{ timestamp: gap.timestamp, value: Number(page.originals.get(gap.timestamp)!.high) }],
          lock: true,
          onRightClick: event => event.preventDefault?.(),
          styles: { line: { color: GAP, style: 'dashed', size: 2, dashedValue: [5, 4] } }
        })))
        // Do not silently render compressed gaps without the promised marker.
        if (!Array.isArray(ids) || ids.length !== page.gaps.length || ids.some(id => !id)) throw new Error('Gap markers unavailable')
      }
      instance.subscribeAction('onCrosshairChange', crosshair)
      // 10.1.1 owns its native ResizeObserver and disconnects it on dispose.
      setReady(true)
    } catch {
      // Leave strict-time mode available if the local canvas or markers fail.
      if (!instance) engine.dispose(host)
      release()
      host.replaceChildren()
      setError('The observed-bar canvas could not be initialized. Switch to the strict-time chart.')
      return
    }
    return release
  }, [data, page, engine])

  useEffect(() => { chart.current?.setTimezone(zone) }, [zone, page])
  useEffect(() => { chart.current?.setStyles({ candle: { type: style === 'ohlc' ? 'ohlc' : 'candle_solid' } }) }, [style, page])

  useEffect(() => {
    const current = chart.current
    if (!current || !ready || !page || !referenceLevels?.length) return
    const ids = current.createOverlay(referenceLevels.map(level => ({
      name: 'ponoReferenceLevel', groupId: REFERENCE, paneId: 'candle_pane',
      points: [{timestamp: page.bars[0].timestamp, value: level.price}],
      lock: true, extendData: level, onRightClick: event => event.preventDefault?.(),
      styles: { line: { color: levelColor(level), style: 'dashed', size: 1, dashedValue: [7,4] } }
    })))
    if (!Array.isArray(ids) || ids.length !== referenceLevels.length || ids.some(id => !id)) {
      current.removeOverlay({groupId:REFERENCE})
      setError('Reference level overlays unavailable in this renderer. Use strict-time chart.')
    }
    return () => { if (chart.current === current) current.removeOverlay({groupId:REFERENCE}) }
  }, [referenceLevels, ready, page])

  const draw = (name: string, label: string) => {
    const current = chart.current
    if (!current || !ready) return
    if (pending.current) current.removeOverlay({ id: pending.current })
    pending.current = null
    const id = current.createOverlay({
      name, groupId: DRAWINGS, paneId: 'candle_pane', mode: 'normal',
      onDrawEnd: () => { pending.current = null; setDrawing('') },
      onRemoved: ({ overlay }) => { if (pending.current === overlay.id) { pending.current = null; setDrawing('') } }
    })
    if (typeof id === 'string') {
      pending.current = id
      setDrawing(`${label}: select anchor points on the chart.`)
    } else setDrawing('Drawing could not be started.')
  }
  const cancelDrawing = () => {
    if (pending.current) chart.current?.removeOverlay({ id: pending.current })
    pending.current = null
    setDrawing('')
  }
  const clearDrawings = () => {
    chart.current?.removeOverlay({ groupId: DRAWINGS })
    pending.current = null
    setDrawing('')
  }

  if (!page) return <p role="alert">The observed-bar renderer cannot safely display this page. Use the strict-time chart.</p>
  const raw = hover == null ? null : page.originals.get(hover)
  const selection = `${data.symbol} observed-bar ${style === 'ohlc' ? 'OHLC' : 'candlestick'} canvas chart (gaps compressed)`
  return (
    <div className="pono-chart-panel">
      <div className="pono-chart-toolbar">
        <div className="pono-workbench-actions" aria-label="Observed-bar chart styles">
          <button type="button" className={action} onClick={() => setStyle('candles')} aria-pressed={style === 'candles'}>Candles</button>
          <button type="button" className={action} onClick={() => setStyle('ohlc')} aria-pressed={style === 'ohlc'}>OHLC bars</button>
          <label>Time zone <select value={zone} onChange={event => setZone(event.target.value === 'UTC' ? 'UTC' : 'America/New_York')}>
            <option value="America/New_York">New York (ET)</option>
            <option value="UTC">UTC</option>
          </select></label>
          <button type="button" className={action} disabled={!ready} onClick={() => chart.current?.scrollToDataIndex(page.bars.length - 1)}>Latest bar</button>
        </div>
        <div className="pono-workbench-actions" aria-label="Page-local drawing tools">
          {tools.map(tool => <button key={tool.name} type="button" className={action} disabled={!ready} onClick={() => draw(tool.name, tool.label)}>{tool.label}</button>)}
          <button type="button" className={action} disabled={!ready || !drawing} onClick={cancelDrawing}>Cancel drawing</button>
          <button type="button" className={action} disabled={!ready} onClick={clearDrawings}>Clear drawings</button>
        </div>
      </div>
      <p>Observed bars (gaps compressed): candles use equal width, not elapsed time. Wheel to zoom, drag to scroll, hover for exact source values.
        Drawings belong to this page and are cleared when switching charts or pages. For elapsed-time spacing, volume and deterministic indicators, switch to the strict-time chart.</p>
      <p><span style={{color: PARTIAL}}>Amber: {page.partial} partial or incomplete bars.</span>{' '}
        <span style={{color: GAP}}>Purple dashed: {page.gaps.length} internal gap markers ({duration(page.gaps.reduce((sum, gap) => sum + gap.milliseconds, 0))} absent between observed bars).</span>
        {' '}Absent before first/after last: {duration(page.leading)} / {duration(page.trailing)}. The file reader reports {data.coverage.missing_count} absent wall-clock slots (input interval); these may include scheduled breaks, not necessarily missing data.</p>
      {page.gaps.length > 0 && <details><summary>Missing intervals (time before marked bar)</summary><ul>
        {page.gaps.map(gap => <li key={gap.timestamp}>{clock.format(gap.from)} – {clock.format(gap.until)} (end excluded, {duration(gap.milliseconds)})</li>)}
      </ul></details>}
      <p role="status">{drawing}</p>
      {error && <p role="alert">{error}</p>}
      <div ref={element} onMouseLeave={() => setHover(null)} role="img" aria-label={selection} style={{height: 420, width: '100%', minWidth: 0, backgroundColor: '#171c22', overflow: 'hidden'}} />
      <div className="pono-chart-readout" aria-label="Observed-bar source values">
        {raw ? <><strong>{clock.format(Date.parse(raw.timestamp))}</strong>{' '}
          O {raw.open} · H {raw.high} · L {raw.low} · C {raw.close} · V {raw.volume ?? 'unknown'}
          {!raw.complete || raw.partial ? ' · Partial / incomplete' : ''}
        </> : 'Hover an observed bar for source OHLC and volume.'}
      </div>
    </div>
  )
}
