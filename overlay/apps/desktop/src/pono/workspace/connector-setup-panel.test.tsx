import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { connectorSetupData, connectorSetupDraft, connectorSetupRoute, krakenMarketDraftReady, tastytradeLocalEntryReady, tastytradeSandboxDraftReady } from './connector-setup-data'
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
    expect(connectorSetupDraft(null)).toBeUndefined()
    expect(connectorSetupRoute('tradingview')).toBe('/capabilities?tab=connectors&ponoSetup=tradingview')
    expect(connectorSetupDraft('tradingview')).toEqual({
      name: 'pono-tradingview', url: 'https://mcp.tradingview.com/mcp', transport: 'http', auth: 'oauth'
    })
    expect(connectorSetupDraft('tradingview&url=https://arbitrary.example')).toBeUndefined()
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

  it('offers TradingView discovery without opening setup until the user selects it', () => {
    function Location() {
      const location = useLocation()
      return <output>{location.pathname}{location.search}</output>
    }
    render(<MemoryRouter initialEntries={['/workspace']}><ConnectorSetupPanel /><Location /></MemoryRouter>)
    expect(screen.getByText('/workspace')).toBeTruthy()
    const details = screen.getByText('TradingView · Hosted MCP').closest('details')
    if (details) details.open = true
    expect(details?.textContent).toContain('Not connected from this panel.')
    fireEvent.click(screen.getByRole('link', { name: 'Configure TradingView in Hermes' }))
    expect(screen.getByText('/capabilities?tab=connectors&ponoSetup=tradingview')).toBeTruthy()
  })

  it('prepares local MCPs with paper or sandbox defaults and no credential values', () => {
    const alpaca = connectorSetupDraft('alpaca')
    expect(alpaca).toMatchObject({ command: 'uvx', transport: 'stdio', args: [{ value: 'alpaca-mcp-server==2.4.1' }] })
    expect(alpaca).toMatchObject({ env: [{ key: 'ALPACA_PAPER_TRADE', value: 'true' }, { key: 'ALPACA_TOOLSETS' }] })
    expect(connectorSetupDraft('tastytrade')).toMatchObject({ command: 'node', args: [{ value: '' }],
      env: [{ key: 'TASTYTRADE_ENV', value: 'sandbox' }, { key: 'TASTYTRADE_READ_ONLY', value: '1' }, { key: 'TASTYTRADE_API_URL', value: 'https://api.cert.tastyworks.com' }] })
    expect(tastytradeLocalEntryReady('/broker/build/dist/index.js')).toBe(true)
    expect(tastytradeLocalEntryReady(String.raw`C:\Broker Tools\dist\index.js`)).toBe(true)
    expect(tastytradeLocalEntryReady('../dist/index.js')).toBe(false)
    expect(tastytradeLocalEntryReady('/tmp/../dist/index.js')).toBe(false)
    expect(tastytradeLocalEntryReady('//net/dist/index.js')).toBe(false)
    expect(connectorSetupRoute('alpaca')).toBe('/capabilities?tab=connectors&ponoSetup=alpaca')
    expect(connectorSetupRoute('tastytrade')).toBe('/capabilities?tab=connectors&ponoSetup=tastytrade')
  })

  it('rejects missing, edited, or duplicate tastytrade sandbox settings and passthrough overrides', () => {
    const preset = connectorSetupDraft('tastytrade')
    if (!preset || !('env' in preset) || !preset.env) throw new Error('Expected local preset')
    const env = [...preset.env]
    const valid = { transport: 'stdio', args: [{ value: '/tmp/tastytrade/dist/index.js' }], env, passthrough: [] }
    expect(tastytradeSandboxDraftReady(valid)).toBe(true)
    expect(tastytradeSandboxDraftReady({ ...valid, transport: 'http' })).toBe(false)
    expect(tastytradeSandboxDraftReady({ ...valid, args: [{ value: 'dist/index.js' }] })).toBe(false)
    expect(tastytradeSandboxDraftReady({ ...valid, env: env.slice(0, -1) })).toBe(false)
    for (const key of ['TASTYTRADE_API_URL', 'TASTYTRADE_ENV', 'TASTYTRADE_READ_ONLY']) {
      expect(tastytradeSandboxDraftReady({ ...valid, env: env.map(row => row.key === key ? { ...row, value: 'wrong' } : row) })).toBe(false)
      expect(tastytradeSandboxDraftReady({ ...valid, env: [...env, { key: key.toLowerCase(), value: 'wrong' }] })).toBe(false)
      expect(tastytradeSandboxDraftReady({ ...valid, env: [...env, { key, value: 'wrong' }] })).toBe(false)
      expect(tastytradeSandboxDraftReady({ ...valid, passthrough: [{ value: key.toLowerCase() }] })).toBe(false)
      expect(tastytradeSandboxDraftReady({ ...valid, passthrough: [{ value: key }] })).toBe(false)
    }
    expect(tastytradeSandboxDraftReady({ ...valid, passthrough: [{ value: 'TASTYTRADE_CLIENT_ID' }] })).toBe(true)
  })

  it('keeps new provider guides discoverable without pre-filling or starting a connector', () => {
    show()
    const rows = [
      ['webull-local', 'Webull OpenAPI (local) · Local MCP', 'https://github.com/webull-inc/webull-openapi-mcp'],
      ['alpaca-hosted-paper', 'Alpaca (paper hosted) · Hosted MCP', 'https://docs.alpaca.markets/us/docs/agentic'],
      ['alpaca-hosted-live', 'Alpaca (live hosted) · Hosted MCP', 'https://docs.alpaca.markets/us/docs/agentic']
    ] as const
    for (const [id, caption, docs] of rows) {
      const detail = screen.getByText(caption).closest('details')!
      detail.open = true
      expect(detail.textContent).toContain('Not connected from this panel.')
      expect(detail.querySelector('a')?.getAttribute('href')).toBe(docs)
      expect(detail.querySelector('button')).toBeNull()
      expect(connectorSetupRoute(id)).toBeNull()
      expect(connectorSetupDraft(id)).toBeUndefined()
    }
    const get = (id: string) => connectorSetupData.find(provider => provider.id === id)!
    expect(get('webull').setup).toContain('including edits')
    expect(get('ibkr').setup).toContain('funded AI Partition')
    expect(get('tastytrade').setup).toContain('sandbox REST quotes and market metrics are unavailable')
    expect(get('tastytrade').setup).toContain('separate NOTICE license')
    expect(get('tastytrade').setup).toContain('API terms require approval')
    expect(get('alpaca-hosted-paper')).toMatchObject({ endpoint: 'https://paper-api.alpaca.markets/mcp' })
    expect(get('alpaca-hosted-live')).toMatchObject({ endpoint: 'https://api.alpaca.markets/mcp' })
    expect(get('alpaca-hosted-live').setup).toContain('Live orders can move real money')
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
