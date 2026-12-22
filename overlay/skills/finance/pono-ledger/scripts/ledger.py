"""Summarize an explicitly selected normalized journal or expense CSV offline."""
from __future__ import annotations

import argparse
import csv
from datetime import date
import json
from pathlib import Path
import re
from collections import defaultdict

SCHEMAS = {
    "journal": {"id", "date", "currency", "gross_pnl", "fees"},
    "expenses": {"id", "date", "currency", "category", "amount"},
}
AMOUNT = re.compile(r"(-?)([0-9]{1,12})(?:\.([0-9]{1,2}))?\Z")
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}\Z")
LABEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9 _/-]{0,59}\Z")
MAX_ROWS = 500_000
MAX_BYTES = 64 * 1024 * 1024


def minor(value, *, signed=False):
    m = AMOUNT.fullmatch(value)
    if not m or (m[1] and not signed):
        raise ValueError("invalid monetary amount; use decimal units with up to two places")
    units = int(m[2]) * 100 + int((m[3] or "").ljust(2, "0"))
    return -units if m[1] else units


def total(value):
    return f"{'-' if value < 0 else ''}{abs(value) // 100}.{abs(value) % 100:02d}"


def summarize(kind, path, currency, *, breakdown=False):
    if kind not in SCHEMAS or not re.fullmatch(r"[A-Z]{3}", currency):
        raise ValueError("explicit three-letter currency and valid file kind are required")
    if not path.is_file() or path.stat().st_size > MAX_BYTES:
        raise ValueError("select a regular CSV file at most 64 MiB")
    ids = set()
    months = defaultdict(lambda: [0, 0, 0])
    categories = defaultdict(int)
    first = last = None
    with path.open("r", encoding="utf-8-sig", newline="") as source:
        rows = csv.reader(source, strict=True)
        header = [field.strip().lower() for field in next(rows, ())]
        if len(set(header)) != len(header) or set(header) != SCHEMAS[kind]:
            raise ValueError("wrong or duplicate normalized CSV headers")
        for index, cells in enumerate(rows, 2):
            try:
                if index > MAX_ROWS + 1 or len(cells) != len(header):
                    raise ValueError("row limit exceeded or missing/extra cells")
                row = dict(zip(header, (cell.strip() for cell in cells), strict=True))
                row_id = row["id"]
                if not ID.fullmatch(row_id) or row_id in ids:
                    raise ValueError("invalid or duplicate record ID")
                if row["currency"] != currency:
                    raise ValueError("currency does not match requested currency")
                raw_day = row["date"]
                if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", raw_day):
                    raise ValueError("expected a YYYY-MM-DD date")
                try:
                    day = date.fromisoformat(raw_day)
                except ValueError:
                    raise ValueError("invalid calendar date") from None
                if kind == "journal":
                    gross = minor(row["gross_pnl"], signed=True)
                    fee = minor(row["fees"])
                else:
                    label = row["category"]
                    if not LABEL.fullmatch(label):
                        raise ValueError("invalid expense category")
                    label = label.lower()
                    if label not in categories and len(categories) >= 100:
                        raise ValueError("too many expense categories (maximum 100)")
                    gross, fee = minor(row["amount"]), 0
                    categories[label] += gross
                ids.add(row_id)
                first = day if first is None else min(first, day)
                last = day if last is None else max(last, day)
                period = raw_day[:7]
                if period not in months and len(months) >= 1200:
                    raise ValueError("too many months (maximum 1200)")
                bucket = months[period]
                bucket[0] += 1
                bucket[1] += gross
                bucket[2] += fee
            except ValueError as exc:
                raise ValueError(f"record {index}: {exc}") from None
    if not ids:
        raise ValueError("CSV has no records")

    def render(count, gross, fee):
        values = {"records": count}
        if kind == "journal":
            values.update(gross_pnl=total(gross), fees=total(fee), net_pnl=total(gross-fee))
        else:
            values["expenses"] = total(gross)
        return values

    return {
        "schema_version": 1,
        "kind": kind,
        "mode": "local_snapshot",
        "currency": currency,
        "first_record_date": first.isoformat(),
        "last_record_date": last.isoformat(),
        "totals": render(len(ids), sum(m[1] for m in months.values()), sum(m[2] for m in months.values())),
        **({"months": {key: render(*months[key]) for key in sorted(months)}} if breakdown else {}),
        **({"categories": {key: total(categories[key]) for key in sorted(categories)}}
           if kind == "expenses" and breakdown else {}),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=sorted(SCHEMAS))
    parser.add_argument("csv_file", type=Path)
    parser.add_argument("--currency", required=True, help="Three uppercase letters; no conversion.")
    parser.add_argument("--breakdown", action="store_true", help="Add monthly and expense category breakdowns.")
    args = parser.parse_args(argv)
    try:
        result = summarize(args.kind, args.csv_file, args.currency, breakdown=args.breakdown)
    except (OSError, UnicodeError, csv.Error) as exc:
        parser.exit(2, f"error: CSV could not be read ({type(exc).__name__}); check format and permissions\n")
    except ValueError as exc:
        parser.exit(2, f"error: {exc}\n")
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
