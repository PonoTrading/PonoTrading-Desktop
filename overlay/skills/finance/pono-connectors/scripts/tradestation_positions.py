"""Optional local stdio MCP for one TradeStation position snapshot."""
from decimal import Decimal, InvalidOperation
import json
import os
import re
from urllib.error import HTTPError, URLError
from urllib.request import Request

from tradier_market import MAX_BYTES, OPENER, TOKEN

BASES = {"sim": "https://sim-api.tradestation.com/v3/",
         "live": "https://api.tradestation.com/v3/"}
ID = re.compile(r"[A-Za-z0-9]{1,32}")
SYMBOL = re.compile(r"[A-Za-z0-9@.$_/+ :\-]{1,64}")
NUMBER = re.compile(r"[+-]?[0-9]{1,18}(?:\.[0-9]{1,12})?")


def decimal_text(value):
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        return None
    value = str(value)
    if not NUMBER.fullmatch(value):
        return None
    try:
        return format(Decimal(value), "f")
    except InvalidOperation:
        return None


def positions(*, environ=None, opener=OPENER):
    env = os.environ if environ is None else environ
    mode = env.get("PONO_TRADESTATION_ENV", "sim")
    account = env.get("PONO_TRADESTATION_ACCOUNT_ID", "")
    token = env.get("PONO_TRADESTATION_TOKEN", "")
    if mode not in BASES or not ID.fullmatch(account) or not TOKEN.fullmatch(token):
        return {"ok": False, "error": "Set sim or live and configure your approved account ID and ReadAccount token locally."}
    request = Request(BASES[mode] + "brokerage/accounts/" + account + "/positions", method="GET",
                      headers={"Authorization": "Bearer " + token, "Accept": "application/json"})
    try:
        with opener.open(request, timeout=8) as response:
            raw = response.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError
        body = json.loads(raw)
        if not isinstance(body, dict) or body.get("Errors") not in ([], None):
            raise ValueError
        rows = body.get("Positions")
        if not isinstance(rows, list):
            raise ValueError
        result = []
        for row in rows:
            if not isinstance(row, dict) or row.get("AccountID") != account:
                raise ValueError
            symbol = row.get("Symbol")
            qty = decimal_text(row.get("Quantity"))
            side = row.get("LongShort")
            if (not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol) or qty is None or
                    side not in ("Long", "Short")):
                raise ValueError
            result.append({"symbol": symbol, "quantity": qty, "side": side.lower(),
                           "average_price": decimal_text(row.get("AveragePrice"))})
    except HTTPError as err:
        if err.code in (401, 403):
            return {"ok": False, "error": "TradeStation denied read access. Verify the account, API environment, token and ReadAccount scope."}
        return {"ok": False, "error": "TradeStation positions unavailable. Check access or provider status."}
    except (URLError, OSError, UnicodeError, ValueError, TypeError):
        return {"ok": False, "error": "TradeStation positions unavailable. Check access or provider status."}
    return {"ok": True, "source": "TradeStation Brokerage API", "environment": mode,
            "status": "broker_snapshot_not_streaming", "positions": result}


def main():
    from mcp.server.fastmcp import FastMCP
    server = FastMCP("PonoTrading TradeStation Positions")

    @server.tool()
    def tradestation_account_positions() -> str:
        """Read one configured TradeStation account's positions; no order or market-data tools."""
        return json.dumps(positions(), ensure_ascii=True)

    server.run(transport="stdio")


if __name__ == "__main__":
    main()
