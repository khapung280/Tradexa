# PHASE 14 Offline Strategy and Classifier Comparison

Read-only comparison on the candles already stored. No strategy, classifier, test, configuration, ledger, or database was changed. No broker request was made. The two experimental models exist only in this report.

The production rules used for model A are `listStrategies()` in `src/backtest/strategies.ts` (RSI 30/70, EMA trend `continuous`) and `classifyStrategyDecisions` in `src/jforex/liveCandles.ts` lines 226–248. Indicators come from `src/analysis/indicators.ts`. The six-pair scanner applies that classifier only to the latest H1 bar plus the latest closed H4 bar (`src/oanda/multiPairScan.ts`). Phase 13 documented why that latest bar is usually `NO_CONFIRMED_SIGNAL`. This phase measures the same rules across the whole stored history and compares two experiments that were fixed before the results were read.

Evaluated bars are those with an EMA 200 value, the 200th candle onward. H1 and H4 are paired only when the H4 candle had already closed. A repeated signal bar is every classified bar that says buy or sell. An independent trade is the first of those bars that is not already inside an open simulated trade.

Simulation, same for every model: enter at the signal close, stop at 1.5 ATR, target at 2R, stop checked before target, no overlapping trades, an open trade marked to the last close. The spread assumption is 1.4 pips times the pair's pip size (0.01 for USD/JPY, 0.0001 otherwise), with 0 and 2.0 pips checked as sensitivity. The in-sample slice is the first 70% of each H1 series. Later entries are out of sample. A result with fewer than 30 out-of-sample trades is not evidence of an edge.

## 1. How often each strategy is active

3,725 warmed H1 and H4 bars across six pairs.

| Strategy | Buy | Sell | Hold | Flat | Active share |
| --- | ---: | ---: | ---: | ---: | ---: |
| EMA_CROSSOVER | 27 | 28 | 3,670 | 0 | 1.5% |
| EMA_TREND | 974 | 1,112 | 0 | 1,639 | 56.0% |
| RSI | 79 | 55 | 3,591 | 0 | 3.6% |
| MACD | 150 | 150 | 3,425 | 0 | 8.1% |
| EMA_RSI | 2 | 0 | 3,723 | 0 | 0.05% |

`flat` is the EMA trend state when the 20/50/200 stack is not aligned. The other four strategies use `hold` while they wait for a cross. Those are different outputs. On a trend bar, the other four strategy readings were hold 8,024 times, the same direction 123 times, and the opposite direction 197 times. About 96% of the readings beside an active trend are neutral holds.

## 2. Pairwise direction

Correlation uses buy = +1, sell = -1, and hold or flat = 0, so a strategy that is usually neutral has a correlation near zero even if it agrees on the rare bars where both are active.

| Pair | H1 correlation | H1 both active | H1 agreement | H4 correlation | H4 both active | H4 agreement |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| EMA trend, EMA cross | 0.05 | 8 | 100% | 0.07 | 14 | 100% |
| EMA trend, RSI | -0.20 | 47 | 0% | -0.21 | 62 | 0% |
| EMA trend, MACD | 0.01 | 99 | 52% | 0.03 | 90 | 56% |
| EMA trend, EMA+RSI | n/a | 0 | n/a | 0.00 | 0 | n/a |
| EMA cross, RSI | 0.00 | 0 | n/a | 0.00 | 0 | n/a |
| EMA cross, MACD | 0.00 | 0 | n/a | 0.04 | 3 | 100% |
| RSI, MACD | 0.07 | 6 | 100% | 0.07 | 8 | 100% |
| RSI, EMA+RSI | n/a | 0 | n/a | 0.16 | 2 | 100% |

The important cell is EMA trend against RSI. All 109 bars where both were active pointed in opposite directions. RSI 30/70 is a reversal cross. When it fires during a trend, the production classifier treats that as disagreement and rejects the bar. MACD agrees with the trend only about half the time it fires beside it. EMA cross agrees with the trend whenever they fire together, but that happened on 22 bars in the whole sample.

## 3. RSI while EMA trend is active

2,086 bars had an EMA trend buy or sell. RSI was available on all of them. The median was 46.9.

| RSI bin | Bars | Share |
| --- | ---: | ---: |
| Below 30 | 309 | 14.8% |
| 30 up to 50 | 800 | 38.4% |
| 50 up to 70 | 801 | 38.4% |
| 70 or above | 176 | 8.4% |

Most trend bars sit between 30 and 70. A rule that treated RSI above or below 50 as a second confirming state would be true on a large share of trend bars. That would not be an independent event, and it was not tested as a trading rule here. It stays an observation.

## 4. Three confirmation models

Model A is the current classifier. It confirms when at least two of the ten readings are entries, they share one direction, and they are not all `EMA_TREND`.

Model B is an experiment. Each family has one vote: trend (`EMA_TREND`), cross (`EMA_CROSSOVER`), oscillator (`RSI` and `EMA_RSI`), and MACD. H1 and H4 collapse inside the family. A family that points both ways is a conflict and blocks the bar. Confirmation needs two families, no conflict, and one shared direction. Two MACD readings would not be enough.

Model C is an experiment. H4 `EMA_TREND` is the bias. A trade is allowed only on an H1 bar where EMA cross, RSI, MACD, or EMA+RSI fires in that same direction, no H1 event points the other way, and H1 `EMA_TREND` does not oppose the H4 bias. Repeating the H4 bias does not create another signal.

On this sample, A and B produced the same 128 signal bars and the same 62 non-overlapping trades. The bars that confirm today already combine different families, usually trend plus MACD or RSI. The case where B would reject a same-family pair did not change the trade list.

| Model | Signal bars | Distinct runs | Mean bars in a run | Non-overlapping trades |
| --- | ---: | ---: | ---: | ---: |
| A, current classifier | 128 | 83 | 1.54 | 62 |
| B, category families | 128 | 83 | 1.54 | 62 |
| C, H4 bias and H1 event | 61 | 61 | 1.00 | 49 |

Model C has no repeated signal bar, because the entry is the H1 event itself. Models A and B repeat for about one extra bar on average before the event fades. The trade count is lower than the run count because a later signal can arrive while the simulated trade is still open.

## 5. Walk-forward result at 1.4 pips

Pooled trades are sequenced pair by pair. The expectancy is the average trade result. The drawdown is not a single combined account.

| Model | Sample | Trades | Win rate | Avg win | Avg loss | Expectancy | Max drawdown |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A and B | In sample | 33 | 30.3% | 2.00R | -1.00R | -0.09R | 9R |
| A and B | Out of sample | 29 | 55.2% | 1.85R | -1.00R | +0.57R | 6R |
| C | In sample | 24 | 29.2% | 2.00R | -1.00R | -0.13R | 8R |
| C | Out of sample | 25 | 52.0% | 1.81R | -1.00R | +0.46R | 5R |

Out-of-sample trade counts are 29 and 25. Both are below the 30-trade line set before this run. The in-sample expectancy is negative and the out-of-sample expectancy is positive. That split is too small, and too unstable, to call either model profitable.

Per pair, at the same 1.4-pip cost, out-of-sample trades for model A are 5, 4, 7, 4, 6, and 3. USD/JPY is negative out of sample (7 trades, -0.57R, 5R drawdown). USD/CHF is flat out of sample (6 trades, 0R). The positive pooled number is carried by a handful of trades on the other pairs. Model C does not repair that. Its USD/JPY out-of-sample result is still negative (6 trades, -0.50R).

Zero spread and 2.0 pips move the pooled averages only slightly. They do not turn a 29-trade sample into evidence.

## 6. Limitations

- The history is a few months of H1 and about four months of H4, on six pairs.
- H1 and H4 correlations are separate because the bars have different lengths.
- Trades inside one pair do not overlap. Trades on different pairs are not a portfolio.
- The spread is an assumption, not a fresh quote. No commission schedule beyond that spread was applied.
- Model B matching model A is a fact about this sample, not a proof that the two rules are the same.
- RSI at 50 was not turned into a strategy. The distribution only shows where RSI sits during a trend.
- No model is promoted, and the production classifier is unchanged.

## 7. Recommendation for the next phase

Do not replace the production classifier with model B or model C. This sample does not show that either experiment is a better validated rule. Model B did not change the trades. Model C removed repeated bars, and its out-of-sample result is still under 30 trades with a negative in-sample expectancy.

The useful finding to carry forward is narrower. RSI's 30/70 cross disagreed with EMA trend on all 109 bars where both were active. That single fact explains a large share of `STRATEGY DISAGREEMENT`. A later phase can pre-register one question before looking at new candles: whether leaving RSI out of the confirmation vote, while keeping every other production rule, changes the untouched forward record. That test should not be fitted on the candles already used here, and it should not lower any threshold.

Until that forward record contains at least 30 closed trades, none of these models should be treated as profitable.

## 8. Files

Only `PHASE_14_OFFLINE_COMPARISON_REPORT.md` was added. No source file, test, configuration, candle ledger, database, or execution setting was modified. No package was installed. No order was submitted.
