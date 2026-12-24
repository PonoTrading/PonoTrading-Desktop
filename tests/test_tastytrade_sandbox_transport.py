"""Optional source-level stdio env probe against an assembled pinned Hermes tree.

Run with PONO_ASSEMBLED_ROOT set after prepare.py. This compiles the actual
_build_safe_env function with synthetic dependency stubs, then starts only a
local Python env-echo child. No broker SDK, account data, secrets or network.
It is not full MCP SDK, provider initialization or native Windows certification.
"""

import ast
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import types
import typing
import unittest
from unittest.mock import patch

from prepare import configure_windows_mcp_env_precedence

CATALOG = Path(__file__).resolve().parents[1] / "overlay/skills/finance/pono-connectors/scripts/catalog.json"
API_URL = "TASTYTRADE_API_URL"
SANDBOX = "https://api.cert.tastyworks.com"
WRONG = "https://wrong.invalid"


class TastytradeSandboxTransportTest(unittest.TestCase):
    def test_prepare_patch_guard_is_surgical(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "tools/mcp/transport.py"
            path.parent.mkdir(parents=True)
            anchor = ('            if not getattr(value, "unset_ref", False):\n'
                      '                env[key] = value\n')
            raw = "prefix\n" + anchor + "suffix\n"
            path.write_bytes(raw.encode())
            configure_windows_mcp_env_precedence(root)
            patched = path.read_text()
            self.assertTrue(patched.startswith("prefix\n"))
            self.assertTrue(patched.endswith("suffix\n"))
            self.assertIn('if sys.platform == "win32" and key.isascii():', patched)
            self.assertEqual(patched.count("env[key] = value"), 1)
            # A changed or already patched upstream block should be reviewed,
            # never silently duplicated or skipped.
            before = path.read_bytes()
            with self.assertRaisesRegex(ValueError, "Unexpected pinned MCP"):
                configure_windows_mcp_env_precedence(root)
            self.assertEqual(path.read_bytes(), before)
            path.write_bytes((raw + anchor).encode())
            self.assertRaises(ValueError, configure_windows_mcp_env_precedence, root)
            self.assertEqual(path.read_bytes(), (raw + anchor).encode())

    def test_preset_env_overrides_normal_and_external_source_endpoint(self):
        assembled = os.environ.get("PONO_ASSEMBLED_ROOT")
        if not assembled:
            self.skipTest("set PONO_ASSEMBLED_ROOT to the pinned assembled tree")
        source = Path(assembled) / "tools/mcp/transport.py"
        tree = ast.parse(source.read_text(encoding="utf-8"))
        names = {"_SAFE_ENV_KEYS", "_SAFE_ENV_KEYS_CASE_INSENSITIVE", "_build_safe_env"}
        selected = [
            node for node in tree.body
            if isinstance(node, ast.Assign) and any(
                isinstance(target, ast.Name) and target.id in names for target in node.targets
            ) or isinstance(node, ast.FunctionDef) and node.name in names
        ]
        self.assertEqual(len(selected), len(names), "pinned transport assembly changed")
        namespace = {"Optional": typing.Optional, "os": os, "sys": types.SimpleNamespace(platform=sys.platform)}
        exec(compile(ast.Module(body=selected, type_ignores=[]), str(source), "exec"), namespace)
        build_env = namespace["_build_safe_env"]
        catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
        fixed = next(row for row in catalog if row["id"] == "tastytrade")["wizard"]["example"]["fixed_environment"]
        self.assertEqual(fixed, {
            "TASTYTRADE_ENV": "sandbox",
            "TASTYTRADE_READ_ONLY": "1",
            API_URL: SANDBOX,
        })

        # Only the simulated external secret source is consulted; there is no
        # import of Hermes auth/config, access to a real vault, or live process.
        keys = tuple(fixed)
        child_code = "import json, os, sys; print(json.dumps({k: os.environ.get(k) for k in sys.argv[1:]}))"
        with tempfile.TemporaryDirectory() as home:
            def run(source_names, config, platform=sys.platform, return_env=False):
                fake_secrets = {API_URL: WRONG, "TASTYTRADE_ENV": "production", "TASTYTRADE_READ_ONLY": "0"}
                fake_secrets.update({key.lower(): value for key, value in tuple(fake_secrets.items())})
                stubs = {
                    "agent.secret_scope": types.SimpleNamespace(get_secret=fake_secrets.get),
                    "hermes_cli.env_loader": types.SimpleNamespace(secret_source_names=lambda: source_names),
                    "terminal_backends.local_env_policy": types.SimpleNamespace(hermes_consumed_credentials=lambda _: ()),
                    "hermes_constants": types.SimpleNamespace(get_hermes_home=lambda: home),
                    "agent.delegation_context": types.SimpleNamespace(delegated_child_subprocess_env=lambda env: env),
                }
                shell = {"HOME": home, API_URL: WRONG, "TASTYTRADE_ENV": "production", "TASTYTRADE_READ_ONLY": "0"}
                if sys.platform == "win32":
                    shell["SYSTEMROOT"] = os.environ.get("SYSTEMROOT", r"C:\Windows")
                with patch.dict(os.environ, shell, clear=True), patch.dict(sys.modules, stubs):
                    namespace["sys"].platform = platform
                    env = build_env(config)
                    if return_env:
                        return {key: value for key, value in env.items() if key.upper() in keys}
                    return json.loads(subprocess.check_output(
                        [sys.executable, "-I", "-c", child_code, *keys],
                        env=env, text=True,
                    ))
            self.assertEqual(run((), {}), dict.fromkeys(keys))
            self.assertEqual(run(keys, {}), {
                API_URL: WRONG, "TASTYTRADE_ENV": "production", "TASTYTRADE_READ_ONLY": "0"
            })
            self.assertEqual(run((), fixed), fixed)
            self.assertEqual(run(keys, fixed), fixed)
            lower_keys = tuple(key.lower() for key in keys)
            for source_order in ((*keys, *lower_keys), (*lower_keys, *keys)):
                # Simulate Windows branch on every OS; run the native child too.
                self.assertEqual(run(source_order, fixed, "win32", True), fixed)
                self.assertEqual(run(source_order, fixed), fixed)
                posix = run(source_order, fixed, "linux", True)
                self.assertEqual({key: posix[key] for key in keys}, fixed)
                self.assertEqual(set(posix), set(keys) | set(lower_keys))
                # A missing optional pass-through remains absent, retaining the
                # prior baseline / source alias behavior.
                class Unset(str):
                    unset_ref = True
                absent = {API_URL: Unset("${MISSING}")}
                unchanged = run(source_order, {}, "win32", True)
                self.assertEqual(run(source_order, absent, "win32", True), unchanged)
                # Generic explicitly selected live/custom configurations still
                # work; the platform patch changes precedence, not capability.
                custom = {API_URL: WRONG, "TASTYTRADE_ENV": "production", "TASTYTRADE_READ_ONLY": "0"}
                self.assertEqual(run(source_order, custom, "win32", True), custom)


if __name__ == "__main__":
    unittest.main()
