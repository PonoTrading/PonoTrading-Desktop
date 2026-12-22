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
