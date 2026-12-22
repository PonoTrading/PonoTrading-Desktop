# Trading workstation roadmap

PonoTrading Desktop adds a dedicated trading workspace to Hermes Desktop, not a restricted replacement. Existing chat, agents, tools, plugins, models, and general workflows remain available. Local computation is the default for data-heavy quantitative tasks.

## First workstation increment (development preview)

- Trading navigation: Markets, Price History, Research, Journal & Expenses. Clearly distinguish local computation, optional external connections, and links that open in a browser.
- Local price data: native CSV/Parquet selection and supported vendor export mappings, bounded cancellable analysis, provenance, ranges and coverage windows. Native historical candle and OHLC chart view supports zoom, pan and crosshair, UTC/New York labels and optional fixed-bucket aggregation. No provider feed, data-hosting service or model is involved. Parquet needs the optional local Python dependency; the standalone CLI also works.
- Local notebooks: reproducible starter with synthetic data, bounded CSV/Parquet preview, explicit kernel/package setup; no remote kernel or model required.
- Native local-first trade journal, business expenses and income storage: CRUD, per-account/profile data separation, exact per-currency totals, deterministic import preview and portable CSV export. Existing FundedFlow read-only snapshots remain optional, not a local workflow dependency. No Pono-hosted journal or ledger sync is required.
- Retain existing chat and general-agent capabilities, and run desktop startup plus real offline sample regression.

These are development capabilities, not evidence of a signed public release, real-time connection, or signed-in entitlement.

## Next integration milestones

1. **Provider-specific imports.** Expand supported NinjaTrader/TradingView price mappings and add verified vendor-specific journal/FundedFlow import and reconciliation paths. Test session dates, offset timestamps, duplicates, mixed symbols, fees and partial closes; preserve raw provenance. No silent deduplication across accounts.
2. **Research workflows.** Add local session studies, gap fills, ranges, charts and notebooks over large files. Require exchange calendars, DST and explicit futures roll/adjustment policy. A notebook or chart should invoke deterministic code, not ask a model to do arithmetic.
3. **Markets workspace.** Attach user-configured, supported read-only data adapters; surface source, entitlement, timestamp and freshness before calling anything live. Use the same contracts for stored and streamed closed bars; test disconnects, corrections and alerts before enabling them.
4. **FundedFlow interoperability.** Expand supported portable provider formats and user-controlled third-party connector workflows. Preserve stable IDs and reconciliation; distinguish simulated account P&L, payout proceeds and actual business expenses. Keep all normal features local-first; managed hosting, if ever offered, is separate and optional. The official Pono Discord sign-in is independent of model/connector identity; developers use their own OAuth project.
5. **Distribution readiness.** Test Windows, Apple Silicon and Linux builds in clean profiles, upgrades/data retention, privacy, licensing and appropriate platform signing. Source launch and CI checks do not imply signed downloadable installers.

## Decisions

Every calculation must be reproducible without an AI provider. The user chooses when to use AI for interpretation, code generation or setup. Never include private trading records, customer data or secrets in this repository. Integrations are optional, independently configured and scoped to the user's entitlement. Underlying general-purpose Hermes tools remain present; PonoTrading-specific market data integrations in this phase are read-only, not an execution or payment system.
