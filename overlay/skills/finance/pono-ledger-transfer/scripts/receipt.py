"""Record or verify the byte identity of one selected Journal or Ledger CSV."""

import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import stat
import sys


def _identity(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _same_open_file(path_identity, fd_identity):
    # Windows stat(path) and fstat(fd) can use different ctime sources.
    # Only cross-kind comparisons exclude ctime, never same-kind snapshots.
    return path_identity[:4] == fd_identity[:4] if os.name == "nt" else path_identity == fd_identity


def inspect_csv(file: Path, expected=None):
    if expected is not None and not re.fullmatch(r"[A-Fa-f0-9]{64}", expected):
        raise ValueError("Expected fingerprint must be 64 hex characters.")
    if file.suffix.casefold() != ".csv":
        raise ValueError("Select one exported CSV file.")
    path_initial = file.stat()
    if not stat.S_ISREG(path_initial.st_mode):
        raise ValueError("The selected CSV is not an available regular file.")
    digest = hashlib.sha256()
    total = 0
    # O_NONBLOCK on POSIX prevents hanging if an input is swapped for a FIFO.
    fd = os.open(file, os.O_RDONLY | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0))
    with os.fdopen(fd, "rb") as stream:
        initial = os.fstat(stream.fileno())
        if not stat.S_ISREG(initial.st_mode):
            raise ValueError("The selected CSV is not an available regular file.")
        path_before = _identity(path_initial)
        opened = _identity(initial)
        if not _same_open_file(path_before, opened) or _identity(file.stat()) != path_before:
            raise ValueError("File changed before receipt. Retry with a stable local copy.")
        while chunk := stream.read(1024 * 1024):
            total += len(chunk)
            digest.update(chunk)
        if (opened != _identity(os.fstat(stream.fileno()))
                or path_before != _identity(file.stat()) or total != initial.st_size):
            raise ValueError("File changed during receipt. Retry with a stable local copy.")
    value = digest.hexdigest()
    result = {"bytes": total, "sha256": value}
    if expected is not None:
        result["match"] = hmac.compare_digest(value, expected.lower())
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", help="One local CSV path")
    parser.add_argument("--expect-sha256", help="Fingerprint of the original snapshot")
    args = parser.parse_args(argv)
    if "://" in args.file:
        parser.error("Select a local path, not a URL.")
    try:
        result = inspect_csv(Path(args.file).expanduser(), args.expect_sha256)
    except (OSError, RuntimeError):
        print("Unable to read selected CSV. Confirm it is local and available.", file=sys.stderr)
        return 2
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return 2
    print(json.dumps(result, sort_keys=True))
    return 1 if result.get("match") is False else 0


if __name__ == "__main__":
    raise SystemExit(main())
