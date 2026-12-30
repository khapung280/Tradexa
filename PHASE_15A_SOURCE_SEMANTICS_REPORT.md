# PHASE 15A Source Semantics and Signal Evidence

Read-only extraction. The production classifier, strategies, thresholds, ledgers, and execution settings were not changed. No broker request was made.

The per-bar file is `PHASE_15A_PER_BAR_SIGNALS.csv`. It was built by calling the existing `listStrategies()` and `classifyStrategyDecisions` on the stored candles. It is not a new strategy and it is not a backtest.

Phase 13 did include H4. Its diagnostic table counted H4 strategy outputs separately, and its classifier table paired each evaluated H1 close with the latest H4 candle that had already closed. This export uses that same pairing. Phase 14 used the same production strategy functions for its offline comparison. Neither phase changed the code.

## 1. The five strategies

Source: `src/backtest/strategies.ts`. The scanner calls `listStrategies()` with the defaults on lines 4–7: RSI oversold 30, RSI overbought 70, EMA trend mode `continuous`.

Indicator math is in `src/analysis/indicators.ts`.

- EMA seeds with the SMA at index `period - 1`, then uses `k = 2 / (period + 1)`. First EMA 20 is candle 20. First EMA 50 is candle 50. First EMA 200 is candle 200.
- RSI is Wilder. The first value is at index 14, after 14 close-to-close changes.
- MACD is EMA 12 minus EMA 26. The signal line is an EMA of period 9 on the MACD line, seeded with an SMA. The function defaults are lines 97–101.
- A cross is `crossoverFromDiffs`, lines 150–160. The previous difference must be on one side of zero, including zero, and the current difference must be strictly on the other side. An equal value does not cross.

The OANDA path builds one bar and calls `strategy.onBar(bar, "flat")` in `src/oanda/readSignalReport.ts` lines 96–100. It does not remember a position.

### EMA_CROSSOVER

Lines 51–77. Buy when EMA 20 crosses above EMA 50. Sell when EMA 20 crosses below EMA 50. Otherwise `hold`. Output is a one-bar event. The next bar is `hold` unless a new cross happens. It cannot repeat without a new cross. Warm-up lasts until both the current and previous EMA 20 and EMA 50 exist.

### EMA_TREND

Lines 80–128. The default mode is `continuous`. Buy while EMA 20 is above EMA 50, EMA 50 is above EMA 200, and the close is above EMA 20. Sell while that stack is reversed and the close is below EMA 20. Otherwise `flat`. This is persistent state. The same buy or sell is returned on every later bar while the stack remains true, with no new event required. `hold` is used only before EMA 200 exists, and in the non-default `transition` mode while an already-valid stack continues. `transition` is not what the scanner runs. Warm-up lasts until EMA 200 exists.

### RSI

Lines 131–137 and 198–208. The id is `RSI`. The period is 14. Buy when the previous RSI is at or below 30 and the current RSI is above 30. Sell when the previous RSI is at or above 70 and the current RSI is below 70. Otherwise `hold`. There is no `flat`. This is a one-bar event. RSI already below 30, or already between 30 and 70, does not fire. Warm-up lasts until both the current and previous RSI exist.

### MACD

Lines 140–166. Periods are 12, 26, and 9. Buy or sell only on a cross of `macd - signal` through zero, using the same cross function as EMA crossover. Otherwise `hold`. One-bar event. It does not stay active because the histogram is already negative or positive. Warm-up lasts until both the current and previous MACD line and signal line exist.

### EMA_RSI

Lines 169–195. Buy only when EMA 20 is above EMA 50 and RSI crosses up through 30. Sell only when EMA 20 is below EMA 50 and RSI crosses down through 70. Otherwise `hold`, or `flat` if a tracked position loses its EMA alignment.

It does not duplicate the other four strategies, but it reuses two of them. The RSI test is the same `crossRsi` function. The EMA test is only EMA 20 versus EMA 50, not the EMA 20/50 cross and not the EMA 20/50/200 stack. MACD is not an input. Because the scanner always passes `"flat"`, the position-exit branch never runs on the OANDA path. On the stored candles this combination fired twice: one USD/JPY H4 buy and one USD/CAD H4 buy. The code can fire. The stored history almost never puts a 30 or 70 cross on the required side of EMA 20/50.

## 2. The classifier

Source: `classifyStrategyDecisions` in `src/jforex/liveCandles.ts`, lines 226–248. The names for those outcomes are `reasonFor` in `src/oanda/decisionAggregate.ts`, lines 99–107. The six-pair scanner calls the same decision function through `confirmPracticeDecisions` in `src/oanda/multiPairScan.ts`. It does not add a second rule.

Definitions:

- An active output is `buy` or `sell`.
- `hold` and `flat` are neutral. They do not vote.
- Opposing means the active set contains both `buy` and `sell`.

`EMA_TREND` contributes only when it is `buy` or `sell`. Two `EMA_TREND` entries, and no other entries, do not confirm. The function returns `NO VALID SIGNAL`, and `reasonFor` names that `ema_trend_only`.

Counting is a flat list. H1 and H4 are not separate votes. Five strategies on two timeframes make ten items. There is no weight and no rolling window inside the function. Each call sees only the decisions it is given.

Rejection order:

1. Either series is not `valid`: `INSUFFICIENT DATA`.
2. Both directions are active: `STRATEGY DISAGREEMENT`.
3. No active output: `NO VALID SIGNAL` (`no_entries`).
4. Exactly one active output while any other item is `hold` or `flat`: `NO VALID SIGNAL`. `reasonFor` still labels a lone `EMA_TREND` as `ema_trend_only` because that check comes before the single-entry check. The verdict is unchanged.
5. Every active output is `EMA_TREND`: `NO VALID SIGNAL` (`ema_trend_only`).
6. Otherwise: `BUY CANDIDATE` or `SELL CANDIDATE` (`confirmed`).

The function does not remember the previous bar. A repeated confirmation in the export happens only because the inputs repeat. An H4 event stays in the paired inputs for every later H1 bar until the next H4 candle closes. The classifier itself does not keep a signal alive. The live scanner does not walk history. It classifies the latest H1 bar and the latest H4 bar once.

## 3. EMA_RSI overlap

`EMA_RSI` is not a copy of `EMA_CROSSOVER`, `EMA_TREND`, MACD, or a bare RSI reading.

| Compared with | Shared piece | What is different |
| --- | --- | --- |
| RSI | The 30 and 70 cross | Also requires EMA 20 versus EMA 50 |
| EMA_CROSSOVER | Nothing in the formula | Cross of EMA 20 through EMA 50, with no RSI test |
| EMA_TREND | EMA 20 versus EMA 50 is one part of the stack | Trend also requires EMA 200 and the close versus EMA 20, and it stays on |
| MACD | Nothing | Different indicator |

The practical overlap is that an `EMA_RSI` buy is an RSI buy that also has EMA 20 above EMA 50. It cannot add a vote on a bar where RSI did not cross.

## 4. Per-bar export

`PHASE_15A_PER_BAR_SIGNALS.csv` has 6,113 data rows plus a header. Chronological order is timestamp, then record type, then pair.

`aligned_h1` has 3,027 rows, one per stored H1 candle. Every stored H1 candle already had a closed H4 candle, so none were left unpaired. The paired H4 timestamp is `aligned_other_timestamp`. The ten raw columns are the five H1 outputs and the five outputs of that H4 candle. `ema_trend_direction` is the H4 `EMA_TREND` value, because that is the trend filter the proposed rule would read. `entry_event_direction` is derived only from the H1 event strategies `EMA_CROSSOVER`, `RSI`, `MACD`, and `EMA_RSI`. It is `buy` or `sell` when every active event shares that direction, `conflict` when they disagree, and `none` when none fired. `EMA_TREND` is not an entry event. `classifier_result` and `rejection_reason` come from the production function and `reasonFor`. `warmup` is `yes` until both the H1 and paired H4 bars have an EMA 200 value.

`closed_h4` has 3,086 rows, one per stored H4 candle. These are fully closed candles. The H4 open at `2026-12-18T12:00:00Z` is not stored, because it had not closed. The five H4 outputs, H4 trend direction, and H4 entry-event direction are filled. The classifier columns are `not_applicable` and `classifier_requires_h1_and_h4`. A separate H4 classifier was not invented.

Checked anchors:

- EUR/USD H1 `2026-12-18T13:00:00Z` pairs with H4 `2026-12-18T08:00:00Z`. H4 `EMA_TREND` is sell. The H1 entry event is `none`. The classifier is `NO VALID SIGNAL`, reason `ema_trend_only`.
- USD/JPY H1 `2026-12-18T13:00:00Z` pairs with H4 `2026-12-18T08:00:00Z`. Both trend readings are `flat`. The classifier is `NO VALID SIGNAL`, reason `no_entries`.

The latest advisory readings from Phase 14 are not columns in this file. They use other indicators. They can be recomputed from the candles, but they are not one of these five outputs.

## 5. H4 in the earlier audit

Phase 13 included H4. The H4 half of its first table is the strategy-count audit. The second table is the H1-plus-H4 classifier. This export adds the bar-level H4 outputs that the count table summarized. It does not add an H4-only confirmation result, because the production classifier does not have one.

## 6. Backtest engine

The production simulator is `simulate` in `src/backtest/engine.ts`. The execution contract is `EXECUTION_ASSUMPTIONS` in `src/backtest/assumptions.ts`. `walkForward` in `src/backtest/walk.ts` splits time and calls that same simulator. The Phase 14 comparison did not use this engine. Its R results came from a separate offline script and are not evidence from `simulate`.

| Question | Production engine |
| --- | --- |
| Signal time | The strategy sees the bar after that bar's indicators are computed. A non-hold decision is stored as pending. Lines 229–234. |
| Entry fill | The next candle's open. A buy pays ask plus slippage. A sell receives bid minus slippage. Lines 361–374 and assumptions lines 26 and 46. |
| Spread and slippage | Constant pip settings. Ask is bid plus the spread. Spread is charged once. This is not a variable OANDA spread. Assumptions lines 4–7. |
| Stop and target | Distances are measured from the entry candle's bid open. Long levels are bid prices. Short levels are ask prices. Lines 375–377. |
| Both hit in one bar | The stop is filled. `resolveExit` checks the stop before the target. Lines 426–433. |
| Overlap | One working list. An opposite signal can close, reverse, or be ignored through `onOpposite`. A new entry is refused once `maxPositions` is reached. Lines 312–327. |
| Look-ahead | Indicators for a segment use only that segment's closes. The decision at index `i` uses values through index `i`. The fill is index `i + 1`. A missing next candle does not fill. Lines 164–169 and 232. |
| Warm-up | The engine does not delete early candles. The strategies return `hold` while their inputs are null, so no pending order is created. |
| Holes | An unclassified hole closes an open position at the next real open and does not invent a candle. The default classifier does not call a weekend a verified closure. Assumptions lines 33–34. |

The six-pair scanner does not call `simulate`. A fair test of a new confirmation rule still needs this engine, or an explicitly separate research simulator, to be chosen before any performance number is treated as a Tradexa backtest.

## 7. Whether the proposed rule can be tested fairly

Yes, for a signal-count test on the stored history. The export has every aligned H1 bar, the H4 trend state, the H1 entry-event state, and the current classifier result, in time order, with warm-up marked. A later phase can define the trend-filter plus entry-trigger rule from those columns and compare its signals with `classifier_result` without refitting thresholds.

Not yet, for a performance claim. This phase did not run that comparison. The production backtest engine was not pointed at these OANDA ledgers. The Phase 14 script is not that engine. Sample size and cost handling still have to be fixed before anyone calls a result profitable.

## 8. Files

Created:

- `PHASE_15A_SOURCE_SEMANTICS_REPORT.md`
- `PHASE_15A_PER_BAR_SIGNALS.csv`

No other file was modified. No ledger, database, source file, test, configuration, or execution flag was changed. No package was installed. No order was submitted.
