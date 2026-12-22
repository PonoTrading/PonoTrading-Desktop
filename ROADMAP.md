# Trading workstation roadmap

PonoTrading Desktop adds a dedicated trading workspace to Hermes Desktop, not a restricted replacement. Existing chat, agents, tools, plugins, models, and general workflows remain available. Local computation is the default for data-heavy quantitative tasks.

## First workstation increment (development preview)

- Trading navigation: Markets, Price History, Research, Journal & Expenses. Clearly distinguish local computation, optional external connections, and links that open in a browser.
- Local price data: native CSV/Parquet selection and supported vendor export mappings, bounded cancellable analysis, provenance, ranges and coverage windows. Native historical candle and OHLC chart view supports zoom, pan and crosshair, UTC/New York labels and optional fixed-bucket aggregation. No provider feed, data-hosting service or model is involved. Parquet needs the optional local Python dependency; the standalone CLI also works.
- Local notebooks: reproducible starter with synthetic data, bounded CSV/Parquet preview, explicit kernel/package setup; no remote kernel or model required.
- Native local-first trade journal, business expenses and income storage: CRUD, per-account/profile data separation, exact per-currency totals, deterministic import preview and portable CSV export. Existing FundedFlow read-only snapshots remain optional, not a local workflow dependency. No Pono-hosted journal or ledger sync is required.
- Retain existing chat and general-agent capabilities, and run desktop startup plus real offline sample regression.

These are development capabilities, not evidence of a signed public release, real-time connection, or signed-in entitlement.

## Expanded workstation increment (review branch)

- **Research:** Session Study runs deterministic local historical price analysis. Choose an OHLC file and an explicit session schedule, or run the bundled fictional sample. Inspect coverage, gaps, true range, previous-session levels and realized volatility. Use the local CLI for bounded paged output and JSONL exports to Python, pandas, Polars, DuckDB or Jupyter. [Study reference](docs/local-session-study.md).
- **Journal & ledger:** The local Prop Accounts view adds reusable, versioned templates, lifecycle and observed equity/fee/payout records in the selected workspace. Generic examples are editable; named firm templates are dated references, not automatic rules feeds or official payout eligibility checks. [Account reference](docs/local-prop-accounts.md). The local Analytics view calculates closed-trade metrics and currency-separated income/expense reports, and the NinjaTrader 8 Trades import path previews an export before an explicit stable-ID import. [Analytics](docs/local-ledger-analytics.md) · [NinjaTrader import](docs/ninjatrader-journal-import.md).
- **Markets:** Find official broker and data connection options from the setup catalog. TradingView and Webull can open native OAuth setup drafts; Alpaca and tastytrade open local MCP setup drafts with paper/sandbox research defaults. Our optional Tradier quote-snapshot and Tradovate positions adapters also have native drafts, with user-supplied Python paths and credentials; their API calls are tested against synthetic responses, not live accounts. Other providers document verified prerequisites and setup steps; the app does not assume compatibility or a live connection. Saving and provider authorization remain separate user actions, as do the existing native tool permissions.
- **Specialists:** Set up any of five built-in trading agent profiles from Research. Each is provisioned with local skills and a focused role using the native profile system; the user's chosen model and permissions still apply. Setup does not copy provider credentials, overwrite an existing profile, or install third-party plugins automatically. [Specialist reference](docs/specialists.md).
- Contributor pull requests have a separate secret-free fixture workflow in the review branch, with the full platform build and official distribution still separate. The [resource manifest audit](docs/desktop-resource-audit.md) checks the local runtime and optional adapters for all packaging variants. Hosted runs and signed downloads must be independently verified before claiming release readiness.

## Next integration milestones

1. **Provider-specific imports.** Expand supported NinjaTrader/TradingView price mappings and add verified vendor-specific journal/FundedFlow import and reconciliation paths. Test session dates, offset timestamps, duplicates, mixed symbols, fees and partial closes; preserve raw provenance. No silent deduplication across accounts.
2. **Research workflows.** Add local session studies, gap fills, ranges, charts and notebooks over large files. Require exchange calendars, DST and explicit futures roll/adjustment policy. A notebook or chart should invoke deterministic code, not ask a model to do arithmetic.
3. **Markets workspace.** Attach user-configured, supported read-only data adapters; surface source, entitlement, timestamp and freshness before calling anything live. Use the same contracts for stored and streamed closed bars; test disconnects, corrections and alerts before enabling them.
4. **FundedFlow interoperability.** Expand supported portable provider formats and user-controlled third-party connector workflows. Preserve stable IDs and reconciliation; distinguish simulated account P&L, payout proceeds and actual business expenses. Keep all normal features local-first; managed hosting, if ever offered, is separate and optional. The official Pono Discord sign-in is independent of model/connector identity; developers use their own OAuth project.
5. **Distribution readiness.** Test Windows, Apple Silicon and Linux builds in clean profiles, upgrades/data retention, privacy, licensing and appropriate platform signing. Source launch and CI checks do not imply signed downloadable installers.

## Decisions

Every calculation must be reproducible without an AI provider. The user chooses when to use AI for interpretation, code generation or setup. Never include private trading records, customer data or secrets in this repository. Integrations are optional, independently configured and scoped to the user's entitlement. Underlying general-purpose Hermes tools remain present; PonoTrading-specific market data integrations in this phase are read-only, not an execution or payment system.
