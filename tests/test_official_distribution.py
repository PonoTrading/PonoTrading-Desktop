"""Test public-only official distribution build inputs."""
import base64
import json
import unittest
from prepare import official_public_config


def legacy(role, ref):
    claims = base64.urlsafe_b64encode(json.dumps({"role": role, "ref": ref}).encode()).decode().rstrip("=")
    return f"fixture.{claims}.fixture"


class OfficialBuildConfigTests(unittest.TestCase):
    URL = "https://example.supabase.co"

    def test_only_public_inputs(self):
        for key in ["sb_publishable_example_fixture", legacy("anon", "example")]:
            self.assertEqual(official_public_config({"PONO_OFFICIAL_PUBLIC_PROJECT_URL": self.URL,
                                                    "PONO_OFFICIAL_PUBLIC_PUBLISHABLE_KEY": key}),
                             (self.URL, key))

    def test_invalid_build_refuses_assembly_without_disclosing_values(self):
        for key in ["", "sb_secret_fake", legacy("service_role", "example"), legacy("anon", "other"), "abc.abc.def"]:
            with self.assertRaises(SystemExit) as failure:
                official_public_config({"PONO_OFFICIAL_PUBLIC_PROJECT_URL": self.URL,
                                        "PONO_OFFICIAL_PUBLIC_PUBLISHABLE_KEY": key})
            if key:
                self.assertNotIn(key, str(failure.exception))
        with self.assertRaises(SystemExit):
            official_public_config({"PONO_SUPABASE_URL": self.URL,
                                    "PONO_SUPABASE_PUBLISHABLE_KEY": "sb_publishable_developer_fixture"})
