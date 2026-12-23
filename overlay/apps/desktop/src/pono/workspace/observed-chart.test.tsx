import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DataLoader, Options, OverlayCreate } from 'klinecharts'
import { ObservedChart, observedPage } from './observed-chart'
import type { ChartWindow } from './price-chart-plot'

const mocks = (() => {
  const instance = {
    setDataLoader: vi.fn(), setPeriod: vi.fn(), setSymbol: vi.fn(),
    createOverlay: vi.fn(), removeOverlay: vi.fn(), subscribeAction: vi.fn(), unsubscribeAction: vi.fn(),
    setTimezone: vi.fn(), setStyles: vi.fn(), resize: vi.fn(), scrollToDataIndex: vi.fn(), convertFromPixel: vi.fn()
  }
  return { instance, init: vi.fn(), dispose: vi.fn() }
})()
const engine = { init: mocks.init, dispose: mocks.dispose }
const start = Date.parse('2026-12-21T14:30:00Z')
const iso = (n: number) => new Date(start + n * 60000).toISOString()
const sample: ChartWindow = {
  symbol: 'DEMO', source: 'Local fixture', start: iso(0), end_exclusive: iso(7), base_seconds: 60, bucket_seconds: 60,
  bars: [
    { timestamp: iso(1), open: '100.125', high: '101.125', low: 99, close: 100, volume: null, complete: true },
    { timestamp: iso(2), open: 100, high: 101, low: 99, close: 100, volume: 0, complete: false },
    { timestamp: iso(5), open: 100, high: 102, low: 99, close: 101, volume: 12, complete: true }
  ],
  coverage: { status: 'incomplete', expected_count: 7, observed_count: 3, missing_count: 4 },
  next_start: null
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.init.mockReturnValue(mocks.instance)
  mocks.instance.createOverlay.mockImplementation((value: OverlayCreate | OverlayCreate[]) =>
    Array.isArray(value) ? value.map((_, i) => 'gap-' + i) : 'drawing')
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Observed-bar chart', () => {
  it('retains timestamps, unknown volume and partial flags; detects gaps/edges without creating bars', () => {
    const result = observedPage(sample)!
    expect(result.bars.map(bar => bar.timestamp)).toEqual([start + 60000, start + 120000, start + 300000])
    expect(result.bars[0]).not.toHaveProperty('volume')
    expect(result.bars[1]).toMatchObject({ volume: 0, ponoPartial: true })
    expect(result.gaps).toEqual([{ timestamp: start + 300000, from: start + 180000, until: start + 300000, milliseconds: 120000 }])
    expect(result).toMatchObject({ leading: 60000, trailing: 60000, partial: 1 })
    expect(observedPage({ ...sample, bars: [...sample.bars].reverse() })).toBeNull()
    expect(observedPage({ ...sample, bars: [{ ...sample.bars[0], open: '' }] })).toBeNull()
    expect(observedPage({ ...sample, bars: [{ ...sample.bars[0], volume: -1 }] })).toBeNull()
  })
  it('uses only a bounded init loader, disables fetch/subscriptions, and marks partial/gap data', () => {
    render(<ObservedChart engine={engine} data={sample} zone="America/New_York" setZone={vi.fn()} />)
    const loader = mocks.instance.setDataLoader.mock.calls[0][0] as DataLoader
    const input = { timestamp: null, symbol: { ticker: 'DEMO', pricePrecision: 3, volumePrecision: 0 }, period: {type: 'minute' as const, span: 1}, callback: vi.fn() }
    loader.getBars({ ...input, type: 'init' })
    expect(input.callback).toHaveBeenCalledWith(observedPage(sample)!.bars, false)
    loader.getBars({ ...input, type: 'forward' })
    expect(input.callback).toHaveBeenLastCalledWith([], false)
    loader.getBars({ ...input, type: 'backward' })
    expect(input.callback).toHaveBeenLastCalledWith([], false)
    expect(loader.subscribeBar).toBeUndefined()
    const markers = mocks.instance.createOverlay.mock.calls[0][0] as OverlayCreate[]
    expect(markers[0]).toMatchObject({ name: 'verticalStraightLine', groupId: 'pono-page-gaps', lock: true, points: [{timestamp: start + 300000, value: 102}] })
    const preventDefault = vi.fn()
    markers[0].onRightClick?.({ preventDefault } as never)
    expect(preventDefault).toHaveBeenCalled()
    expect(screen.getByText(/1 internal gap markers \(2 min absent/)).toBeTruthy()
    const opts = mocks.init.mock.calls[0][1] as Options
    const barColor = typeof opts.styles === 'object' ? opts.styles.candle?.bar : undefined
    expect(typeof barColor).toBe('function')
    if (typeof barColor === 'function') expect(barColor({prev: null,current:observedPage(sample)!.bars[1],next:null})).toMatchObject({ color: '#dcac65' })
    expect(mocks.instance.setSymbol).toHaveBeenCalledWith({ticker: 'DEMO', pricePrecision: 3})
  })
  it('renders source readout only for an observed index and supports local drawings, style and disposal', () => {
    const view = render(<ObservedChart engine={engine} data={sample} zone="America/New_York" setZone={vi.fn()} />)
    const crosshair = mocks.instance.subscribeAction.mock.calls[0][1]
    mocks.instance.convertFromPixel.mockReturnValueOnce([{dataIndex:0}])
    act(() => crosshair({x:45,paneId:'candle_pane'}))
    expect(screen.getByLabelText('Observed-bar source values').textContent).toContain('V unknown')
    act(() => crosshair({realDataIndex:1}))
    expect(screen.getByLabelText('Observed-bar source values').textContent).toContain('V 0 · Partial / incomplete')
    act(() => crosshair({realDataIndex:99}))
    expect(screen.getByLabelText('Observed-bar source values').textContent).toContain('Hover an observed bar')
    fireEvent.click(screen.getByRole('button',{name:'OHLC bars'}))
    expect(mocks.instance.setStyles).toHaveBeenLastCalledWith({candle:{type:'ohlc'}})
    fireEvent.click(screen.getByRole('button',{name:'Trend line'}))
    expect(mocks.instance.createOverlay).toHaveBeenLastCalledWith(expect.objectContaining({name:'segment',groupId:'pono-page-drawings'}))
    fireEvent.click(screen.getByRole('button',{name:'Cancel drawing'}))
    expect(mocks.instance.removeOverlay).toHaveBeenLastCalledWith({id:'drawing'})
    fireEvent.click(screen.getByRole('button',{name:'Clear drawings'}))
    expect(mocks.instance.removeOverlay).toHaveBeenLastCalledWith({groupId:'pono-page-drawings'})
    view.rerender(<ObservedChart engine={engine} data={{...sample,symbol:'NEXT'}} zone="UTC" setZone={vi.fn()} />)
    expect(mocks.dispose).toHaveBeenCalledTimes(1)
    expect(mocks.instance.setTimezone).toHaveBeenLastCalledWith('UTC')
    view.unmount()
    expect(mocks.dispose).toHaveBeenCalledTimes(2)
    expect(mocks.instance.unsubscribeAction).toHaveBeenCalledTimes(2)
  })
  it('fails closed if the engine cannot mark gaps', () => {
    mocks.instance.createOverlay.mockReturnValue([])
    render(<ObservedChart engine={engine} data={sample} zone="UTC" setZone={vi.fn()} />)
    expect(screen.getByRole('alert').textContent).toContain('Switch to the strict-time chart')
    expect(mocks.dispose).toHaveBeenCalledTimes(1)
  })
})
it('renders exact locked reference lines separately from drawings and removes on masking', () => {
  const levels = [{label:'Midpoint',price:100.123456789},{label:'Projection',price:999999}]
  const view = render(<ObservedChart engine={engine} data={sample} zone="UTC" setZone={vi.fn()} referenceLevels={levels} />)
  expect(mocks.instance.createOverlay).toHaveBeenLastCalledWith(levels.map(level => expect.objectContaining({
    name:'ponoReferenceLevel', groupId:'pono-reference-levels',lock:true,extendData:level,
    points:[{timestamp:start+60000,value:level.price}]
  })))
  view.rerender(<ObservedChart engine={engine} data={sample} zone="UTC" setZone={vi.fn()} />)
  expect(mocks.instance.removeOverlay).toHaveBeenCalledWith({groupId:'pono-reference-levels'})
})
