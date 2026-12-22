---
name: pono-connectors
description: Find official connection setup instructions for TradingView, Webull, Interactive Brokers, tastytrade, and futures providers. Offline catalog only.
---

# PonoTrading connector setup

Run `python3 <skill-directory>/scripts/catalog.py` for all providers, or pass a
provider ID such as `tradingview` to see one official setup guide. Show the
provider name, type, and official docs link. The optional endpoint is a public
configuration value, not a link to visit or assurance that Hermes supports the
provider's authentication flow. All entries are setup guides, not connections.

Tell the user whether they are looking at official hosted MCP, official local
MCP, or API documentation. Do not imply any provider account, quote entitlement,
market data, or use of Pono-hosted data comes with this app. No community
package is advertised as official. Fee and access details can change; check
the provider docs before enabling anything.

To print a copyable setup command for an explicit user choice, use the
`terminal` tool with `python3 <skill-directory>/scripts/catalog.py tradingview --hermes-setup`.
This combines the [official TradingView OAuth endpoint](https://www.tradingview.com/mcp/docs/)
with documented [Hermes CLI syntax](https://hermes-agent.nousresearch.com/marketplace/by/vid-io).
The same command is available for `webull --hermes-setup` using
[Webull's documented OAuth flow](https://developer.webull.com/apis/docs/AI-friendly-Resources/mcp/).
Before sharing a command, explain that it opens an authorization flow, can expose
account data, and ask which provider the user intends to set up. For Webull research, start with Non-Trading access. Any additional capabilities
are separate, explicitly user-configured in native permissions, and subject to
provider terms.
The user runs it under their intended local Hermes profile, after confirming
`hermes mcp add --help` supports the flags in that build. This output is a
template, not a verified sign-in or a launcher. Do not run it on their behalf.
For any provider, `catalog.py <id> --wizard` prints official entry points,
prerequisites, and (where applicable) the endpoint or launch template. IBKR
provides a public custom connector URL and provider-side sign-in, but this
review does not verify the exact native Hermes auth handshake. Configure via
Hermes's own custom connector UI only if its authorization matches IBKR's
official flow. For tastytrade, download/build the tagged official release as
its maintainers document (`npm ci` and `npm run build` from its checkout),
use its built Node stdio entry in a sandbox profile, and supply credentials
through the parent process's secure credential mechanism; do not paste them
into config, chat, or a generated command. The wizard has no credential
inputs. Vendor API wizard entries are prerequisites for a separate adapter,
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
