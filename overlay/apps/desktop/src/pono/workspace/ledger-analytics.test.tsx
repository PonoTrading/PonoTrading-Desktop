import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { LedgerAnalytics } from './ledger-analytics'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('runs only on an explicit click and clears an in-flight result on scope change', async () => {
  let scope = { available: true, mode: 'local', generation: 1 }
  let change: undefined | (() => void)
  let finish: undefined | ((value: unknown) => void)
  const run = vi.fn(() => new Promise(resolve => { finish = resolve }))
  vi.stubGlobal('hermesDesktop', {
    ponoStoreScope: vi.fn(async () => scope),
    onPonoStoreScopeChanged: vi.fn((listener: () => void) => { change = listener; return () => {} }),
    ponoStoreAnalytics: run
  })
  render(<LedgerAnalytics />)
  await screen.findByText('Local profile workspace')
  expect(run).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Analyze closed trades' }))
  expect(run).toHaveBeenCalledWith({ kind: 'journal', scopeGeneration: 1 })
  scope = { available: false, mode: 'member', generation: 2 }
  await act(async () => {
    change?.()
    finish?.({ ok: true, result: { mode: 'trade', groups: [] } })
  })
  expect(screen.getByText(/Workspace locked/)).toBeTruthy()
  expect(screen.queryByText('No closed trades in this workspace.')).toBeNull()
  expect((screen.getByRole('button', { name: 'Analyze business ledger' }) as HTMLButtonElement).disabled).toBe(true)
})

it('applies inclusive business dates only to the ledger and labels exact coverage', async () => {
  const run = vi.fn(async () => ({
    ok: true, result: {
      mode: 'ledger', date_range: { start: '2026-01-01', end: '2026-01-31' },
      totals: [{ currency: 'USD', count: 1, income: '1.23', expenses: '0', net: '1.23' }],
      by_date: [], by_category: []
    }
  }))
  vi.stubGlobal('hermesDesktop', {
    ponoStoreScope: async () => ({ available: true, mode: 'local', generation: 2 }),
    onPonoStoreScopeChanged: () => () => {}, ponoStoreAnalytics: run
  })
  render(<LedgerAnalytics />)
  await screen.findByText('Local profile workspace')
  fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-01-01' } })
  fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-01-31' } })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze business ledger' }))
  expect(run).toHaveBeenCalledWith({ kind: 'expenses', scopeGeneration: 2, start: '2026-01-01', end: '2026-01-31' })
  await screen.findByText(/Report coverage: 2026-01-01 through 2026-01-31/)
  expect(screen.queryByText('All dates')).toBeNull()
})

it('keeps same-label NinjaTrader groups distinct and omits unknown-source drawdown', async () => {
  const base = { account: 'SIM', currency: 'USD', count: 1, wins: 0, losses: 1, breakeven: 0,
    win_rate: '0', gross_pnl: '-100', fees: '0', net_pnl: '-100', gross_expectancy: '-100',
    net_expectancy: '-100', profit_factor: '0', max_drawdown: '100', equity_point_count: 1,
    equity: [['2026-12-22T15:00:00.000000+00:00', '-100', '100']] }
  vi.stubGlobal('hermesDesktop', {
    ponoStoreScope: async () => ({ available: true, mode: 'local', generation: 4 }),
    onPonoStoreScopeChanged: () => () => {},
    ponoStoreAnalytics: async () => ({ ok: true, result: { mode: 'trade', groups: [
      { ...base, identity: 'nt8:alpha', net_pnl: '100', max_drawdown: '0' },
      { ...base, identity: 'nt8:beta' },
      { ...base, identity: 'unknown', max_drawdown: null, equity: [], equity_point_count: 0 }
    ] } })
  })
  render(<LedgerAnalytics />)
  await screen.findByText('Local profile workspace')
  fireEvent.click(screen.getByRole('button', { name: 'Analyze closed trades' }))
  await screen.findByRole('option', { name: 'SIM · USD · NinjaTrader: alpha' })
  expect(screen.getByRole('option', { name: 'SIM · USD · NinjaTrader: beta' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Account and currency'), { target: { value: '1' } })
  expect(screen.getByText('100 USD')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Account and currency'), { target: { value: '2' } })
  expect(screen.getByText('Not shown: source identity unknown')).toBeTruthy()
  expect(screen.queryByText(/UTC equity history/)).toBeNull()
})
