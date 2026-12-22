"""Create a local notebook and preview a bounded prefix of a market export."""

from __future__ import annotations

import argparse
import csv
import hashlib
from itertools import islice
import json
from pathlib import Path
import shutil
import sys

MAX_ROWS = 1000
TEMPLATES = ("market-research.ipynb", "synthetic.csv", "requirements.txt", "START-HERE.md")


def create_project(destination: str | Path) -> Path:
    source = Path(__file__).resolve().parent.parent / "templates"
    target = _local_path(destination, must_exist=False)
    if not all((source / name).is_file() for name in TEMPLATES):
        raise ValueError("Create projects from the bundled skill, not the copied preview helper.")
    target.mkdir(mode=0o700)  # Existing destinations are never modified.
    created = []
    try:
        for name, template in (
            *((name, source / name) for name in TEMPLATES),
            ("workbench.py", Path(__file__)),
        ):
            output = target / name
            # Exclusive creation refuses to replace any pre-existing entry.
            with template.open("rb") as input_stream, output.open("xb") as output_stream:
                created.append(output)
                shutil.copyfileobj(input_stream, output_stream)
    except OSError:
        # Do not remove paths that exclusive creation did not create.
        for output in reversed(created):
            output.unlink(missing_ok=True)
        try:
            target.rmdir()
        except OSError:
            pass
        raise
    return target.resolve()


def _local_path(path: str | Path, *, must_exist: bool = True) -> Path:
    def reject_remote(value: str) -> None:
        if "://" in value or value.startswith(("//", chr(92) * 2)):
            raise ValueError("Choose a local path, not a URL or network share.")
    reject_remote(str(path))
    resolved = Path(path).expanduser().resolve(strict=must_exist)
    reject_remote(str(resolved))
    return resolved


def _csv_preview(stream, rows: int) -> tuple[list[str], list[dict]]:
    reader = csv.reader(stream, strict=True)
    header = next(reader, [])
    normalized = [value.strip().casefold() for value in header]
    if not normalized or any(not v for v in normalized):
        raise ValueError("CSV must have a non-empty header for every column.")
    if len(normalized) != len(set(normalized)):
        raise ValueError("CSV contains duplicate column names (ignoring case and spaces).")
    records = []
    for row in islice(reader, rows):
        if len(row) != len(header):
            raise ValueError(f"CSV row ending on line {reader.line_num} does not match the header width.")
        records.append(dict(zip(header, row)))
    return header, records


def _stat_signature(info) -> tuple[int, int, int, int]:
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


def preview_file(file: str | Path, rows: int = 20, *, fingerprint: bool = False) -> dict:
    if isinstance(rows, bool) or not isinstance(rows, int) or not 1 <= rows <= MAX_ROWS:
        raise ValueError(f"rows must be from 1 to {MAX_ROWS}.")
    path = _local_path(file)
    if not path.is_file():
        raise ValueError("Choose a local regular file.")
    suffix = path.suffix.lower()
    if suffix not in (".csv", ".parquet"):
        raise ValueError("Choose a .csv or .parquet file.")
    initial = path.stat()
    if suffix == ".csv":
        with path.open("r", encoding="utf-8-sig", newline="") as stream:
            columns, records = _csv_preview(stream, rows)
    else:
        try:
            import pandas  # Required for Arrow's conversion and ISO JSON output.
            import pyarrow.parquet as pq
        except ImportError as exc:
            raise ValueError("Install pandas and pyarrow in your local research environment.") from exc
        try:
            with pq.ParquetFile(path) as parquet:
                columns = parquet.schema_arrow.names
                if len(columns) != len(set(columns)):
                    raise ValueError("Parquet contains duplicate column names.")
                batch = next(parquet.iter_batches(batch_size=rows, use_threads=False), None)
                records = [] if batch is None else json.loads(
                    batch.to_pandas().to_json(orient="records", date_format="iso")
                )
        except TypeError as exc:
            raise ValueError("This Parquet schema cannot be converted for preview.") from exc
    digest = None
    if fingerprint:
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if _stat_signature(initial) != _stat_signature(path.stat()):
        raise ValueError("The export changed while it was being read. Try again with a stable copy.")
    return {
        "file": path.name,
        "format": suffix[1:],
        "bytes": initial.st_size,
        "sha256": digest,
        "mode": "source_order_prefix",
        "requested_rows": rows,
        "returned_rows": len(records),
        "columns": columns,
        "rows": records,
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="operation", required=True)
    create = sub.add_parser("create", help="Copy the starter into a new directory")
    create.add_argument("destination")
    preview = sub.add_parser("preview", help="Read a bounded prefix of a local export")
    preview.add_argument("file")
    preview.add_argument("--rows", type=int, default=20)
    preview.add_argument("--fingerprint", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.operation == "create":
            print(json.dumps({"directory": str(create_project(args.destination)), "notebook": TEMPLATES[0]}))
        else:
            print(json.dumps(preview_file(args.file, args.rows, fingerprint=args.fingerprint), ensure_ascii=True))
    except (OSError, ValueError, csv.Error) as exc:
        print(f"Research workbench: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
