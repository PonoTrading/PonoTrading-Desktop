"""Optional local Pono MCP for official Tradier market quote snapshots."""
import json
import math
import os
import re
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

BASES = {
    "sandbox": "https://sandbox.tradier.com/v1/",
    "production": "https://api.tradier.com/v1/",
}
SYMBOL = re.compile(r"[A-Z][A-Z0-9.\-]{0,30}")
TOKEN = re.compile(r"[A-Za-z0-9._~+/=-]{16,2048}")
FIELDS = ("last", "bid", "ask", "open", "high", "low", "close", "volume",
          "trade_date", "bid_date", "ask_date")
MAX_BYTES = 256 * 1024


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


# No automatic proxy configuration or redirects outside the fixed vendor origin.
OPENER = build_opener(ProxyHandler({}), NoRedirect())


def numeric(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if abs(value) > 10**18 or not math.isfinite(value):
        return None
    return value


def quotes(symbols, *, environ=None, opener=OPENER):
    """Fetch one bounded read-only snapshot. No account or order endpoints."""
    if (not isinstance(symbols, list) or not 1 <= len(symbols) <= 20 or
            any(not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol) for symbol in symbols)):
        return {"ok": False, "error": "Use 1–20 uppercase Tradier symbols, such as SPY or AAPL."}
    symbols = list(dict.fromkeys(symbols))
    if environ is None:
        environ = os.environ
    environment = environ.get("PONO_TRADIER_ENV", "sandbox")
    token = environ.get("PONO_TRADIER_TOKEN", "")
    if environment not in BASES:
        return {"ok": False, "error": "Set PONO_TRADIER_ENV to sandbox or production."}
    if not TOKEN.fullmatch(token):
        return {"ok": False, "error": "Configure a valid Tradier token via the local credential environment."}
    request = Request(BASES[environment] + "markets/quotes?" + urlencode({"symbols": ",".join(symbols)}),
                      headers={"Authorization": "Bearer " + token, "Accept": "application/json"}, method="GET")
    try:
        with opener.open(request, timeout=8) as response:
            payload = response.read(MAX_BYTES + 1)
        if len(payload) > MAX_BYTES:
            raise ValueError
        root = json.loads(payload)
        quote = root["quotes"]
        rows = None if quote is None else quote["quote"]
        if rows is None:
            rows = []
        if isinstance(rows, dict):
            rows = [rows]
        if not isinstance(rows, list):
            raise ValueError
    except (URLError, OSError, UnicodeError, ValueError, KeyError, TypeError):
        return {"ok": False, "error": "Tradier quote fetch failed. Check access, environment, or provider status."}
    result = {}
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("symbol"), str) or row["symbol"] not in symbols:
            continue
        result.setdefault(row["symbol"], {field: numeric(row.get(field)) for field in FIELDS})
    return {"ok": True, "source": "Tradier Brokerage API", "environment": environment,
            "timeliness": "sandbox_delayed" if environment == "sandbox" else "entitlement_dependent",
            "quotes": [{"symbol": symbol, **result[symbol]} for symbol in symbols if symbol in result],
            "missing": [symbol for symbol in symbols if symbol not in result]}


def main():
    from mcp.server.fastmcp import FastMCP

    server = FastMCP("PonoTrading Tradier Market Quotes")

    @server.tool()
    def tradier_market_quotes(symbols: list[str]) -> str:
        """Read a market quote snapshot for at most 20 uppercase symbols. No account data or orders."""
        return json.dumps(quotes(symbols), ensure_ascii=True)

    server.run(transport="stdio")


if __name__ == "__main__":
    main()
