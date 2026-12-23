# TradeStation: optional Pono position snapshot MCP

This is a local Pono adapter to TradeStation's official
[Get Positions v3 API](https://api.tradestation.com/docs/specification/#tag/Brokerage/operation/GetPositions),
not a TradeStation-published MCP. Confirm you have an eligible brokerage
account, approved API access, and a user-authorized OAuth access token with
the [ReadAccount scope](https://api.tradestation.com/docs/fundamentals/authentication/scopes/).
TradeStation's [personal API program](https://www.tradestation.com/ai-api/) advertises
a funded account with a $10,000 minimum balance and no separate API subscription.
Default app scopes may include Trade; request minimum user-approved permissions.
Brokerage and entitlement terms apply. Pono does not create accounts, fund them,
or apply for access.

For the separate [official hosted TradeStation MCP](https://www.tradestation.com/insights/2026/07/16/mcp-chatgpt/),
confirm existing supported access in TradeStation HUB. The native hosted draft
uses `https://mcp.tradestation.com/v2/mcp` and provider OAuth, not this token or script.
Hermes interoperability is unverified; vendor consent and explicit native Save
are separate. This local adapter exposes no order tools.

1. Install the optional pinned MCP SDK from `tradier_market_requirements.txt`
   in a user-owned Python environment. Keep `tradier_market.py` and
   `tradestation_positions.py` adjacent as shipped.
2. Open **Configure TradeStation API / Positions in Hermes**. Select your existing absolute
   Python executable, and enter the absolute path to `tradestation_positions.py`
   as its sole argument. The packaged paths are under
   `resources/pono-connectors/scripts` (macOS: `Contents/Resources`).
3. Use native environment passthrough by name only for your approved
   `PONO_TRADESTATION_ACCOUNT_ID` and existing `PONO_TRADESTATION_TOKEN`.
   Confirm these belong to the same environment. The default is `sim`
   (`https://sim-api.tradestation.com/v3/`); choose `live`
   (`https://api.tradestation.com/v3/`) only explicitly. No credential
   lookup, issue, renewal, or persistence is implemented.
4. Save explicitly. Starting the tool process does not contact TradeStation.
   Only invoking `tradestation_account_positions` calls the fixed HTTPS
   GET path for the configured account. The resulting position snapshot may
   be visible to your selected model. The adapter has no order, market-data,
   or account-management tools.
