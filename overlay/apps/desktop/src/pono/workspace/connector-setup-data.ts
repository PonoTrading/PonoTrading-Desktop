// Bundled offline projection of the Pono connector catalog. Run the Python catalog tests after changes.
export const connectorSetupData = [
  {
    "id": "tradingview",
    "name": "TradingView",
    "kind": "official_remote_mcp",
    "docs": "https://www.tradingview.com/mcp/docs/#terms-of-use",
    "endpoint": "https://mcp.tradingview.com/mcp",
    "setup": "Optional personal MCP connection. Choose Configure to open the ordinary Hermes Add server form with the public URL and OAuth. Nothing is configured until you Save. TradingView limits MCP to individual personal use, not shared access, business or work research, bulk data collection, redistribution, or automated trading. Pono compatibility and permission for shared or commercial integrations are unverified.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "remote_custom_connector",
      "requires": [
        "Your own eligible TradingView account and private individual authorization",
        "Review TradingView MCP terms and tool permissions; no data entitlement or connection is included"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "webull",
    "name": "Webull",
    "kind": "official_remote_mcp",
    "docs": "https://developer.webull.com/apis/docs/AI-friendly-Resources/mcp/",
    "endpoint": "https://api.webull.com/mcp",
    "setup": "Webull-hosted MCP with provider-side OAuth authorization; choose accounts and Non-Trading or Trading capabilities separately. Non-Trading includes portfolio and watchlist access (including edits), not order execution; Trading generates order instructions. Cloud MCP follows your Webull App market-data entitlements, not separate OpenAPI subscriptions. Pono sign-in and live capabilities have not been tested.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "hermes_remote_oauth",
      "requires": [
        "Your own eligible Webull account and provider-hosted sign-in",
        "Review account-by-account consent; choose Non-Trading for research or separately authorize Trading if intended",
        "Check the Webull App market-data entitlement and authorization management; no shared account or data feed is included"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "webull-local",
    "name": "Webull OpenAPI (local)",
    "kind": "official_local_mcp",
    "docs": "https://github.com/webull-inc/webull-openapi-mcp",
    "setup": "Optional user-installed Webull OpenAPI server, distinct from Webull's hosted OAuth connection. Apache-2.0 software; market-data entitlements and API approval are separate. Official local command is uvx webull-openapi-mcp serve. The default environment is UAT (sandbox). Filter to account and market-data toolsets for research; other tools may change watchlists or place orders. This is a setup guide, not a Pono-installed package or verified live connection.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "local_stdio",
      "requires": [
        "Review the current official package release, LICENSE and disclaimer; install separately if desired",
        "Personal OpenAPI app key and secret with provider-approved access and secure local credential handling",
        "Complete Webull mobile approval/2FA as instructed; explicitly review environment and toolsets"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "ibkr",
    "name": "Interactive Brokers",
    "kind": "official_remote_mcp",
    "docs": "https://www.interactivebrokers.com/en/trading/ai-integrations.php",
    "endpoint": "https://api.ibkr.com/v1/api/mcp-public",
    "setup": "IBKR-hosted MCP authenticates on IBKR's own login screen. Standard Review & Approve access includes account and entitled market data plus trade instructions that you personally review and submit in IBKR. Separate Autonomous Trading for eligible clients can submit orders from a funded AI Partition. Review the provider's consent and permissions; Pono authentication and live compatibility are unverified.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "remote_custom_connector",
      "requires": [
        "Active IBKR account and provider-owned sign-in; never enter brokerage credentials into chat",
        "Review & Approve creates instructions, not market orders; Autonomous Trading has separate eligibility and enrollment",
        "Check IBKR authorization, data entitlements, and native MCP authentication instructions; no Pono compatibility test"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "tastytrade",
    "name": "tastytrade",
    "kind": "official_local_mcp",
    "docs": "https://developer.tastytrade.com/docs/sdks-and-tools/mcp-server/",
    "setup": "Official self-hosted MCP: no hosted endpoint, npm package or prebuilt vendor container. Build the reviewed source yourself; Pono does not download or install it. Code is MIT; bundled vendor docs have a separate NOTICE license. Select sandbox and read-only explicitly; the vendor defaults to live production, and sandbox REST quotes and market metrics are unavailable. The API terms require approval for third-party software/integrators and restrict bulk data collection, storage and redistribution; review terms before use. Live Pono compatibility is unverified.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "local_stdio",
      "requires": [
        "Node.js 22+ and official v1.1.1 source checkout; user runs npm ci and npm run build",
        "Choose the absolute path to your own dist/index.js; Save may start the existing native connector probe",
        "Sandbox OAuth client ID, client secret and refresh token through user-owned secure environment passthrough, not chat or config values",
        "Explicit sandbox endpoint (TASTYTRADE_API_URL=https://api.cert.tastyworks.com), TASTYTRADE_ENV=sandbox and TASTYTRADE_READ_ONLY=1; review provider terms and live capabilities separately"
      ],
      "connection_requires_user_approval": true,
      "example": {
        "release": "https://github.com/tastytrade/tastytrade-mcp/releases/tag/v1.1.1",
        "command": "node",
        "args": [
          "/absolute/path/to/tastytrade-mcp/dist/index.js"
        ],
        "fixed_environment": {
          "TASTYTRADE_ENV": "sandbox",
          "TASTYTRADE_READ_ONLY": "1",
          "TASTYTRADE_API_URL": "https://api.cert.tastyworks.com"
        },
        "credential_variable_names": [
          "TASTYTRADE_CLIENT_ID",
          "TASTYTRADE_CLIENT_SECRET",
          "TASTYTRADE_REFRESH_TOKEN"
        ]
      }
    }
  },
  {
    "id": "tradovate",
    "name": "NinjaTrader / Tradovate",
    "kind": "official_api",
    "docs": "https://support.ninjatrader.com/s/article/Tradovate-API-Access?language=en_US",
    "setup": "Verify eligible Tradovate account and vendor approval first. Market data including historical/replay can require a separate CME agreement. Optional Pono stdio adapter reads positions for one configured account; start with demo. Statement export remains available.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_api",
      "requires": [
        "Tradovate-created account",
        "Confirmed API access",
        "Separate exchange market-data entitlement where needed",
        "See the pono-connectors skill for optional local Tradovate MCP setup; a provider-issued token and numeric account ID are required"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "topstepx",
    "name": "TopstepX / ProjectX",
    "kind": "official_api",
    "docs": "https://help.topstep.com/en/articles/11187768-topstepx-api-access",
    "setup": "Optional Pono MCP reads positions for one approved TopstepX account. Start on your personal device. Topstep permits private-server read-only analytics; orders must originate from your personal device.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_api",
      "requires": [
        "Eligible TopstepX account and separate paid API access",
        "Set your approved account ID and session token securely; review Topstep API and device rules",
        "See TOPSTEPX-SETUP.md in the packaged connector scripts for the optional Python dependency"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "rithmic",
    "name": "Rithmic",
    "kind": "official_api",
    "docs": "https://www.rithmic.com/apis",
    "setup": "Confirm broker and Rithmic entitlement, environment, API approval and market-data terms before custom integration.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_api",
      "requires": [
        "Broker-enabled Rithmic API account",
        "Provider-approved environment and entitlement"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "cqg",
    "name": "CQG",
    "kind": "official_api",
    "docs": "https://help.cqg.com/apihelp/Documents/cqgwebapi.htm",
    "setup": "Confirm broker/CQG access and market-data terms; use vendor simulator for any future integration proof before account use.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_api",
      "requires": [
        "Broker/CQG API access",
        "Provider-issued environment and data entitlement"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "alpaca",
    "name": "Alpaca",
    "kind": "official_local_mcp",
    "docs": "https://docs.alpaca.markets/us/docs/trading-api-mcp",
    "setup": "Start with paper data; use vendor documented ALPACA_TOOLSETS for research, not execution.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "local_stdio",
      "requires": [
        "uv with uvx",
        "Paper API credentials from secure user-controlled storage",
        "Use ALPACA_PAPER_TRADE=true and ALPACA_TOOLSETS=account,stock-data,crypto-data,options-data,news"
      ],
      "connection_requires_user_approval": true,
      "example": {
        "release": "https://github.com/alpacahq/alpaca-mcp-server",
        "command": "uvx",
        "args": [
          "alpaca-mcp-server==2.4.1"
        ],
        "fixed_environment": {
          "ALPACA_PAPER_TRADE": "true",
          "ALPACA_TOOLSETS": "account,stock-data,crypto-data,options-data,news"
        },
        "credential_variable_names": [
          "ALPACA_API_KEY",
          "ALPACA_SECRET_KEY"
        ]
      }
    }
  },
  {
    "id": "alpaca-hosted-paper",
    "name": "Alpaca (paper hosted)",
    "kind": "official_remote_mcp",
    "docs": "https://docs.alpaca.markets/us/docs/agentic",
    "endpoint": "https://paper-api.alpaca.markets/mcp",
    "setup": "Official Alpaca Trading MCP for paper accounts, separate from the local API-key server and from Alpaca Broker API for partners. Provider sign-in uses OAuth with client-specific settings. Paper trades are simulated; market-data plan limits still apply. This is a guide only until Pono-specific authentication compatibility is verified.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "remote_custom_connector",
      "requires": [
        "Your own Alpaca paper trading account",
        "Follow official client-specific sign-in settings; no Pono credential or account is provided",
        "Review account type, tool permissions, and data plan"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "alpaca-hosted-live",
    "name": "Alpaca (live hosted)",
    "kind": "official_remote_mcp",
    "docs": "https://docs.alpaca.markets/us/docs/agentic",
    "endpoint": "https://api.alpaca.markets/mcp",
    "setup": "Official Alpaca Trading MCP for live accounts, separate from the local API-key server and from Alpaca Broker API for partners. Provider sign-in uses OAuth with client-specific settings. Live orders can move real money; market-data plan limits still apply. This is a guide only until Pono-specific authentication compatibility is verified.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "remote_custom_connector",
      "requires": [
        "Your own Alpaca live trading account",
        "Follow official client-specific sign-in settings; no Pono credential or account is provided",
        "Review account type, tool permissions, and data plan"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "schwab",
    "name": "Charles Schwab",
    "kind": "official_api",
    "docs": "https://developer.schwab.com/products/trader-api--individual",
    "setup": "Use Trader API Individual; no official Hermes MCP verified.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_api",
      "requires": [
        "Schwab developer access and approved app",
        "Registered callback and provider OAuth"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "tradestation-mcp",
    "name": "TradeStation Hosted MCP",
    "kind": "official_remote_mcp",
    "docs": "https://www.tradestation.com/insights/2026/07/16/mcp-chatgpt/",
    "endpoint": "https://mcp.tradestation.com/v2/mcp",
    "setup": "Official TradeStation-hosted MCP can execute authorized orders with explicit TradeStation confirmation. Confirm existing access through TradeStation HUB; Hermes OAuth compatibility is unverified. For positions only use the separate local adapter.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "remote_custom_connector",
      "requires": [
        "Existing supported MCP access; confirm eligibility in TradeStation HUB",
        "Provider-owned OAuth approval; review requested broker capabilities"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "tradestation",
    "name": "TradeStation API / Positions",
    "kind": "official_api",
    "docs": "https://api.tradestation.com/docs/",
    "setup": "Optional Pono MCP reads one approved TradeStation account's position snapshot. SIM is the default; it has no order or market-data tools.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_api",
      "requires": [
        "Approved personal TradeStation API access; vendor advertises a funded account with a $10,000 minimum balance and no separate API subscription",
        "User-approved OAuth access token with ReadAccount; vendor app defaults may also include Trade. Request minimum permissions.",
        "Use your own account ID and Python environment; see TRADESTATION-SETUP.md"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "tradier",
    "name": "Tradier",
    "kind": "official_api",
    "docs": "https://docs.tradier.com/brokerage-api/overview/authentication",
    "setup": "Optional Pono local MCP reads quote snapshots from Tradier's official API. Start with sandbox. Tradier did not publish this adapter.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_api",
      "requires": [
        "Tradier account and provider-issued token kept out of chat and config values",
        "See the pono-connectors skill for the local Tradier Python MCP install and native stdio setup"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "etrade",
    "name": "E*TRADE",
    "kind": "official_api",
    "docs": "https://developer.etrade.com/getting-started",
    "setup": "Official API; use the sandbox before any account integration.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_api",
      "requires": [
        "Developer registration and consumer key",
        "Provider OAuth authorization"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "robinhood",
    "name": "Robinhood",
    "kind": "official_remote_mcp",
    "docs": "https://robinhood.com/us/en/support/articles/agentic-trading-overview/",
    "setup": "Official Robinhood Trading MCP, published for Streamable HTTP clients including Codex and Claude. It can read details from all Robinhood accounts and trade only in the separate Agentic account. Check eligibility and permissions in Robinhood; Hermes compatibility is unverified.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_hosted_mcp",
      "requires": [
        "Existing supported Robinhood setup; a separate Agentic account is required for trading",
        "Review broad read access to account numbers, holdings, balances and order history",
        "Provider OAuth requires an agent-registered client; Hermes compatibility and registration are unverified"
      ],
      "connection_requires_user_approval": true
    },
    "endpoint": "https://agent.robinhood.com/mcp/trading"
  },
  {
    "id": "fidelity",
    "name": "Fidelity",
    "kind": "provider_authorization_only",
    "docs": "https://www.fidelity.com/security/fidelity-access-data-security",
    "setup": "Fidelity Access authorizes eligible third parties. No direct retail brokerage API or official MCP was verified; use a user-exported file instead.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "authorized_third_party",
      "requires": [
        "Provider-supported authorized third party, or a user-controlled export"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "coinbase-mcp",
    "name": "Coinbase Hosted MCP",
    "kind": "official_remote_mcp",
    "docs": "https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/coinbase-mcp",
    "endpoint": "https://agents.coinbase.com/mcp",
    "setup": "Official OAuth MCP. Coinbase lists Hermes, but approval of this Pono fork is unverified. It may expose reads, orders, portfolio transfers and paid x402 data subject to Coinbase permissions.",
    "wizard": {
      "kind": "remote_custom_connector",
      "requires": [
        "Existing eligible Coinbase account and approved client",
        "Review trading, portfolio transfers and paid-data permissions; no spend or trade is authorized by setup alone"
      ],
      "connection_requires_user_approval": true
    },
    "state": "setup_guide_only"
  },
  {
    "id": "coinbase",
    "name": "Coinbase Advanced",
    "kind": "official_api",
    "docs": "https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/overview",
    "setup": "Official Advanced Trade API; confirm user and regional access, and use view-only permissions for research.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_api",
      "requires": [
        "Coinbase account",
        "CDP credentials with view-only permissions"
      ],
      "connection_requires_user_approval": true
    }
  },
  {
    "id": "kraken-mcp",
    "name": "Kraken Market Data MCP",
    "kind": "official_local_mcp",
    "docs": "https://docs.kraken.com/home/mcp",
    "setup": "Official local Kraken MCP with only the public market scope. No credentials, feedback, live trades or futures toolset in this draft. Public does not mean redistributable.",
    "wizard": {
      "kind": "local_stdio",
      "requires": [
        "Install the official kraken-mcp binary yourself",
        "Select the executable's absolute local path",
        "Public exchange data is not a CME or futures feed"
      ],
      "connection_requires_user_approval": true
    },
    "state": "setup_guide_only"
  },
  {
    "id": "kraken",
    "name": "Kraken",
    "kind": "official_api",
    "docs": "https://docs.kraken.com/exchange/guides/overview",
    "setup": "Official exchange API; public data and user-authorized account access are separate. Do not treat either as an official Hermes MCP.",
    "state": "setup_guide_only",
    "wizard": {
      "kind": "vendor_api",
      "requires": [
        "Public market data does not need an account key",
        "Use provider-granted query-only privileges for private research"
      ],
      "connection_requires_user_approval": true
    }
  }
] as const

export function connectorSetupPreset(id: string | null) {
  if (id !== 'tradingview' && id !== 'ibkr' && id !== 'webull' && id !== 'alpaca' && id !== 'tastytrade' && id !== 'tradier' && id !== 'tradovate' && id !== 'topstepx' && id !== 'tradestation' && id !== 'tradestation-mcp' && id !== 'robinhood' && id !== 'coinbase-mcp' && id !== 'kraken-mcp') return null
  return connectorSetupData.find(provider => provider.id === id) ?? null
}

export function connectorSetupRoute(id: string) {
  return connectorSetupPreset(id) ? `/capabilities?tab=connectors&ponoSetup=${id}` : null
}

export function connectorSetupDraft(id: string | null) {
  const provider = connectorSetupPreset(id)
  if (!provider) return undefined
  if (provider.id === 'kraken-mcp') {
    return { name: 'pono-kraken-mcp', transport: 'stdio' as const, command: '',
      args: [{ id: -1, value: '-s' }, { id: -2, value: 'market' }] }
  }
  if (provider.id === 'ibkr') {
    return { name: `pono-${provider.id}`, url: provider.endpoint, transport: 'http' } as const
  }
  if ('endpoint' in provider) {
    return { name: `pono-${provider.id}`, url: provider.endpoint, transport: 'http', auth: 'oauth' } as const
  }
  if (provider.id === 'tradestation') {
    return {
      name: 'pono-tradestation', transport: 'stdio' as const, command: '',
      args: [{ id: -1, value: '' }],
      env: [{ id: -1, key: 'PONO_TRADESTATION_ENV', value: 'sim' }]
    }
  }
  if (provider.id === 'topstepx') {
    return {
      name: 'pono-topstepx', transport: 'stdio' as const, command: '',
      args: [{ id: -1, value: '' }]
    }
  }
  if (provider.id === 'tradier' || provider.id === 'tradovate') {
    const tradier = provider.id === 'tradier'
    return {
      name: `pono-${provider.id}`, transport: 'stdio' as const, command: '',
      args: [{ id: -1, value: '' }],
      env: [{ id: -1, key: tradier ? 'PONO_TRADIER_ENV' : 'PONO_TRADOVATE_ENV', value: tradier ? 'sandbox' : 'demo' }]
    }
  }
  if (provider.id !== 'alpaca' && provider.id !== 'tastytrade') return undefined
  const example = provider.wizard.example
  return {
    name: `pono-${provider.id}`, transport: 'stdio', command: example.command,
    args: example.args.map((value, id) => ({ id: -(id + 1), value: provider.id === 'tastytrade' ? '' : value })),
    env: Object.entries(example.fixed_environment).map(([key, value], id) => ({ id: -(id + 1), key, value }))
  } as const
}

function localPath(path: string) {
  const normalized = path.trim().replaceAll('\\', '/')
  const absolute = /^[A-Za-z]:\//.test(normalized) || (normalized.startsWith('/') && !normalized.startsWith('//'))
  if (!absolute || normalized.split('/').includes('..') ||
      Array.from(normalized).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null
  return normalized
}

export function tastytradeLocalEntryReady(path: string) {
  return localPath(path)?.endsWith('/dist/index.js') ?? false
}

// Match the saved env map, including passthrough rows (which otherwise overwrite
// explicit env values). Reject case variants too: Windows environment keys are
// case-insensitive. Ordinary custom connector setup is not affected.
export function tastytradeSandboxDraftReady(draft: {
  transport: string
  args: readonly { value: string }[]
  env: readonly { key: string; value: string }[]
  passthrough: readonly { value: string }[]
}) {
  if (draft.transport !== 'stdio' || !tastytradeLocalEntryReady(draft.args[0]?.value ?? '')) return false
  const provider = connectorSetupData.find(item => item.id === 'tastytrade')
  if (!provider) return false
  const fixed = provider.wizard.example.fixed_environment
  return Object.entries(fixed).every(([key, value]) => {
    const matches = draft.env.filter(row => row.key.trim().toUpperCase() === key)
    return matches.length === 1 && matches[0].key.trim() === key && matches[0].value === value &&
      !draft.passthrough.some(row => row.value.trim().toUpperCase() === key)
  })
}

export function ponoLocalAdapterScript(id: string | undefined) {
  if (id === 'pono-tradier') return 'tradier_market.py'
  if (id === 'pono-tradovate') return 'tradovate_positions.py'
  if (id === 'pono-topstepx') return 'topstepx_positions.py'
  if (id === 'pono-tradestation') return 'tradestation_positions.py'
  return undefined
}

export function ponoLocalAdapterReady(command: string, args: readonly string[], script: string) {
  const executable = localPath(command)?.split('/').pop()
  const argument = args.length === 1 ? localPath(args[0] ?? '') : null
  return !!executable && /^python(?:3(?:\.[0-9]+)?)?(?:\.exe)?$/i.test(executable) &&
    (argument?.endsWith(`/${script}`) ?? false)
}


export function krakenMarketDraftReady(command: string, args: readonly string[]) {
  const basename = localPath(command)?.split('/').pop()
  return (basename === 'kraken-mcp' || basename === 'kraken-mcp.exe') &&
    args.length === 2 && args[0] === '-s' && args[1] === 'market'
}
