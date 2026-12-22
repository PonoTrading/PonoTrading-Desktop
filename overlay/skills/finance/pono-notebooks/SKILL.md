---
name: pono-notebooks
description: Create and run a local, model-free market research notebook with bounded dataset preview.
version: 0.1.0
author: PonoTrading
license: BSD-3-Clause
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [finance, research, notebook, pandas, parquet]
    category: finance
---

# Local research notebook

Use this when the trader wants to inspect a CSV or Parquet export, capture its provenance, or start a repeatable Python/Jupyter research project. No LLM is needed to run the notebook or the command line tools. See `README.md` for local setup.

Run from the skill directory with Python 3.11+:

    python scripts/workbench.py create "/path/to/new/research-folder"

The destination must not exist. This copies a notebook, a synthetic CSV, the local helper and optional requirements into that folder. It does not install anything, start a server, move data, or connect a provider.

With the dedicated dependencies installed explicitly, inspect an authorized local export without opening a notebook:

    python scripts/workbench.py preview "/path/to/export.parquet" --rows 20

The preview reads at most the first requested rows in original source order, not a market-session test. Do not send private rows or the path to a model unless explicitly authorized. `--fingerprint` optionally reads the entire file in bounded blocks for a repeatability receipt; it does not load the full dataset into memory. Never treat the preview as proof of complete sessions, adjustment policy, fills or live status. Use the separate `pono-bars` skill for bar validation and coverage analysis.
