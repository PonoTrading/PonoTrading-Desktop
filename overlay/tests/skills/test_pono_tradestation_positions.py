import io
import json
from pathlib import Path
import sys
import unittest
from urllib.error import HTTPError

scripts = Path(__file__).resolve().parents[2] / "skills/finance/pono-connectors/scripts"
sys.path.insert(0, str(scripts))
try:
    import tradestation_positions as adapter
finally:
    sys.path.remove(str(scripts))

TOKEN = "synthetic_tradestation_token"
ACCOUNT = "SIM456"
ENV = {"PONO_TRADESTATION_TOKEN": TOKEN, "PONO_TRADESTATION_ACCOUNT_ID": ACCOUNT}
ROW = {"AccountID": ACCOUNT, "Symbol": "ESZ26", "Quantity": "2", "LongShort": "Short",
       "AveragePrice": "6052.2500", "other": TOKEN}


class Fake:
    def __init__(self, value=None):
        self.value = value
        self.calls = []

    def open(self, req, timeout):
        self.calls.append((req, timeout))
        if isinstance(self.value, Exception):
            raise self.value
        return io.BytesIO(self.value if isinstance(self.value, bytes) else json.dumps(self.value).encode())


class TradeStationTests(unittest.TestCase):
    def test_sim_read_projection(self):
        fake = Fake({"Positions": [ROW], "Errors": []})
        result = adapter.positions(environ=ENV, opener=fake)
        self.assertEqual(result["positions"], [{"symbol": "ESZ26", "side": "short", "quantity": "2",
                                                "average_price": "6052.2500"}])
        req, timeout = fake.calls[0]
        self.assertEqual((req.full_url, req.method, timeout), (
            "https://sim-api.tradestation.com/v3/brokerage/accounts/SIM456/positions", "GET", 8))
        self.assertEqual(req.get_header("Authorization"), "Bearer " + TOKEN)
        self.assertNotIn(TOKEN, json.dumps(result))
        self.assertNotIn(ACCOUNT, json.dumps(result))

    def test_reject_invalid_local_input_before_http(self):
        for patch in ({"PONO_TRADESTATION_ACCOUNT_ID": "1,2"}, {"PONO_TRADESTATION_ACCOUNT_ID": "../1"},
                      {"PONO_TRADESTATION_ENV": "https://other.invalid"}, {"PONO_TRADESTATION_TOKEN": "bad\n"}):
            fake = Fake()
            self.assertFalse(adapter.positions(environ={**ENV, **patch}, opener=fake)["ok"])
            self.assertEqual(fake.calls, [])

    def test_other_account_fail_closed_and_explicit_live(self):
        fake = Fake({"Positions": [{**ROW, "AccountID": "other"}]})
        self.assertFalse(adapter.positions(environ={**ENV, "PONO_TRADESTATION_ENV": "live"}, opener=fake)["ok"])
        self.assertTrue(fake.calls[0][0].full_url.startswith("https://api.tradestation.com/v3/"))
        for rejected in ({"Positions": [], "Errors": [{"Message": TOKEN}]},
                         HTTPError("https://api.tradestation.com", 401, TOKEN, {}, None), b"x"*(adapter.MAX_BYTES+1)):
            result = adapter.positions(environ=ENV, opener=Fake(rejected))
            self.assertFalse(result["ok"])
            self.assertNotIn(TOKEN, json.dumps(result))
