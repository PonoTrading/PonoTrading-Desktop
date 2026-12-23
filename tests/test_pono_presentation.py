"""Presentation output must change only reviewed literals and fail on drift."""
import os
from pathlib import Path
import shutil
import tempfile
import unittest

from pono_presentation import _REPLACEMENTS, configure_presentation


class PresentationTest(unittest.TestCase):
    def create_fixture(self, root, newline):
        for rel, replacements in _REPLACEMENTS.items():
            path = root / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(newline.join(old.encode() for old, _, n in replacements for _ in range(n)) + newline)

    def test_exact_anchors_lf_and_crlf(self):
        for newline in (b"\n", b"\r\n"):
            with self.subTest(newline=newline), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                self.create_fixture(root, newline)
                configure_presentation(root)
                for rel, replacements in _REPLACEMENTS.items():
                    expected = newline.join(new.encode() for _, new, n in replacements for _ in range(n)) + newline
                    self.assertEqual((root / rel).read_bytes(), expected, rel)

    def test_reject_missing_anchor_without_partial_mutation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.create_fixture(root, b"\n")
            last = root / list(_REPLACEMENTS)[-1]
            last.write_bytes(b"unexpected upstream")
            originals = {rel: (root / rel).read_bytes() for rel in _REPLACEMENTS}
            with self.assertRaisesRegex(ValueError, "Unexpected presentation anchor"):
                configure_presentation(root)
            self.assertEqual(originals, {rel: (root / rel).read_bytes() for rel in _REPLACEMENTS})

    @unittest.skipUnless(os.environ.get("PONO_PRESENTATION_TEST_SOURCE"), "Set to assembled source before presentation hook")
    def test_real_assembled_sources(self):
        source = Path(os.environ["PONO_PRESENTATION_TEST_SOURCE"])
        for newline in (b"\n", b"\r\n"):
            with self.subTest(newline=newline), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                for rel in _REPLACEMENTS:
                    path = root / rel
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes((source / rel).read_bytes().replace(b"\r\n", b"\n").replace(b"\n", newline))
                configure_presentation(root)
                base = root / "apps/desktop/src"
                home = (base / "app/settings/settings-home-copy.ts").read_text()
                self.assertIn("How PonoTrading works for you, across every agent", home)
                self.assertIn("Check that PonoTrading is running well on this computer", home)
                self.assertIn("Guides and answers from the upstream Hermes project", home)
                self.assertIn("Your Nous account, plan and billing", home)
                settings = (base / "app/settings/settings-pages-copy.ts").read_text()
                self.assertIn("Alerts from this computer when PonoTrading needs you", settings)
                self.assertIn("Every machine running Hermes that this app can reach", settings)
                self.assertIn("Your Nous account: plan, credits and payment", settings)
                i18n = (base / "i18n/en.ts").read_text()
                for preserved in ("hermes debug share --local", "remote hermes binary", ".hermes/plans/", "/hermes", "hermes curator restore"):
                    self.assertIn(preserved, i18n)
                self.assertIn("Configure {provider.name} in PonoTrading", (base / "pono/workspace/connector-setup-panel.tsx").read_text())
                self.assertIn("PonoTrading update", (root / "apps/desktop/electron/update-handoff-report.ts").read_text())
