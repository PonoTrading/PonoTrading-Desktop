import json
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

CLI = Path(__file__).resolve().parents[2] / "skills/finance/pono-ledger-transfer/scripts/receipt.py"


def invoke(*args):
    return subprocess.run([sys.executable, str(CLI), *map(str, args)], text=True, capture_output=True)


class TransferReceipt(unittest.TestCase):
    def test_windows_cross_kind_ctime_and_same_kind_change_guards(self):
        sys.path.insert(0, str(CLI.parent))
        self.addCleanup(sys.path.pop, 0)
        import receipt
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "synthetic.csv"
            content = b"a,b\r\n1,2\r\n"
            file.write_bytes(content)
            path_identity = (1, 7, len(content), 11, 20)
            fd_identity = (1, 7, len(content), 11, 11)
            snapshots = [path_identity, fd_identity, path_identity, fd_identity, path_identity]
            def adapter(name):
                return SimpleNamespace(name=name, open=receipt.os.open, fdopen=receipt.os.fdopen,
                    fstat=receipt.os.fstat, O_RDONLY=receipt.os.O_RDONLY,
                    O_NONBLOCK=getattr(receipt.os, "O_NONBLOCK", 0),
                    O_BINARY=getattr(receipt.os, "O_BINARY", 0))
            with patch.object(receipt, "os", adapter("nt")), patch.object(receipt, "_identity", side_effect=snapshots):
                result = receipt.inspect_csv(file)
            self.assertEqual(result["sha256"], hashlib.sha256(content).hexdigest())
            for index in (2, 3, 4):
                for field in range(5):
                    with self.subTest(snapshot=index, field=field):
                        changed = snapshots.copy()
                        value = list(changed[index])
                        value[field] += 1
                        changed[index] = tuple(value)
                        with patch.object(receipt, "os", adapter("nt")), patch.object(receipt, "_identity", side_effect=changed):
                            with self.assertRaisesRegex(ValueError, "File changed"):
                                receipt.inspect_csv(file)
            with patch.object(receipt, "os", adapter("posix")), patch.object(receipt, "_identity", side_effect=snapshots):
                with self.assertRaisesRegex(ValueError, "File changed"):
                    receipt.inspect_csv(file)

    def test_copy_roundtrip_and_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            original = root / "synthetic source.csv"
            content = b"date,description,category,amount,currency\r\n2026-12-01,Example,Other,12.00,USD\r\n"
            original.write_bytes(content)
            check = invoke(original)
            self.assertEqual(check.returncode, 0, check.stderr)
            receipt = json.loads(check.stdout)
            self.assertEqual(set(receipt), {"bytes", "sha256"})
            self.assertEqual(receipt["bytes"], len(content))
            self.assertNotIn(str(original), check.stdout)
            self.assertNotIn("Example", check.stdout)
            copy = root / "renamed.csv"
            shutil.copyfile(original, copy)
            result = invoke(copy, "--expect-sha256", receipt["sha256"].upper())
            self.assertEqual(result.returncode, 0)
            self.assertIs(json.loads(result.stdout)["match"], True)
            copy.write_bytes(content.replace(b"\r\n", b"\n"))
            result = invoke(copy, "--expect-sha256", receipt["sha256"])
            self.assertEqual(result.returncode, 1)
            self.assertIs(json.loads(result.stdout)["match"], False)
            self.assertEqual(original.read_bytes(), content)

    def test_validation_explicit_path_and_safe_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(invoke("https://drive.example/file.csv").returncode, 2)
            self.assertEqual(invoke(root / "other.json").returncode, 2)
            missing = root / "private.csv"
            result = invoke(missing)
            self.assertEqual(result.returncode, 2)
            self.assertNotIn(str(missing), result.stderr)
            missing.write_text("synthetic\n", encoding="utf-8")
            self.assertEqual(invoke(missing, "--expect-sha256", "bad").returncode, 2)


if __name__ == "__main__":
    unittest.main()
