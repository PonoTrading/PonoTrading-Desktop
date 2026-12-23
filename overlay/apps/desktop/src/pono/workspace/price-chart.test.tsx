import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PriceChart } from './price-chart'
import { PriceChartPlot, type ChartWindow } from './price-chart-plot'

const picked = { ok: true, selection: { token: 'opaque', name: 'prices.csv', format: 'csv' } }
const basePage = {
  symbol: 'SAMPLE',
  source: 'Local file',
  start: '2026-12-21T09:30:00-05:00',
  end_exclusive: '2026-12-21T10:00:00-05:00',
  base_seconds: 60,
  bucket_seconds: 60,
  bars: [
    { timestamp: '2026-12-21T14:30:00Z', open: 100, high: 101.25, low: 99.25, close: 101, volume: 42, complete: true }
  ],
  coverage: { status: 'incomplete', expected_count: 30, observed_count: 1, missing_count: 29 },
  next_start: '2026-12-21T10:00:00-05:00'
}

function fill() {
  fireEvent.change(screen.getByLabelText(/File bar interval/), { target: { value: '60' } })
  fireEvent.change(screen.getByLabelText('Chart symbol'), { target: { value: 'SAMPLE' } })
  fireEvent.change(screen.getByLabelText('Start (inclusive, with offset)'), { target: { value: basePage.start } })
  fireEvent.change(screen.getByLabelText('End (exclusive, with offset)'), {
    target: { value: '2026-12-21T10:30:00-05:00' }
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Local historical chart', () => {
  it('renders the synthetic chart without native access and switches between actual SVG candles and OHLC marks', () => {
    vi.stubGlobal('hermesDesktop', undefined)
    render(<PriceChart />)
    fireEvent.click(screen.getByRole('button', { name: 'View synthetic chart' }))
    const candles = screen.getByRole('img', { name: /DEMO candlestick chart\. ET/ })
    expect(candles.querySelector('path[fill="currentColor"]')?.getAttribute('d')).not.toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'OHLC bars' }))
    const ohlc = screen.getByRole('img', { name: /DEMO OHLC bar chart/ })
    expect(ohlc.querySelector('path[fill="currentColor"]')).toBeNull()
    expect(ohlc.querySelector('path[stroke="currentColor"]')?.getAttribute('d')).toContain('H')
    fireEvent.change(screen.getByRole('combobox', { name: 'Chart time zone' }), { target: { value: 'UTC' } })
    expect(screen.getByRole('img', { name: /OHLC bar chart\. UTC/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect((screen.getByRole('button', { name: 'Pan left' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.keyDown(ohlc, { key: 'Home' })
    expect((screen.getByRole('button', { name: 'Pan left' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('adds synchronized volume, manual price levels, and a close line without bridging synthetic gaps', () => {
    vi.stubGlobal('hermesDesktop', undefined)
    render(<PriceChart />)
    fireEvent.click(screen.getByRole('button', { name: 'View synthetic chart' }))
    expect(screen.getByTestId('chart-volume').querySelectorAll('rect[data-volume]')).toHaveLength(67)
    fireEvent.click(screen.getByRole('button', { name: 'Close line' }))
    const line = screen.getByTestId('close-line').getAttribute('d')!
    expect(line.match(/M/g)).toHaveLength(2) // missing five bars are not interpolated
    expect(line.match(/L/g)).toHaveLength(65)
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Price level' }), { target: { value: '100' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add level' }))
    expect(screen.getByRole('img').querySelector('[data-level="100"]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove level 100' }))
    expect(screen.getByRole('img').querySelector('[data-level="100"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Volume pane' }))
    expect(screen.queryByTestId('chart-volume')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Volume pane' }))
    expect(screen.getByTestId('chart-volume')).toBeTruthy()
  })

  it('leaves missing volume blank, renders observed zero and amber partial volume, and breaks close lines at partial bars', () => {
    const page: ChartWindow = { ...basePage, bars: [0, 1, 2, 3].map((index) => ({
      timestamp: new Date(Date.parse(basePage.start) + index * 60000).toISOString(),
      open: 100, high: 101, low: 99, close: 100,
      volume: [null, 0, 5, 10][index] ?? null,
      complete: index !== 2, partial: index === 2
    })) }
    render(<PriceChartPlot data={page} style="line" setStyle={vi.fn()} zone="America/New_York" setZone={vi.fn()} />)
    const volume = screen.getByTestId('chart-volume')
    expect(volume.querySelectorAll('rect[data-volume]')).toHaveLength(3)
    expect(volume.querySelector('[data-volume="0"]')).toBeTruthy()
    expect(volume.querySelector('[data-volume="5"]')?.classList.contains('pono-chart-partial')).toBe(true)
    expect(screen.getByTestId('close-line').getAttribute('d')?.match(/M/g)).toHaveLength(2)
  })

  it('renders native indicator overlays and distinct RSI/ATR panes, preserves warm-up and breaks gaps', () => {
    const page: ChartWindow = { ...basePage, bars: [0, 1, 2, 4, 5].map((index) => ({
      timestamp: new Date(Date.parse(basePage.start) + index * 60000).toISOString(),
      open: 100, high: 101, low: 99, close: 100, volume: null, complete: true, partial: false
    })) }
    const points = page.bars.map((bar, i) => ({ timestamp: bar.timestamp, value: i === 0 ? null : 100, status: i === 0 ? 'warmup' as const : 'ready' as const }))
    page.indicators = {
      periods: { sma: 2, ema: 2, rsi: 2, atr: 2 }, history: 'window-local', preceding_complete: 0, bucket_seconds: 60,
      series: { sma: points, ema: points, rsi: points.map(point => ({ ...point, value: point.value === null ? null : 50 })), atr: points.map(point => ({ ...point, value: point.value === null ? null : 2 })) }
    }
    render(<PriceChartPlot data={page} style="candles" setStyle={vi.fn()} zone="America/New_York" setZone={vi.fn()} />)
    expect(screen.getByText(/Page-only warm-up/)).toBeTruthy()
    expect(screen.getByTestId('study-sma').getAttribute('d')?.match(/M/g)).toHaveLength(2)
    expect(screen.queryByTestId('study-rsi-pane')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'RSI 2' }))
    expect(screen.getByTestId('study-rsi-pane')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'ATR 2' }))
    expect(screen.getByTestId('study-atr-pane')).toBeTruthy()
    expect(screen.getByTestId('study-atr').getAttribute('d')?.match(/M/g)).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'SMA 2' }))
    expect(screen.queryByTestId('study-sma')).toBeNull()
  })

  it('uses the native picker and bounded opaque requests; back and forward use the validated page endpoints', async () => {
    const chart = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, result: basePage })
      .mockResolvedValueOnce({
        ok: true,
        result: {
          ...basePage,
          start: basePage.next_start,
          end_exclusive: '2026-12-21T10:30:00-05:00',
          bars: [],
          coverage: { status: 'incomplete', expected_count: 30, observed_count: 0, missing_count: 30 },
          next_start: null
        }
      })
      .mockResolvedValueOnce({ ok: true, result: basePage })
    vi.stubGlobal('hermesDesktop', { ponoChartWindow: chart, ponoChartPick: vi.fn().mockResolvedValue(picked) })
    render(<PriceChart />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose chart file' }))
    await screen.findByText('prices.csv')
    fill()
    fireEvent.click(screen.getByRole('button', { name: 'Load chart window' }))
    expect(await screen.findByRole('img', { name: /SAMPLE candlestick chart/ })).toBeTruthy()
    expect(chart.mock.calls[0][0]).toEqual({
      token: 'opaque',
      symbol: 'SAMPLE',
      source: 'Local file',
      start: basePage.start,
      end: '2026-12-21T10:30:00-05:00',
      seconds: 60,
      limit: 360,
      indicators: { sma: 10, ema: 20, rsi: 14, atr: 20 }
    })
    fireEvent.click(screen.getByRole('button', { name: 'OHLC bars' }))
    fireEvent.click(screen.getByRole('button', { name: 'Later page' }))
    expect(await screen.findByText(/No bars in this page/)).toBeTruthy()
    expect(chart.mock.calls[1][0].start).toBe(basePage.next_start)
    fireEvent.click(screen.getByRole('button', { name: 'Earlier page' }))
    expect(await screen.findByRole('img', { name: /SAMPLE OHLC bar chart/ })).toBeTruthy()
    expect(chart.mock.calls[2][0].start).toBe(basePage.start)
  })

  const metadata = {
    state: 'ready',
    mode: 'indexed',
    symbol: 'SAMPLE',
    base_seconds: 60,
    source: 'Local file',
    count: 1000,
    duplicates: 0,
    first: '2026-12-21T00:00:00Z',
    last: '2026-12-21T20:00:00Z',
    interval_evidence: { min_positive_seconds: 60, gcd_seconds: 60, uniform_delta: true, count_deltas: 999 }
  }

  it('shows recent bars automatically only when the native metadata confirms the interval and symbol', async () => {
    const chart = vi.fn().mockResolvedValue({ ok: true, result: basePage })
    vi.stubGlobal('hermesDesktop', {
      ponoChartPick: vi.fn().mockResolvedValue(picked),
      ponoChartWindow: chart,
      ponoChartInspect: vi.fn().mockResolvedValue({ ok: true, result: metadata })
    })
    render(<PriceChart />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose chart file' }))
    expect(await screen.findByRole('img', { name: /SAMPLE candlestick chart/ })).toBeTruthy()
    expect(chart).toHaveBeenCalledWith(
      expect.objectContaining({
        token: 'opaque',
        start: '2026-12-21T14:01:00.000Z',
        end: '2026-12-21T20:01:00.000Z',
        seconds: 60,
        symbol: 'SAMPLE'
      })
    )
  })

  it('browses a confirmed large history in bounded adjacent windows, preserves explicit date inputs, and locks during replay', async () => {
    const first = Date.parse('2025-01-01T00:00:00Z')
    const stamp = (slot: number) => new Date(first + slot * 60000).toISOString()
    const count = 300000
    const chart = vi.fn(async (request) => {
      const slots = (Date.parse(request.end) - Date.parse(request.start)) / 60000
      return { ok: true, result: { ...basePage, start: request.start, end_exclusive: request.end,
        bars: [0,1].map(slot => ({ ...basePage.bars[0], timestamp: new Date(Date.parse(request.start) + slot * 60000).toISOString() })),
        coverage: { status: 'incomplete', expected_count: slots, observed_count: 2, missing_count: slots - 2 }, next_start: null } }
    })
    vi.stubGlobal('hermesDesktop', {
      ponoChartWindow: chart, ponoChartPick: vi.fn().mockResolvedValue(picked),
      ponoChartInspect: vi.fn().mockResolvedValue({ ok: true, result: { ...metadata, first: stamp(0), last: stamp(count - 1), count } })
    })
    render(<PriceChart />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose chart file' }))
    await screen.findByRole('img', { name: /SAMPLE candlestick chart/ })
    const earlier = () => screen.getByRole('button', { name: 'Earlier history' }) as HTMLButtonElement
    const later = () => screen.getByRole('button', { name: 'Later history' }) as HTMLButtonElement
    expect(earlier().disabled).toBe(false)
    expect(later().disabled).toBe(true)
    expect(chart.mock.calls[0][0]).toMatchObject({ start: stamp(count-360), end: stamp(count), limit: 360 })
    await act(async () => { fireEvent.click(earlier()) })
    expect(chart.mock.calls[1][0]).toMatchObject({ start: stamp(count-720), end: stamp(count-360), limit: 360 })
    expect((screen.getByLabelText('Start (inclusive, with offset)') as HTMLInputElement).value).toBe(stamp(count-360))
    expect(later().disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Start page replay' }))
    expect(earlier().disabled).toBe(true)
    expect(later().disabled).toBe(true)
    fireEvent.click(later())
    expect(chart).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Exit replay (show full page)' }))
    await act(async () => { fireEvent.click(later()) })
    expect(chart.mock.calls[2][0]).toMatchObject({ start: stamp(count-360), end: stamp(count), limit: 360 })
    expect(later().disabled).toBe(true)
    chart.mockResolvedValueOnce({ ok: false, error: { code: 'invalid', message: 'Fixture failure' } } as never)
    await act(async () => { fireEvent.click(earlier()) })
    expect(screen.getByRole('alert').textContent).toBe('Fixture failure')
    expect(await screen.findByRole('img', { name: /SAMPLE candlestick chart/ })).toBeTruthy()
    expect(later().disabled).toBe(true)
    // A manually entered short range near the oldest edge can browse the
    // remaining two slots without requesting anything before the file.
    fireEvent.change(screen.getByLabelText('Start (inclusive, with offset)'), { target: { value: stamp(2) } })
    fireEvent.change(screen.getByLabelText('End (exclusive, with offset)'), { target: { value: stamp(5) } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Load chart window' })) })
    await act(async () => { fireEvent.click(earlier()) })
    expect(chart.mock.calls[5][0]).toMatchObject({ start: stamp(0), end: stamp(2), limit: 360 })
    expect(earlier().disabled).toBe(true)
    expect(later().disabled).toBe(false)
  })

  it('prefills a suggested recent range without presenting measured spacing as a verified interval', async () => {
    const chart = vi.fn()
    vi.stubGlobal('hermesDesktop', {
      ponoChartPick: vi.fn().mockResolvedValue(picked),
      ponoChartWindow: chart,
      ponoChartInspect: vi.fn().mockResolvedValue({ ok: true, result: { ...metadata, base_seconds: null } })
    })
    render(<PriceChart />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose chart file' }))
    expect(await screen.findByText(/Smallest observed spacing: 60s/)).toBeTruthy()
    expect((screen.getByLabelText('Chart symbol') as HTMLInputElement).value).toBe('SAMPLE')
    expect((screen.getByLabelText(/File bar interval/) as HTMLInputElement).value).toBe('')
    expect(chart).not.toHaveBeenCalled()
  })

  it('discards an old pending result when the native token scope is invalidated', async () => {
    let invalidate = () => {}
    let answer: (value: unknown) => void = () => {}
    vi.stubGlobal('hermesDesktop', {
      ponoChartPick: vi.fn().mockResolvedValue(picked),
      ponoChartWindow: vi.fn(
        () =>
          new Promise((resolve) => {
            answer = resolve
          })
      ),
      onPonoChartInvalidated: (callback: () => void) => {
        invalidate = callback
        return () => {}
      }
    })
    render(<PriceChart />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose chart file' }))
    await screen.findByText('prices.csv')
    fill()
    fireEvent.click(screen.getByRole('button', { name: 'Load chart window' }))
    act(() => invalidate())
    await act(async () => answer({ ok: true, result: basePage }))
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText('prices.csv')).toBeNull()
  })
})
