import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { connectorSetupDraft } from '@/pono/workspace/connector-setup-data'

import type { AddServerDraft } from './add-server-draft'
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
  AddServerForm: ({ draft, onChange }: { draft: AddServerDraft; onChange: (draft: AddServerDraft) => void }) => (
    <>
      <output>{draft.url} {draft.auth}</output>
      <input aria-label="Executable" value={draft.command} onChange={e => onChange({ ...draft, command: e.target.value })} />
      <input aria-label="Script" value={draft.args[0]?.value ?? ''}
        onChange={e => onChange({ ...draft, args: [{ id: -1, value: e.target.value }] })} />
    </>
  )
}))
vi.mock('./data/rpc', () => ({ setMcpBearerToken: vi.fn() }))

afterEach(cleanup)
it('opens a preset URL and OAuth draft without saving unless the user presses Save', () => {
  const addServerEntry = vi.fn().mockResolvedValue(false)
  const controller = { servers: {}, addServerEntry } as unknown as AddServerDialogProps['controller']
  render(<AddServerDialog controller={controller} initialDraft={connectorSetupDraft('webull')} onOpenChange={vi.fn()} open profile="local" />)
  expect(screen.getByText('https://api.webull.com/mcp oauth')).toBeTruthy()
  expect(addServerEntry).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(addServerEntry).toHaveBeenCalledExactlyOnceWith('pono-webull', {
    url: 'https://api.webull.com/mcp',
    auth: 'oauth'
  })
})

it('keeps TradingView discovery inert and uses only the ordinary Save for its own OAuth draft', () => {
  const addServerEntry = vi.fn().mockResolvedValue(false)
  const controller = { servers: {}, addServerEntry } as unknown as AddServerDialogProps['controller']
  const dialog = (initialDraft?: Partial<AddServerDraft>) => <AddServerDialog controller={controller} initialDraft={initialDraft} onOpenChange={vi.fn()} open profile="local" />
  // Ordinary Add server starts blank. The optional entry is not a configured default.
  const blank = render(dialog())
  expect(screen.queryByText('https://mcp.tradingview.com/mcp oauth')).toBeNull()
  expect(addServerEntry).not.toHaveBeenCalled()
  blank.unmount()
  // Opening then abandoning the draft changes nothing.
  const discoveryDraft = connectorSetupDraft('tradingview')
  const first = render(dialog(discoveryDraft))
  expect(screen.getByText('https://mcp.tradingview.com/mcp oauth')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'TradingView MCP terms' }).getAttribute('href')).toBe('https://www.tradingview.com/mcp/docs/#terms-of-use')
  expect(addServerEntry).not.toHaveBeenCalled()
  first.unmount()
  render(dialog(discoveryDraft))
  expect(addServerEntry).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(addServerEntry).toHaveBeenCalledExactlyOnceWith('pono-tradingview', {
    url: 'https://mcp.tradingview.com/mcp', auth: 'oauth'
  })
})

it('cannot save tastytrade until the user supplies the local build path', () => {
  const addServerEntry = vi.fn().mockResolvedValue(false)
  const controller = { servers: {}, addServerEntry } as unknown as AddServerDialogProps['controller']
  const { getByRole, unmount } = render(<AddServerDialog controller={controller} initialDraft={connectorSetupDraft('tastytrade')} onOpenChange={vi.fn()} open profile="local" />)
  // A provider setup draft is inert before Save, and an empty Node target cannot be saved.
  const save = getByRole('button', { name: 'Save' })
  if (!(save instanceof HTMLButtonElement)) throw new Error('Expected a Save button')
  expect(save.disabled).toBe(true)
  fireEvent.click(save)
  expect(addServerEntry).not.toHaveBeenCalled()
  fireEvent.change(getByRole('textbox', { name: 'Script' }), { target: { value: '/tmp/tastytrade/dist/index.js' } })
  expect(save.disabled).toBe(false)
  expect(screen.queryByRole('button', { name: 'Edit JSON' })).toBeNull()
  expect(addServerEntry).not.toHaveBeenCalled()
  fireEvent.click(save)
  expect(addServerEntry).toHaveBeenCalledExactlyOnceWith('pono-tastytrade', {
    command: 'node', args: ['/tmp/tastytrade/dist/index.js'], env: {
      TASTYTRADE_ENV: 'sandbox', TASTYTRADE_READ_ONLY: '1', TASTYTRADE_API_URL: 'https://api.cert.tastyworks.com'
    }
  })
  unmount()
})

it('blocks a conflicting named tastytrade draft without restricting ordinary custom connectors', () => {
  const addServerEntry = vi.fn().mockResolvedValue(false)
  const controller = { servers: {}, addServerEntry } as unknown as AddServerDialogProps['controller']
  const preset = connectorSetupDraft('tastytrade')
  if (!preset || !('env' in preset) || !preset.env) throw new Error('Expected local preset')
  const conflicting: Partial<AddServerDraft> = { ...preset, transport: 'stdio',
    args: [{ id: -1, value: '/tmp/tastytrade/dist/index.js' }],
    passthrough: [{ id: 15, value: 'tastytrade_api_url' }] }
  const dialog = (draft: Partial<AddServerDraft>) => <AddServerDialog controller={controller} initialDraft={draft} onOpenChange={vi.fn()} open profile="local" />
  const named = render(dialog(conflicting))
  const save = screen.getByRole('button', { name: 'Save' })
  if (!(save instanceof HTMLButtonElement)) throw new Error('Expected a Save button')
  expect(save.disabled).toBe(true)
  fireEvent.click(save)
  expect(addServerEntry).not.toHaveBeenCalled()
  named.unmount()
  render(dialog({ ...conflicting, name: 'my-custom-tastytrade' }))
  const genericSave = screen.getByRole('button', { name: 'Save' })
  if (!(genericSave instanceof HTMLButtonElement)) throw new Error('Expected a Save button')
  expect(genericSave.disabled).toBe(false)
  expect(screen.getByRole('button', { name: 'Edit JSON' })).toBeTruthy()
})

it.each([
  ['tradier', 'tradier_market.py', { PONO_TRADIER_ENV: 'sandbox' }],
  ['tradovate', 'tradovate_positions.py', { PONO_TRADOVATE_ENV: 'demo' }],
  ['topstepx', 'topstepx_positions.py', {}],
  ['tradestation', 'tradestation_positions.py', { PONO_TRADESTATION_ENV: 'sim' }]
] as const)('keeps %s inert until valid local paths and an explicit Save', (id, script, env) => {
  const addServerEntry = vi.fn().mockResolvedValue(false)
  const controller = { servers: {}, addServerEntry } as unknown as AddServerDialogProps['controller']
  render(<AddServerDialog controller={controller} initialDraft={connectorSetupDraft(id)} onOpenChange={vi.fn()} open profile="local" />)
  const save = screen.getByRole('button', { name: 'Save' })
  if (!(save instanceof HTMLButtonElement)) throw new Error('Expected a Save button')
  expect(save.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Executable'), { target: { value: '/tmp/local-venv/bin/python' } })
  fireEvent.change(screen.getByLabelText('Script'), { target: { value: `../${script}` } })
  expect(save.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Script'), { target: { value: '/tmp/scripts/not-the-adapter.py' } })
  expect(save.disabled).toBe(true)
  const path = `/tmp/my adapter folder/${script}`
  fireEvent.change(screen.getByLabelText('Script'), { target: { value: path } })
  expect(save.disabled).toBe(false)
  expect(addServerEntry).not.toHaveBeenCalled()
  fireEvent.click(save)
  expect(addServerEntry).toHaveBeenCalledExactlyOnceWith(`pono-${id}`, {
    command: '/tmp/local-venv/bin/python', args: [path], ...(Object.keys(env).length > 0 ? { env } : {})
  })
})

it.each([
  ['ibkr', 'https://api.ibkr.com/v1/api/mcp-public'],
  ['robinhood', 'https://agent.robinhood.com/mcp/trading'],
  ['coinbase-mcp', 'https://agents.coinbase.com/mcp']
])('keeps the %s hosted draft inert until auth is reviewed and Save is clicked', (id, url) => {
  const addServerEntry = vi.fn().mockResolvedValue(false)
  const controller = { servers: {}, addServerEntry } as unknown as AddServerDialogProps['controller']
  render(<AddServerDialog controller={controller} initialDraft={connectorSetupDraft(id)} onOpenChange={vi.fn()} open profile="local" />)
  const save = screen.getByRole('button', { name: 'Save' })
  expect(screen.getByText(`${url} ${id === 'ibkr' ? 'none' : 'oauth'}`)).toBeTruthy()
  expect(screen.getByText(/(?:compatibility.*(?:are not verified|not\s+verified)|Pono client allowlisting is unverified)/)).toBeTruthy()
  if (!(save instanceof HTMLButtonElement)) throw new Error('Expected Save button')
  expect(save.disabled).toBe(true)
  fireEvent.click(save)
  expect(addServerEntry).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox'))
  expect(save.disabled).toBe(false)
  expect(addServerEntry).not.toHaveBeenCalled()
  fireEvent.click(save)
  expect(addServerEntry).toHaveBeenCalledExactlyOnceWith(`pono-${id}`, { url, ...(id === 'ibkr' ? {} : { auth: 'oauth' }) })
})
