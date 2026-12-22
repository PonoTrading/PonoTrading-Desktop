# Move Journal and Ledger data

The built-in Desktop workspace owns the local records. The default local workflow is free and requires no Pono-hosted database, token broker, subscription, Google login, or account credentials. CSV exports are portable snapshots, not a shared database or a live feed. Leave the database in its normal application storage. Uploading a snapshot does not make it sync; changes to either copy do not change the other.

| Route | Import into Desktop | Export out of Desktop |
| --- | --- | --- |
| **Local files** (Windows, macOS, Linux) | Choose the CSV in Journal or Ledger, inspect Import Preview, then apply. | Export the chosen record type to a local folder. |
| **Google Drive or another file service via browser** | Download the original CSV to the computer running Desktop, then select it. | Export locally, review the file, and upload the selected artifact through the service. |
| **Locally mirrored or mounted provider folder** | Ensure the exact file is available offline, then choose it in Desktop. | Export locally first; explicitly copy the reviewed snapshot to the intended synced folder. The sync client may upload it. |
| **Existing plugin or MCP connection** | If it can retrieve the exact original file to the Desktop computer, download it and use the same local preview. | If it supports original-file upload from that computer, use the checked account and folder and verify readback. Otherwise use the browser or local route. |

Pinned Hermes Desktop source includes **Connections**, configurable MCP servers (local command or HTTP), and installed plugin tools. These are ways to reuse a capable provider, not a built-in Google Drive account. No direct Drive transport or account setup is provided by this skill. A ChatGPT/other host connector does not automatically become a Hermes Desktop connector. If a provider offers an official OAuth flow, use the provider-hosted consent page and only the authorized scopes. Developers distributing their own OAuth client must register and maintain their own approved client and settings with the provider; Pono credentials are not distributed. No OAuth client is needed for local CSVs, personal browser downloads, or folders already managed by your own sync client. Never paste OAuth tokens, Drive cookies, or FundedFlow keys into the file or an agent prompt.

Do not open and re-save a native export in a spreadsheet before moving it between installations. Sheets and Excel can reformat dates, IDs, or numbers, and a Sheets-native document is not the same original CSV object. Use original bytes for transfer and the built-in preview for validation, including duplicates, timing and fees. Keep Journal (realized trade P&L and fees) separate from Ledger entries so you don't knowingly count the same fee twice. A neutral CSV is not a tax report or account backup.

## Verify a copy

In this skill directory, Python 3.11+:

```sh
python scripts/receipt.py "/path/to/original.csv"
python scripts/receipt.py "/path/to/downloaded-copy.csv" --expect-sha256 SHA256_FROM_FIRST_COMMAND
```

Quotes let you use filenames containing spaces. This helper opens one supplied path, streams its bytes in bounded blocks, and outputs only file size and SHA-256. It works on Windows, macOS and Linux with no added Python packages. It does not write, parse transactions, access other folders, or require a network connection. A path on a mounted or mirrored drive can still be managed by that drive's own client. Use a stable downloaded copy; repeat if the file changes while reading. Treat the digest as an identity receipt, not access authorization or authenticity.

Reject mismatched copies, then pick the correct original. Your own browser/account, installed plugin version, remote file support and signed-in connector operations are environment-specific and must be checked before use.
