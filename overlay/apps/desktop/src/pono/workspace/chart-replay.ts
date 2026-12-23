import { useEffect, useMemo, useState } from 'react'
import type { ChartWindow } from './price-chart-plot'

// Native pages supply per-bucket input coverage. Never invent it for grouped
// bars or copy the full-page coverage into a playback prefix.
export function replayPrefix(page: ChartWindow, count: number): ChartWindow | null {
  const bars = page.bars.slice(0, count)
  const start = Date.parse(page.start), limit = Date.parse(page.end_exclusive)
  const base = page.base_seconds * 1000, bucket = page.bucket_seconds * 1000
  if (!bars.length || !Number.isSafeInteger(count) || count < 1 || count > page.bars.length ||
      !Number.isSafeInteger(base) || base <= 0 || !Number.isSafeInteger(bucket) || bucket < base ||
      bucket % base || !Number.isFinite(start) || !Number.isFinite(limit) || limit <= start) return null
  let previous = start - bucket, observed = 0
  for (const bar of bars) {
    const stamp = Date.parse(bar.timestamp)
    if (!Number.isFinite(stamp) || stamp <= previous || stamp < start || stamp >= limit ||
        (stamp - start) % bucket) return null
    const slots = Math.min(bucket, limit - stamp) / base
    const native = bar as typeof bar & { observed_count?: number; expected_count?: number }
    const n = native.observed_count ?? (base === bucket && bar.complete && !bar.partial ? 1 : undefined)
    if (n === undefined || !Number.isSafeInteger(n) || n < 1 || n > slots ||
        (native.expected_count !== undefined && native.expected_count !== slots)) return null
    observed += n
    previous = stamp
  }
  const end = Math.min(previous + bucket, limit)
  const expected = (end - start) / base
  if (!Number.isSafeInteger(expected) || observed > expected) return null
  const stampSet = new Set(bars.map(bar => Date.parse(bar.timestamp)))
  const indicators = page.indicators && {
    ...page.indicators,
    series: {
      sma: page.indicators.series.sma.filter(p => stampSet.has(Date.parse(p.timestamp))),
      ema: page.indicators.series.ema.filter(p => stampSet.has(Date.parse(p.timestamp))),
      rsi: page.indicators.series.rsi.filter(p => stampSet.has(Date.parse(p.timestamp))),
      atr: page.indicators.series.atr.filter(p => stampSet.has(Date.parse(p.timestamp)))
    }
  }
  return { ...page, bars, end_exclusive: new Date(end).toISOString(), indicators, next_start: null,
    coverage: { status: observed === expected ? 'complete' : 'incomplete', observed_count: observed,
      expected_count: expected, missing_count: expected - observed } }
}

type Replay = { page: ChartWindow; count: number; playing: boolean; delay: number }
export function useChartReplay(page: ChartWindow | null, busy: boolean) {
  const [state, setState] = useState<Replay | null>(null)
  const active = state?.page === page ? state : null
  const available = useMemo(() => Boolean(page && replayPrefix(page, page.bars.length)), [page])
  const count = active?.count
  const data = useMemo(() => page && count !== undefined ? replayPrefix(page, count) : page, [count, page])
  useEffect(() => {
    if (state && state.page !== page) setState(null)
    else if (busy && state?.playing) setState(s => s ? { ...s, playing: false } : null)
  }, [page, busy, state])
  useEffect(() => {
    if (!active?.playing || busy) return
    const id = window.setTimeout(() => setState(s => {
      if (!s || s.page !== page || !s.playing) return s
      const count = Math.min(s.count + 1, s.page.bars.length)
      return { ...s, count, playing: count < s.page.bars.length }
    }), active.delay)
    return () => window.clearTimeout(id)
  }, [active, busy, page])
  const step = (direction: number) => setState(s => s && s.page === page
    ? { ...s, count: Math.max(1, Math.min(s.page.bars.length, s.count + direction)), playing: false } : s)
  return { active, available, data,
    start: () => { if (page && available && !busy) setState({ page, count: 1, playing: false, delay: 800 }) },
    exit: () => setState(null),
    reset: () => setState(s => s ? { ...s, count: 1, playing: false } : null),
    step,
    toggle: () => setState(s => s && s.count < s.page.bars.length ? { ...s, playing: !s.playing } : s),
    speed: (delay: number) => setState(s => s ? { ...s, delay } : null) }
}
