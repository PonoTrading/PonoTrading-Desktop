import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { connectorSetupDraft, connectorSetupRoute } from './connector-setup-data'
import { ConnectorSetupPanel } from './connector-setup-panel'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const show = () => render(<MemoryRouter><ConnectorSetupPanel /></MemoryRouter>)

describe('ConnectorSetupPanel', () => {
  it('lists provider options and links to native MCP settings', () => {
    show()
    expect(screen.getByText('TradingView · Hosted MCP')).toBeTruthy()
    expect(screen.getByText('tastytrade · Local MCP')).toBeTruthy()
    expect(screen.getByText('CQG · Vendor API')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open Hermes MCP settings' }).getAttribute('href')).toBe('/settings?tab=mcp')
  })

  it('generates fixed native draft routes without carrying caller URL or secrets', () => {
    expect(connectorSetupRoute('tradingview')).toBe('/capabilities?tab=connectors&ponoSetup=tradingview')
    expect(connectorSetupRoute('webull')).toBe('/capabilities?tab=connectors&ponoSetup=webull')
    expect(connectorSetupDraft('webull')).toEqual({
      name: 'pono-webull', url: 'https://api.webull.com/mcp', transport: 'http', auth: 'oauth'
    })
    expect(connectorSetupDraft('webull&url=https://arbitrary.example')).toBeUndefined()
    expect(connectorSetupRoute('ibkr')).toBeNull()
    expect(connectorSetupRoute('__proto__')).toBeNull()
  })

  it('copies exactly the reviewed command without launching configuration', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }))
    show()
    const details = screen.getByText('Webull · Hosted MCP').closest('details')
    if (details) details.open = true
    fireEvent.click(screen.getByRole('button', { name: 'Copy Webull setup command' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('hermes mcp add pono-webull --url https://api.webull.com/mcp --auth oauth'))
    expect(screen.getByRole('status').textContent).toContain('Nothing was connected.')
  })
})
