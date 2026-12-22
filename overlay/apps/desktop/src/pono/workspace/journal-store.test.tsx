import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { JournalStore } from './journal-store'

const ok = <T,>(result: T) => ({ ok: true, result })
const trade = {
  id: 'row-1',
  revision: 4,
  timestamp: '2026-12-22T16:30:00Z',
  symbol: 'MNQ',
  side: 'long',
  quantity: '2',
  gross_pnl: '14.50',
  fees: '0.75',
  currency: 'USD',
  account: 'Sandbox'
}
const fixture = (records = [trade]) => ({
  records,
  total: records.length,
  totals_by_currency: records.length ? { USD: { count: 1, net_pnl: '13.75', fees: '0.75' } } : {}
})
const mockBridge = () => ({
  ponoStoreList: vi.fn().mockResolvedValue(ok(fixture())),
  ponoStoreCreate: vi.fn().mockResolvedValue(ok({ record: trade })),
  ponoStoreUpdate: vi.fn().mockResolvedValue(ok({ record: trade })),
  ponoStoreDelete: vi.fn().mockResolvedValue(ok({ id: trade.id, deleted: true })),
  ponoStoreImport: vi
    .fn()
    .mockResolvedValue(ok({ imported: 2, duplicates: 1, total: 3, token: 'opaque', preview: true })),
  ponoStoreConfirmImport: vi.fn().mockResolvedValue(ok({ imported: 2, duplicates: 1, total: 3 })),
  ponoStoreExport: vi.fn().mockResolvedValue(ok({ exported: 1 }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Native Journal and Business Ledger', () => {
  it('loads local entries without signing in and saves a new trade with exact decimal strings', async () => {
    const bridge = mockBridge()
    vi.stubGlobal('hermesDesktop', bridge)
    render(<JournalStore />)
    await screen.findByText('MNQ')
    expect(screen.getByText(/Net P&L 13.75/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add entry' }))
    fireEvent.change(screen.getByLabelText('Symbol'), { target: { value: 'NQ' } })
    fireEvent.change(screen.getByLabelText('Gross P&L'), { target: { value: '-3.25' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }))
    await screen.findByText('Entry saved.')
    expect(bridge.ponoStoreCreate).toHaveBeenCalledWith({
      kind: 'journal',
      record: expect.objectContaining({ symbol: 'NQ', gross_pnl: '-3.25' })
    })
  })

  it('preserves account values on edit and does not delete until explicitly confirmed', async () => {
    const bridge = mockBridge()
    vi.stubGlobal('hermesDesktop', bridge)
    render(<JournalStore />)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit MNQ' }))
    fireEvent.change(screen.getByLabelText('Fees'), { target: { value: '1.15' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save entry' }))
    await waitFor(() =>
      expect(bridge.ponoStoreUpdate).toHaveBeenCalledWith({
        kind: 'journal',
        id: trade.id,
        revision: 4,
        record: expect.objectContaining({ fees: '1.15', account: 'Sandbox' })
      })
    )
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Delete MNQ' }) as HTMLButtonElement).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'Delete MNQ' }))
    expect(bridge.ponoStoreDelete).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Delete local entry' }))
    await waitFor(() =>
      expect(bridge.ponoStoreDelete).toHaveBeenCalledWith({ kind: 'journal', id: trade.id, revision: 4 })
    )
  })

  it('does not apply an import until the user confirms and passes only the opaque token', async () => {
    const bridge = mockBridge()
    vi.stubGlobal('hermesDesktop', bridge)
    render(<JournalStore />)
    await screen.findByText('MNQ')
    bridge.ponoStoreList.mockResolvedValue(ok(fixture([])))
    fireEvent.click(screen.getByRole('button', { name: 'Business income' }))
    await screen.findByText('No local entries yet.')
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }))
    expect(await screen.findByText(/2 new entries/)).toBeTruthy()
    expect(bridge.ponoStoreImport).toHaveBeenCalledWith({ kind: 'income' })
    expect(bridge.ponoStoreConfirmImport).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Add CSV entries' }))
    expect(await screen.findByText(/Imported 2; skipped 1/)).toBeTruthy()
    expect(bridge.ponoStoreConfirmImport).toHaveBeenCalledWith({ kind: 'income', token: 'opaque' })
  })

  it('keeps local records and draft on a member availability change and failed selection', async () => {
    let change = () => {}
    const scope = { mode: 'local', available: true, signedIn: true, memberAvailable: true, generation: 3 }
    const bridge = {
      ...mockBridge(),
      ponoStoreScope: vi
        .fn()
        .mockResolvedValueOnce({ ...scope, signedIn: false, memberAvailable: false })
        .mockResolvedValue(scope),
      ponoStoreSelectScope: vi.fn().mockResolvedValue(scope),
      onPonoStoreScopeChanged: (fn: () => void) => {
        change = fn
        return () => {}
      }
    }
    vi.stubGlobal('hermesDesktop', bridge)
    render(<JournalStore />)
    await screen.findByText('MNQ')
    expect(bridge.ponoStoreList).toHaveBeenCalledWith({ kind: 'journal', limit: 25, offset: 0, scopeGeneration: 3 })
    fireEvent.click(screen.getByRole('button', { name: 'Add entry' }))
    fireEvent.change(screen.getByLabelText('Symbol'), { target: { value: 'Draft NQ' } })
    act(() => change())
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Use verified Pono member workspace' }) as HTMLButtonElement).disabled
      ).toBe(false)
    )
    expect((screen.getByLabelText('Symbol') as HTMLInputElement).value).toBe('Draft NQ')
    expect(bridge.ponoStoreList).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Use verified Pono member workspace' }))
    expect(bridge.ponoStoreSelectScope).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Switch workspace' }))
    await screen.findByText('Could not open that workspace. Your saved entries have not moved.')
    expect((screen.getByLabelText('Symbol') as HTMLInputElement).value).toBe('Draft NQ')
  })

  it('never silently switches to local when the chosen member workspace locks', async () => {
    let oldReply: (value: ReturnType<typeof ok<ReturnType<typeof fixture>>>) => void = () => {}
    let change = () => {}
    const bridge = mockBridge()
    const member = { mode: 'member', available: true, signedIn: true, memberAvailable: true, generation: 2 }
    const local = { mode: 'local', available: true, signedIn: true, memberAvailable: true, generation: 1 }
    bridge.ponoStoreList
      .mockResolvedValueOnce(ok(fixture([])))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            oldReply = resolve
          })
      )
      .mockResolvedValueOnce(ok(fixture([])))
    const select = vi
      .fn()
      .mockResolvedValueOnce(member)
      .mockResolvedValueOnce({ ...local, signedIn: false, memberAvailable: false, generation: 4 })
    vi.stubGlobal('hermesDesktop', {
      ...bridge,
      ponoStoreScope: vi
        .fn()
        .mockResolvedValueOnce(local)
        .mockResolvedValueOnce({ ...member, available: false, signedIn: false, memberAvailable: false, generation: 3 }),
      ponoStoreSelectScope: select,
      onPonoStoreScopeChanged: (listener: () => void) => {
        change = listener
        return () => {}
      }
    })
    render(<JournalStore />)
    await screen.findByText('No local entries yet.')
    fireEvent.click(screen.getByRole('button', { name: 'Use verified Pono member workspace' }))
    fireEvent.click(screen.getByRole('button', { name: 'Switch workspace' }))
    await waitFor(() => expect(bridge.ponoStoreList).toHaveBeenCalledTimes(2))
    act(() => change())
    expect(await screen.findByText(/Pono member workspace is locked/)).toBeTruthy()
    await act(async () => oldReply(ok(fixture())))
    expect(screen.queryByText('MNQ')).toBeNull()
    expect(bridge.ponoStoreList).toHaveBeenCalledTimes(2)
    expect(select.mock.calls).toEqual([['member']])
    fireEvent.click(screen.getByRole('button', { name: 'Use local workspace' }))
    fireEvent.click(screen.getByRole('button', { name: 'Switch workspace' }))
    expect(await screen.findByText('No local entries yet.')).toBeTruthy()
    expect(bridge.ponoStoreList).toHaveBeenLastCalledWith({ kind: 'journal', limit: 25, offset: 0, scopeGeneration: 4 })
  })

  it('previews unmapped NinjaTrader trades in Journal without enabling import', async () => {
    const bridge = mockBridge()
    vi.stubGlobal('hermesDesktop', bridge)
    bridge.ponoStoreImport.mockResolvedValue(
      ok({ imported: 0, duplicates: 0, total: 0, preview: true, unmapped: 1, sample: [] })
    )
    render(<JournalStore />)
    await screen.findByText('MNQ')
    fireEvent.click(screen.getByText('Import NinjaTrader 8 Trades'))
    for (const [label, value] of [
      ['Stable connection label', 'demo'],
      ['Export time zone', 'UTC'],
      ['Export time layout', 'iso'],
      ['Report currency', 'USD'],
      ['Profit column', 'net'],
      ['Fees in export', 'commission-only']
    ]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    }
    fireEvent.click(screen.getByRole('button', { name: 'Choose NinjaTrader CSV' }))
    await screen.findByText(/Preview only:.*no stable source ID/)
    expect((screen.getByRole('button', { name: 'Add CSV entries' }) as HTMLButtonElement).disabled).toBe(true)
    expect(bridge.ponoStoreConfirmImport).not.toHaveBeenCalled()
    expect(bridge.ponoStoreImport).toHaveBeenCalledWith({
      kind: 'journal',
      nt8: {
        namespace: 'demo',
        zone: 'UTC',
        time_format: 'iso',
        currency: 'USD',
        profit_basis: 'net',
        fees: 'commission-only'
      }
    })
  })
})
