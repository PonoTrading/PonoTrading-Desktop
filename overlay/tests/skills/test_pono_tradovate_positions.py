import io
import json
from pathlib import Path
import sys
import unittest
from urllib.error import HTTPError

scripts = Path(__file__).resolve().parents[2] / "skills/finance/pono-connectors/scripts"
sys.path.insert(0, str(scripts))
try:
    import tradovate_positions as adapter
finally:
    sys.path.remove(str(scripts))

TOKEN = "synthetic_tradovate_token"
ENV = {"PONO_TRADOVATE_TOKEN": TOKEN, "PONO_TRADOVATE_ACCOUNT_ID": "456"}


class Fake:
    def __init__(self, *rows):
        self.rows = iter(rows)
        self.requests = []

    def open(self, request, timeout):
        self.requests.append((request, timeout))
        value = next(self.rows)
        if isinstance(value, Exception):
            raise value
        if isinstance(value, bytes):
            return io.BytesIO(value)
        return io.BytesIO(json.dumps(value).encode())


class TradovateTests(unittest.TestCase):
    def test_project_only_configured_account(self):
        fake = Fake([{"id": 456, "name": TOKEN}, {"id": 789}],
                    [{"accountId": 456, "contractId": 55, "netPos": -2, "netPrice": 5000, "other": TOKEN},
                     {"accountId": 456, "contractId": 56, "netPos": 0}])
        result = adapter.positions(environ=ENV, opener=fake)
        self.assertTrue(result["ok"])
        self.assertEqual(result["positions"], [{"contract_id": 55, "net_position": -2, "net_price": 5000}])
        urls = [r.full_url for r, _ in fake.requests]
        self.assertEqual(urls, ["https://demo.tradovateapi.com/v1/account/list",
                                "https://demo.tradovateapi.com/v1/position/deps?masterid=456"])
        for request, timeout in fake.requests:
            self.assertEqual((request.method, timeout, request.get_header("Authorization")), ("GET", 8, "Bearer " + TOKEN))
        self.assertNotIn(TOKEN, json.dumps(result))
        self.assertNotIn("456", json.dumps(result))

    def test_no_scoped_read_if_account_missing_or_inactive(self):
        for accounts in ([{"id": 456, "active": False}], [{"id": 123}], [{"id": "456"}]):
            fake = Fake(accounts)
            self.assertFalse(adapter.positions(environ=ENV, opener=fake)["ok"])
            self.assertEqual(len(fake.requests), 1)

    def test_live_explicit_and_cross_account_fails_closed(self):
        fake = Fake([{"id": 456}], [{"accountId": 789, "contractId": 55, "netPos": 5}])
        self.assertFalse(adapter.positions(environ={**ENV, "PONO_TRADOVATE_ENV": "live"}, opener=fake)["ok"])
        self.assertTrue(all(req.full_url.startswith("https://live.tradovateapi.com/v1/") for req, _ in fake.requests))

    def test_invalid_config_and_safe_provider_failure(self):
        for changes in ({"PONO_TRADOVATE_ENV": "https://evil.invalid"}, {"PONO_TRADOVATE_ACCOUNT_ID": "456&x=1"},
                        {"PONO_TRADOVATE_ACCOUNT_ID": "9223372036854775808"}, {"PONO_TRADOVATE_TOKEN": "x\r\n"}):
            fake = Fake()
            self.assertFalse(adapter.positions(environ={**ENV, **changes}, opener=fake)["ok"])
            self.assertEqual(fake.requests, [])
        for error in (HTTPError("https://demo.tradovateapi.com", 401, TOKEN, {}, None), b"x" * (adapter.MAX_BYTES + 1)):
            result = adapter.positions(environ=ENV, opener=Fake(error))
            self.assertFalse(result["ok"])
            self.assertNotIn(TOKEN, json.dumps(result))
