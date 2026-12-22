import importlib.util
import sys
import tempfile
from pathlib import Path
from types import ModuleType
from unittest import TestCase
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "pono_specialists", Path(__file__).parents[1] / "overlay" / "pono_specialists.py"
)
catalog = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = catalog
SPEC.loader.exec_module(catalog)


class SpecialistTest(TestCase):
    def test_all_profile_defaults_are_local_and_do_not_clobber(self):
        with tempfile.TemporaryDirectory() as temp:
            home = Path(temp)
            calls = []
            native = ModuleType("hermes_cli.profiles")
            native.get_profile_dir = lambda name: home / name

            def create(name, **kwargs):
                calls.append((name, kwargs))
                target = home / name
                target.mkdir()
                (target / "SOUL.md").write_text(kwargs["soul"], encoding="utf-8")
                return target

            def seed(profile, *, quiet, problems):
                for name in next(deck.skills for deck in catalog.SPECIALISTS if deck.id == profile.name):
                    destination = profile / "skills" / name / "SKILL.md"
                    destination.parent.mkdir(parents=True)
                    destination.touch()
                return {}

            native.create_profile = create
            native.seed_profile_skills = seed
            pkg = ModuleType("hermes_cli")
            pkg.__path__ = []
            with patch.dict(sys.modules, {"hermes_cli": pkg, "hermes_cli.profiles": native}):
                selected = catalog.SPECIALISTS[0]
                self.assertEqual(catalog.install([selected.id]), [{"id": selected.id, "state": "created"}])
                user_soul = home / selected.id / "SOUL.md"
                user_soul.write_text("My customized workflow")
                self.assertEqual([x["state"] for x in catalog.install([])], ["existing"] + ["created"] * 4)
                self.assertEqual([x["state"] for x in catalog.install([])], ["existing"] * 5)
                self.assertEqual(user_soul.read_text(), "My customized workflow")

            self.assertEqual(len(calls), len(catalog.SPECIALISTS))
            for name, kwargs in calls:
                self.assertEqual(set(kwargs), {"no_alias", "seed_model", "description", "soul"})
                self.assertTrue(kwargs["no_alias"])
                self.assertFalse(kwargs["seed_model"])
                self.assertIn("No background work.", kwargs["soul"])
                self.assertFalse((home / name / "auth.json").exists())

    def test_every_catalog_skill_is_bundled(self):
        skills = Path(__file__).parents[1] / "overlay" / "skills"
        available = {p.parent.name for p in skills.rglob("SKILL.md")}
        for deck in catalog.SPECIALISTS:
            self.assertTrue(set(deck.skills) <= available)
