import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { JournalCalendar } from './journal-calendar'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('shows calendar gaps and reads only the explicitly selected account/currency day', async () => {
  const totals = { count: 1, gross: '10.20', fees: '0.15', net: '10.05' }
  const run = vi.fn().mockResolvedValueOnce({ ok: true, result: {
    month: '2026-03', basis: 'ET', groups: [
      { account: 'SIM', currency: 'USD', identity: 'nt8:alpha', totals, days: [{ day: '2026-03-08', ...totals }] }
    ]
  } }).mockResolvedValueOnce({ ok: true, result: {
    day: '2026-03-08', account: 'SIM', currency: 'USD', identity: 'nt8:alpha', offset: 0, totals, has_more: false,
    trades: [{ timestamp: '2026-03-08T14:00:00.000000+00:00', symbol: 'MNQ', side: 'long', quantity: '1',
      gross: '10.20', fees: '0.15', net: '10.05', notes: 'Synthetic decision note' }]
  } })
  vi.stubGlobal('hermesDesktop', {
    ponoStoreScope: async () => ({ available: true, generation: 2 }),
    onPonoStoreScopeChanged: () => () => {},
    ponoStoreAnalytics: run
  })
  render(<JournalCalendar />)
  const submit = screen.getByRole('button', { name: 'Review month' }) as HTMLButtonElement
  await waitFor(() => expect(submit.disabled).toBe(false))
  expect(run).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Review month'), { target: { value: '2026-03' } })
  fireEvent.click(submit)
  await screen.findByText('2026-03 · Eastern Time close dates')
  expect(screen.getAllByText('No recorded closes')).toHaveLength(30)
  expect(screen.queryByText('Synthetic decision note')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '2026-03-08' }))
  await screen.findByText('Synthetic decision note')
  expect(run).toHaveBeenLastCalledWith({ scopeGeneration: 2, kind: 'journal', calendar: {
    month: '2026-03', basis: 'ET', day: '2026-03-08', account: 'SIM', currency: 'USD', identity: 'nt8:alpha', offset: 0
  } })
})

it('defaults to the current Eastern month even after UTC crosses midnight', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-04-01T02:00:00Z'))
    vi.stubGlobal('hermesDesktop', {
      ponoStoreScope: () => new Promise(() => {}),
      onPonoStoreScopeChanged: () => () => {},
      ponoStoreAnalytics: vi.fn()
    })
    render(<JournalCalendar />)
    expect((screen.getByLabelText('Review month') as HTMLInputElement).value).toBe('2026-03')
  } finally {
    vi.useRealTimers()
  }
})
