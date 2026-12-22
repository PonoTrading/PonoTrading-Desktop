# Desktop FundedFlow journal and business ledger

The desktop store is local-only. It can be used without signing in; the desktop main process must provide a stable account scope (a generated local profile ID or a verified authenticated account identity) and workspace ID. The default local profile namespace stays available even when Pono sign-in changes or Internet access is unavailable. A separate verified member workspace is opt-in; expiry locks it until explicit selection/sign-in, not an automatic merge. Do not accept these values from a renderer payload or reuse an authenticated scope after sign-out. IDs are hashed into separate databases under the application-selected data root. This isolates app scopes; it is not a substitute for OS account permissions or disk encryption. The Python tool does not open an authorization session, connect to remote storage, or call a model.

## Stable CLI boundary

`overlay/skills/finance/pono-ledger/scripts/ledger_store.py --data-root ABS --account-id ID --workspace-id ID ACTION --kind KIND`

- Kinds: `trade`, `expense`, and `income`. Business amounts are positive; the kind determines direction.
- `list [--limit 100] [--offset 0]` returns bounded `records`, `total` and exact `totals_by_currency` for that kind across the selected workspace.
- `create` accepts a JSON object on stdin, `update --id UUID --revision N` accepts a full replacement object, and `delete --id UUID --revision N` removes a record. Reload stale revisions before editing or deleting.
- `preview-import --file FILE --origin local|google-drive|plugin [--source-label LABEL]` validates and simulates a CSV import, then rolls back its record changes. First use can initialize the empty database. `import-csv` takes the same arguments and commits as one transaction. Preview and actual import should use the same selected bytes and source label; the importer checks file identity during the read. File reading is explicit and local. Drive or another plugin is a user-managed import source only, not an automatic sync. The returned preview total is projected, not committed.
- `export-csv --file NEW.csv` writes a new same-folder staged CSV with exclusive publication. A local filesystem with hard-link support is required; no existing destination is overwritten. Use a local export directory before handing the file to a Drive or other connector. No connector is granted access by the CLI.

Commands return JSON on stdout. Validation errors exit 2 and are reported on stderr. Do not log raw journal rows, financial data, personal paths, account IDs, or command argv in production.

## Data contract

Trades are closed, realized trades. Required fields: `timestamp,symbol,side,quantity,gross_pnl,fees,currency`. Optional: `notes,account,entry_timestamp,entry_price,exit_price`. Timestamps require an explicit UTC offset; `side` is long or short. The stored `timestamp` is the realized/close time. Fees must be explicitly nonnegative, not inferred; net is gross minus fees. Don't send broker-reported net P/L as gross or subtract its commission twice.

Expenses and income use `date,description,category,amount,currency` plus optional `notes`. Amounts and quantities have a decimal-string contract (up to 16 whole and eight fractional digits), not floating point. Currency is an explicit three-letter code and totals never convert or mix currencies. No automatic inference of tax categories, business deductions, trading fills, payouts, recurring obligations or adjustments.

Normalized unversioned CSV must use those exact columns (case/outer-space normalization) and may add `external_id`. Broker CSVs and the hosted FundedFlow site's provider files are not assumed equivalent. Native exports add `format_version=pono-ledger-v1`, `kind`, `record_id`, `external_id`, `source_origin`, and `source_label`. Text that could be interpreted as a spreadsheet formula is apostrophe-shielded on export and restored only by native versioned import. Copying between spreadsheets can change CSV interpretation, so keep the unedited backup for re-import.

Stable native IDs and namespaced external IDs resolve known matches without overwriting edits. Conflicting IDs fail the whole batch. If no ID is available, exact normalized contents serve as the conservative duplicate key; use stable external IDs to distinguish legitimately identical records. Use a consistent source label for repeated imports from the same account/exporter, even if the filename changes. Provenance records the current source and retains archived origin when a native export is moved between local workspaces. Edits keep the record ID, provenance, and update time. Export/import is a portable copy of entries, not a complete SQLite revision backup or web sync.

Run `python -m unittest discover -s tests -p test_ledger_store.py` for synthetic durability, scope, exact arithmetic, import, and export checks.
