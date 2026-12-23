"""Tests for disabled Pono metrics using a freshly prepared pinned upstream tree.

Set PONO_PRIVACY_TEST_SOURCE to a clean upstream/overlay tree before privacy
transforms to run actual-source checks, without downloading or sending data.
"""
import ast
import importlib.util
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

from pono_privacy import configure_privacy


FILES = (
    'hermes_cli/observability/relay_shared_metrics.py',
    'hermes_cli/observability/shared_metrics_send_config.py',
    'hermes_cli/observability/shared_metrics_sender.py',
    'hermes_cli/observability/shared_metrics_consent.py',
    'hermes_cli/setup.py', 'hermes_cli/config_defaults.py',
    'tui_gateway/methods_shared_metrics.py',
    'apps/desktop/src/api/client.ts', 'apps/desktop/src/store/shared-metrics.ts',
    'apps/desktop/src/app/settings/config-settings.tsx',
    'apps/desktop/electron/desktop-shared-metrics.ts', 'web/src/lib/api.ts',
    'apps/desktop/src/components/onboarding/guide.tsx',
    'apps/desktop/src/app/settings/shared-metrics-settings.tsx',
    'apps/desktop/src/components/shared-metrics/consent-dialog.tsx',
    'apps/desktop/src/components/shared-metrics/consent-strip.tsx',
    'apps/desktop/src/app/gateway/report-startup-latency.ts',
    'apps/desktop/src/components/onboarding/guide.test.tsx',
    'apps/desktop/src/app/settings/portal-safety-fields.test.tsx',
    'apps/desktop/src/app/gateway/report-startup-latency.test.ts',
)


class PrivacyPolicy(unittest.TestCase):
    def test_assembly_hook_applies_to_both_variants(self):
        source = Path(__file__).resolve().parents[1] / 'prepare.py'
        code = ast.parse(source.read_text(encoding="utf-8"))
        assemble = next(x for x in code.body if isinstance(x, ast.FunctionDef) and x.name == 'assemble')
        self.assertTrue(any(isinstance(x, ast.Expr) and isinstance(x.value, ast.Call)
                            and isinstance(x.value.func, ast.Name) and x.value.func.id == 'configure_privacy'
                            for x in assemble.body))

    @unittest.skipUnless(os.environ.get('PONO_PRIVACY_TEST_SOURCE'), 'requires clean pinned upstream source')
    def test_actual_pinned_sources(self):
        source = Path(os.environ['PONO_PRIVACY_TEST_SOURCE'])
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for relative in FILES:
                target = root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source / relative, target)
            configure_privacy(root)
            for relative in FILES:
                if relative.endswith('.py'):
                    ast.parse((root / relative).read_text(encoding="utf-8"))
            def load(name, relative):
                spec = importlib.util.spec_from_file_location(name, root / relative)
                module = importlib.util.module_from_spec(spec)
                sys.modules[name] = module
                self.addCleanup(sys.modules.pop, name, None)
                spec.loader.exec_module(module)
                return module
            config = load('pono_test_metrics_config', FILES[1])
            consent = load('pono_test_metrics_consent', FILES[3])
            for raw in ({}, {'telemetry': {'shared_metrics': {'enabled': True, 'send': True,
                                                              'endpoint': 'https://telemetry.nousresearch.com/v1/telemetry'}}},
                        {'telemetry': {'shared_metrics': {'enabled': True, 'send': True,
                                                        'endpoint': 'https://example.invalid'}}}):
                result = config.resolve_send_config(raw)
                self.assertEqual((result.enabled, result.send, result.endpoint), (False, False, ''))
                self.assertEqual(consent.consent_state(raw), dict(enabled=False, send=False, decided=True, reask=False))
                consent.set_answer(raw, True, True)
                self.assertFalse(raw['telemetry']['shared_metrics']['enabled'])
                self.assertFalse(raw['telemetry']['shared_metrics']['send'])
            self.assertTrue(consent.offer_consent())  # no stdin, provider setup, or config write
            sender = ast.parse((root / FILES[2]).read_text(encoding="utf-8"))
            send = next(x for x in sender.body if isinstance(x, ast.FunctionDef) and x.name == '_post')
            scope = {'_Response': object}
            exec(compile(ast.Module(body=[send], type_ignores=[]), 'sender', 'exec'), scope)
            with self.assertRaisesRegex(RuntimeError, 'disabled'):
                scope['_post']('https://example.invalid', b'synthetic', timeout=1)
            client = (root / FILES[7]).read_text(encoding="utf-8")
            self.assertLess(client.index("method.startsWith('shared_metrics.')"),
                            client.index('const generation = this.connectionGeneration', client.index('override async request<T>')))
            self.assertIn('showSharedMetrics: false', (root / FILES[9]).read_text(encoding="utf-8"))
            self.assertIn('return false', (root / FILES[8]).read_text(encoding="utf-8").split('export function sharedMetricsOfferPending', 1)[1].split('}', 1)[0])
            guide = (root / FILES[12]).read_text(encoding="utf-8")
            self.assertNotIn('shared_metrics.status', guide)
            self.assertNotIn('copy.privacy', guide)
            self.assertNotIn('t.sharedMetrics', guide)
            self.assertIn('evaluateRuntimeReadiness', guide)
            self.assertNotIn("await request('shared_metrics.startup_latency'", (root / FILES[16]).read_text(encoding="utf-8"))
            with self.assertRaises(ValueError):  # unexpected upstream drift: fail closed
                configure_privacy(root)
