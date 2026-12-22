from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from prepare import configure_gateway_presentation


GATEWAY = (
    'print("│           ☤ Hermes Gateway Starting...                 │")\n'
    '_SERVICE_BASE = "hermes-gateway"\n'
    'label = "ai.hermes.gateway"\n'
    'cmd = "hermes gateway run"\n'
)
WINDOWS = (
    '_TASK_NAME_DEFAULT = "Hermes_Gateway"\n'
    '_TASK_DESCRIPTION = "Hermes Agent Gateway - Messaging Platform Integration"\n'
    'print("✓ Launched elevated Hermes gateway install prompt.")\n'
    'print("✓ Launched elevated Hermes gateway uninstall prompt.")\n'
    'startup = "Hermes_Gateway.vbs"\n'
)


class GatewayPresentationTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.output = Path(tmp.name)
        cli = self.output / 'hermes_cli'
        cli.mkdir()
        self.gateway = cli / 'gateway.py'
        self.windows = cli / 'gateway_windows.py'
        self.gateway.write_bytes(GATEWAY.encode('utf-8'))
        self.windows.write_bytes(WINDOWS.encode('utf-8'))

    def test_replaces_visible_labels_and_keeps_service_identifiers(self):
        configure_gateway_presentation(self.output)
        gateway = self.gateway.read_bytes().decode('utf-8')
        windows = self.windows.read_bytes().decode('utf-8')
        self.assertIn('PonoTrading Gateway Starting...            │', gateway)
        self.assertIn('PonoTrading Gateway - Messaging Platform Integration', windows)
        self.assertIn('Launched elevated PonoTrading Gateway install prompt.', windows)
        self.assertIn('Launched elevated PonoTrading Gateway uninstall prompt.', windows)
        for identifier in ('hermes-gateway', 'ai.hermes.gateway', 'hermes gateway run'):
            self.assertIn(identifier, gateway)
        for identifier in ('"Hermes_Gateway"', 'Hermes_Gateway.vbs'):
            self.assertIn(identifier, windows)

    def test_drift_is_rejected_before_any_source_is_written(self):
        self.windows.write_bytes((WINDOWS + WINDOWS).encode('utf-8'))
        with self.assertRaisesRegex(ValueError, 'Unexpected gateway display label'):
            configure_gateway_presentation(self.output)
        self.assertEqual(self.gateway.read_bytes(), GATEWAY.encode('utf-8'))
        self.assertEqual(self.windows.read_bytes(), (WINDOWS + WINDOWS).encode('utf-8'))


if __name__ == '__main__':
    unittest.main()
