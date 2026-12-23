import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { replayPrefix, useChartReplay } from './chart-replay'
import { PriceChart } from './price-chart'
import type { ChartWindow } from './price-chart-plot'
import { observedPage } from './observed-chart'

const start = Date.parse('2026-01-05T14:30:00Z')
const stamp = (n: number) => new Date(start + n * 60000).toISOString()
const bars = [0, 2, 3].map((n, i) => ({
  timestamp: stamp(n), open: 100 + i, high: i === 2 ? 999 : 103,
  low: 99, close: 100 + i, volume: i === 2 ? 99999 : 2, complete: true
}))
const series = bars.map((bar, i) => ({ timestamp: bar.timestamp, value: i === 2 ? 999 : 100, status: 'ready' as const }))
const page: ChartWindow = { symbol: 'DEMO', source: 'Fixture', start: stamp(0), end_exclusive: stamp(8),
  base_seconds: 60, bucket_seconds: 60, bars, coverage: { status: 'incomplete', expected_count: 8, observed_count: 3, missing_count: 5 },
  next_start: stamp(8), indicators: { history: 'window-local', preceding_complete: 0, bucket_seconds: 60,
    periods: { sma: 2, ema: 2, rsi: 2, atr: 2 }, series: { sma: series, ema: series, rsi: series, atr: series } } }

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('Page replay', () => {
  it('masks future prices, volume, indicators, coverage and navigation; revealed gap stays truthful', () => {
    const prefix = replayPrefix(page, 2)!
    expect(prefix.bars).toEqual(bars.slice(0, 2))
    expect(prefix.end_exclusive).toBe(stamp(3))
    expect(prefix.indicators?.series.sma).toEqual(series.slice(0, 2))
    expect(prefix.coverage).toEqual({ status: 'incomplete', expected_count: 3, observed_count: 2, missing_count: 1 })
    expect(prefix.next_start).toBeNull()
    const observed = observedPage(prefix)!
    expect(observed.bars.map(b => b.high)).toEqual([103, 103])
    expect(observed.gaps).toHaveLength(1)
    expect(observed.trailing).toBe(0)
    expect(page.bars).toHaveLength(3)
  })

  it('computes exact grouped input counts or refuses an unsupported page', () => {
    const grouped = { ...page, bucket_seconds: 120,
      bars: [{ ...bars[0], observed_count: 1, expected_count: 2, complete: false },
        { ...bars[1], observed_count: 2, expected_count: 2 }] }
    expect(replayPrefix(grouped, 1)?.coverage).toEqual({ status: 'incomplete', expected_count: 2, observed_count: 1, missing_count: 1 })
    expect(replayPrefix({ ...grouped, bars: [bars[0]] }, 1)).toBeNull()
  })

  it('pauses when loading and ends when a different snapshot arrives, even with equal window coordinates', () => {
    vi.useFakeTimers()
    const { result, rerender } = renderHook(({ data, busy }) => useChartReplay(data, busy), { initialProps: { data: page, busy: false } })
    act(() => result.current.start())
    act(() => result.current.toggle())
    rerender({ data: page, busy: true })
    act(() => vi.advanceTimersByTime(2000))
    expect(result.current.active?.count).toBe(1)
    expect(result.current.active?.playing).toBe(false)
    const fresh = { ...page, bars: page.bars.slice() }
    rerender({ data: fresh, busy: false })
    expect(result.current.active).toBeNull()
    expect(result.current.data).toBe(fresh)
  })

  it('starts from one bar, steps, plays, pauses, resets, and exits to the full synthetic page', () => {
    vi.useFakeTimers()
    vi.stubGlobal('hermesDesktop', undefined)
    render(<PriceChart />)
    fireEvent.click(screen.getByRole('button', { name: 'View synthetic chart' }))
    const count = () => screen.getByTestId('chart-volume').querySelectorAll('rect[data-volume]').length
    expect(count()).toBe(67)
    fireEvent.click(screen.getByRole('button', { name: 'Start page replay' }))
    expect(count()).toBe(1)
    expect(screen.getByText(/1 of 1 expected input slots observed/)).toBeTruthy()
    expect(screen.queryByText(/67 of 72 expected/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Next bar' }))
    expect(count()).toBe(2)
    fireEvent.click(screen.getByRole('button', { name: 'Play replay' }))
    act(() => vi.advanceTimersByTime(800))
    expect(count()).toBe(3)
    fireEvent.click(screen.getByRole('button', { name: 'Pause replay' }))
    act(() => vi.advanceTimersByTime(1800))
    expect(count()).toBe(3)
    fireEvent.click(screen.getByRole('button', { name: 'Previous bar' }))
    expect(count()).toBe(2)
    fireEvent.click(screen.getByRole('button', { name: 'Reset replay' }))
    expect(count()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Exit replay (show full page)' }))
    expect(count()).toBe(67)
  })
})
