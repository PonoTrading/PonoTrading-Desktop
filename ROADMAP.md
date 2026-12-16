# Public roadmap

Priority goes to workflows a trader can reproduce without market credentials or model fees. Proposals are open for discussion. There is no promised release date.

## Working today

- [x] Local desktop preview, configurable Pono theme and selectable AI providers
- [x] Read-only CSV, JSON and JSONL analysis with a synthetic example
- [x] A shared source tree and manual platform checks

## Next, with acceptance criteria

1. **Historical imports** — add synthetic fixtures for session dates and offset timestamps. Report duplicate headers and inconsistent symbols before calculating. A good first contribution.
2. **Session studies** — compare the overnight range with the first 30 minutes of New York trading. Require an exchange calendar, daylight saving tests, explicit futures roll rules and excluded-session counts.
3. **Cross-platform readiness** — reproduce clean startup on Windows and Apple Silicon. Publish build evidence and review signing, privacy, network destinations and upstream licenses before shipping installers.

## Later

- Read-only API and MCP adapters with explicit delayed, historical and live status.
- Replay closed bars through the same calculations as live updates. Test disconnects, late corrections and alert deduplication before relying on notifications.
- Optional journal imports and risk summaries using simulated accounts first.

## Decisions

Core calculations must work with AI disabled. Private trading history stays out of this repository. No order execution in this phase. Each proposed integration should name a real workflow, the data rights it requires and how to test it with synthetic inputs.
