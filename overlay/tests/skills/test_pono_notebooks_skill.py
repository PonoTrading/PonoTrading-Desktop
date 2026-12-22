"""Exercise the notebook skill through the generated project and local CLI."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SKILL = Path(__file__).resolve().parents[2] / "skills" / "finance" / "pono-notebooks"
CLI = SKILL / "scripts" / "workbench.py"


class WorkbenchTest(unittest.TestCase):
    def run_cli(self, *arguments, cwd=None):
        return subprocess.run([sys.executable, *map(str, arguments)], cwd=cwd, text=True, capture_output=True)

    def test_create_and_preview(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / "sandbox project"
            made = self.run_cli(CLI, "create", destination)
            self.assertEqual(made.returncode, 0, made.stderr)
            self.assertEqual(json.loads(made.stdout)["notebook"], "market-research.ipynb")
            self.assertEqual({p.name for p in destination.iterdir()},
                             {"market-research.ipynb", "synthetic.csv", "requirements.txt", "START-HERE.md", "workbench.py"})
            notebook = json.loads((destination / "market-research.ipynb").read_text())
            self.assertEqual((notebook["nbformat"], notebook["nbformat_minor"]), (4, 5))
            for cell in notebook["cells"]:
                if cell["cell_type"] == "code":
                    compile("".join(cell["source"]), "market-research.ipynb", "exec")
            result = self.run_cli("workbench.py", "preview", "synthetic.csv", "--rows", 2, "--fingerprint", cwd=destination)
            self.assertEqual(result.returncode, 0, result.stderr)
            receipt = json.loads(result.stdout)
            self.assertEqual(receipt["returned_rows"], 2)
            self.assertEqual(receipt["rows"][1]["close"], "101.5")
            self.assertEqual(receipt["sha256"], hashlib.sha256((destination / "synthetic.csv").read_bytes()).hexdigest())
            self.assertNotIn(str(destination), result.stdout)
            (destination / "synthetic.csv").write_text("touched")
            self.assertEqual(self.run_cli(CLI, "create", destination).returncode, 2)
            self.assertEqual((destination / "synthetic.csv").read_text(), "touched")
            if importlib.util.find_spec("pandas"):
                runner = """
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path.cwd()))
notebook = json.loads(Path('market-research.ipynb').read_text())
scope = {}
for cell in notebook['cells']:
    if cell['cell_type'] == 'code':
        exec(compile(''.join(cell['source']), 'market-research.ipynb', 'exec'), scope)
assert scope['result']['returned_rows'] == 3
assert scope['receipt']['source'] == 'PonoTrading synthetic example'
"""
                (destination / "synthetic.csv").write_bytes((SKILL / "templates" / "synthetic.csv").read_bytes())
                run = self.run_cli("-c", runner, cwd=destination)
                self.assertEqual(run.returncode, 0, run.stderr)

    def test_bad_input_and_bounded_reads(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "bars.csv"
            file.write_text("time,High, high \n1,2,3\n", encoding="utf-8")
            self.assertIn("duplicate", self.run_cli(CLI, "preview", file).stderr)
            file.write_text("time,price\n1,2\n2,3,4\n", encoding="utf-8")
            prefix = self.run_cli(CLI, "preview", file, "--rows", 1)
            self.assertEqual(prefix.returncode, 0, prefix.stderr)
            self.assertEqual(json.loads(prefix.stdout)["rows"], [{"time": "1", "price": "2"}])
            self.assertIn("width", self.run_cli(CLI, "preview", file).stderr)
            self.assertEqual(self.run_cli(CLI, "preview", file, "--rows", 1001).returncode, 2)
            remote = self.run_cli(CLI, "preview", "https://example.invalid/market.csv")
            self.assertEqual(remote.returncode, 2)
            self.assertIn("local path", remote.stderr)

    @unittest.skipUnless(importlib.util.find_spec("pyarrow") and importlib.util.find_spec("pandas"),
                         "optional pandas and pyarrow are not installed")
    def test_parquet_prefix(self):
        import pyarrow as pa
        import pyarrow.parquet as pq

        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "bars.parquet"
            pq.write_table(pa.table({"time": [1, 2, 3], "close": [3.5, 4.5, 5.5]}), file)
            result = self.run_cli(CLI, "preview", file, "--rows", 2)
            self.assertEqual(result.returncode, 0, result.stderr)
            receipt = json.loads(result.stdout)
            self.assertEqual(receipt["rows"], [{"time": 1, "close": 3.5}, {"time": 2, "close": 4.5}])
            self.assertIsNone(receipt["sha256"])


if __name__ == "__main__":
    unittest.main()
