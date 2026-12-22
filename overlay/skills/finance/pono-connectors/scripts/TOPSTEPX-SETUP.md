# TopstepX: optional Pono local positions MCP

This is a Pono adapter to the [official TopstepX / ProjectX Gateway API](https://gateway.docs.projectx.com/),
not a vendor-published MCP. Start on your own personal device.
[Topstep's API access and device rules](https://help.topstep.com/en/articles/11187768-topstepx-api-access)
require separate paid API access and allow private-server read-only analytics
and copies of your own positions, fills, and P&L. Trading and order
transmission must originate on your personal device, not a remote server.
This adapter only reads positions. Confirm account eligibility, authorization,
and any model/data-sharing terms before connecting; this package does not
certify eligibility.

1. Install `tradier_market_requirements.txt` into your own isolated Python
   environment. The two Python files must stay together as distributed.
2. In native Hermes Add MCP, choose stdio. Use the absolute Python executable
   from that environment and the absolute path to `topstepx_positions.py`
   as its sole argument.
3. Set `PONO_TOPSTEPX_ACCOUNT_ID` (positive numeric account ID) and
   `PONO_TOPSTEPX_TOKEN` (your already valid, provider-issued bearer session
   token) in the local credential environment. Use native passthrough by
   name only. Never paste token values into chat, repo or MCP config.
   This adapter never obtains, renews, or stores a token. Replace expired
   values securely and outside this adapter.
4. Review and save explicitly. The process makes no network call at startup.
   The only tool, `topstepx_account_positions`, uses the vendor's documented
   read-only searches, which use POST despite being reads:
   [Account/search](https://gateway.docs.projectx.com/docs/api-reference/account/search-accounts/)
   (active accounts only) and
   [Position/searchOpen](https://gateway.docs.projectx.com/docs/api-reference/positions/search-open-positions/)
   (one selected account).
   No other endpoint is available to the tool. It returns only contract,
   size, direction, verified vendor side code and average price; those details may be shared
   with the selected model if you invoke the tool.

[Official side-code enum](https://gateway.docs.projectx.com/docs/realtime/) maps 1 to long and 2 to short.
