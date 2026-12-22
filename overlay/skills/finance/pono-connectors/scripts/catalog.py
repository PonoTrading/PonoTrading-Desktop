"""Inspect a bundled provider catalog offline. Never connect to a provider."""
import argparse
import json
from pathlib import Path


def catalog():
    return json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf-8"))


def main():
    items = catalog()
    by_id = {item["id"]: item for item in items}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("provider", nargs="?", choices=tuple(by_id), help="provider ID")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--wizard", action="store_true", help="print setup fields and review steps")
    mode.add_argument("--hermes-setup", action="store_true",
                        help="print a user-run Hermes command, without running it")
    args = parser.parse_args()
    if args.wizard:
        if not args.provider:
            parser.error("--wizard requires a provider")
        row = by_id[args.provider]
        fields = ("id", "name", "docs", "endpoint", "wizard")
        print(json.dumps({key: row[key] for key in fields if key in row}, indent=2))
        return
    if args.hermes_setup:
        row = by_id.get(args.provider, {})
        if row.get("wizard", {}).get("kind") != "hermes_remote_oauth":
            parser.error("OAuth command not verified; use --wizard with a provider")
        print(f"hermes mcp add pono-{row['id']} --url {row['endpoint']} --auth oauth")
        return
    print(json.dumps(by_id[args.provider] if args.provider else items, indent=2))


if __name__ == "__main__":
    main()
