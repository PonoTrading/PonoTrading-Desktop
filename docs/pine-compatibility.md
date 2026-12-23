# Local scripting compatibility: evaluation, not a supported Pine runtime

The workstation's own OHLC chart and native indicator calculations run on the user's selected, locally authorized data. They do not require TradingView MCP, a market-data subscription, a model, or Pono-hosted data. The native EMA uses an SMA seed; it is not represented as Pine Script parity.

## Preliminary open-source evaluation

- [PineTS](https://github.com/LuxAlgo/PineTS) documents native v5/v6 script input and custom OHLCV. Its distribution is AGPL-3.0 or commercial; the MIT PonoTrading repository does not currently bundle it or change its license.
- [AlphaResin](https://github.com/fadhilmhd/alpharesin) is an independently developed, early-stage Apache-2.0 parser/converter and runtime. Its [LICENSE](https://github.com/fadhilmhd/alpharesin/blob/main/LICENSE) and [NOTICE](https://github.com/fadhilmhd/alpharesin/blob/main/NOTICE) must accompany any redistribution. The upstream [security policy](https://github.com/fadhilmhd/alpharesin/blob/main/SECURITY.md) requires the host to isolate generated JavaScript execution.

An isolated, offline smoke test of exact npm alpharesin@0.1.7 (integrity SHA-512 `vQ8wYORihQHsjwdVg3NbGjmHbD5Qj0l1FGitIYc/9wrSg6SDTMKqmoFoaAVRn2xM7YjLM/uBpMFqM2R87GuupA==`) used eight fictional closed five-minute bars beginning Jan. 5, 2026, 14:30 UTC (09:30 ET), with closes 100, 101, 99, 104, 102, 106, 105, 108, opens equal to closes, highs/lows one price unit above/below each close and volumes 1–8. A separate three-row CSV parsing control preserved one missing volume as null (mixed UTC and offset timestamps). Original native Pine v5 and v6 indicator scripts executed, returned matching SMA3 and RSI3 vectors, original timestamps, previous-close references, and null warm-up values. They did **not** match Pine's documented EMA initialization: AlphaResin produced null, null, 100, 102, 102, 104, 104.5, 106.25 (SMA-seeded), versus first-source seed 100, 100.5, 99.75, 101.875, 101.9375, 103.96875, 104.484375, 106.2421875 using the [Pine EMA reference formula](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.ema). This was an independent synthetic comparison, not a licensed TradingView data test. No runtime was installed into the project or distributed.

## Production acceptance before claiming compatibility

Treat script engines as code execution, not mere data parsing. Require an isolated process with no shell, bridge, credentials, unrestricted filesystem, network or broker/account access, and bounded time, memory, data and result size; validate structured plot values and timestamps before displaying. No remote imports or requests by default. Test ordinary v5 and v6 scripts on synthetic contiguous and gapped OHLCV, partial bars, explicit exchange time zone/session rules, DST, missing volume, lookahead and multi-timeframe coverage. Unsupported calls or approximation must be visible; never claim full Pine/TradingView parity from a few calculations. Separate actual licensed code/data rights from the language and chart interfaces. Keep accurate deterministic native charting useful without any Pine runtime.

An independently installed PineTS CLI may eventually be exposed through a generic local script-engine interface with the same isolation and validation. A separate subprocess does not by itself resolve AGPL obligations for a combined distributed product. Review the exact deployment and license before bundling, auto-installing, or promoting official support.

A second isolated test of exact npm `pinets@0.13.2` (AGPL-3.0-only package; registry integrity SHA-512 `DWaPZ7Hibg0kx2vJi5tpQq+F8P9Xi0yAJ1RzFkg/GcBUe9aCUL0z69eJyphJUHQyzxsaqoHUhG/bzxwXwoMfrA==`) ran the original v5 and v6 eight-bar indicator in the same bounded no-network/no-file runtime. It agreed on timestamps, prior close, SMA and RSI (within numerical rounding), and ATR3 matched an independent Wilder-recurrence control. **PineTS produced the same SMA-seeded EMA3 sequence as AlphaResin.** Neither passed the documented first-source-seeded EMA control. A different license or commercial purchase would not establish numeric parity. No strategy or multi-timeframe parity tested, no engine installed in the workstation, and no license change recommended on this evidence.

## Reproducible developer-only acceptance fixture (AlphaResin 0.1.7)

The synthetic fixture in [tests/pine-alpharesin-conformance.mjs](../tests/pine-alpharesin-conformance.mjs) is deliberately not part of app startup, packaging, or user script execution. No runtime dependency is added. In a disposable developer checkout, fetch the exact npm tarball separately and verify its SHA-512 against the pin above before extraction; preserve the upstream LICENSE and NOTICE. The fixture additionally checks the bundled `index.js` SHA-256 before importing it, takes no user dataset or Pine input, and uses exclusively original fixed synthetic scripts. Run only in a read-only, no-network OS sandbox with no credentials or other applications/data mounted, a 15-second external wall-clock timeout and a memory cap. Node permission mode is defense in depth, not a production sandbox. For example, **inside that isolated environment**, with Node 24+ and the verified extracted package:

```sh
# PACKAGEDIR is the absolute path of the verified unpacked npm package.
# FIXTURE is the absolute path of tests/pine-alpharesin-conformance.mjs.
# NODE is the absolute path of Node 24+.
env -i PATH=/usr/bin:/bin TZ=UTC timeout 15 "$NODE" \
  --max-old-space-size=128 --permission \
  --allow-fs-read="$PACKAGEDIR" --allow-fs-read="$FIXTURE" \
  "$FIXTURE" "$PACKAGEDIR/index.js" --baseline
```

Use `--strict` (the default) for the numeric eligibility gate. It exits nonzero for any mismatch; `--baseline` only confirms reproduction of the currently pinned known failures and fails on unexpected mismatches or fixes. Neither mode establishes full TradingView parity, permission to run arbitrary scripts, or permission to redistribute an engine. Review new package bytes and baselines before changing the pin. This is developer-only Linux cloud evidence; Windows/macOS sandbox design and operation remain separate.

On Dec. 23, 2026, 21 checks each for original Pine v5 and v6 (42 total) reproduced 34 passes and 8 known mismatches, four per version. References are independent formulas, explicit timestamp controls and local coverage expectations, not captured TradingView runtime data. Checks passed for ordinary SMA3, RSI3, ATR3, previous close, `na`/`nz`, missing volume, observed bars separated by a missing five-minute slot, exact UTC start/end timestamps, IANA minutes, complete aligned 15-minute higher-timeframe (HTF) values with gaps on/off and prior-confirmed offset, and a single simulated entry/exit with zero fees and default next-open fills. Strategy fixture is a synthetic simulation, not a live order or a production backtest validation.

Known failures:

| Check | Expected reference | Actual pinned runtime |
|---|---|---|
| EMA3 initialization | first source = 100; second = 100.5 | first two null; SMA seed = 100 on third bar |
| SMA3 across a deliberately missing source value | next valid third observation: 101.6667 | remains null for two more bars |
| `hour(time,"America/New_York")` across spring-forward/fall-back | 1, 3, 1, 1 | 6, 7, 5, 6 (UTC) |
| Incomplete local 15m HTF window at dataset end, gaps off, lookahead off | last confirmed close remains 106 | prematurely returns 108 on final observed 5m bar |

The HTF failure is a conservative **local dataset coverage** requirement, not a claim about TradingView's current unconfirmed realtime display: only eight closed 5m observations were supplied, leaving the ninth missing from the last 15m group. Historical complete groups passed, but the runtime's trailing output must not be treated as a confirmed value. Never infer exchange session boundaries or synthesize missing data. The DST control uses explicit UTC instants on 2026-03-08 and 2026-11-01 solely to check IANA offsets, not to imply an exchange was open.

References: [v6 SMA](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.sma), [v6 EMA](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.ema), [v6 ATR](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.atr), [v6 RSI](https://www.tradingview.com/pine-script-reference/v6/#fun_ta.rsi), [Pine time and IANA zones](https://www.tradingview.com/pine-script-docs/concepts/time/), [HTF and lookahead](https://www.tradingview.com/pine-script-docs/concepts/other-timeframes-and-data/), [strategy execution](https://www.tradingview.com/pine-script-docs/concepts/strategies/). The strict gate currently **fails**; do not expose this engine as compatible, silently substitute its values, or modify the native analytical EMA semantics based on these tests alone.
