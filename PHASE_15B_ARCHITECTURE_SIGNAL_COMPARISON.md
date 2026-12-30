# PHASE 15B Architecture Signal Comparison

Signal-count comparison only. No win rate, expectancy, drawdown, or profitability is calculated. The production classifier was not changed. No candle, database, or execution setting was written.

Evidence is `PHASE_15A_PER_BAR_SIGNALS.csv`. Rules come from `classifyStrategyDecisions` in `src/jforex/liveCandles.ts` and the strategy semantics in `PHASE_15A_SOURCE_SEMANTICS_REPORT.md`. Phase 13 established that the live screen only classifies the latest bar. Phase 14 found that a category model did not change the current trade list, and that an H4-bias model removed repeated bars without producing enough out-of-sample trades to judge.

## Rules compared

All counts below use the 1,833 aligned H1 rows whose `warmup` flag is `no`. Those are the rows where both the H1 bar and its paired H4 bar already have EMA 200. The other 1,194 aligned H1 rows are warm-up and are excluded from candidate counts. They stay in the CSV.

The paired H4 candle is `aligned_other_timestamp`. That candle had closed before the H1 close. No later H4 candle is read. No missing H1 hour is filled in.

**Model A** is the production classifier. A candidate is a row whose `classifier_result` is `BUY CANDIDATE` or `SELL CANDIDATE`.

**Model B** uses `h1_EMA_TREND` as the filter. The filter must be `buy` or `sell`. `flat` and `hold` are neutral and are not candidates. Triggers are `h1_EMA_CROSSOVER`, `h1_MACD`, and `h1_EMA_RSI`. At least one trigger must match the filter. If any of those triggers points the other way, the bar is rejected. `h1_EMA_TREND` is never a trigger. The variant `B+RSI` adds `h1_RSI` to that trigger list.

**Model C** uses `h4_EMA_TREND` from the already closed H4 candle as the bias. Neutral H4 bias is rejected. The H1 trigger rule is the same as Model B. `C+RSI` adds `h1_RSI`.

## Deduplication

Three different counts are kept apart.

- A **signal bar** is one warmed, aligned H1 row where the model says buy or sell.
- A **distinct entry event** is a new discrete trigger. For Model A, a non-trend strategy output in the confirmed direction is counted once per strategy, timeframe, and candle. The same H4 event is not counted again on later H1 rows that still point at that H4 candle. For Models B and C, the trigger has to fire on that H1 row, so each signal bar is one entry event.
- A **trade opportunity** is a run of consecutive signal bars on the same pair and in the same direction. One non-signal bar, or a change of direction, starts a new run. This is not a position simulator. It does not use stops, targets, or overlapping-price rules. It only stops a run from being counted once per bar.

## Pooled results

| Model | Signal bars | Buy | Sell | Entry events | Trade opportunities | Runs longer than one bar | A rejections that become candidates | Same-direction trigger also opposed | Opposing trigger and no same-direction trigger |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A, current classifier | 128 | 63 | 65 | 81 | 83 | 18 | 0 | 0 | 0 |
| B, H1 filter, RSI not a trigger | 59 | 29 | 30 | 59 | 59 | 0 | 2 | 0 | 48 |
| B+RSI | 59 | 29 | 30 | 59 | 59 | 0 | 2 | 0 | 89 |
| C, H4 bias, RSI not a trigger | 60 | 28 | 32 | 60 | 60 | 0 | 2 | 0 | 68 |
| C+RSI | 61 | 29 | 32 | 61 | 61 | 0 | 2 | 0 | 106 |

Model A is the only model with repeated signal bars. Its 128 bars collapse to 83 opportunities. Eighteen of those runs last more than one H1 bar. The extra bars are not new crosses. They are later H1 hours that still use the same closed H4 candle, while `EMA_TREND` remains in force. The classifier has no rolling window. The repetition comes from the pairing.

Models B and C do not inherit that repetition. Their trigger must occur on the H1 bar being judged, and those triggers last one bar. Every signal bar is its own opportunity.

Adding RSI does not create a continuation candidate for Model B. The 59 bars stay the same. It adds one Model C bar, a USD/JPY buy. It does increase the bars rejected because RSI points against the filter. On this file, RSI never fired in the filter's direction on the same bar as another opposing continuation trigger. The "both directions at once" count is zero for every variant. The opposing-trigger bars are bars where the filter was on and the only active trigger pointed the other way.

Of Model A's 1,705 non-confirmed warmed bars, Models B and C each accept 2. Both of those were `strategy_disagreement` under Model A. They are not a new population. The other 57 Model B bars, and 58 Model C bars, were already `BUY CANDIDATE` or `SELL CANDIDATE`.

Model A's rejection counts on the same 1,833 bars are unchanged from Phase 13: `ema_trend_only` 1,055, `no_entries` 328, `strategy_disagreement` 262, `single_entry` 60, confirmed 128.

## Pair results

Signal bars, then trade opportunities in parentheses. Buy and sell are signal-bar counts.

| Pair | Ready H1 bars | A bars (runs) | A buy/sell | B bars | B buy/sell | C bars | C buy/sell | B+RSI bars | C+RSI bars |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| EUR/USD | 326 | 22 (14) | 4/18 | 10 | 0/10 | 11 | 0/11 | 10 | 11 |
| GBP/USD | 301 | 17 (10) | 4/13 | 7 | 0/7 | 10 | 0/10 | 7 | 10 |
| USD/JPY | 302 | 21 (14) | 21/0 | 10 | 10/0 | 10 | 10/0 | 10 | 11 |
| AUD/USD | 301 | 25 (14) | 0/25 | 10 | 0/10 | 11 | 0/11 | 10 | 11 |
| USD/CHF | 302 | 21 (17) | 21/0 | 14 | 14/0 | 13 | 13/0 | 14 | 13 |
| USD/CAD | 301 | 22 (14) | 13/9 | 8 | 5/3 | 5 | 5/0 | 8 | 5 |

Neutral-filter bars and no-trigger bars are large. On EUR/USD, Model B sees 147 warmed bars where H1 `EMA_TREND` is neutral and 160 where the trend is active but none of the continuation triggers fire. Model C sees 84 neutral H4 bars and 220 active-bias bars with no H1 continuation trigger. That is the same quiet-event behavior Phase 13 measured. It is not a missing column in the CSV.

Opposing-trigger-only bars, RSI not included as a trigger: EUR/USD 9 for B and 11 for C, GBP/USD 6 and 9, USD/JPY 5 and 13, AUD/USD 8 and 13, USD/CHF 11 and 15, USD/CAD 9 and 7. Including RSI raises those counts and does not turn them into continuation candidates.

The two disagreement bars that B accepts, and that A rejects, are one GBP/USD bar and one AUD/USD bar. C accepts the same two. They are not a cluster.

## Missing data

Nothing was forward-filled.

| Pair | Last stored H1 open | Has `2026-12-18T13:00:00Z` H1 | Last stored H4 open | Has `2026-12-18T12:00:00Z` H4 |
| --- | --- | --- | --- | --- |
| EUR/USD | `2026-12-18T13:00:00Z` | yes | `2026-12-18T08:00:00Z` | no |
| USD/JPY | `2026-12-18T13:00:00Z` | yes | `2026-12-18T08:00:00Z` | no |
| USD/CHF | `2026-12-18T13:00:00Z` | yes | `2026-12-18T08:00:00Z` | no |
| GBP/USD | `2026-12-18T12:00:00Z` | no | `2026-12-18T08:00:00Z` | no |
| AUD/USD | `2026-12-18T12:00:00Z` | no | `2026-12-18T08:00:00Z` | no |
| USD/CAD | `2026-12-18T12:00:00Z` | no | `2026-12-18T08:00:00Z` | no |

The H4 candle that opens at `12:00Z` on 18 December is absent for every pair. Model C therefore cannot see a newer bias than `08:00Z`. GBP, AUD, and CAD are also missing one completed H1 candle. Their latest row is still a real stored candle. It is one hour behind the other three pairs.

Warm-up is 199 aligned H1 rows per pair, 1,194 in total. Strategy outputs on those rows are mostly `hold` because EMA 200 does not exist yet. They are not counted as candidates.

## How H4 reuse creates repeated signals

`EMA_TREND` stays on for many bars. An H4 cross is stored on one H4 candle. Every H1 row whose latest closed H4 candle is that same candle still sees the H4 cross. Model A treats each of those H1 rows as a new decision list, so one H4 event can confirm several neighboring H1 bars. That is why 128 signal bars become 83 opportunities, and why 81 distinct non-trend events sit inside those 128 bars.

Model C does not do that. The H4 value is only a filter. A later H1 row with the same H4 bias and no new H1 trigger is `no_trigger`, not another candidate. Model B is similar, with the filter taken from H1 `EMA_TREND` instead of H4.

## Recommendation

Do not replace the production classifier with Model B or Model C on this evidence. They do not recover the 1,055 trend-only bars or the 328 empty bars. They accept 2 disagreement bars that Model A rejects. Almost every Model B or Model C candidate is already a Model A candidate. Including RSI does not add a continuation confirmation, except for one Model C bar.

The architecture that deserves a proper backtest is still Model A, the production classifier, counted as 83 trade opportunities rather than 128 repeated bars. That backtest should use `simulate` in `src/backtest/engine.ts`, not a signal count. Model C is the version of the proposed H4-bias rule that matches these columns, and it is the one to backtest only if the question is whether dropping the repeated H4-held bars changes fills. It should not be backtested as a way to find more trades. RSI should stay out of that continuation test. On this file, adding it does not create agreement with the trend.

This comparison does not show profitability. The samples are a few months long, three pairs are missing one H1 candle, and every pair is missing the unclosed H4 candle.

## Files

Created: `PHASE_15B_ARCHITECTURE_SIGNAL_COMPARISON.md` only.

No source file, test, configuration, candle ledger, database, or execution setting was modified. No package was installed. No candle was collected. No broker request was made. No order was submitted.
