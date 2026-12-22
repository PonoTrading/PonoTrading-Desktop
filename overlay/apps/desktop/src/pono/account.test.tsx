import { fireEvent, render, cleanup, screen } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import { PonoAccount } from './account'
vi.mock('@/lib/external-link', () => ({ ExternalLink: 'a' }))
afterEach(() => { cleanup(); delete window.ponoAccount })

it('shows only local access in an unconfigured source build', async () => {
  const auth = vi.fn().mockResolvedValueOnce({ configured: false }).mockResolvedValueOnce({})
  window.ponoAccount = auth
  render(<PonoAccount>Workspace</PonoAccount>)
  await screen.findByText('Work locally without an account.')
  expect(screen.queryByText('Continue with Discord')).toBeNull()
  expect(screen.queryByLabelText('Password')).toBeNull()
  fireEvent.click(screen.getByText(/Continue locally/))
  await screen.findByText('Workspace')
  expect(auth.mock.calls).toEqual([['status'], ['offline']])
})
it('does not enter the workspace when Discord fails; local access remains available', async () => {
  const auth = vi.fn().mockResolvedValueOnce({ configured: true }).mockResolvedValueOnce({ error: 'Canceled' }).mockResolvedValueOnce({})
  window.ponoAccount = auth
  render(<PonoAccount>Workspace</PonoAccount>)
  fireEvent.click(await screen.findByText('Continue with Discord'))
  await screen.findByText('Canceled')
  expect(screen.queryByText('Workspace')).toBeNull()
  expect(screen.queryByLabelText('Password')).toBeNull()
  fireEvent.click(screen.getByText(/Continue locally/))
  await screen.findByText('Workspace')
  expect(auth.mock.calls).toEqual([['status'], ['discord'], ['offline']])
})
