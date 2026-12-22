# Write a read-only connector

Run `python examples/connector.py` from the repository root. It maps a synthetic provider event into a bar, checks the instrument and completion status, then calls the same analyzer used by the file skill. The expected range is three points.

Keep the transport separate from the calculations. Convert the provider's payload into a sequence of rows with a symbol, an offset-aware ISO start time or daily session date, open, high, low, close and optional volume. Keep missing volume unknown. Check completion explicitly and reject mixed contracts. Preserve the original source, interval, time convention, venue, feed entitlement and adjustment policy in the caller. The default analyzer returns snapshot results; supply explicit start/end, interval and known breaks for window coverage checks.

For each new integration include synthetic examples of a normal response, a partial page, a stale timestamp and a wrong instrument. A replay should match file output for the same completed bars. Never infer live coverage from a successful historical request. Trading, withdrawals and account write permissions are outside this interface.

Use the desktop SDK for UI panels. Use a skill for instructions on invoking a tool. Keep pricing calculations in testable code. An MCP server can supply data when authorized, but its output still needs the same checks.
