import importlib.util
import io
import json
from pathlib import Path
import unittest
from urllib.error import URLError
from urllib.parse import parse_qs, urlparse

FILE = Path(__file__).resolve().parents[2] / "skills/finance/pono-connectors/scripts/tradier_market.py"
spec = importlib.util.spec_from_file_location("tradier_market", FILE)
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)
TOKEN = "synthetic_test_token_1234"


class Fake:
    def __init__(self, body):
        self.body = body
        self.calls = []

    def open(self, request, timeout):
        self.calls.append((request, timeout))
        if isinstance(self.body, Exception):
            raise self.body
        return io.BytesIO(self.body)


class TradierTest(unittest.TestCase):
    def test_single_quote_and_provenance(self):
        fake = Fake(json.dumps({"quotes": {"quote": {
            "symbol": "SPY", "last": 55, "bid": "bad", "ignored": TOKEN, "volume": True,
        }}}).encode())
        result = adapter.quotes(["SPY", "AAPL", "SPY"], environ={"PONO_TRADIER_TOKEN": TOKEN}, opener=fake)
        request, timeout = fake.calls[0]
        parsed = urlparse(request.full_url)
        self.assertEqual((parsed.scheme, parsed.netloc, parsed.path, request.method, timeout),
                         ("https", "sandbox.tradier.com", "/v1/markets/quotes", "GET", 8))
        self.assertEqual(parse_qs(parsed.query), {"symbols": ["SPY,AAPL"]})
        self.assertEqual(request.get_header("Authorization"), "Bearer " + TOKEN)
        self.assertEqual(result["timeliness"], "sandbox_delayed")
        self.assertEqual(result["quotes"][0]["last"], 55)
        self.assertIsNone(result["quotes"][0]["bid"])
        self.assertIsNone(result["quotes"][0]["volume"])
        self.assertEqual(result["missing"], ["AAPL"])
        self.assertNotIn(TOKEN, json.dumps(result))

    def test_invalid_inputs_never_call_transport(self):
        fake = Fake(b"")
        for symbols in ([], ["../abc"], ["SPY&account=1"], ["A"] * 21, "SPY"):
            self.assertFalse(adapter.quotes(symbols, environ={"PONO_TRADIER_TOKEN": TOKEN}, opener=fake)["ok"])
        self.assertFalse(adapter.quotes(["SPY"], environ={"PONO_TRADIER_TOKEN": TOKEN + "\r\n"}, opener=fake)["ok"])
        self.assertFalse(adapter.quotes(["SPY"], environ={"PONO_TRADIER_TOKEN": TOKEN, "PONO_TRADIER_ENV": "https://other.invalid"}, opener=fake)["ok"])
        self.assertEqual(fake.calls, [])

    def test_production_empty_and_no_raw_errors(self):
        env = {"PONO_TRADIER_TOKEN": TOKEN, "PONO_TRADIER_ENV": "production"}
        fake = Fake(b'{"quotes":null}')
        result = adapter.quotes(["SPY"], environ=env, opener=fake)
        self.assertEqual(result["missing"], ["SPY"])
        self.assertEqual(result["timeliness"], "entitlement_dependent")
        self.assertTrue(fake.calls[0][0].full_url.startswith("https://api.tradier.com/v1/markets/quotes?"))
        for body in (URLError(TOKEN), b"x" * (adapter.MAX_BYTES + 1), b"not-json"):
            failed = adapter.quotes(["SPY"], environ=env, opener=Fake(body))
            self.assertFalse(failed["ok"])
            self.assertNotIn(TOKEN, json.dumps(failed))

    def test_redirect_not_followed(self):
        self.assertIsNone(adapter.NoRedirect().redirect_request(None, None, 302, "", {}, "https://other.invalid"))


if __name__ == "__main__":
    unittest.main()
