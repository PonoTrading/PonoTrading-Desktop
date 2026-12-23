import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { contributedRoutes, SIDEBAR_NAV_AREA } from '@/app/routes'
import { registry } from '@/contrib/registry'

import { registerTradingWorkspace } from './register'
import TradingWorkspace from './workspace'

const show = (tab = '') =>
  render(
    <MemoryRouter initialEntries={[`/pono-trading${tab}`]}>
      <TradingWorkspace />
    </MemoryRouter>
  )
function openLegacyFundedFlow() {
  const summary = screen.getByText('Optional: online FundedFlow and legacy read-only snapshots')
  const details = summary.closest('details')
  if (!details) throw new Error('Missing collapsed legacy FundedFlow panel.')
  details.open = true
}

const picked = {
  ok: true,
  selection: { token: 'opaque-token', name: 'example.csv', format: 'csv' }
}
const computed = {
  ok: true,
  result: {
    symbol: 'DEMO',
    source: 'synthetic',
    count: 2,
    high: 102,
    low: 99,
    range_points: 3,
    level: 101,
    first_bar_spanning_level: '2025-06-03T13:30:00+00:00',
    irregular_steps: 0,
    duplicates: 0
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('PonoTrading workspace', () => {
  it('registers its page and sidebar link using additive shell contributions', () => {
    registerTradingWorkspace()
    const route = contributedRoutes().find(route => route.path === '/pono-trading')
    expect(route?.title).toBe('Trading')
    expect(registry.getArea(SIDEBAR_NAV_AREA).find(c => c.id === 'pono-trading-workspace')?.data).toMatchObject({
      label: 'Trading',
      path: '/pono-trading'
    })
  })

  it.each([
    '', '?tab=markets', '?tab=price-history&view=chart', '?tab=research',
    '?tab=journal', '?tab=journal&view=prop-accounts', '?tab=journal&view=analytics'
  ])('keeps the shared workspace footer focused on documentation (%s)', (tab) => {
    vi.stubGlobal('hermesDesktop', undefined)
    const { container } = show(tab)
    const footer = container.querySelector('.pono-workbench-footer')
    expect(footer?.textContent).toContain('Desktop docs')
    expect(footer?.textContent).not.toMatch(/research and review only|does not route orders/i)
    expect(container.textContent).not.toContain('Manage your own read-only data connections.')
  })

  it('puts the chart and journal within one click, without promising model or provider access', async () => {
    vi.stubGlobal('hermesDesktop', undefined)
    show()
    const shortcuts = within(screen.getByRole('navigation', { name: 'Trading shortcuts' }))
    expect(screen.getByRole('link', { name: 'Manage connections' }).getAttribute('href')).toMatch(/tab=connectors$/)
    expect(screen.getByRole('link', { name: 'Browse agents' }).getAttribute('href')).toMatch(/^\/(profiles|agents)$/)
    fireEvent.click(shortcuts.getByRole('link', { name: 'Open chart' }))
    expect(await screen.findByRole('region', { name: 'Chart your own data' })).toBeTruthy()
    expect(within(screen.getByRole('navigation', { name: 'Price history tools' }))
      .getByRole('link', { name: 'Chart' }).getAttribute('aria-current')).toBe('page')

    fireEvent.click(within(screen.getByRole('navigation', { name: 'Trading sections' }))
      .getByRole('link', { name: 'Overview' }))
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Trading shortcuts' }))
      .getByRole('link', { name: 'Open trade journal' }))
    expect(await screen.findByText('Optional: online FundedFlow and legacy read-only snapshots')).toBeTruthy()
    expect(within(screen.getByRole('navigation', { name: 'Journal tools' }))
      .getByRole('link', { name: 'Journal & ledger' }).getAttribute('aria-current')).toBe('page')
  })

  it('finds setup in Markets without connecting, and uses the native MCP settings link', async () => {
    vi.stubGlobal('hermesDesktop', undefined)
    show('?tab=markets')
    expect(screen.getByRole('heading', { name: 'Broker and market connections' })).toBeTruthy()
    expect(screen.getByText('Discover broker and market data integrations. Choose your services and approve their permissions.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open Hermes MCP settings' }).getAttribute('href')).toBe('/settings?tab=mcp')
    expect(screen.queryByRole('region', { name: 'Trading specialists' })).toBeNull()
  })

  it('offers five specialist choices in Research and sets up only the selected one', async () => {
    const install = vi.fn().mockResolvedValue({ ok: true, state: 'created' })
    vi.stubGlobal('hermesDesktop', { ponoInstallSpecialist: install })
    show()
    expect(install).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('link', { name: 'Trading specialist setup' }))
    expect(screen.getAllByRole('button', { name: /^Set up / })).toHaveLength(5)
    expect(install).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Set up Quant & Data Analytics' }))
    expect(await screen.findByText('Created. Find it in Agents.')).toBeTruthy()
    expect(install.mock.calls).toEqual([['pono-quant']])
  })

  it('opens the model-free Session Study in Research without reading a file until clicked', async () => {
    const pick = vi.fn().mockResolvedValue({
      ok: true, selection: { token: 'price-token', name: 'bars.csv', format: 'csv' }
    })
    const run = vi.fn()
    vi.stubGlobal('hermesDesktop', { ponoSessionStudyPick: pick, ponoSessionStudyRun: run })
    show()
    expect(screen.queryByRole('region', { name: 'Historical session study' })).toBeNull()
    const sections = screen.getByRole('navigation', { name: 'Trading sections' })
    const research = sections.querySelector('a[href$="tab=research"]')
    if (!research) throw new Error('Research link missing.')
    fireEvent.click(research)
    expect(screen.getByRole('region', { name: 'Historical session study' })).toBeTruthy()
    expect(pick).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Choose price data' }))
    expect(await screen.findByText('bars.csv')).toBeTruthy()
    expect(pick.mock.calls).toEqual([['bars']])
    expect(run).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps prop accounts in the dedicated local subview and preserves the journal route', async () => {
    vi.stubGlobal('hermesDesktop', {})
    show('?tab=journal&view=prop-accounts')
    expect(screen.getByRole('link', { name: 'Prop accounts' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('heading', { name: 'Prop accounts' })).toBeTruthy()
    expect(screen.queryByText(/online FundedFlow and legacy/)).toBeNull()
    const views = screen.getByRole('navigation', { name: 'Journal tools' })
    const journal = views.querySelector('a[href$="tab=journal"]')
    if (!journal) throw new Error('Journal subview link missing.')
    fireEvent.click(journal)
    expect(await screen.findByText(/online FundedFlow and legacy/)).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Prop accounts' })).toBeNull()
  })

  it('gets to a clear terminal fallback from the overview without native capabilities', async () => {
    vi.stubGlobal('hermesDesktop', undefined)
    show()
    fireEvent.click(screen.getByRole('link', { name: 'Open price history' }))
    expect(await screen.findByRole('region', { name: 'Local price tool availability' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Choose price file' })).toBeNull()
  })

  it('runs the bundled sample through the native bridge and displays real result fields', async () => {
    const analyze = vi.fn().mockResolvedValue(computed)
    vi.stubGlobal('hermesDesktop', {
      ponoBarsPick: vi.fn(),
      ponoBarsExample: vi.fn().mockResolvedValue(picked),
      ponoBarsAnalyze: analyze
    })
    show('?tab=price-history')
    fireEvent.click(screen.getByRole('button', { name: 'Run sample' }))
    expect(await screen.findByTestId('pono-price-results')).toBeTruthy()
    expect(screen.getByText('102')).toBeTruthy()
    expect(screen.getByText('99')).toBeTruthy()
    expect(screen.getByText('3', { exact: true })).toBeTruthy()
    expect(analyze).toHaveBeenCalledWith({
      token: 'opaque-token',
      symbol: 'DEMO',
      source: 'synthetic',
      seconds: 60,
      level: 101
    })
  })

  it('accepts a user-selected file and surfaces a local failure without false results', async () => {
    const analyze = vi.fn().mockResolvedValue({ ok: false, error: { code: 'invalid', message: 'Duplicate headers' } })
    vi.stubGlobal('hermesDesktop', {
      ponoBarsPick: vi.fn().mockResolvedValue(picked),
      ponoBarsAnalyze: analyze
    })
    show('?tab=price-history')
    fireEvent.click(screen.getByRole('button', { name: 'Choose price file' }))
    fireEvent.change(await screen.findByLabelText('Symbol'), { target: { value: 'NQH27' } })
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'My export' } })
    fireEvent.click(screen.getByRole('button', { name: 'Analyze file' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Duplicate headers')
    expect(screen.queryByTestId('pono-price-results')).toBeNull()
    expect(analyze).toHaveBeenCalledWith({
      token: 'opaque-token',
      symbol: 'NQH27',
      source: 'My export'
    })
  })

  it('runs both ledger samples with the correct mode and preserves the returned exact totals', async () => {
    const mockSelect = { ok: true, selection: { token: 'ledger-token', name: 'sample.csv', format: 'csv' } }
    const select = vi.fn().mockResolvedValue(mockSelect)
    const summarize = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        result: { currency: 'USD', totals: { records: 2, gross_pnl: '62.25', fees: '9.40', net_pnl: '52.85' } }
      })
      .mockResolvedValueOnce({
        ok: true,
        result: { currency: 'USD', totals: { records: 3, expenses: '39.89' } }
      })
    vi.stubGlobal('hermesDesktop', { ponoLedgerPick: vi.fn(), ponoLedgerExample: select, ponoLedgerAnalyze: summarize })
    show('?tab=journal')

    fireEvent.click(screen.getByRole('button', { name: 'Run journal sample' }))
    expect(await screen.findByText('USD 52.85', { exact: true })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Record type'), { target: { value: 'expenses' } })
    expect(screen.queryByTestId('pono-ledger-results')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Run expenses sample' }))
    expect(await screen.findByText('USD 39.89', { exact: true })).toBeTruthy()
    expect(select.mock.calls).toEqual([['journal'], ['expenses']])
    expect(summarize.mock.calls).toEqual([
      [{ token: 'ledger-token', kind: 'journal', currency: 'USD' }],
      [{ token: 'ledger-token', kind: 'expenses', currency: 'USD' }]
    ])
  })

  it('routes a selected ledger CSV through the chosen currency and shows validation errors', async () => {
    const choose = vi
      .fn()
      .mockResolvedValue({ ok: true, selection: { token: 'ledger-token', name: 'expenses.csv', format: 'csv' } })
    const summarize = vi
      .fn()
      .mockResolvedValue({ ok: false, error: { code: 'invalid', message: 'Currency does not match.' } })
    vi.stubGlobal('hermesDesktop', { ponoLedgerPick: choose, ponoLedgerAnalyze: summarize })
    show('?tab=journal')
    fireEvent.change(screen.getByLabelText('Record type'), { target: { value: 'expenses' } })
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'CAD' } })
    fireEvent.click(screen.getByRole('button', { name: 'Choose ledger CSV' }))
    expect(await screen.findByText('expenses.csv', { exact: true })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Summarize CSV' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Currency does not match.')
    expect(summarize).toHaveBeenCalledWith({ token: 'ledger-token', kind: 'expenses', currency: 'CAD' })
    expect(screen.queryByTestId('pono-ledger-results')).toBeNull()
  })

  it('creates a native notebook starter and opens its folder only on an explicit click', async () => {
    const create = vi
      .fn()
      .mockResolvedValue({ ok: true, project: { name: 'Pono Market Research', notebook: 'market-research.ipynb' } })
    const open = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('hermesDesktop', { ponoNotebookCreate: create, ponoNotebookOpen: open })
    show('?tab=research')
    fireEvent.click(screen.getByRole('button', { name: 'Create starter notebook' }))
    expect((await screen.findByTestId('pono-notebook-result')).textContent).toContain(
      'Pono Market Research/market-research.ipynb'
    )
    expect(create).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Show notebook folder' }))
    expect(open).toHaveBeenCalledOnce()
  })

  it('does not claim successful notebook creation when the destination already exists', async () => {
    const create = vi
      .fn()
      .mockResolvedValue({ ok: false, error: { code: 'folder-exists', message: 'Choose another parent folder.' } })
    vi.stubGlobal('hermesDesktop', { ponoNotebookCreate: create })
    show('?tab=research')
    fireEvent.click(screen.getByRole('button', { name: 'Create starter notebook' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Choose another parent folder.')
    expect(screen.queryByTestId('pono-notebook-result')).toBeNull()
  })

  it('hands the masked key to connect once, clears it immediately, and never auto-reads records', async () => {
    const status = vi
      .fn()
      .mockResolvedValue({ ok: true, result: { connected: false, expiresAt: null, storage: 'memory' } })
    const connect = vi.fn().mockResolvedValue({
      ok: true,
      result: { connected: true, expiresAt: '2027-01-01T00:00:00Z', storage: 'memory' }
    })
    const read = vi.fn().mockResolvedValue({
      ok: true,
      result: {
        source: 'FundedFlow',
        view: 'journal',
        mode: 'owner_read_only',
        from: '2026-12-01',
        to: '2026-12-05',
        fetchedAt: '2026-12-06T00:00:00Z',
        pagesRead: 1,
        currency: null,
        currencyNote: 'Currency not supplied.',
        rows: [{ date: '2026-12-02', dayCount: 3, realizedPnl: '-3.25' }]
      }
    })
    const disconnect = vi
      .fn()
      .mockResolvedValue({ ok: true, result: { connected: false, expiresAt: null, storage: 'memory' } })
    vi.stubGlobal('hermesDesktop', {
      ponoFundedFlowStatus: status,
      ponoFundedFlowConnect: connect,
      ponoFundedFlowRead: read,
      ponoFundedFlowDisconnect: disconnect
    })
    show('?tab=journal')
    openLegacyFundedFlow()
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Connect FundedFlow' }) as HTMLButtonElement).disabled).toBe(false)
    )
    const key = screen.getByLabelText('FundedFlow read-only key') as HTMLInputElement
    expect(key.type).toBe('password')
    fireEvent.change(key, { target: { value: 'synthetic-secret-never-used-by-a-service' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect FundedFlow' }))
    expect(key.value).toBe('')
    expect(connect).toHaveBeenCalledExactlyOnceWith('synthetic-secret-never-used-by-a-service')
    const from = await screen.findByLabelText('From')
    fireEvent.change(from, { target: { value: '2026-12-01' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-05' } })
    expect(read).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Read records' }))
    expect((await screen.findByTestId('pono-fundedflow-results')).textContent).toContain('-3.25')
    expect(screen.queryByText('USD -3.25')).toBeNull()
    expect(read).toHaveBeenCalledExactlyOnceWith('journal', { from: '2026-12-01', to: '2026-12-05' })
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect FundedFlow' }))
    expect(screen.queryByTestId('pono-fundedflow-results')).toBeNull()
    expect(await screen.findByText(/Disconnected. To revoke/)).toBeTruthy()
  })

  it('refuses oversized ranges and ignores a stale read after disconnect', async () => {
    const { resolve, promise } = Promise.withResolvers<unknown>()
    const read = vi.fn().mockReturnValue(promise)
    const disconnect = vi
      .fn()
      .mockResolvedValue({ ok: true, result: { connected: false, expiresAt: null, storage: 'memory' } })
    vi.stubGlobal('hermesDesktop', {
      ponoFundedFlowStatus: vi
        .fn()
        .mockResolvedValue({ ok: true, result: { connected: true, expiresAt: null, storage: 'memory' } }),
      ponoFundedFlowConnect: vi.fn(),
      ponoFundedFlowRead: read,
      ponoFundedFlowDisconnect: disconnect
    })
    show('?tab=journal')
    openLegacyFundedFlow()
    const from = await screen.findByLabelText('From')
    fireEvent.change(from, { target: { value: '2026-01-01' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-05-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read records' }))
    expect((await screen.findByRole('alert')).textContent).toContain('92 days')
    expect(read).not.toHaveBeenCalled()
    fireEvent.change(from, { target: { value: '2026-04-01' } })
    fireEvent.change(screen.getByLabelText('FundedFlow view'), { target: { value: 'expenses' } })
    fireEvent.click(screen.getByRole('button', { name: 'Read records' }))
    expect(read).toHaveBeenCalledExactlyOnceWith('expenses', { from: '2026-04-01', to: '2026-05-01' })
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect FundedFlow' }))
    await act(async () => {
      resolve({
        ok: true,
        result: {
          source: 'FundedFlow',
          view: 'expenses',
          mode: 'owner_read_only',
          from: '2026-04-01',
          to: '2026-05-01',
          fetchedAt: '2026-05-02T00:00:00Z',
          pagesRead: 1,
          currency: null,
          currencyNote: 'Currency not supplied.',
          rows: [{ date: '2026-04-12', category: 'Fees', businessKey: 'Test', amount: '12.50' }]
        }
      })
    })
    expect(screen.queryByTestId('pono-fundedflow-results')).toBeNull()
    expect(await screen.findByText('Not connected')).toBeTruthy()
  })

  it('keeps a rejected key out of state and prompts for Read-only permissions', async () => {
    const connect = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: 'read_only_key_required', message: 'Use a key with only Read enabled.' }
    })
    const read = vi.fn()
    vi.stubGlobal('hermesDesktop', {
      ponoFundedFlowStatus: vi
        .fn()
        .mockResolvedValue({ ok: true, result: { connected: false, expiresAt: null, storage: 'memory' } }),
      ponoFundedFlowConnect: connect,
      ponoFundedFlowRead: read,
      ponoFundedFlowDisconnect: vi.fn()
    })
    show('?tab=journal')
    openLegacyFundedFlow()
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Connect FundedFlow' }) as HTMLButtonElement).disabled).toBe(false)
    )
    const field = screen.getByLabelText('FundedFlow read-only key') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'synthetic-too-broad' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect FundedFlow' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Use a key with only Read enabled.')
    expect(field.value).toBe('')
    expect(screen.queryByRole('button', { name: 'Read records' })).toBeNull()
    expect(read).not.toHaveBeenCalled()
  })

  it('sends explicit TradingView timestamp and closed-bar choices, not a guessed normal source', async () => {
    const analyze = vi
      .fn()
      .mockResolvedValue({
        ...computed,
        result: {
          ...computed.result,
          import: {
            vendor: 'tradingview',
            input_time_label: 'end',
            output_time_label: 'start',
            output_timezone: 'UTC',
            drop_last: true
          }
        }
      })
    vi.stubGlobal('hermesDesktop', { ponoBarsPick: vi.fn().mockResolvedValue(picked), ponoBarsAnalyze: analyze })
    show('?tab=price-history')
    fireEvent.change(screen.getByLabelText('File format'), { target: { value: 'tradingview' } })
    fireEvent.click(screen.getByRole('button', { name: 'Choose price file' }))
    fireEvent.change(await screen.findByLabelText('Symbol'), { target: { value: 'NQH27' } })
    fireEvent.change(screen.getByLabelText('Timestamp marks'), { target: { value: 'end' } })
    fireEvent.change(screen.getByLabelText('Final exported row'), { target: { value: 'drop-last' } })
    fireEvent.change(screen.getByLabelText(/Bar size in seconds/), { target: { value: '300' } })
    fireEvent.change(screen.getByLabelText(/Timezone for timestamps/), { target: { value: 'America/New_York' } })
    fireEvent.click(screen.getByRole('button', { name: 'Analyze file' }))
    const result = await screen.findByTestId('pono-price-results')
    expect(result.textContent).toContain('TradingView')
    expect(result.textContent).toContain('Final exported row excluded')
    expect(analyze).toHaveBeenCalledExactlyOnceWith({
      token: 'opaque-token',
      symbol: 'NQH27',
      vendor: 'tradingview',
      seconds: 300,
      timeLabel: 'end',
      closedPolicy: 'drop-last',
      timezone: 'America/New_York'
    })
  })

  it('routes a NinjaTrader Minute TXT with explicit price type and fixed one-minute interval', async () => {
    const analyze = vi.fn().mockResolvedValue(computed)
    const txt = { ...picked, selection: { ...picked.selection, name: 'MNQ 09-26.Last.txt', format: 'txt' } }
    vi.stubGlobal('hermesDesktop', { ponoBarsPick: vi.fn().mockResolvedValue(txt), ponoBarsAnalyze: analyze })
    show('?tab=price-history')
    fireEvent.change(screen.getByLabelText('File format'), { target: { value: 'ninjatrader-minute' } })
    fireEvent.click(screen.getByRole('button', { name: 'Choose price file' }))
    fireEvent.change(await screen.findByLabelText('Symbol'), { target: { value: 'MNQ 09-26' } })
    fireEvent.change(screen.getByLabelText('NinjaTrader export price type'), { target: { value: 'last' } })
    fireEvent.click(screen.getByRole('button', { name: 'Analyze file' }))
    expect(await screen.findByTestId('pono-price-results')).toBeTruthy()
    expect(analyze).toHaveBeenCalledExactlyOnceWith({
      token: 'opaque-token',
      symbol: 'MNQ 09-26',
      vendor: 'ninjatrader-minute',
      seconds: 60,
      priceType: 'last'
    })
  })

  it('rejects a vendor and extension mismatch before any parser runs', async () => {
    const analyze = vi.fn()
    vi.stubGlobal('hermesDesktop', { ponoBarsPick: vi.fn().mockResolvedValue(picked), ponoBarsAnalyze: analyze })
    show('?tab=price-history')
    fireEvent.change(screen.getByLabelText('File format'), { target: { value: 'ninjatrader-minute' } })
    fireEvent.click(screen.getByRole('button', { name: 'Choose price file' }))
    fireEvent.change(await screen.findByLabelText('Symbol'), { target: { value: 'MNQ 09-26' } })
    fireEvent.change(screen.getByLabelText('NinjaTrader export price type'), { target: { value: 'last' } })
    fireEvent.click(screen.getByRole('button', { name: 'Analyze file' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Choose a NinjaTrader Minute TXT')
    expect(analyze).not.toHaveBeenCalled()
  })
})

it('keeps the date-only chart distinct from intraday and file-check navigation',async()=>{
 vi.stubGlobal('hermesDesktop',undefined)
 show('?tab=price-history&view=chart')
 const nav=screen.getByRole('navigation',{name:'Price history tools'})
 fireEvent.click(within(nav).getByRole('link',{name:'Daily / weekly / monthly'}))
 expect(await screen.findByText('The date-only viewer requires the desktop file tool.')).toBeTruthy()
 expect(within(nav).getByRole('link',{name:'Daily / weekly / monthly'}).getAttribute('aria-current')).toBe('page')
 fireEvent.click(within(nav).getByRole('link',{name:'Chart'}))
 expect(await screen.findByRole('region',{name:'Chart your own data'})).toBeTruthy()
 expect(within(nav).getByRole('link',{name:'Chart'}).getAttribute('aria-current')).toBe('page')
})
