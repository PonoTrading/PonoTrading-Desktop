import { fireEvent, render, cleanup, screen } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import { PonoAccount } from './account'
vi.mock('@/lib/external-link', () => ({ ExternalLink: 'a' }))
afterEach(() => { cleanup(); delete window.ponoAccount })
it('registers with an email and display name and waits for confirmation', async () => {
  const auth = vi.fn().mockResolvedValue({ notice: 'Confirm email' })
  window.ponoAccount = auth
  render(<PonoAccount>Workspace</PonoAccount>)
  fireEvent.click(screen.getByText('Create a free account'))
  for (const [label,value] of [['Email','test@example.com'],['Password','test-only'],['Display name','Demo']] as const)
    fireEvent.change(screen.getByLabelText(label), {target:{value}})
  fireEvent.click(screen.getByText('Create account'))
  await screen.findByText('Confirm email')
  expect(auth).toHaveBeenCalledWith('register','test@example.com','test-only','Demo')
  expect(screen.queryByText('Workspace')).toBeNull()
})
it('does not open the workspace when Discord fails and supports local access', async () => {
  const auth = vi.fn().mockResolvedValue({ error:'Canceled' })
  window.ponoAccount = auth
  render(<PonoAccount>Workspace</PonoAccount>)
  fireEvent.click(screen.getByText('Continue with Discord'))
  await screen.findByText('Canceled')
  expect(screen.queryByText('Workspace')).toBeNull()
  fireEvent.click(screen.getByText(/Continue locally/))
  await screen.findByText('Workspace')
  expect(auth).toHaveBeenCalledTimes(1)
})
