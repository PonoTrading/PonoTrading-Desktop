import { fireEvent, render, cleanup, screen, act } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import { PonoAccount } from './account'
vi.mock('@/lib/external-link', () => ({ ExternalLink: 'a' }))
const build = vi.hoisted(() => ({ official: false }))
vi.mock('../../electron/pono-distribution', () => ({ get ponoOfficialDistribution() { return build.official } }))
afterEach(() => { cleanup(); build.official = false; delete window.ponoAccount; delete window.onPonoAccountChanged })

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

it('does not mount official workspace without preload or valid config', async () => {
  build.official = true
  const initial = render(<PonoAccount>Workspace</PonoAccount>)
  expect(screen.queryByText(/Continue locally/)).toBeNull()
  expect(screen.queryByText('Workspace')).toBeNull()
  initial.unmount()
  window.ponoAccount = vi.fn().mockResolvedValue({ required: true, configured: false })
  render(<PonoAccount>Workspace</PonoAccount>)
  await screen.findByText(/Discord sign-in is unavailable/)
  expect(screen.queryByText('Continue with Discord')).toBeNull()
  expect(screen.queryByText(/Continue locally/)).toBeNull()
  expect(screen.queryByText('Workspace')).toBeNull()
})

it('remounts the official auth screen when verified status is invalidated', async () => {
  build.official = true
  let notify: (() => void) | undefined
  window.onPonoAccountChanged = callback => { notify = callback; return () => {} }
  window.ponoAccount = vi.fn()
    .mockResolvedValueOnce({ required: true, configured: true })
    .mockResolvedValueOnce({ email: 'fixture@example.invalid' })
    .mockResolvedValueOnce({ required: true, configured: true })
  render(<PonoAccount>Workspace</PonoAccount>)
  expect(screen.queryByText(/Continue locally/)).toBeNull()
  fireEvent.click(await screen.findByText('Continue with Discord'))
  await screen.findByText('Workspace')
  await act(async () => notify?.())
  expect(screen.queryByText('Workspace')).toBeNull()
  await screen.findByText('Continue with Discord')
  expect(screen.queryByText(/Continue locally/)).toBeNull()
})
