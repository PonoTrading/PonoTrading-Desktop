import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PriceChart } from './price-chart'

const headers = ['bar_index','time','open','high','low','close','volume','bar_start_new_york','bar_end_new_york','is_provisional','trading_day_source']
const selected = { token: 'opaque-csv', name: 'wide.csv' }
const a = { token: 'old-a', name: 'old.csv', format: 'csv' }
const b = { token: 'converted-b', name: 'wide.csv (normalized)', format: 'csv' }
const first = '2026-06-01T13:30:00Z', last = '2026-06-01T13:35:00Z'
const result = (symbol: string) => ({ ok: true, result: { symbol, source: 'Local file', start: first,
  end_exclusive: '2026-06-01T13:40:00Z', base_seconds: 300, bucket_seconds: 300, next_start: null,
  bars: [{ timestamp: first, open: 100, high: 105, low: 99, close: 102, volume: 10, complete: true }],
  coverage: { status: 'incomplete', expected_count: 2, observed_count: 1, missing_count: 1 } } })
const receipt = { ok: true, selection: b, normalization: { originalName: 'wide.csv', vendor: 'mapped-csv',
  count: 2, first, last, seconds: 300, inputTimeLabel: 'start', outputTimeLabel: 'start', outputTimezone: 'UTC',
  closePolicy: 'drop-marked', timezone: 'America/New_York', volumeColumn: 'volume', delimiter: 'comma', headerRow: 1,
  timestampFormat: 'iso', provisionalColumn: 'is_provisional', sourceLabel: 'NQ unadjusted fixture',
  rangeStart: first, rangeEnd: '2026-06-01T13:40:00Z', inputRows: 3, outsideRangeRows: 0, droppedLastRows: 0, droppedMarkedRows: 1 } }
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('maps verified wide CSV headers explicitly, never auto-selects timestamp, keeps A through discard and failed B', async () => {
  const pick = vi.fn().mockResolvedValue({ ok: true, selection: selected })
  const headerLookup = vi.fn().mockResolvedValue({ ok: true, metadata: { headers, delimiter: 'comma', headerRow: 1 } })
  const normalize = vi.fn().mockResolvedValue(receipt)
  const read = vi.fn().mockResolvedValueOnce(result('ES'))
    .mockResolvedValueOnce({ ok: false, error: { code: 'invalid-bars', message: 'Mapped load failed.' } })
    .mockResolvedValueOnce(result('NQ'))
  const release = vi.fn().mockResolvedValue(true)
  vi.stubGlobal('hermesDesktop', { ponoChartPickMappedCsv:pick, ponoChartMappedCsvHeaders:headerLookup,
    ponoChartNormalize:normalize, ponoChartWindow:read, ponoChartRelease:release, ponoChartPick:vi.fn().mockResolvedValue({ok:true,selection:a}) })
  render(<PriceChart />)
  fireEvent.click(screen.getByRole('button',{name:'Choose chart file'}))
  await screen.findByText('old.csv')
  for (const [label,value] of [['Chart symbol','ES'],['File bar interval (seconds)','300'],
    ['Start (inclusive, with offset)',first],['End (exclusive, with offset)','2026-06-01T13:40:00Z']]) fireEvent.change(screen.getByLabelText(label),{target:{value}})
  fireEvent.click(screen.getByRole('button',{name:'Load chart window'}))
  await screen.findByRole('img',{name:/ES candlestick chart/})
  async function configure() {
    const summary = screen.getByText('Import large custom CSV history (up to 2 GiB)')
    if (!summary.closest('details')?.open) fireEvent.click(summary)
    fireEvent.click(screen.getByRole('button',{name:'Choose custom CSV'}))
    await screen.findByText('wide.csv')
    fireEvent.change(screen.getByLabelText('CSV delimiter'),{target:{value:'comma'}})
    fireEvent.change(screen.getByLabelText('CSV header row'),{target:{value:'1'}})
    fireEvent.click(screen.getByRole('button',{name:'Read CSV header choices'}))
    await screen.findByText(/These headers match the custom BarsRequest export schema/)
    expect((screen.getByLabelText(/Mapped timestamp header/) as HTMLSelectElement).value).toBe('')
    expect((screen.getByLabelText('CSV timestamp convention') as HTMLSelectElement).value).toBe('')
    expect((screen.getByLabelText('CSV timezone for naive times') as HTMLInputElement).value).toBe('')
    for (const [label,value] of [['CSV instrument','NQ'],['CSV source label','NQ unadjusted fixture'],
      ['Mapped timestamp header','bar_start_new_york'],['Mapped open header','open'],['Mapped high header','high'],
      ['Mapped low header','low'],['Mapped close header','close'],['Mapped volume header (optional)','volume'],
      ['Mapped provisional header (optional)','is_provisional'],['CSV timestamp format','iso'],
      ['CSV timestamp convention','start'],['CSV timezone for naive times','America/New_York'],
      ['CSV original interval (seconds)','300'],['CSV close policy','drop-marked']]) fireEvent.change(screen.getByLabelText(label),{target:{value}})
    fireEvent.click(screen.getByLabelText('Convert only a precise bar-start range'))
    fireEvent.change(screen.getByLabelText(/CSV range start/),{target:{value:first}})
    fireEvent.change(screen.getByLabelText(/CSV range end/),{target:{value:'2026-06-01T13:40:00Z'}})
    fireEvent.click(screen.getByRole('button',{name:'Convert selected custom CSV'}))
    await screen.findByRole('region',{name:'Vendor normalization preview'})
  }
  await configure()
  expect(headerLookup).toHaveBeenCalledWith({csvToken:selected.token,delimiter:'comma',headerRow:1})
  expect(normalize).toHaveBeenCalledWith({vendor:'mapped-csv',csvToken:selected.token,delimiter:'comma',headerRow:1,
    symbol:'NQ',sourceLabel:'NQ unadjusted fixture',seconds:300,timestampColumn:'bar_start_new_york',
    timestampFormat:'iso',timeLabel:'start',timezone:'America/New_York',closePolicy:'drop-marked',openColumn:'open',
    highColumn:'high',lowColumn:'low',closeColumn:'close',volumeColumn:'volume',provisionalColumn:'is_provisional',
    rangeStart:first,rangeEnd:'2026-06-01T13:40:00Z'})
  expect(screen.getByRole('region',{name:'Vendor normalization preview'}).textContent).toContain('Validated 3 input rows')
  expect(screen.getByRole('img',{name:/ES candlestick chart/})).toBeTruthy()
  expect(read).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button',{name:'Discard converted history'}))
  expect(release).toHaveBeenCalledWith(b.token)
  expect(screen.getByRole('img',{name:/ES candlestick chart/})).toBeTruthy()
  await configure()
  fireEvent.click(screen.getByRole('button',{name:'Load chart window'}))
  await screen.findByText('Mapped load failed.')
  expect(screen.getByRole('img',{name:/ES candlestick chart/})).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'Load chart window'}))
  await screen.findByRole('img',{name:/NQ candlestick chart/})
  expect(screen.queryByRole('region',{name:'Vendor normalization preview'})).toBeNull()
  // The receipt is only two output bars inside the explicitly selected range.
  // Neither direction may request more of the original wide file.
  expect((screen.getByRole('button',{name:'Earlier history'}) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button',{name:'Later history'}) as HTMLButtonElement).disabled).toBe(true)
})

it('offers manual exact-header fallback without auto conversion', async () => {
  const normalize = vi.fn()
  vi.stubGlobal('hermesDesktop',{ponoChartPickMappedCsv:vi.fn().mockResolvedValue({ok:true,selection:selected}),
    ponoChartMappedCsvHeaders:vi.fn().mockResolvedValue({ok:false,error:{code:'metadata-unavailable',message:'Read limit'}}),
    ponoChartNormalize:normalize,ponoChartWindow:vi.fn()})
  render(<PriceChart />)
  fireEvent.click(screen.getByText('Import large custom CSV history (up to 2 GiB)'))
  fireEvent.click(screen.getByRole('button',{name:'Choose custom CSV'}))
  await screen.findByText('wide.csv')
  fireEvent.change(screen.getByLabelText('CSV delimiter'),{target:{value:'comma'}})
  fireEvent.change(screen.getByLabelText('CSV header row'),{target:{value:'1'}})
  fireEvent.click(screen.getByRole('button',{name:'Read CSV header choices'}))
  await waitFor(() => expect(screen.getByText('Header lookup unavailable. Enter the exact header names manually.')).toBeTruthy())
  expect(screen.getByLabelText(/Mapped timestamp header/).tagName).toBe('INPUT')
  expect(normalize).not.toHaveBeenCalled()
})
