---
name: pono-connectors
description: Find official connection setup instructions for TradingView, Webull, Interactive Brokers, tastytrade, and futures providers. Offline catalog only.
---

# PonoTrading connector setup

Run `python3 <skill-directory>/scripts/catalog.py` for all providers, or pass a
provider ID such as `webull` to see one official setup guide. Show the
provider name, type, and official docs link. The optional endpoint is a public
configuration value, not a link to visit or assurance that Hermes supports the
provider's authentication flow. All entries are setup guides, not connections.

Tell the user whether they are looking at official hosted MCP, official local
MCP, or API documentation. Do not imply any provider account, quote entitlement,
market data, or use of Pono-hosted data comes with this app. No community
package is advertised as official. Fee and access details can change; check
the provider docs before enabling anything.

TradingView is an optional personal connector discovery entry. Selecting Configure
opens the ordinary Hermes Add server form with the [official Streamable HTTP
endpoint and OAuth](https://www.tradingview.com/mcp/docs/), without writing
configuration or authorizing an account until you choose the normal Save and
provider authorization steps. This is not a verified Pono sign-in or endorsement.
Its [MCP terms](https://www.tradingview.com/mcp/docs/#terms-of-use) limit use to
individual personal queries, not shared access, business, team or work research,
bulk data collection, redistribution, or automated trading. No Pono-hosted data
feed or shared connection is included. Generic Hermes MCP settings remain unchanged;
rights-cleared local file import is separate.

For Webull, `python3 <skill-directory>/scripts/catalog.py webull --hermes-setup`
prints a template using [Webull's documented OAuth flow](https://developer.webull.com/apis/docs/AI-friendly-Resources/mcp/).
Non-Trading access does not execute orders but can include watchlist edits;
Trading access generates trade instructions. The hosted MCP uses Webull App
market-data entitlements (not OpenAPI subscriptions); accounts and permission
levels are chosen at the provider. You decide what to authorize. Connector
presets are never automatically assigned to specialists.

The separate [Webull OpenAPI local MCP](https://github.com/webull-inc/webull-openapi-mcp)
is maintained by Webull under Apache-2.0. It is a guide-only card, not an
installed package or native draft. The vendor documents `uvx webull-openapi-mcp serve`,
personal OpenAPI credentials, mobile 2FA, UAT by default, and
`WEBULL_TOOLSETS=account,market-data` for research. Review the provider's license,
disclaimer, API approval and data subscription before setting it up yourself.
Do not confuse those OpenAPI credentials/entitlements with hosted OAuth.
Before sharing a command, explain that it opens an authorization flow, can expose
account data, and ask which provider the user intends to set up. For Webull research, start with Non-Trading access. Any additional capabilities
are separate, explicitly user-configured in native permissions, and subject to
provider terms.
The user runs it under their intended local Hermes profile, after confirming
`hermes mcp add --help` supports the flags in that build. This output is a
template, not a verified sign-in or a launcher. Do not run it on their behalf.
For any provider, `catalog.py <id> --wizard` prints official entry points,
prerequisites, and (where applicable) the endpoint or launch template. IBKR
provides a public custom connector URL and provider-side sign-in. Its
[official FAQ](https://www.interactivebrokers.com/support/faq/content/connecting-ibkr-account-ai-platform-1437187133)
distinguishes Review & Approve (trade instructions require the user's own
submission in IBKR) from optional Autonomous Trading (eligible, separately
funded AI Partition; orders can execute without individual review). Access to
market data depends on account entitlement. This review does not verify the
exact native Hermes auth handshake. Configure via
Hermes's own custom connector UI only if its authorization matches IBKR's
official flow. For tastytrade, download/build the tagged official release as
its maintainers document (`npm ci` and `npm run build` from its checkout),
use its built Node stdio entry in a sandbox profile, and supply credentials
through the parent process's secure credential mechanism; do not paste them
into config, chat, or a generated command. The wizard has no credential
inputs. The [official source](https://github.com/tastytrade/tastytrade-mcp)
is MIT for software and separately licensed in NOTICE for bundled documentation;
retain both if distributing it. It is a user-managed local stdio process, not
a hosted endpoint or a published npm package or image. The named sandbox draft
sets `TASTYTRADE_ENV=sandbox`, `TASTYTRADE_READ_ONLY=1` and
`TASTYTRADE_API_URL=https://api.cert.tastyworks.com` explicitly, because the
[provider's URL override](https://github.com/tastytrade/tastytrade-mcp/blob/v1.1.1/README.md#choosing-an-environment)
takes precedence over the environment selector (the
[official sandbox base URL](https://developer.tastytrade.com/docs/sandbox/) is distinct
from production). Keep these settings unchanged in the guided draft; use the ordinary
custom connector form if you intentionally want a different environment. Before
using brokerage tools, check the startup endpoint and MCP initialize instructions, and
verify that tools/list excludes write/destructive capabilities; discovery needs no
broker account request. This draft is not a runtime attestation of a user-built
binary or a later-edited configuration. On Windows, the assembled Hermes launcher reconciles differently cased ASCII
source names before applying explicitly configured environment values. As with any
connector, verify the provider's reported environment at startup. The server otherwise defaults to production and sandbox
REST market data and market metrics are unavailable. [API terms](https://assets.tastyworks.com/production/documents/USA/open_api_terms_and_conditions.pdf)
require approval for third-party software/API integrators and restrict bulk
collection, storage and redistribution. User-managed official MCP does not
establish approval for a Pono-bundled API integration. No installer, credential
capture, or Pono-hosted account or data is supplied.

[Alpaca documents hosted Trading MCP](https://docs.alpaca.markets/us/docs/agentic):
paper `https://paper-api.alpaca.markets/mcp` and live
`https://api.alpaca.markets/mcp`. These guide-only options use client-specific
OAuth sign-in and differ from the existing local API-key server and the
Broker API partner program. Paper trades are simulated; live orders use real
money; market-data plan and access rules apply. No native compatibility or
credentials are assumed. Follow the official instructions for your client.

Vendor API wizard entries are prerequisites for a separate adapter,
not MCPs, and do not authorize market-data use or fees.

Only the user should authorize through their provider or an approved
credential UI. Do not solicit or print credentials, write MCP config, install
packages, launch provider authentication, connect to a provider, pass private
financial data to a model, or expose execution tools. For a future research-mode integration, show explicit scopes and respect provider entitlements. Use native Hermes permissions and vendor-specific consent; an annotation alone is not enforcement. This skill does not change general Hermes features or permissions. If the client or provider cannot bound
the granted access appropriately, keep it unconnected and use user-exported
CSV for local analysis. Revoke authorization in the vendor's account UI
if the user wants to remove a previously granted external connection.

For this source version, the CLI performs no network requests and writes no
configuration. The user's installed Hermes connector manager and vendor flow
would need separate compatibility and consent testing before any live use.

## Tradier: optional working Pono local MCP, quotes only

This is a Pono adapter to Tradier's official [Get Quotes API](https://docs.tradier.com/brokerage-api/markets/get-quotes),
not a Tradier-published MCP. It offers one read-only market quote snapshot
tool. No account, position, balance, history, or order endpoints are installed
by this adapter. Quote data is from the user's own entitlement; keep research
within the provider's terms. Sandbox quotes are delayed.

1. If you choose to set it up, create an isolated Python virtual environment
   and install from `scripts/tradier_market_requirements.txt`. Use the absolute
   path to that environment's Python executable in the native Add MCP form
   with stdio transport. Set its sole argument to the absolute path to
   `scripts/tradier_market.py`.
2. Configure `PONO_TRADIER_TOKEN` through your local credential environment
   and use native environment passthrough by name only. Never paste the
   value into chat, repository, MCP JSON, or a log.
3. Leave `PONO_TRADIER_ENV` unset or set it to `sandbox` (default). Only choose
   `production` if you have separately confirmed eligible production access
   and want to use it. The adapter only calls the corresponding fixed
   [official endpoint](https://docs.tradier.com/brokerage-api/overview/endpoints).
4. Review and click native Save yourself. Hermes can probe by starting the
   process; it makes no provider calls until the quote tool is invoked.

## NinjaTrader / Tradovate: optional local account-positions MCP

This is a Pono adapter, not a vendor-published MCP. Official vendor sources:
[demo/live REST partitions](https://github.com/tradovate/example-api-faq/blob/680ca88422d211f0d7f20849780df535d6693848/docs/HowIsTheTradovateApiPartitioned.md),
[account list and bearer tutorial](https://github.com/tradovate/example-api-js/tree/f139d412b32f78ce19e316ecfc16ef729571fe9d/tutorial/Access/EX-1-Simple-Request),
and [account-scoped position endpoint/schema](https://github.com/tradovate/example-api-csharp-trading/blob/e427380468911525bd032a0b1364c2af4981b8ac/swagger/services.swagger.yaml#L2650-L2672).

1. Confirm your own [Tradovate API eligibility](https://support.ninjatrader.com/s/article/Tradovate-API-Access?language=en_US),
   the correct environment, and the token's right to read your chosen account.
   Use a provider-approved access token, never a website session cookie,
   password, client secret or market-data token. This adapter does not obtain,
   refresh, validate remotely, or store tokens. Update an expired token in your
   credential environment yourself.
2. Install the same optional pinned MCP SDK requirements used by the Tradier
   adapter in your own isolated Python environment. In native Hermes Add MCP,
   choose stdio, enter its absolute Python executable, and use the absolute
   path to `scripts/tradovate_positions.py` as the sole argument. Keep both
   rollout scripts together as distributed.
3. Configure `PONO_TRADOVATE_ACCOUNT_ID` (the positive numeric account ID) and
   `PONO_TRADOVATE_TOKEN` in the local environment and pass through their names.
   `PONO_TRADOVATE_ENV` defaults to `demo`; choose `live` explicitly only if
   intended and authorized. Do not place values in chat or committed config.
4. On tool invocation only, the adapter verifies account membership, then
   queries only that account's positions with GET. The tool can share contract
   identifiers, net quantities and average net prices with your selected
   model, so only invoke it if appropriate. It never returns account
   identifiers or discovers market data, cash balances, orders, or fills.


The Tradier and Tradovate provider cards offer a native **Configure** draft.
It fills the transport and sandbox/demo selector, but waits for the absolute
Python executable and matching adapter script paths. Path checks are local
syntax checks, not filesystem verification; select Python from the environment
where you installed the SDK and an existing copy of the intended adapter.
The Hermes MCP client optionally ships its own SDK (upstream v1.0.0 declares
`mcp==2.3.0` in its MCP extra); it is not a guarantee that the adapter's tested
`mcp==1.26.0` is present in the chosen external Python. Use the provided
requirements in a separate environment rather than changing Hermes's packages.
Opening the draft changes nothing. Explicit Save may initiate Hermes's normal
local probe, but the adapter does not call the vendor at startup.


## TopstepX: optional local positions MCP

See [TOPSTEPX-SETUP.md](scripts/TOPSTEPX-SETUP.md) for device rules,
paid API access and eligibility, and user-owned session token setup. The TopstepX **Configure**
draft supplies stdio only; you supply the paths to the existing Python SDK
environment and `topstepx_positions.py`. Start on your personal
device. Topstep allows private-server read-only analytics but requires
trading and order transmission to originate from your personal device. The packaged scripts live in
the app's `resources/pono-connectors/scripts` directory (on macOS,
`Contents/Resources/pono-connectors/scripts`). Nothing launches until you save
and Hermes performs its normal probe. The adapter calls the provider only
when you invoke the account-positions tool.

## TradeStation: optional account positions MCP

[Setup](scripts/TRADESTATION-SETUP.md) uses your own ReadAccount access token,
one approved account, and SIM by default. Configure opens a local stdio draft;
nothing launches before Save and the adapter does not contact TradeStation
until the positions tool is invoked.

## Robinhood: official hosted Trading MCP

[Robinhood's instructions](https://robinhood.com/us/en/support/articles/agentic-trading-overview/)
list `https://agent.robinhood.com/mcp/trading` for Streamable HTTP, including
Codex and Claude. [Robinhood engineering documents OAuth and agent client registration](https://robinhood.com/us/en/careers/tech-blog/the-day-we-let-agents-trade/).
Configure prefills the HTTPS URL and OAuth; Hermes compatibility and client
registration are unverified. Review permissions before explicit Save. Robinhood
describes broad read access across accounts, including numbers, positions,
balances and transactions. Once authorized, the connector can place, modify, or cancel orders
in the dedicated Agentic account without per-trade confirmation. This setup never creates or funds that account or sends an order.

## Kraken and Coinbase official MCPs

[Kraken's official local MCP](https://docs.kraken.com/home/mcp) is an optional
user-installed executable. Select your existing absolute `kraken-mcp` path
in Configure; the preset runs only `-s market`, no credential passthrough,
paper, feedback, futures toolset, trading or installation by Pono. The
[MIT software license](https://github.com/krakenfx/kraken-cli) does not grant
market-data redistribution rights. This is not a CME data feed.

[Coinbase's official hosted MCP](https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/coinbase-mcp)
uses OAuth at `https://agents.coinbase.com/mcp`. Coinbase lists Hermes, but
client registration still requires Coinbase allowlisting; this Pono fork
is unverified. Review the Coinbase account, trading, portfolio transfer, and
paid x402 data permissions before saving or authorizing. Preparing the draft
does not create an account, connect it, spend funds, or trade. These are
separate from the existing Kraken and Coinbase Advanced API guides.
