import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PriceChart } from './price-chart'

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
      limit: 360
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
