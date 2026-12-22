import io
import json
from pathlib import Path
import sys
import unittest
from urllib.error import HTTPError

scripts = Path(__file__).resolve().parents[2] / "skills/finance/pono-connectors/scripts"
sys.path.insert(0, str(scripts))
try:
    import topstepx_positions as adapter
finally:
    sys.path.remove(str(scripts))

TOKEN = "synthetic_topstepx_token_1234"
ENV = {"PONO_TOPSTEPX_TOKEN": TOKEN, "PONO_TOPSTEPX_ACCOUNT_ID": "536"}
ACCOUNTS = {"success": True, "errorCode": 0, "accounts": [{"id": 536, "name": TOKEN}]}
ROW = {"accountId": 536, "contractId": "CON.F.US.GMET.J25", "type": 1, "size": 2,
       "averagePrice": 1575.75, "other": TOKEN}


class Fake:
    def __init__(self, *responses):
        self.responses = iter(responses)
        self.requests = []

    def open(self, req, timeout):
        self.requests.append((req, timeout))
        response = next(self.responses)
        if isinstance(response, Exception):
            raise response
        return io.BytesIO(response if isinstance(response, bytes) else json.dumps(response).encode())


class TopstepTests(unittest.TestCase):
    def test_scoped_requests_and_projection(self):
        fake = Fake(ACCOUNTS, {"success": True, "errorCode": 0, "positions": [ROW]})
        result = adapter.positions(environ=ENV, opener=fake)
        self.assertEqual(result["positions"], [{
            "contract_id": ROW["contractId"], "size": 2, "side_code": 1, "side": "long", "average_price": 1575.75}])
        self.assertNotIn(TOKEN, json.dumps(result))
        self.assertNotIn("536", json.dumps(result))
        self.assertEqual([(r.full_url, r.method, json.loads(r.data), timeout) for r, timeout in fake.requests], [
            ("https://api.topstepx.com/api/Account/search", "POST", {"onlyActiveAccounts": True}, 8),
            ("https://api.topstepx.com/api/Position/searchOpen", "POST", {"accountId": 536}, 8)])
        self.assertTrue(all(r.get_header("Authorization") == "Bearer " + TOKEN for r, _ in fake.requests))

    def test_no_position_call_on_failed_account_check(self):
        for body in ({"success": True, "errorCode": 0, "accounts": [{"id": "536"}]},
                     {"success": False, "errorCode": 17, "errorMessage": TOKEN},
                     HTTPError("https://api.topstepx.com", 401, TOKEN, {}, None)):
            fake = Fake(body)
            result = adapter.positions(environ=ENV, opener=fake)
            self.assertFalse(result["ok"])
            self.assertNotIn(TOKEN, json.dumps(result))
            self.assertEqual(len(fake.requests), 1)

    def test_invalid_config_and_mismatched_rows(self):
        for value in ("-1", "1&route=order", "9223372036854775808"):
            fake = Fake()
            self.assertFalse(adapter.positions(environ={**ENV, "PONO_TOPSTEPX_ACCOUNT_ID": value}, opener=fake)["ok"])
            self.assertEqual(fake.requests, [])
        for response in ({"success": True, "errorCode": 0, "positions": [{**ROW, "accountId": 555}]},
                         {"success": True, "errorCode": 0, "positions": [{**ROW, "type": "1"}]},
                         b"x" * (adapter.MAX_BYTES + 1)):
            self.assertFalse(adapter.positions(environ=ENV, opener=Fake(ACCOUNTS, response))["ok"])
