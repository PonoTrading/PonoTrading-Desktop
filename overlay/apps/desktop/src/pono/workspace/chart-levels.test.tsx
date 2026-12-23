import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PriceChart } from './price-chart'
import { parseLevels } from './chart-levels'
import type { ChartWindow } from './price-chart-plot'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const fixture = {symbol:'DEMO',chartSource:'Synthetic example',referenceSource:'prior.csv',series:'DEMO exact fictional unadjusted',
  referenceSession:'2026-02-11 ET 09:30-16:00',studySession:'2026-02-12 ET 09:30-16:00',
  levels:[{label:'High',price:101.123456789},{label:'Low',price:99.875},{label:'Upper projection',price:999999}]}
it('requires explicit matching source/symbol, bounded finite unique prices and complete provenance', () => {
  const chart = {symbol:fixture.symbol, source:fixture.chartSource} as ChartWindow
  expect(parseLevels(JSON.stringify(fixture), chart)).toEqual(fixture)
  for (const bad of [{...fixture,symbol:'ES'},{...fixture,chartSource:'Other'},{...fixture,series:''},
    {...fixture,levels:[{label:'Duplicate',price:1},{label:'Duplicate',price:2}]},
    {...fixture,levels:[{label:'Invalid',price:'1'}]},
    {...fixture,levels:Array.from({length:25},(_,i)=>({label:String(i),price:i}))}])
    expect(() => parseLevels(JSON.stringify(bad),chart)).toThrow()
})
it('requires confirmation, preserves exact prices, does not change chart scaling, and masks levels and controls in replay', () => {
  vi.stubGlobal('hermesDesktop',undefined)
  render(<PriceChart />)
  fireEvent.click(screen.getByRole('button',{name:'View synthetic chart'}))
  const scaleBefore = screen.getByRole('img',{name:/candlestick chart/}).querySelectorAll('path')[0].getAttribute('d')
  fireEvent.change(screen.getByLabelText('Level set JSON'),{target:{value:JSON.stringify({...fixture,chartSource:'Other'})}})
  const apply = screen.getByRole('button',{name:'Apply reference levels'})
  expect((apply as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed the exact instrument/}))
  fireEvent.click(apply)
  expect(screen.getByRole('alert').textContent).toContain('does not match')
  fireEvent.change(screen.getByLabelText('Level set JSON'),{target:{value:JSON.stringify(fixture)}})
  expect((apply as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox',{name:/I reviewed the exact instrument/}))
  fireEvent.click(apply)
  const lines = screen.getAllByTestId('reference-level-line')
  expect(lines.some(l=>l.getAttribute('data-level')==='101.123456789')).toBe(true)
  expect(lines.some(l=>l.getAttribute('data-level')==='999999')).toBe(false)
  expect(screen.getByText('Upper projection: 999999')).toBeTruthy()
  expect(screen.getByRole('img',{name:/candlestick chart/}).querySelectorAll('path')[0].getAttribute('d')).toBe(scaleBefore)
  fireEvent.click(screen.getByRole('button',{name:'Start page replay'}))
  expect(screen.queryByText('Upper projection: 999999')).toBeNull()
  expect(screen.queryAllByTestId('reference-level-line')).toHaveLength(0)
  expect(screen.queryByLabelText('Price level')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'Exit replay (show full page)'}))
  expect(screen.getByText('Upper projection: 999999')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'Reset reference levels'}))
  expect(screen.queryAllByTestId('reference-level-line')).toHaveLength(0)
})
