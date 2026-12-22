"""Optional local Pono MCP for one explicitly configured TopstepX account."""
import json
import os
import re
from urllib.error import HTTPError, URLError
from urllib.request import Request

from tradier_market import MAX_BYTES, OPENER, TOKEN, numeric

BASE = "https://api.topstepx.com/api/"
ACCOUNT = re.compile(r"[1-9][0-9]{0,18}")
CONTRACT = re.compile(r"[A-Z0-9][A-Z0-9.\-]{0,63}", re.ASCII)
MAX_ID = 2**63 - 1


def same_account(value, account_id):
    return type(value) is int and value == account_id


def positions(*, environ=None, opener=OPENER):
    """Read scoped positions without authentication, renewal, or order endpoints."""
    env = os.environ if environ is None else environ
    raw_id = env.get("PONO_TOPSTEPX_ACCOUNT_ID", "")
    token = env.get("PONO_TOPSTEPX_TOKEN", "")
    if not ACCOUNT.fullmatch(raw_id) or int(raw_id) > MAX_ID or not TOKEN.fullmatch(token):
        return {"ok": False, "error": "Configure the approved TopstepX account ID and session token locally."}
    account = int(raw_id)
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json", "Content-Type": "application/json"}

    def query(endpoint, params, field):
        request = Request(BASE + endpoint, headers=headers,
                          data=json.dumps(params).encode("ascii"), method="POST")
        with opener.open(request, timeout=8) as response:
            raw = response.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError
        body = json.loads(raw)
        if (not isinstance(body, dict) or body.get("success") is not True or
                type(body.get("errorCode")) is not int or body["errorCode"] != 0):
            raise ValueError
        rows = body.get(field)
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            raise ValueError
        return rows

    try:
        accounts = query("Account/search", {"onlyActiveAccounts": True}, "accounts")
        if not any(same_account(row.get("id"), account) for row in accounts):
            return {"ok": False, "error": "The configured account was not returned in the active account list."}
        rows = query("Position/searchOpen", {"accountId": account}, "positions")
        projected = []
        for row in rows:
            contract = row.get("contractId")
            size = row.get("size")
            side_code = row.get("type")
            if (not same_account(row.get("accountId"), account) or not isinstance(contract, str) or
                    not CONTRACT.fullmatch(contract) or type(size) is not int or not 1 <= size < 2**31 or
                    type(side_code) is not int or side_code not in {1, 2}):
                raise ValueError
            projected.append({"contract_id": contract, "size": size, "side_code": side_code, "side": {1: "long", 2: "short"}[side_code],
                              "average_price": numeric(row.get("averagePrice"))})
    except HTTPError as error:
        if error.code in {401, 403}:
            return {"ok": False, "error": "TopstepX denied access. Verify API entitlement and session-token expiry."}
        return {"ok": False, "error": "TopstepX position snapshot failed. Check access or provider status."}
    except (URLError, OSError, UnicodeError, ValueError, TypeError):
        return {"ok": False, "error": "TopstepX position snapshot failed. Check access or provider status."}
    return {"ok": True, "source": "TopstepX ProjectX Gateway API",
            "status": "broker_snapshot_not_streaming", "positions": projected}


def main():
    from mcp.server.fastmcp import FastMCP

    server = FastMCP("PonoTrading TopstepX Positions")

    @server.tool()
    def topstepx_account_positions() -> str:
        """Read open positions for the one configured TopstepX account. No order or market-data tools."""
        return json.dumps(positions(), ensure_ascii=True)

    server.run(transport="stdio")


if __name__ == "__main__":
    main()
