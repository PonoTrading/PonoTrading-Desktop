"""Check the offline catalog's parity, destinations, disclosures and inertness."""
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "overlay/skills/finance/pono-connectors/scripts/catalog.json"
RENDERER = ROOT / "overlay/apps/desktop/src/pono/workspace/connector-setup-data.ts"


class ConnectorCatalogTest(unittest.TestCase):
    def test_projection_and_setup_modes(self):
        raw = json.loads(CATALOG.read_text())
        renderer = RENDERER.read_text().split("export const connectorSetupData = ", 1)[1].split(" as const\n", 1)[0]
        self.assertEqual(json.loads(renderer), raw)
        by_id = {x["id"]: x for x in raw}
        self.assertEqual(len(by_id), len(raw))
        for item in raw:
            self.assertEqual(item["state"], "setup_guide_only")
            self.assertTrue(item["wizard"]["connection_requires_user_approval"])
        self.assertEqual(by_id["webull"]["endpoint"], "https://api.webull.com/mcp")
        self.assertEqual(by_id["ibkr"]["endpoint"], "https://api.ibkr.com/v1/api/mcp-public")
        self.assertEqual(by_id["alpaca-hosted-paper"]["endpoint"], "https://paper-api.alpaca.markets/mcp")
        self.assertEqual(by_id["alpaca-hosted-live"]["endpoint"], "https://api.alpaca.markets/mcp")
        self.assertNotIn("endpoint", by_id["tastytrade"])
        self.assertNotIn("example", by_id["webull-local"]["wizard"])
        self.assertEqual(by_id["tastytrade"]["wizard"]["example"]["fixed_environment"],
                         {"TASTYTRADE_ENV": "sandbox", "TASTYTRADE_READ_ONLY": "1",
                          "TASTYTRADE_API_URL": "https://api.cert.tastyworks.com"})

    def test_offline_cli_guides_do_not_generate_install_or_unverified_auth_commands(self):
        cli = CATALOG.with_suffix(".py")
        for provider in ("webull-local", "alpaca-hosted-paper", "alpaca-hosted-live", "ibkr", "tastytrade"):
            result = subprocess.run([sys.executable, str(cli), provider, "--hermes-setup"], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0, provider)
            self.assertFalse(result.stdout, provider)
            wizard = subprocess.run([sys.executable, str(cli), provider, "--wizard"], capture_output=True, text=True, check=True)
            self.assertEqual(json.loads(wizard.stdout)["id"], provider)
        webull = subprocess.run([sys.executable, str(cli), "webull", "--hermes-setup"], capture_output=True, text=True, check=True)
        self.assertEqual(webull.stdout.strip(), "hermes mcp add pono-webull --url https://api.webull.com/mcp --auth oauth")
