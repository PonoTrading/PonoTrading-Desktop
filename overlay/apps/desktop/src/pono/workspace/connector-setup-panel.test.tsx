import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { connectorSetupDraft, connectorSetupRoute, krakenMarketDraftReady, tastytradeLocalEntryReady } from './connector-setup-data'
import { ConnectorSetupPanel } from './connector-setup-panel'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const show = () => render(<MemoryRouter><ConnectorSetupPanel /></MemoryRouter>)

describe('ConnectorSetupPanel', () => {
  it('lists provider options and links to native MCP settings', () => {
    show()
    expect(screen.getByText('TradingView · Provider access guide')).toBeTruthy()
    expect(screen.getByText('tastytrade · Local MCP')).toBeTruthy()
    expect(screen.getByText('CQG · Vendor API')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open Hermes MCP settings' }).getAttribute('href')).toBe('/settings?tab=mcp')
  })

  it('generates fixed native draft routes without carrying caller URL or secrets', () => {
    expect(connectorSetupRoute('tradingview')).toBeNull()
    expect(connectorSetupDraft('tradingview')).toBeUndefined()
    expect(connectorSetupRoute('webull')).toBe('/capabilities?tab=connectors&ponoSetup=webull')
    expect(connectorSetupDraft('webull')).toEqual({
      name: 'pono-webull', url: 'https://api.webull.com/mcp', transport: 'http', auth: 'oauth'
    })
    expect(connectorSetupDraft('webull&url=https://arbitrary.example')).toBeUndefined()
    expect(connectorSetupRoute('tradestation-mcp')).toBe('/capabilities?tab=connectors&ponoSetup=tradestation-mcp')
    expect(connectorSetupDraft('tradestation-mcp')).toEqual({
      name: 'pono-tradestation-mcp', url: 'https://mcp.tradestation.com/v2/mcp', transport: 'http', auth: 'oauth'
    })
    expect(connectorSetupRoute('ibkr')).toBe('/capabilities?tab=connectors&ponoSetup=ibkr')
    expect(connectorSetupDraft('ibkr')).toEqual({
      name: 'pono-ibkr', url: 'https://api.ibkr.com/v1/api/mcp-public', transport: 'http'
    })
    expect(connectorSetupRoute('robinhood')).toBe('/capabilities?tab=connectors&ponoSetup=robinhood')
    expect(connectorSetupDraft('robinhood')).toEqual({
      name: 'pono-robinhood', url: 'https://agent.robinhood.com/mcp/trading', transport: 'http', auth: 'oauth'
    })
    expect(connectorSetupDraft('coinbase-mcp')).toEqual({
      name: 'pono-coinbase-mcp', url: 'https://agents.coinbase.com/mcp', transport: 'http', auth: 'oauth'
    })
    expect(connectorSetupDraft('kraken-mcp')).toMatchObject({
      name: 'pono-kraken-mcp', command: '', transport: 'stdio', args: [{value:'-s'}, {value:'market'}]
    })
    expect(krakenMarketDraftReady('/opt/bin/kraken-mcp', ['-s', 'market'])).toBe(true)
    expect(krakenMarketDraftReady('kraken-mcp', ['-s', 'market'])).toBe(false)
    expect(krakenMarketDraftReady('/opt/bin/kraken-mcp', ['-s', 'market,trade'])).toBe(false)
    expect(connectorSetupRoute('__proto__')).toBeNull()
  })

  it('prepares local MCPs with paper or sandbox defaults and no credential values', () => {
    const alpaca = connectorSetupDraft('alpaca')
    expect(alpaca).toMatchObject({ command: 'uvx', transport: 'stdio', args: [{ value: 'alpaca-mcp-server==2.4.1' }] })
    expect(alpaca).toMatchObject({ env: [{ key: 'ALPACA_PAPER_TRADE', value: 'true' }, { key: 'ALPACA_TOOLSETS' }] })
    expect(connectorSetupDraft('tastytrade')).toMatchObject({ command: 'node', args: [{ value: '' }],
      env: [{ key: 'TASTYTRADE_ENV', value: 'sandbox' }, { key: 'TASTYTRADE_READ_ONLY', value: '1' }] })
    expect(tastytradeLocalEntryReady('/broker/build/dist/index.js')).toBe(true)
    expect(tastytradeLocalEntryReady(String.raw`C:\Broker Tools\dist\index.js`)).toBe(true)
    expect(tastytradeLocalEntryReady('../dist/index.js')).toBe(false)
    expect(tastytradeLocalEntryReady('/tmp/../dist/index.js')).toBe(false)
    expect(tastytradeLocalEntryReady('//net/dist/index.js')).toBe(false)
    expect(connectorSetupRoute('alpaca')).toBe('/capabilities?tab=connectors&ponoSetup=alpaca')
    expect(connectorSetupRoute('tastytrade')).toBe('/capabilities?tab=connectors&ponoSetup=tastytrade')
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
