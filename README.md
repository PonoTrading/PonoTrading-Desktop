# PonoTrading Desktop

An open-source trader-first workspace based on Hermes Desktop. Use the Trading rail for markets, local price research and charts, notebooks, trade journals, and business expenses. All existing general-purpose Hermes capabilities remain available. Python runs the local calculations; no model is needed for those workflows.

![PonoTrading local workspace with chats, agents and routines](docs/workspace.png)

**Free-first development preview.** The project is built from a pinned Hermes source archive and PonoTrading overlay. The native Journal, Business Ledger, analysis and notebooks keep their data and computation on the user's computer; no Pono-hosted database, AI subscription or model is required. Users configure their own third-party connections and models, and choose the tool permissions. Market Currents opens the existing site; an existing legacy FundedFlow read-only file/snapshot workflow remains optional. Source checks are not installer releases, and there are no verified signed installers or live broker connections in this increment.

## Try a two-bar study

With Python 3.11 or newer, run this from the repository root. The example is synthetic and runs offline without a model, account or package installation.

```sh
python overlay/skills/finance/pono-bars/scripts/bars.py overlay/skills/finance/pono-bars/example.csv --symbol DEMO --source synthetic --seconds 60 --level 101
```

Expect two bars, a high of 102, a low of 99 and a three-point range. The first bar spans 101. A price inside a bar's range does not establish an execution.

## The Trading workspace

- **Markets:** open the PonoTrading market dashboard and prep. Discover user-managed [broker and market integrations](docs/trading-integrations.md), including TradingView, Webull, Interactive Brokers and tastytrade. Guides and configuration drafts are not connected accounts or included data feeds; users initiate setup and approve provider permissions.
- **Price History & Charts:** select a local normalized CSV/Parquet file or preview a mapped CSV, supported workbook or vendor export. View candlesticks or OHLC bars, volume, indicators, crosshair, zoom, pan, reference levels and earlier/later intraday history windows in ET or UTC. Strict-time and observed-bar chart views distinguish gaps; page replay reveals the loaded bars in order and hides reference overlays during playback. A separate [daily, weekly and monthly chart viewer](docs/local-chart-index.md#session-date-charts-and-cli) preserves the exact date labels of date-only exports. No price feed is included. See [chart windows](docs/local-price-charts.md), [source conventions](docs/local-chart-source-conventions.md), [indicators](docs/local-chart-indicators.md), [replay](docs/chart-page-replay.md) and [data rights](docs/local-chart-data-rights.md).
- **Research:** run deterministic [session and opening-range studies](docs/market-structure-study.md), [compare two local price series](docs/cross-series-comparison.md) with explicit timestamp alignment, or create a notebook starter with a native folder picker, example data and setup instructions. Study outputs describe the selected data, not trading signals or performance guarantees. Optional [specialist profiles](docs/specialists.md) can help organize tasks; no notebook packages or server start automatically.
- **Journal & Business Ledger:** create, edit, delete, and list locally stored closed trades, expenses and income. Preview and confirm normalized CSV imports, export portable CSV, view exact totals by currency and run deterministic [journal analytics](docs/local-ledger-analytics.md). Record [prop accounts](docs/local-prop-accounts.md) using editable local templates. Files from a synced folder, local disk, or a user-authorized connector can use the same import workflow. See [local store](docs/fundedflow-local-store.md) and [user-controlled connections](docs/local-first-connectors.md). Existing separate legacy read-only FundedFlow snapshots are optional and never required for these local features.

The same calculation tools work independently of the desktop through their Python CLI. Pine compatibility is [under evaluation](docs/pine-compatibility.md), not a bundled production scripting engine. The inherited Nous usage reporting is disabled; see [usage privacy](docs/usage-privacy.md). For user-configured connections, leave secrets in the provider or secure credential store; no private keys belong in this repository.

## Trading capabilities FAQ

**Can I place orders?** The native chart, research, journal, ledger and prop-account tools work with your local records and are not order-entry screens. User-configured broker APIs and MCP connectors may offer market data, account information, trade preparation or order actions, depending on the provider and your authorized permissions. The general-purpose Hermes connector framework remains available. Follow provider authorization, paper/live environment and confirmation workflows; see [broker and market integrations](docs/trading-integrations.md). Installing this workspace does not establish a broker connection or include market data.

## Build the desktop

Install Python 3.11+, uv, Node 26.12.1 and pnpm 12.15.0. Run `python prepare.py` to verify and assemble [Hermes Agent v1.0.0](https://github.com/NousResearch/hermes-agent/tree/v1.0.0) with the files under `overlay/`. This downloads upstream source. For an existing archive use `--archive PATH`. Choose a new `--output PATH` for a second build. Edit tracked source under `overlay/` and keep generated trees out of commits.

| Target | From build/desktop |
| --- | --- |
| Windows 11 22H2+ | PowerShell, `./Start-PonoTrading.ps1` |
| Apple Silicon Mac, macOS 13+ | `bash Start-PonoTrading.sh` |
| Linux x64 | `bash Start-PonoTrading.sh` |

Use a short checkout path on Windows. Native dependencies may need C++ build tools, macOS command line tools or Linux GTK, NSS, ALSA and X11 development packages. See [platform checks](docs/platforms.md).

For a default **developer/source build**, choose **Continue locally**, or configure your own validated Discord OAuth project. The official PonoTrading download requires Pono Discord sign-in for entry; the user’s data and calculations still stay local. See [official versus developer distribution](docs/desktop-discord.md#official-downloads-versus-source-builds). No private credential is placed in this repository. Use a clean test workspace. The selected model can use enabled Hermes tools and user-configured connections according to the user's permissions, if the model supports tool calls. Local calculations and record keeping work without a model.

## Build with us

- [Roadmap and first tasks](ROADMAP.md)
- [Submit an improvement](CONTRIBUTING.md)
- [Write a data adapter](docs/adapters.md)
- [Privacy and vulnerability reporting](SECURITY.md)

PonoTrading Desktop is an independent project based on Hermes. Code is available under the [MIT license](LICENSE) except where separate notices apply. Keep upstream notices. The Inter and Instrument Serif licenses are in `overlay/apps/desktop/src/pono/`. The project name and wave mark identify PonoTrading. No endorsement, third-party service access or market data rights are granted.
