import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { connectorSetupDraft } from '@/pono/workspace/connector-setup-data'

import { AddServerDialog, type AddServerDialogProps } from './add-dialog'

vi.mock('@/i18n', () => ({
  useI18n: () => ({ t: { connectorsPage: { add: { title: 'Add server', editJson: 'Edit JSON' } }, common: { save: 'Save' } } })
}))
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogDescription: () => null,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>
}))
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, onClick, disabled }: React.ComponentProps<'button'>) => (
    <button onClick={onClick} disabled={disabled}>{children}</button>
  )
}))
vi.mock('@/store/notifications', () => ({ notifyError: vi.fn() }))
vi.mock('../mcp/mcp-editor', () => ({ McpJsonEditor: () => null }))
vi.mock('./add-server-form', () => ({
  AddServerForm: ({ draft }: { draft: { url: string; auth: string } }) => <output>{draft.url} {draft.auth}</output>
}))
vi.mock('./data/rpc', () => ({ setMcpBearerToken: vi.fn() }))

it('opens a preset URL and OAuth draft without saving unless the user presses Save', () => {
  const addServerEntry = vi.fn().mockResolvedValue(false)
  const controller = { servers: {}, addServerEntry } as unknown as AddServerDialogProps['controller']
  render(<AddServerDialog controller={controller} initialDraft={connectorSetupDraft('tradingview')} onOpenChange={vi.fn()} open profile="local" />)
  expect(screen.getByText('https://mcp.tradingview.com/mcp oauth')).toBeTruthy()
  expect(addServerEntry).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(addServerEntry).toHaveBeenCalledExactlyOnceWith('pono-tradingview', {
    url: 'https://mcp.tradingview.com/mcp',
    auth: 'oauth'
  })
})
