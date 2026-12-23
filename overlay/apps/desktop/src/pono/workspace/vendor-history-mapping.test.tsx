import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PriceChart } from './price-chart'

const first = '2026-12-21T14:30:00Z', last = '2026-12-21T14:31:00Z'
const selection = { token: 'opaque-converted', name: 'history.csv (normalized)', format: 'csv' as const }
const tv = {
  ok: true as const, selection,
  normalization: { originalName: 'history.csv', vendor: 'tradingview', count: 2, first, last, seconds: 60,
    inputTimeLabel: 'end', outputTimeLabel: 'start', outputTimezone: 'UTC', closePolicy: 'drop-last',
    timezone: 'America/New_York', volumeColumn: 'Volume' }
}
const page = {
  ok: true as const, result: { symbol: 'MNQH27', source: 'Local file', start: first,
    end_exclusive: '2026-12-21T14:32:00Z', base_seconds: 60, bucket_seconds: 60, next_start: null,
    bars: [{ timestamp: first, open: 100, high: 102, low: 99, close: 101, volume: 8, complete: true }],
    coverage: { status: 'incomplete', expected_count: 2, observed_count: 1, missing_count: 1 } }
}
const cancel = { ok: false, error: { code: 'cancelled', message: 'No history file was converted.' } }

function selectVendor(value: string) {
  const details = screen.getByText('Import TradingView or NinjaTrader history')
  if (!details.closest('details')?.open) fireEvent.click(details)
  fireEvent.change(screen.getByLabelText('Vendor export'), { target: { value } })
  fireEvent.change(screen.getByLabelText('Export symbol'), { target: { value: 'MNQH27' } })
}
function fillTv() {
  selectVendor('tradingview')
  fireEvent.change(screen.getByLabelText('Original bar interval (seconds)'), { target: { value: '60' } })
  fireEvent.change(screen.getByLabelText('Original timestamp convention'), { target: { value: 'end' } })
  fireEvent.change(screen.getByLabelText('Final bar treatment'), { target: { value: 'drop-last' } })
  fireEvent.change(screen.getByLabelText('Timezone for naive times (optional)'), { target: { value: 'America/New_York' } })
  fireEvent.change(screen.getByLabelText('Exact volume column (optional)'), { target: { value: 'Volume' } })
}
const convert = () => fireEvent.click(screen.getByRole('button', { name: 'Choose vendor file and convert' }))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Vendor history mapping', () => {
  it('requires explicit TradingView interval, timestamp convention, final-bar policy and renders review before any chart request', async () => {
    const normalize = vi.fn().mockResolvedValue(tv)
    const windowReader = vi.fn().mockResolvedValue(page)
    vi.stubGlobal('hermesDesktop', { ponoChartNormalize: normalize, ponoChartWindow: windowReader })
    render(<PriceChart />)
    selectVendor('tradingview')
    expect((screen.getByLabelText('Original timestamp convention') as HTMLSelectElement).value).toBe('')
    expect((screen.getByLabelText('Final bar treatment') as HTMLSelectElement).value).toBe('')
    fireEvent.submit(screen.getByRole('form', { name: 'Vendor history mapping' }))
    expect(normalize).not.toHaveBeenCalled()
    fillTv()
    convert()
    await screen.findByRole('region', { name: 'Vendor normalization preview' })
    expect(normalize).toHaveBeenCalledWith({ vendor: 'tradingview', symbol: 'MNQH27', seconds: 60,
      timeLabel: 'end', timezone: 'America/New_York', closePolicy: 'drop-last', volumeColumn: 'Volume' })
    expect(screen.getByRole('region', { name: 'Vendor normalization preview' }).textContent).toContain('history.csv')
    expect(screen.getByRole('region', { name: 'Vendor normalization preview' }).textContent).toContain('2 normalized bars')
    expect(screen.getByRole('region', { name: 'Vendor normalization preview' }).textContent).toContain(first)
    expect(screen.getByRole('region', { name: 'Vendor normalization preview' }).textContent).toContain(last)
    expect(windowReader).not.toHaveBeenCalled()
    expect((screen.getByLabelText('Chart symbol') as HTMLInputElement).value).toBe('MNQH27')
    expect((screen.getByLabelText(/File bar interval/) as HTMLInputElement).value).toBe('60')
    expect((screen.getByLabelText(/File bar interval/) as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText('Chart symbol') as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText('Source label (optional)') as HTMLInputElement).value).toBe('TradingView chart CSV')
    expect((screen.getByLabelText('Start (inclusive, with offset)') as HTMLInputElement).value).toBe('2026-12-21T14:30:00.000Z')
    expect((screen.getByLabelText('End (exclusive, with offset)') as HTMLInputElement).value).toBe('2026-12-21T14:32:00.000Z')
    fireEvent.click(screen.getByRole('button', { name: 'Load chart window' }))
    await screen.findByRole('img', { name: /MNQH27 candlestick chart/ })
    expect(windowReader).toHaveBeenCalledWith(expect.objectContaining({ token: selection.token, symbol: 'MNQH27', source: 'TradingView chart CSV', seconds: 60,
      start: '2026-12-21T14:30:00.000Z', end: '2026-12-21T14:32:00.000Z' }))
  })
  it('maps only the selected NinjaTrader minute price type with explicit native end timestamps and supports discard', async () => {
    const normalize = vi.fn().mockResolvedValue({ ...tv,
      selection: { ...selection, name: 'history.txt (normalized)' },
      normalization: { originalName: 'history.txt', vendor: 'ninjatrader-minute', count: 2, first, last, seconds: 60,
        inputTimeLabel: 'end', outputTimeLabel: 'start', outputTimezone: 'UTC', priceType: 'bid' } })
    const release = vi.fn().mockResolvedValue(true), windowReader = vi.fn()
    vi.stubGlobal('hermesDesktop', { ponoChartNormalize: normalize, ponoChartWindow: windowReader, ponoChartRelease: release })
    render(<PriceChart />)
    selectVendor('ninjatrader-minute')
    expect(screen.queryByLabelText('Original bar interval (seconds)')).toBeNull()
    expect((screen.getByLabelText('Export price type') as HTMLSelectElement).value).toBe('')
    fireEvent.change(screen.getByLabelText('Export price type'), { target: { value: 'bid' } })
    convert()
    await screen.findByRole('region', { name: 'Vendor normalization preview' })
    expect(normalize).toHaveBeenCalledWith({ vendor: 'ninjatrader-minute', symbol: 'MNQH27', priceType: 'bid' })
    expect(windowReader).not.toHaveBeenCalled()
    expect(screen.getByRole('region', { name: 'Vendor normalization preview' }).textContent).toContain('Price type: bid')
    fireEvent.click(screen.getByRole('button', { name: 'Discard converted history' }))
    expect(release).toHaveBeenCalledWith(selection.token)
    expect(screen.queryByRole('region', { name: 'Vendor normalization preview' })).toBeNull()
  })
  it('preserves the previous chart on cancelled or failed mapping', async () => {
    const normalize = vi.fn().mockResolvedValueOnce(cancel).mockResolvedValueOnce({ ok:false,error:{code:'invalid-vendor-data',message:'Export does not match.'} })
    const windowReader = vi.fn()
    vi.stubGlobal('hermesDesktop', { ponoChartNormalize: normalize, ponoChartWindow: windowReader })
    render(<PriceChart />)
    fireEvent.click(screen.getByRole('button', {name:'View synthetic chart'}))
    fillTv()
    convert()
    await waitFor(() => expect((screen.getByRole('button',{ name:'Choose vendor file and convert' }) as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByRole('img', {name:/DEMO candlestick chart/})).toBeTruthy()
    convert()
    await screen.findByText('Export does not match.')
    expect(screen.getByRole('img', {name:/DEMO candlestick chart/})).toBeTruthy()
    expect(windowReader).not.toHaveBeenCalled()
  })
  it('retains a converted grant on cancelled re-selection, then releases it after successful normalized file choice', async () => {
    const release = vi.fn().mockResolvedValue(true)
    const picker = vi.fn().mockResolvedValueOnce(cancel).mockResolvedValueOnce({
      ok:true,selection:{token:'ordinary-new',name:'normalized.parquet',format:'parquet'}
    })
    vi.stubGlobal('hermesDesktop',{ ponoChartNormalize:vi.fn().mockResolvedValue(tv), ponoChartWindow:vi.fn(), ponoChartPick:picker, ponoChartRelease:release })
    render(<PriceChart />)
    fillTv()
    convert()
    await screen.findByRole('region',{name:'Vendor normalization preview'})
    fireEvent.click(screen.getByRole('button',{name:'Choose chart file'}))
    await waitFor(()=>expect((screen.getByRole('button',{name:'Choose chart file'}) as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByRole('region',{name:'Vendor normalization preview'})).toBeTruthy()
    expect(release).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button',{name:'Choose chart file'}))
    await screen.findByText('normalized.parquet')
    expect(release).toHaveBeenCalledWith(selection.token)
    expect(screen.queryByRole('region',{name:'Vendor normalization preview'})).toBeNull()
  })
  it('releases a late successful conversion and ignores its preview after scope invalidation', async () => {
    let invalidate: () => void = () => {}
    let resolve: (result: typeof tv) => void = () => {}
    const normalize = vi.fn(() => new Promise<typeof tv>(done => { resolve = done }))
    const release = vi.fn().mockResolvedValue(true), windowReader = vi.fn()
    vi.stubGlobal('hermesDesktop',{ ponoChartNormalize:normalize, ponoChartWindow:windowReader, ponoChartRelease:release,
      onPonoChartInvalidated:(fn:()=>void)=>{ invalidate=fn; return ()=>{} } })
    render(<PriceChart />)
    fillTv()
    convert()
    expect(normalize).toHaveBeenCalledTimes(1)
    act(() => invalidate())
    await act(async () => resolve(tv))
    expect(release).toHaveBeenCalledWith(selection.token)
    expect(screen.queryByRole('region',{name:'Vendor normalization preview'})).toBeNull()
    expect(windowReader).not.toHaveBeenCalled()
  })
})

it('keeps the loaded file, page and range on preview discard and first load failure, then swaps on success', async () => {
  const a = { token: 'a', name: 'File A.csv', format: 'csv' }
  const second = '2026-12-21T14:31:00Z'
  const aFirst = { ...page, result: { ...page.result, symbol: 'ES', source: 'File A', next_start: second } }
  const aLater = { ...aFirst, result: { ...aFirst.result, start: second, next_start: null } }
  const read = vi.fn().mockResolvedValueOnce(aFirst).mockResolvedValueOnce(aLater)
    .mockResolvedValueOnce(aFirst).mockResolvedValueOnce({ ok:false, error:{code:'file-changed', message:'Converted file changed.'} })
    .mockResolvedValueOnce(aLater).mockResolvedValueOnce(page)
  const release = vi.fn().mockResolvedValue(true)
  const normalize = vi.fn().mockResolvedValueOnce(tv).mockResolvedValueOnce({ ...tv, selection: { ...selection, token: 'b2' } })
  vi.stubGlobal('hermesDesktop', { ponoChartPick:vi.fn().mockResolvedValue({ok:true,selection:a}),
    ponoChartNormalize:normalize, ponoChartWindow:read, ponoChartRelease:release })
  render(<PriceChart />)
  fireEvent.click(screen.getByRole('button',{name:'Choose chart file'}))
  await screen.findByText('File A.csv')
  fireEvent.change(screen.getByLabelText('Chart symbol'), { target: { value:'ES' } })
  fireEvent.change(screen.getByLabelText('Source label (optional)'), { target: { value:'File A' } })
  fireEvent.change(screen.getByLabelText(/File bar interval/), { target: { value:'60' } })
  fireEvent.change(screen.getByLabelText('Start (inclusive, with offset)'), { target: { value:first } })
  fireEvent.change(screen.getByLabelText('End (exclusive, with offset)'), { target: { value:page.result.end_exclusive } })
  const load = () => fireEvent.click(screen.getByRole('button',{name:'Load chart window'}))
  load()
  await screen.findByRole('img',{name:/ES candlestick chart/})
  fireEvent.click(screen.getByRole('button',{name:'Later page'}))
  await waitFor(()=>expect((screen.getByRole('button',{name:'Earlier page'}) as HTMLButtonElement).disabled).toBe(false))
  fillTv()
  convert()
  await screen.findByRole('region',{name:'Vendor normalization preview'})
  expect(read).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('img',{name:/ES candlestick chart/})).toBeTruthy()
  expect(screen.getByText(/File A\.csv/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'Discard converted history'}))
  expect(release).toHaveBeenCalledWith(selection.token)
  expect((screen.getByLabelText('Start (inclusive, with offset)') as HTMLInputElement).value).toBe(second)
  expect((screen.getByLabelText('End (exclusive, with offset)') as HTMLInputElement).value).toBe(page.result.end_exclusive)
  fireEvent.click(screen.getByRole('button',{name:'Earlier page'}))
  await waitFor(()=>expect((screen.getByRole('button',{name:'Later page'}) as HTMLButtonElement).disabled).toBe(false))
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({token:a.token,start:first}))
  convert()
  await screen.findByRole('region',{name:'Vendor normalization preview'})
  load()
  await screen.findByText('Converted file changed.')
  expect(screen.getByRole('img',{name:/ES candlestick chart/})).toBeTruthy()
  expect(screen.getByRole('region',{name:'Vendor normalization preview'})).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'Later page'}))
  await waitFor(()=>expect((screen.getByRole('button',{name:'Earlier page'}) as HTMLButtonElement).disabled).toBe(false))
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({token:a.token,start:second}))
  load()
  await screen.findByRole('img',{name:/MNQH27 candlestick chart/})
  expect(screen.queryByRole('region',{name:'Vendor normalization preview'})).toBeNull()
  expect(screen.queryByRole('img',{name:/ES candlestick chart/})).toBeNull()
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({token:'b2'}))
})

it('selects workbook natively before explicit mapping, reviews UTC receipt, discards and retries without replacing A', async () => {
  const workbook = { token: 'opaque-workbook', name: 'prices.xlsx' }
  const pickWorkbook = vi.fn().mockResolvedValue({ ok: true, selection: workbook })
  const previous = { ...page, result: { ...page.result, symbol: 'ES' } }
  const choose = vi.fn().mockResolvedValue({ ok: true, selection: { token: 'old-a', name: 'a.csv', format: 'csv' } })
  const normalize = vi.fn().mockResolvedValue({ ...tv,
    normalization: { originalName: workbook.name, vendor: 'xlsx', count: 2, first, last, seconds: 60,
      inputTimeLabel: 'end', outputTimeLabel: 'start', outputTimezone: 'UTC', closePolicy: 'closed',
      timezone: 'America/New_York', sheet: 'History', headerRow: 1, dateSystem: '1904', timestampFormat: 'excel-serial' } })
  const read = vi.fn().mockResolvedValueOnce(previous)
    .mockResolvedValueOnce({ ok: false, error: { code: 'invalid-bars', message: 'Workbook window failed.' } })
    .mockResolvedValueOnce(page)
  const release = vi.fn().mockResolvedValue(true)
  vi.stubGlobal('hermesDesktop', { ponoChartPickWorkbook: pickWorkbook, ponoChartNormalize: normalize,
    ponoChartWindow: read, ponoChartPick: choose, ponoChartRelease: release })
  render(<PriceChart />)
  fireEvent.click(screen.getByRole('button', { name: 'Choose chart file' }))
  await screen.findByText('a.csv')
  for (const [label, value] of [
    ['Chart symbol','ES'], ['File bar interval (seconds)','60'],
    ['Start (inclusive, with offset)', first], ['End (exclusive, with offset)','2026-12-21T14:32:00Z']
  ]) fireEvent.change(screen.getByLabelText(label), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'Load chart window' }))
  await screen.findByRole('img', { name: /ES candlestick chart/ })
  fireEvent.click(screen.getByText('Import TradingView, NinjaTrader or Excel history'))
  fireEvent.change(screen.getByLabelText('Vendor export'), { target: { value: 'xlsx' } })
  expect(screen.queryByLabelText('Exact worksheet name')).toBeNull()
  expect((screen.getByRole('button', { name: 'Convert selected workbook' }) as HTMLButtonElement).disabled).toBe(true)
  const configure = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Choose workbook' }))
    await screen.findByText('prices.xlsx')
    for (const [label,value] of [
      ['Export symbol','MNQH27'], ['Exact worksheet name','History'],['Header row number','1'],
      ['Exact timestamp header','When'],['Exact open header','O'],['Exact high header','H'],
      ['Exact low header','L'],['Exact close header','C'],['Timestamp format','excel-serial'],
      ['Workbook date system','1904'],['Original bar interval (seconds)','60'],
      ['Original timestamp convention','end'],['Timezone for naive times (optional)','America/New_York'],
      ['Final bar treatment','closed']
    ]) fireEvent.change(screen.getByLabelText(label), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Convert selected workbook' }))
    await screen.findByRole('region', { name: 'Vendor normalization preview' })
  }
  await configure()
  expect(normalize).toHaveBeenCalledWith({ vendor: 'xlsx', workbookToken: workbook.token, symbol: 'MNQH27',
    sheet: 'History', headerRow: 1, timestampFormat: 'excel-serial', dateSystem: '1904',
    timestampColumn: 'When', openColumn: 'O', highColumn: 'H', lowColumn: 'L', closeColumn: 'C',
    seconds: 60, timeLabel: 'end', timezone: 'America/New_York', closePolicy: 'closed' })
  expect(screen.getByRole('region', { name: 'Vendor normalization preview' }).textContent).toContain('Excel date system 1904')
  expect(screen.getByRole('img', { name: /ES candlestick chart/ })).toBeTruthy()
  expect(read).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Discard converted history' }))
  expect(release).toHaveBeenCalledWith(selection.token)
  expect(screen.getByRole('img', { name: /ES candlestick chart/ })).toBeTruthy()
  await configure()
  fireEvent.click(screen.getByRole('button', { name: 'Load chart window' }))
  await screen.findByText('Workbook window failed.')
  expect(screen.getByRole('img', { name: /ES candlestick chart/ })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Load chart window' }))
  await screen.findByRole('img', { name: /MNQH27 candlestick chart/ })
  expect(screen.queryByRole('region', { name: 'Vendor normalization preview' })).toBeNull()
})

it('reads bounded workbook sheet and text-header choices, never assumes mappings or date system, and supports manual fallback', async () => {
  const picked = { token: 'opaque-workbook-meta', name: 'mapped.xlsx' }
  const pickWorkbook = vi.fn().mockResolvedValue({ ok: true, selection: picked })
  const meta = { sheets: ['History', 'Other'], dateSystem: '1904' }
  const lookup = vi.fn().mockResolvedValueOnce({ ok: true, metadata: meta })
    .mockResolvedValueOnce({ ok: true, metadata: { ...meta, sheet: 'History', headerRow: 2, headers: ['Date', 'O', 'H', 'L', 'C', 'Volume'] } })
    .mockResolvedValueOnce({ ok: false, error: { code: 'metadata-unavailable', message: 'Manual fallback' } })
  const normalize = vi.fn().mockResolvedValue({ ...tv,
    normalization: { originalName: 'mapped.xlsx', vendor: 'xlsx', count: 2, first, last, seconds: 60,
      inputTimeLabel: 'end', outputTimeLabel: 'start', outputTimezone: 'UTC', closePolicy: 'closed',
      timezone: 'America/New_York', sheet: 'History', headerRow: 3, dateSystem: '1904', timestampFormat: 'excel-serial' } })
  const read = vi.fn()
  vi.stubGlobal('hermesDesktop', { ponoChartPickWorkbook: pickWorkbook, ponoChartWorkbookMetadata: lookup,
    ponoChartNormalize: normalize, ponoChartWindow: read, ponoChartRelease: vi.fn().mockResolvedValue(true) })
  render(<PriceChart />)
  fireEvent.click(screen.getByText('Import TradingView, NinjaTrader or Excel history'))
  fireEvent.change(screen.getByLabelText('Vendor export'), { target: { value: 'xlsx' } })
  fireEvent.click(screen.getByRole('button', { name: 'Choose workbook' }))
  await screen.findByText(/Observed workbook date system/)
  expect(lookup).toHaveBeenCalledWith({ workbookToken: picked.token })
  expect((screen.getByLabelText('Exact worksheet name') as HTMLSelectElement).value).toBe('')
  expect((screen.getByLabelText('Workbook date system') as HTMLSelectElement).value).toBe('')
  fireEvent.change(screen.getByLabelText('Exact worksheet name'), { target: { value: 'History' } })
  fireEvent.change(screen.getByLabelText('Header row number'), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Read header choices' }))
  await screen.findByLabelText('Enter exact headers manually')
  expect(lookup).toHaveBeenLastCalledWith({ workbookToken: picked.token, sheet: 'History', headerRow: 2 })
  expect((screen.getByLabelText('Exact timestamp header') as HTMLSelectElement).value).toBe('')
  expect((screen.getByLabelText('Exact open header') as HTMLSelectElement).value).toBe('')
  expect(normalize).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Exact timestamp header'), { target: { value: 'Date' } })
  fireEvent.change(screen.getByLabelText('Header row number'), { target: { value: '3' } })
  fireEvent.click(screen.getByRole('button', { name: 'Read header choices' }))
  await screen.findByText('Header lookup unavailable. Enter exact headers manually.')
  expect(screen.getByLabelText('Exact timestamp header').tagName).toBe('INPUT')
  for (const [label,value] of [
      ['Export symbol','MNQH27'], ['Exact timestamp header','Date'],['Exact open header','O'],['Exact high header','H'],
      ['Exact low header','L'],['Exact close header','C'],['Timestamp format','excel-serial'],
      ['Workbook date system','1904'],['Original bar interval (seconds)','60'],
      ['Original timestamp convention','end'],['Timezone for naive times (optional)','America/New_York'],
      ['Final bar treatment','closed']
  ]) fireEvent.change(screen.getByLabelText(label), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'Convert selected workbook' }))
  await screen.findByRole('region', { name: 'Vendor normalization preview' })
  expect(normalize).toHaveBeenCalledWith(expect.objectContaining({ vendor: 'xlsx', workbookToken: picked.token, sheet: 'History', headerRow: 3,
    timestampColumn: 'Date', dateSystem: '1904' }))
  expect(read).not.toHaveBeenCalled()
})

it('offers explicit native Save As only after conversion is loaded, validates receipt and retains chart after cancellation',async()=>{
  const save=vi.fn().mockResolvedValueOnce({ok:false,error:{code:'cancelled',message:'No save'}})
    .mockResolvedValueOnce({ok:true,result:{name:'new-normalized.csv',bytes:123,count:2,first,last,seconds:60,
      vendor:'tradingview',rangeStart:null,rangeEnd:null,outputTimezone:'UTC',outputTimeLabel:'start'}})
  vi.stubGlobal('hermesDesktop',{ponoChartNormalize:vi.fn().mockResolvedValue(tv),ponoChartWindow:vi.fn().mockResolvedValue(page),ponoChartSaveCopy:save})
  render(<PriceChart/>)
  fillTv();convert()
  await screen.findByRole('region',{name:'Vendor normalization preview'})
  expect(screen.queryByRole('button',{name:'Save normalized copy…'})).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'Load chart window'}))
  const button=await screen.findByRole('button',{name:'Save normalized copy…'})
  expect(save).not.toHaveBeenCalled()
  expect(screen.getByText(/All bars admitted by the original conversion/)).toBeTruthy()
  fireEvent.click(button)
  await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false))
  expect(save).toHaveBeenCalledWith({token:selection.token})
  expect(screen.getByRole('img',{name:/MNQH27 candlestick chart/})).toBeTruthy()
  fireEvent.click(button)
  expect(await screen.findByText('Saved new-normalized.csv · 2 normalized bars.')).toBeTruthy()
  expect(save).toHaveBeenCalledTimes(2)
})

it('warns if workspace invalidates during an in-flight Save As without exposing prior copy receipt',async()=>{
  let invalidate=()=>{}
  let resolve:(r:unknown)=>void=()=>{}
  const save=vi.fn(()=>new Promise(done=>{resolve=done}))
  vi.stubGlobal('hermesDesktop',{ponoChartNormalize:vi.fn().mockResolvedValue(tv),ponoChartWindow:vi.fn().mockResolvedValue(page),
    ponoChartSaveCopy:save,onPonoChartInvalidated:(fn:()=>void)=>{invalidate=fn;return ()=>{}}})
  render(<PriceChart/>)
  fillTv();convert()
  await screen.findByRole('region',{name:'Vendor normalization preview'})
  fireEvent.click(screen.getByRole('button',{name:'Load chart window'}))
  fireEvent.click(await screen.findByRole('button',{name:'Save normalized copy…'}))
  act(()=>invalidate())
  expect(screen.getByRole('alert').textContent).toContain('a completed copy remains there')
  await act(async()=>resolve({ok:true,result:{name:'prior-private-name.csv',bytes:123,count:2,first,last,seconds:60,
    vendor:'tradingview',rangeStart:null,rangeEnd:null,outputTimezone:'UTC',outputTimeLabel:'start'}}))
  expect(screen.queryByText(/prior-private-name/)).toBeNull()
  expect(screen.queryByRole('button',{name:'Save normalized copy…'})).toBeNull()
})
