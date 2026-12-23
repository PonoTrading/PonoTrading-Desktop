import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { init, version } from 'klinecharts'
import { ObservedChart } from './observed-chart'
import { PriceChart } from './price-chart'
import type { ChartWindow } from './price-chart-plot'

// Use the actual pinned 10.1.1 JavaScript engine, while mocking only
// DOM dimensions, ResizeObserver, and the Canvas2D drawing surface.
const start = Date.parse('2026-12-21T21:55:00Z')
const iso = (n: number) => new Date(start + n * 60000).toISOString()
const sample: ChartWindow = {
 symbol:'DEMO',source:'Synthetic',start:iso(0),end_exclusive:iso(70),base_seconds:60,bucket_seconds:60,next_start:null,
 bars:[0,1,2,3,4,65,66,67,68,69].map(i=>({timestamp:iso(i),open:100,high:102,low:99,close:101,volume:i===65?null:i,complete:i!==67,partial:i===67})),
 coverage:{status:'incomplete',expected_count:70,observed_count:10,missing_count:60}
}
const disconnected = vi.fn()
beforeEach(()=>{
  disconnected.mockClear()
  vi.stubGlobal("ResizeObserver", class { observe(){} unobserve(){} disconnect(){ disconnected() } })
  vi.spyOn(HTMLElement.prototype,'offsetWidth','get').mockReturnValue(1000)
  vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(1000)
  vi.spyOn(HTMLElement.prototype,'offsetHeight','get').mockReturnValue(420)
  vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(420)
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this: HTMLCanvasElement) {
    const ctx=new Proxy({ canvas:this,measureText:(n:string)=>({width:n.length*7}),getLineDash:()=>[], getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0}) },{get:(target,p)=>Reflect.has(target,p)?Reflect.get(target,p):()=>{},set:(target,p,value)=>Reflect.set(target,p,value)})
    return ctx as never
  })
})
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals()})
it('runs the exact canvas engine against the synthetic maintenance gap',()=>{
  expect(version()).toBe('10.1.1')
  const result=render(<ObservedChart data={sample} zone="America/New_York" setZone={vi.fn()} />)
  expect(screen.queryByRole('alert')).toBeNull()
  const host=screen.getByRole('img')
  const chart=init(host)!
  expect(host.querySelectorAll('canvas').length).toBeGreaterThan(0)
  expect(chart.getDataList()).toHaveLength(10)
  expect(chart.getDataList()[5].volume).toBeUndefined()
  expect(chart.getDataList()[7].ponoPartial).toBe(true)
  expect(chart.getOverlays({groupId:'pono-page-gaps'})).toHaveLength(1)
  expect(chart.getOverlays({groupId:'pono-page-gaps'})[0].points[0].timestamp).toBe(start+65*60000)
  // Actual coordinate conversion compresses the 60 absent wall clock slots.
  const first=chart.convertToPixel({timestamp:start+3*60000},{paneId:'candle_pane'})
  const before=chart.convertToPixel({timestamp:start+4*60000},{paneId:'candle_pane'})
  const after=chart.convertToPixel({timestamp:start+65*60000},{paneId:'candle_pane'})
  if (Array.isArray(first) || Array.isArray(before) || Array.isArray(after) ||
      first.x === undefined || before.x === undefined || after.x === undefined) throw Error('Chart did not resolve observed coordinates')
  expect(Math.abs(before.x-first.x)).toBe(Math.abs(after.x-before.x))
  expect(screen.getByText(/60 absent wall-clock slots/)).toBeTruthy()
  expect(screen.getByText(/1 internal gap markers \(1 h absent/)).toBeTruthy()
  const second = {...sample, bars:sample.bars.filter(bar=>bar.timestamp!==iso(67)), coverage:{...sample.coverage,observed_count:9,missing_count:61}}
  result.rerender(<ObservedChart data={second} zone="America/New_York" setZone={vi.fn()} />)
  const replacement=init(host)!
  expect(replacement.getDataList()).toHaveLength(9)
  expect(replacement.getOverlays({groupId:'pono-page-gaps'})).toHaveLength(2)
  expect(screen.getByText(/61 absent wall-clock slots/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'OHLC bars'}))
  expect(replacement.getStyles().candle.type).toBe('ohlc')
  fireEvent.click(screen.getByRole('button',{name:'Trend line'}))
  fireEvent.click(screen.getByRole('button',{name:'Clear drawings'}))
  expect(replacement.getOverlays({groupId:'pono-page-gaps'})).toHaveLength(2)
  result.unmount()
  expect(host.querySelectorAll('canvas').length).toBe(0)
  expect(disconnected).toHaveBeenCalled()
})


it('keeps strict-time as default and initializes the actual engine only on explicit selection', () => {
  vi.stubGlobal('hermesDesktop', undefined)
  render(<PriceChart />)
  fireEvent.click(screen.getByRole('button', { name: 'View synthetic chart' }))
  expect(screen.getByRole('img',{name:/DEMO candlestick chart\. ET/})).toBeTruthy()
  expect(document.querySelectorAll('canvas')).toHaveLength(0)
  fireEvent.click(screen.getByRole('button',{name:'Observed bars (gaps compressed)'}))
  expect(screen.getByRole('img',{name:/DEMO observed-bar candlestick/}).querySelectorAll('canvas').length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button',{name:'Strict-time chart'}))
  expect(screen.getByRole('img',{name:/DEMO candlestick chart\. ET/})).toBeTruthy()
  expect(document.querySelectorAll('canvas')).toHaveLength(0)
})

it('creates labeled reference overlays in the real engine without expanding the existing price scale', () => {
  const result = render(<ObservedChart data={sample} zone="UTC" setZone={vi.fn()} />)
  const host = screen.getByRole('img')
  const chart = init(host)!
  const before = chart.convertToPixel({value:101},{paneId:'candle_pane'})
  const levels = [{label:'Midpoint',price:100.123456789},{label:'Upper projection',price:999999}]
  result.rerender(<ObservedChart data={sample} zone="UTC" setZone={vi.fn()} referenceLevels={levels} />)
  expect(chart.getOverlays({groupId:'pono-reference-levels'}).map(overlay=>overlay.points[0].value)).toEqual(levels.map(l=>l.price))
  expect(chart.convertToPixel({value:101},{paneId:'candle_pane'})).toEqual(before)
  fireEvent.click(screen.getByRole('button',{name:'Clear drawings'}))
  expect(chart.getOverlays({groupId:'pono-reference-levels'})).toHaveLength(2)
  result.rerender(<ObservedChart data={sample} zone="UTC" setZone={vi.fn()} />)
  expect(chart.getOverlays({groupId:'pono-reference-levels'})).toHaveLength(0)
})
