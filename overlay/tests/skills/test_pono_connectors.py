import json
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit
import unittest


SCRIPT = Path(__file__).resolve().parents[2] / "skills/finance/pono-connectors/scripts/catalog.py"


class TestPonoConnectors(unittest.TestCase):
    def cli(self, *args):
        return subprocess.run([sys.executable, "-I", str(SCRIPT), *args], capture_output=True, text=True, timeout=5)

    def test_catalog(self):
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        rows = json.loads(result.stdout)
        expected = {"tradingview", "webull", "webull-local", "ibkr", "tastytrade", "tradovate", "topstepx", "rithmic", "cqg", "alpaca", "alpaca-hosted-paper", "alpaca-hosted-live", "schwab", "tradestation", "tradestation-mcp", "tradier", "etrade", "robinhood", "fidelity", "coinbase", "coinbase-mcp", "kraken", "kraken-mcp"}
        self.assertEqual({row["id"] for row in rows}, expected)
        self.assertEqual(len(rows), len(expected))
        for row in rows:
            self.assertEqual(row["state"], "setup_guide_only")
            public_url = urlsplit(row["docs"])
            self.assertEqual(public_url.scheme, "https")
            self.assertIsNone(public_url.username)
            self.assertIn(public_url.query, ("", "language=en_US"))
            self.assertEqual("endpoint" in row, row["id"] in {"tradingview", "webull", "ibkr", "tradestation-mcp", "robinhood", "coinbase-mcp", "alpaca-hosted-paper", "alpaca-hosted-live"})

    def test_tradingview_discovery_is_an_offline_guide(self):
        item = json.loads(self.cli("tradingview", "--wizard").stdout)
        self.assertEqual(item["endpoint"], "https://mcp.tradingview.com/mcp")
        self.assertEqual(item["wizard"]["kind"], "remote_custom_connector")
        self.assertTrue(item["wizard"]["connection_requires_user_approval"])
        self.assertNotIn("example", item["wizard"])
        self.assertNotEqual(self.cli("tradingview", "--hermes-setup").returncode, 0)

    def test_select(self):
        result = self.cli("webull")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["endpoint"], "https://api.webull.com/mcp")

    def test_hermes_setup_prints_without_running(self):
        self.assertNotEqual(self.cli("tradingview", "--hermes-setup").returncode, 0)
        self.assertEqual(self.cli("webull", "--hermes-setup").stdout.strip(),
                         "hermes mcp add pono-webull --url https://api.webull.com/mcp --auth oauth")
        self.assertNotEqual(self.cli("ibkr", "--hermes-setup").returncode, 0)
        for provider in ("webull-local", "alpaca-hosted-paper", "alpaca-hosted-live"):
            self.assertNotEqual(self.cli(provider, "--hermes-setup").returncode, 0)

    def test_wizard(self):
        for provider in ("ibkr", "tastytrade", "tradovate", "topstepx", "rithmic", "cqg"):
            result = self.cli(provider, "--wizard")
            self.assertEqual(result.returncode, 0, result.stderr)
            item = json.loads(result.stdout)
            self.assertTrue(item["wizard"]["connection_requires_user_approval"])
            self.assertTrue(item["wizard"]["requires"])
        example = json.loads(self.cli("tastytrade", "--wizard").stdout)["wizard"]["example"]
        self.assertEqual(example["fixed_environment"], {"TASTYTRADE_ENV": "sandbox", "TASTYTRADE_READ_ONLY": "1"})
        self.assertEqual(example["command"], "node")
        alpaca = json.loads(self.cli("alpaca", "--wizard").stdout)["wizard"]["example"]
        self.assertEqual(alpaca["args"], ["alpaca-mcp-server==2.4.1"])
        self.assertEqual(alpaca["fixed_environment"]["ALPACA_PAPER_TRADE"], "true")
        self.assertNotEqual(self.cli("robinhood", "--hermes-setup").returncode, 0)
        self.assertTrue(example["args"][0].endswith("/dist/index.js"))

    def test_native_projection_matches_offline_catalog(self):
        source = (SCRIPT.parents[4] / "apps/desktop/src/pono/workspace/connector-setup-data.ts").read_text(encoding="utf-8")
        marker = "export const connectorSetupData = "
        projected = source.split(marker, 1)[1].split(" as const\n", 1)[0]
        self.assertEqual(json.loads(projected), json.loads(self.cli().stdout))

    def test_unknown(self):
        result = self.cli("not-a-provider")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
