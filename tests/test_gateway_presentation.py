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

    def test_presentation_does_not_migrate_synthetic_disabled_registrations(self):
        cli = self.output / 'hermes_cli'
        runtime = cli / 'gateway_runtime_service.py'
        legacy = cli / 'gateway_windows_legacy.py'
        runtime_bytes = b'return "Hermes_Gateway"  # independently resolved runtime identity\n'
        legacy_bytes = b'legacy_name = "Hermes_Gateway.vbs"\n'
        runtime.write_bytes(runtime_bytes)
        legacy.write_bytes(legacy_bytes)
        # Synthetic serialized Windows artifacts only. No OS access: a
        # presentation transformation must not edit registrations or args.
        task = self.output / 'Hermes_Gateway.task.xml'
        startup = self.output / 'Hermes_Gateway.vbs'
        approval = self.output / 'StartupApproved.fixture'
        artifacts = {
            task: b'<Task><Settings><Enabled>false</Enabled></Settings><Actions><Exec><Command>wscript.exe</Command><Arguments>//B old.vbs</Arguments></Exec></Actions></Task>',
            startup: b"' existing startup launcher\r\n",
            approval: b'fixture:Hermes_Gateway.vbs=disabled',
        }
        for path, content in artifacts.items():
            path.write_bytes(content)
        configure_gateway_presentation(self.output)
        self.assertIn(b'_TASK_NAME_DEFAULT = "Hermes_Gateway"', self.windows.read_bytes())
        self.assertEqual(runtime.read_bytes(), runtime_bytes)
        self.assertEqual(legacy.read_bytes(), legacy_bytes)
        for path, content in artifacts.items():
            self.assertEqual(path.read_bytes(), content)
        self.assertFalse((self.output / 'PonoTrading Gateway.vbs').exists())

    def test_drift_is_rejected_before_any_source_is_written(self):
        self.windows.write_bytes((WINDOWS + WINDOWS).encode('utf-8'))
        with self.assertRaisesRegex(ValueError, 'Unexpected gateway display label'):
            configure_gateway_presentation(self.output)
        self.assertEqual(self.gateway.read_bytes(), GATEWAY.encode('utf-8'))
        self.assertEqual(self.windows.read_bytes(), (WINDOWS + WINDOWS).encode('utf-8'))


if __name__ == '__main__':
    unittest.main()
