"""Optional local Pono MCP for one user-selected Tradovate account's positions."""
import json
import os
import re
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request

from tradier_market import MAX_BYTES, OPENER, TOKEN, numeric

BASES = {
    "demo": "https://demo.tradovateapi.com/v1/",
    "live": "https://live.tradovateapi.com/v1/",
}
ACCOUNT = re.compile(r"[1-9][0-9]{0,18}")
MAX_ID = 2**63 - 1


def exact_id(value, expect=None):
    return type(value) is int and 1 <= value <= MAX_ID and (expect is None or value == expect)


def positions(*, environ=None, opener=OPENER):
    """Verify configured account membership and project only its open positions."""
    env = os.environ if environ is None else environ
    environment = env.get("PONO_TRADOVATE_ENV", "demo")
    raw_id = env.get("PONO_TRADOVATE_ACCOUNT_ID", "")
    token = env.get("PONO_TRADOVATE_TOKEN", "")
    if environment not in BASES:
        return {"ok": False, "error": "Set PONO_TRADOVATE_ENV to demo or live."}
    if not ACCOUNT.fullmatch(raw_id) or int(raw_id) > MAX_ID or not TOKEN.fullmatch(token):
        return {"ok": False, "error": "Configure the approved account ID and token in the local environment."}
    account_id = int(raw_id)
    headers = {"Accept": "application/json", "Authorization": "Bearer " + token}

    def get(path):
        request = Request(BASES[environment] + path, headers=headers, method="GET")
        with opener.open(request, timeout=8) as response:
            body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError
        rows = json.loads(body)
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            raise ValueError
        return rows

    try:
        accounts = get("account/list")
        if not any(exact_id(row.get("id"), account_id) and row.get("active") is not False for row in accounts):
            return {"ok": False, "error": "The configured account was not found as active in this environment."}
        rows = get("position/deps?" + urlencode({"masterid": account_id}))
        projected = []
        for row in rows:
            if not exact_id(row.get("accountId"), account_id) or not exact_id(row.get("contractId")):
                raise ValueError
            quantity = row.get("netPos")
            if type(quantity) is not int or not -(2**31) <= quantity < 2**31:
                raise ValueError
            if quantity:
                projected.append({"contract_id": row["contractId"], "net_position": quantity,
                                  "net_price": numeric(row.get("netPrice"))})
    except HTTPError as error:
        if error.code in {401, 403}:
            return {"ok": False, "error": "Tradovate denied read access. Check token expiry, scope and environment."}
        return {"ok": False, "error": "Tradovate position fetch failed. Check access or provider status."}
    except (URLError, OSError, UnicodeError, ValueError, TypeError):
        return {"ok": False, "error": "Tradovate position fetch failed. Check access or provider status."}
    return {"ok": True, "source": "Tradovate API", "environment": environment,
            "status": "broker_snapshot_not_streaming", "positions": projected}


def main():
    from mcp.server.fastmcp import FastMCP

    server = FastMCP("PonoTrading Tradovate Account Positions")

    @server.tool()
    def tradovate_account_positions() -> str:
        """Read open positions for the user-configured account, with no order or market-data tools."""
        return json.dumps(positions(), ensure_ascii=True)

    server.run(transport="stdio")


if __name__ == "__main__":
    main()
