"""Run from the repository root: python -m unittest discover -s overlay/tests/skills -p 'test_pono_ledger_skill.py'."""
from contextlib import redirect_stderr, redirect_stdout
import io
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2] / 'skills/finance/pono-ledger'
spec = importlib.util.spec_from_file_location('pono_ledger', ROOT / 'scripts/ledger.py')
ledger = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ledger)


class MemoryCsv:
    def __init__(self, value, size=None):
        self.value = value
        self.size = len(value.encode()) if size is None else size

    def is_file(self):
        return True

    def stat(self):
        return SimpleNamespace(st_size=self.size)

    def open(self, *args, **kwargs):
        return io.StringIO(self.value, newline="")


class LedgerTests(unittest.TestCase):
    def cli(self, kind, text, *options):
        out, err = io.StringIO(), io.StringIO()
        with patch.object(ledger, "Path", lambda _: MemoryCsv(text)), redirect_stdout(out), redirect_stderr(err):
            self.assertEqual(ledger.main([kind, "fixture.csv", "--currency", "USD", *options]), 0)
        self.assertEqual(err.getvalue(), "")
        return json.loads(out.getvalue())

    def test_journal_summary(self):
        path = ROOT / "examples/journal.csv"
        result = self.cli("journal", path.read_text(encoding="utf-8"))
        self.assertEqual(result["totals"], {"records": 3, "gross_pnl": "62.25", "fees": "9.40", "net_pnl": "52.85"})
        self.assertNotIn("months", result)
        self.assertNotIn("SIM-01", str(result))

    def test_expenses_breakdown(self):
        path = ROOT / "examples/expenses.csv"
        result = self.cli("expenses", path.read_text(encoding="utf-8"), "--breakdown")
        self.assertEqual(result["totals"], {"records": 3, "expenses": "39.89"})
        self.assertEqual(result["categories"], {"data": "29.90", "platform": "9.99"})
        self.assertEqual(result["months"]["2026-01"]["expenses"], "24.94")

    def test_conflicting_inputs(self):
        header = "id,date,currency,gross_pnl,fees\n"
        good = "T,2026-01-05,USD,10.25,0.05\n"
        for text in (
            "",
            header,
            header + good + good,
            header + good.replace("USD", "EUR"),
            header + good.replace("01-05", "02-31"),
            header + good.replace("10.25", "1e6"),
            header + good.replace("0.05", "-1"),
            header + good.replace("0.05", "0.005"),
            header + good.rstrip() + ",extra\n",
            header + good.rsplit(",", 1)[0] + "\n",
            header.replace("gross_pnl", " FEES ") + good,
        ):
            with self.subTest(text=text):
                with self.assertRaises(ValueError):
                    ledger.summarize("journal", MemoryCsv(text), "USD")

    def test_exact_negative_net(self):
        result = self.cli("journal", "id,date,currency,gross_pnl,fees\nL,2026-02-03,USD,-0.01,0.01\n")
        self.assertEqual(result["totals"]["net_pnl"], "-0.02")

    def test_failures_emit_no_json(self):
        out, err = io.StringIO(), io.StringIO()
        with patch.object(ledger, "Path", lambda _: MemoryCsv('id,date,currency,gross_pnl,fees\n"broken')), redirect_stdout(out), redirect_stderr(err):
            with self.assertRaises(SystemExit) as failure:
                ledger.main(["journal", "bad.csv", "--currency", "USD"])
        self.assertEqual(failure.exception.code, 2)
        self.assertEqual(out.getvalue(), "")
        self.assertNotIn("broken", err.getvalue())

    def test_size_limit(self):
        with self.assertRaisesRegex(ValueError, "64 MiB"):
            ledger.summarize("journal", MemoryCsv("", ledger.MAX_BYTES + 1), "USD")


if __name__ == "__main__":
    unittest.main()
