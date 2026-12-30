# PHASE 5 — Stock Time Machine and Historical Validation

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`
Previous phases: `PHASE_1_STOCK_DATA_FOUNDATION_REPORT.md`, `PHASE_2_STOCK_SCANNER_NEWS_REPORT.md`, `PHASE_3_STOCK_ANALYST_ENTRY_REPORT.md`, `PHASE_4_STOCK_EXIT_BUDGET_REPORT.md`

Phase 5 adds a TSLA-only historical Time Machine under `src/stocks/timemachine/`. It reconstructs Phase 2/3 signals from candles that were complete at each evaluation timestamp, builds Phase 4 trade plans, and simulates fills and exits with explicit cost and execution assumptions. This is a research and validation module. It does not submit orders.

A `POSITIVE_HISTORICAL_RESULT` would not authorize an order or prove future profitability. The actual stored TSLA evaluation in this phase is `INSUFFICIENT_DATA`.

## Files created

- `src/stocks/timemachine/types.ts`
- `src/stocks/timemachine/inventory.ts`
- `src/stocks/timemachine/replay.ts`
- `src/stocks/timemachine/simulate.ts`
- `src/stocks/timemachine/metrics.ts`
- `src/stocks/timemachine/montecarlo.ts`
- `src/stocks/timemachine/oos.ts`
- `src/stocks/timemachine/run.ts`
- `src/stocks/timemachine/persist.ts`
- `tests/stock-timemachine.test.ts`
- `PHASE_5_STOCK_TIMEMACHINE_REPORT.md`

## Files modified

- `src/stocks/storage/store.ts` — added `stock_timemachine_runs`, `stock_historical_trades`, and `stock_simulation_results` on the existing stock database, plus duplicate-run protection.

Phase 1 providers, Phase 2 scanner formulas, Phase 3 entry confirmation, and Phase 4 exit planning were reused. Forex source files were not edited in this phase. No package was installed. No historical TSLA download was started.

## Historical replay methodology

The replay walks evaluation clocks in chronological order:

- Each 5-minute candle becomes visible at timestamp + 5 minutes.
- Each daily candle becomes visible at the New York regular-session close of that date.

At clock `T`, the engine keeps only candles that are complete as of `T`. It then runs the existing `scanTsla()` and `evaluateTslaEntries()` functions on that visible slice. Phase 3 is called with `quote: null`, so a missing live quote does not block historical confirmation and a stale quote is not invented.

A scanner detection is counted separately from a confirmed entry trigger. Only `CONFIRMED_BUY` signals produce a Phase 4 plan. Plans are created with a modeled quote around the trigger price because historical bid/ask was not stored. That modeled quote is labeled as modeled. It is not a live quote and it is not an observed spread.

The same `signalId` is evaluated once. Later clocks cannot reuse the latest indicator values for an earlier timestamp, because each clock rebuilds the visible candle set from scratch.

Simulation starts only after the trigger. Later candles are used for fills and exits. They are not shown to the scanner or entry engine at the trigger clock.

## Entry and exit assumptions

### Opening Range Breakout

- The trigger is the completed 5-minute breakout candle.
- The simulated market entry is the next eligible 5-minute candle open, exactly 5 minutes later.
- The fill is not taken at the breakout candle close.
- If that next 5-minute bar is missing, the opportunity is unfilled. No price is invented.
- After the fill, only same-session regular 5-minute candles are followed.
- The configured `tradingSessionCutoff` is applied to opening-range trades only. The default Phase 4 fixture cutoff used in tests is 15:55 New York time.
- If the cutoff bar is missing, the trade exits at the last available same-session candle. Later sessions are not used to flatten an opening-range trade.

### Daily setups

Applies to 20-day closing-high breakout, bull flag, MA20 reclaim, and RSI oversold bounce.

- The trigger occurs only after the completed daily candle.
- The preferred fill is the next regular session's first available completed 5-minute bar.
- If no later 5-minute bar exists, the next daily open is used and labeled `next_daily_open_lower_resolution`.
- If neither bar exists, the opportunity is unfilled.
- Daily setups do not use the opening-range 15:55 flatten rule.
- Phase 4 holding text says daily plans remain valid through the trigger session date and exit at stop, target, or invalidation. There is no separate numeric daily holding-period setting. The Time Machine therefore holds a filled daily trade until stop, target, or the end of available history, and records that limitation.
- If Phase 4 configuration is missing, including `tradingSessionCutoff`, the replay reports `CONFIGURATION_REQUIRED` and does not invent a holding period.

### Fill price and costs

Fill price = next eligible open + configured slippage + half of the modeled spread.

If the next open is already through the stop or at/above the target, no fill is taken.

Round-trip fees are `feePerShare * 2`. Net R uses Phase 4 `riskPerShare`.

Spread is always labeled modeled. Historical bid/ask was unavailable, so spread is not treated as observed.

### Stop, target, gap, and ambiguity

- Stop touch: candle low or open at or below the planned stop.
- Target touch: candle high or open at or above the planned target.
- If one candle touches both stop and target, and lower-resolution data cannot order the touches, stop is assumed first and the trade is marked ambiguous.
- If price gaps through the stop, the exit uses the available open minus slippage, not the original stop price.
- Target gaps use the available open minus slippage rather than an unverified improvement.
- MFE is the maximum high minus fill price. MAE is the maximum fill price minus low.
- Holding duration is exit timestamp minus fill timestamp.

## No-look-ahead validation

Fixture tests confirm:

- At 14:50 UTC on 2026-12-18, the 14:45 breakout candle is visible and the 14:50 and 14:55 candles are not.
- At 14:47 UTC, the unfinished 14:45 candle is not visible.
- The simulated opening-range fill uses the 14:50 open, not the 14:45 close.
- Replay rebuilds scanner and entry inputs from the visible slice at each clock.

The latest stored signal is not reused for earlier timestamps.

## Metrics and formulas

Metrics are computed from filled simulated trades only. Detections, confirmed triggers, unfilled opportunities, and filled trades stay separate. Manual trades are not mixed in.

For a filled-trade sample of net R values `r1..rn`:

- Win rate = wins / n, where a win is net R > 0
- Average winning R = sum of winning net R / win count
- Average losing R = sum of losing net R / loss count
- Expectancy in R = sum(ri) / n
- Profit factor = sum of winning net R / absolute sum of losing net R
- Net R after costs = sum(ri)
- Maximum drawdown = largest peak-to-trough decline of the cumulative net R path
- Maximum consecutive losses = longest run of net R <= 0
- Average holding duration, average MFE, and average MAE are arithmetic means of the filled trades

Each trade keeps the source candle timestamps used for the trigger, fill, and exit path.

## Monte Carlo methodology

Monte Carlo is optional and separate from historical replay.

- Default seed: 19
- Default replays: 10,000
- Minimum sample: 20 eligible sessions and 20 filled trades
- Resampling unit: complete session blocks of filled-trade net R, with replacement
- Candles are not independently resampled
- The generator is mulberry32, so the same seed and sample reproduce the same percentiles
- Reported values: 5th, median, and 95th percentiles of expectancy, maximum drawdown, and losing streak

If the sample is below the minimum, the result is `INSUFFICIENT_DATA` and no resample is run.

Monte Carlo output is a scenario distribution from the available historical sample. It is not a guaranteed probability, not expected future performance, and not a broker paper fill.

## Out-of-sample and walk-forward validation

Filled trades are sorted by fill timestamp. They are never shuffled before signal evaluation.

- In-sample fraction default: 0.70, chronological
- Out-of-sample: the later remainder
- Walk-forward: chronological blocks when enough trades exist
- Win-rate interval: Wilson 95% interval
- Expectancy interval: normal 95% interval when at least two trades exist

If filled trades are below the minimum, or the out-of-sample slice is empty, the result is `INSUFFICIENT_EVIDENCE`.

Strategy parameters were not optimized against the out-of-sample period. No strategy was promoted from a backtest.

Evidence states:

- `INSUFFICIENT_DATA`
- `INSUFFICIENT_EVIDENCE`
- `NEGATIVE_HISTORICAL_RESULT`
- `MIXED_HISTORICAL_RESULT`
- `POSITIVE_HISTORICAL_RESULT`

A positive historical label still does not authorize an order.

## Cost and execution sensitivity

Each run evaluates:

- Base configured slippage and the modeled spread
- Higher slippage scenario, default 0.05 per share
- Wider modeled spread, twice the base modeled spread

IEX volume remains `iex_only` and is not treated as consolidated market volume. The report records whether the sign of expectancy changes across those cost scenarios.

## Actual TSLA data availability

Inspected path: `E:\Tradexa-main\data\tradexa-stocks.db`

| Item | Result |
| --- | --- |
| Stock database present | No |
| 1-minute TSLA candles | 0 |
| 5-minute TSLA candles | 0 |
| Daily TSLA candles | 0 |
| Date range by timeframe | None |
| Missing 5-minute intervals | None stored, because no candles are stored |
| IEX feed coverage | None stored |
| Incomplete sessions | None stored |
| News items | 0 |
| Additional history downloaded | No |
| Real TSLA evaluation | `INSUFFICIENT_DATA` |

`data/` currently contains the Forex databases `tradexa.db` and `tradexa-demo.db`, plus `jforex-live`. Those Forex files were not modified. No live broker trading call was made. No Alpaca history request was made.

Because sufficient real TSLA history is absent, the engine was implemented and tested with labeled fixtures. Fixture results are not live or historical TSLA performance.

## Fixture results

These results come from deterministic synthetic fixtures and an explicit test configuration. They are not TSLA market results.

The fixture suite confirmed:

- Chronological replay and hidden future candles
- All five setup types can be reconstructed and simulated
- Opening-range fill at the next 5-minute open
- Daily fill at the next session 5-minute open when that bar exists
- Daily fill at the next daily open, labeled lower resolution, when only daily candles exist
- Missing next bar produces an unfilled opportunity
- Same-candle stop and target assumes stop first
- Gap through stop fills at the open after slippage
- Target-first, time-based, MFE, MAE, fees, and slippage
- Monte Carlo seed determinism and minimum-sample refusal
- Chronological out-of-sample separation
- IEX attribution and `iex_only` labeling
- Missing stored history reported as `INSUFFICIENT_DATA`
- Duplicate Time Machine runs rejected

A fixture opening-range example used trigger close 102.4 at `2026-12-18T14:45:00.000Z` and filled at the `2026-12-18T14:50:00.000Z` open. That is a fixture path, not a TSLA trade.

## Storage

The existing stock database path remains `data/tradexa-stocks.db`. The store still rejects `tradexa.db`.

Persisted fields include simulation configuration via the run payload, seed, source date range, provider, feed, methodology version, trade outcomes, and metrics. A second insert of the same `runId` returns `duplicate`.

## Test outcomes

- `npx tsc --noEmit`: passed
- `tests/stock-timemachine.test.ts`: 11 tests passed
- Full suite `npm test`: 129 files, 1061 tests passed

Phase 4 ended at 128 files and 1050 tests. The added file and 11 tests are the Phase 5 fixture suite.

Tests used fixtures and temporary stock databases only. No live API credentials, internet history download, broker account, or order permission was used.

## Limitations

- No stored TSLA history exists, so no real historical expectancy, drawdown, or Monte Carlo result can be reported.
- Historical bid/ask is unavailable. Spread is modeled.
- IEX volume is not consolidated volume.
- Daily-only fills have lower execution resolution than next-session 5-minute fills.
- Daily holding continues to stop, target, or end of history because no numeric daily holding-period config exists beyond the Phase 4 holding text.
- Opening-range cutoff exits depend on the configured cutoff and available same-session candles.
- Same-candle stop and target cannot be ordered without lower-resolution data, so stop is assumed first.
- Planning quotes are modeled from the trigger price.
- Monte Carlo and confidence intervals need a larger real sample than currently exists.
- Incomplete-session detection uses a 70-bar regular-session heuristic for 5-minute coverage.
- News availability cannot be assessed without the stock database.
- Fixture success does not validate live TSLA behavior.

## Whether evidence is sufficient for further paper testing

Evidence is not sufficient for further paper testing of these setups.

The Time Machine engine is implemented and fixture-tested. The real TSLA sample is missing, so historical performance, out-of-sample results, and Monte Carlo distributions cannot be assessed. Paper testing would not be supported by this phase's evidence.

Phase 6 was not started.

## Safety confirmations

- Forex behavior is unchanged by this phase. Forex source files were not edited.
- Forex execution flags remain false, including `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled`.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Live trading remains disabled.
- No broker trading endpoint was contacted.
- No broker order endpoint was called.
- No paper order was created or submitted.
- No live order was created or submitted.
- No order was submitted.
- No existing Forex ledger was modified.
- The emergency halt was not changed.
- No background scan was started.
- Strategy parameters were not changed to improve reported performance.
- Time Machine output keeps `orderAuthorized: false`.
