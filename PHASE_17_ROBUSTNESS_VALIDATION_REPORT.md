# PHASE 17 Model A Robustness

The +0.183 R average from Phase 16 does not survive a check for uncertainty. On the same 42 closed trades, a 95% interval runs from −0.246 R to +0.612 R and includes zero. A later slice can print a higher average, and another later slice closes five trades at the stop. The sample is one month, the trades share pairs and overlap rules, and the plus sign depends on GBP/USD and AUD/USD together.

Conclusion: **INSUFFICIENT EVIDENCE**

No trade is authorized. No practice order is justified by this file.

## What stayed fixed

The signals are the 83 Model A opportunities from Phase 15B. Repeated bars inside a run were not new orders. Fills, stops, targets, spread, and position limits come from `simulate` in `src/backtest/engine.ts`. The baseline is unchanged: 30-pip stop, 60-pip target, 1 pip spread, 0.2 pip slippage, one position, reverse on an opposite signal, each pair its own 10,000 USD account. The classifier and the simulator were not modified.

The baseline rerun matched Phase 16: 42 closed trades, 2 still open, 39 skipped, expectancy +0.183 R.

## Uncertainty

The interval treats the 42 closed-trade R values as independent. They are not. One position blocks later same-direction signals, and the six pairs move in the same weeks. That dependence would widen the interval. The interval already includes zero, so the extra width would not turn this into a demonstrated edge.

| Estimate | Trades | Expectancy | 95% range |
| --- | ---: | ---: | --- |
| Student t, independent | 42 | +0.183 R | −0.246 R to +0.612 R |
| Bootstrap, 5,000 resamples of those 42 | 42 | +0.183 R | −0.214 R to +0.585 R |
| Buy only | 21 | −0.039 R | −0.625 R to +0.547 R |
| Sell only | 21 | +0.405 R | −0.259 R to +1.069 R |

Both buy and sell include zero. The sell average is higher. That is not a reason to trade sells only. The sell interval still includes a loss, and there is no separate forward sample in which a sell-only rule was chosen before seeing this result.

## Walk-forward

The stored H1 span is `2026-11-18T17:00:00Z` through `2026-12-18T13:00:00Z`. The split follows `walkForward` in `src/backtest/walk.ts`: three successive blocks, and inside each block the first 70% of the clock is in-sample and the last 30% is out-of-sample. The same clock was used for every pair. A signal is evaluated only on bars inside its window. A position does not carry from in-sample into out-of-sample. Open trades at the end of a window are not counted as profit.

| Window | Clock | Opportunities | Closed | Still open | Expectancy | Buy | Sell |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| Fold 1 in-sample | 18 Nov 17:00Z – 25 Nov 16:04Z | 0 | 0 | 0 | none | 0 | 0 |
| Fold 1 out-of-sample | 25 Nov 16:04Z – 28 Nov 15:40Z | 0 | 0 | 0 | none | 0 | 0 |
| Fold 2 in-sample | 28 Nov 15:40Z – 5 Dec 14:44Z | 25 | 10 | 2 | +0.184 R | 4 at −1.000 R | 6 at +0.974 R |
| Fold 2 out-of-sample | 5 Dec 14:44Z – 8 Dec 14:20Z | 11 | 5 | 4 | −1.000 R | 2 at −1.000 R | 3 at −1.000 R |
| Fold 3 in-sample | 8 Dec 14:20Z – 15 Dec 14:06Z | 32 | 14 | 4 | +0.629 R | 7 at +0.581 R | 7 at +0.677 R |
| Fold 3 out-of-sample | 15 Dec 14:06Z – 18 Dec 14:00Z | 15 | 7 | 2 | +0.255 R | 4 at −0.283 R | 3 at +0.974 R |

Fold 1 is the warm-up calendar. It contains no Model A opportunity. Fold 2's out-of-sample window closed five trades and every one was a stop. Four more entries were still open when that window ended, so −1.000 R is the closed subset only. Fold 3's out-of-sample average is positive and its interval includes zero (−1.193 R to +1.704 R). The boundaries fall off the hour because the engine divides the span by three.

A second chronological cut, also fixed before reading the fold results, puts the first 58 opportunities in-sample and the last 25 out-of-sample. The cut is `2026-12-14T03:00:00Z`.

| Period | Opportunities | Closed | Still open | Expectancy | 95% range | Buy | Sell |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| In-sample | 58 | 31 | 2 | +0.036 R | −0.446 R to +0.518 R | 16 at −0.097 R | 15 at +0.177 R |
| Out-of-sample | 25 | 11 | 2 | +0.598 R | −0.430 R to +1.626 R | 5 at +0.146 R | 6 at +0.974 R |

The later window's point estimate is higher. Eleven closed trades, with an interval wider than the estimate, do not confirm it. Buy trades were kept in both windows.

## Pairs

Each pair remains its own account. Shares below are that pair's summed R divided by the 42-trade summed R.

| Pair | Closed | Expectancy | Share of summed R | Buy | Sell |
| --- | ---: | ---: | ---: | --- | --- |
| EUR/USD | 8 | −0.146 R | −15% | 1 at −0.799 R | 7 at −0.052 R |
| GBP/USD | 7 | +0.621 R | +57% | 1 at −0.682 R | 6 at +0.838 R |
| USD/JPY | 7 | −0.389 R | −35% | 7 at −0.389 R | none |
| AUD/USD | 5 | +0.776 R | +50% | none | 5 at +0.776 R |
| USD/CHF | 8 | +0.207 R | +22% | 8 at +0.207 R | none |
| USD/CAD | 7 | +0.242 R | +22% | 4 at +0.433 R | 3 at −0.013 R |

Leaving out any one pair leaves a positive average, and every one of those averages still has an interval that includes zero. Leaving out GBP/USD and AUD/USD together removes about 8.23 R and leaves the other 30 trades near −0.02 R. The pooled plus sign is those two pairs. USD/JPY has only buys. AUD/USD has only sells. That is the history, not a filter that was applied afterward.

## Cost

The same 42 trades close for the same reasons at all three costs. Every interval includes zero.

| Spread | Slippage | Expectancy | 95% range | R profit factor |
| --- | ---: | ---: | --- | ---: |
| 0 | 0 | +0.217 R | −0.224 R to +0.657 R | 1.40 |
| 1 pip | 0.2 pip | +0.183 R | −0.246 R to +0.612 R | 1.34 |
| 2 pips | 0.2 pip | +0.167 R | −0.258 R to +0.591 R | 1.31 |

R profit factor is the sum of positive R divided by the sum of absolute negative R. It weights each closed trade equally. The default cost still reduces the average by about 0.033 R against zero cost, as in Phase 16.

## Weekend gaps

Every pair has four holes. Each hole is Friday `21:00Z` to Sunday `22:00Z`, 48 missing H1 hours. The simulator's default treats that hole as unclassified and closes an open trade at the Sunday open. Six baseline trades ended that way.

| Pair | Side | Signal | Exit | Hold | R |
| --- | --- | --- | --- | ---: | ---: |
| EUR/USD | buy | 4 Dec 15:00Z | 6 Dec 22:00Z | 54 h | −0.799 |
| EUR/USD | sell | 11 Dec 17:00Z | 13 Dec 22:00Z | 52 h | −0.286 |
| GBP/USD | buy | 4 Dec 15:00Z | 6 Dec 22:00Z | 54 h | −0.682 |
| GBP/USD | sell | 10 Dec 14:00Z | 13 Dec 22:00Z | 79 h | +1.145 |
| USD/JPY | buy | 10 Dec 11:00Z | 13 Dec 22:00Z | 82 h | +0.411 |
| USD/CHF | buy | 11 Dec 18:00Z | 13 Dec 22:00Z | 51 h | +0.061 |

Their summed R is −0.151. Spread across 42 trades, that is −0.004 R of the +0.183 R average. The other 36 trades average +0.218 R, and that interval also includes zero (−0.277 R to +0.713 R). The forced Sunday exits are not what produces the plus sign.

They are still a different exit from holding a stop and target across a known weekend. An isolated rerun kept the same signals and told `simulate` to treat a Friday-to-Sunday hole of at least 40 hours as a market closure, which is the hook the engine already accepts. Positions then stayed open. That run closed 41 trades: 22 stops, 17 targets, and 2 opposite-signal exits. Expectancy was +0.226 R. Buy was −0.016 R on 21 trades. Sell was +0.480 R on 20 trades. The rule change moved the average by about 0.04 R, which sits well inside the baseline interval. It also created the only opposite-signal exits in this study. The baseline rule flattens those positions on Sunday before that can happen.

## The 39 skipped opportunities

All 39 were checked against the baseline positions. Each one had a same-direction position still open at the next H1 open, which is when the pending order is considered. `maxPositions` is 1, so the engine drops it and does not record the drop in `skippedEntries`. No opportunity was skipped for any other reason. No opposite-direction opportunity had its fill time inside a baseline position. The position rule was not changed. The two opposite-signal exits appear only in the weekend-carry experiment above.

## Exit experiments

The 30-pip stop and 60-pip target remain the baseline. The other four rows are isolated calls to `simulate` with a different stop or target. They change how long a position is held, so they also change how many later signals are blocked. None of them is a production setting. Every interval includes zero.

| Experiment | Closed | Still open | Expectancy | 95% range | Buy | Sell |
| --- | ---: | ---: | ---: | --- | --- | --- |
| 30 / 60 baseline | 42 | 2 | +0.183 R | −0.246 R to +0.612 R | 21 at −0.039 R | 21 at +0.405 R |
| 30 stop, no target | 28 | 4 | −0.124 R | −0.632 R to +0.384 R | 15 at −0.287 R | 13 at +0.065 R |
| 20 / 40 | 61 | 2 | +0.017 R | −0.328 R to +0.362 R | 31 at −0.408 R | 30 at +0.456 R |
| 45 / 90 | 31 | 3 | +0.290 R | −0.163 R to +0.742 R | 16 at +0.187 R | 15 at +0.399 R |
| 30 / 30 | 54 | 2 | +0.081 R | −0.174 R to +0.335 R | 27 at −0.065 R | 27 at +0.226 R |

A wider target raises the point estimate and still includes a loss. Removing the target makes the point estimate negative. The result moves with an exit the classifier does not define.

## Verdict

**INSUFFICIENT EVIDENCE**

The +0.183 R figure is a point estimate on 42 closed trades from about one month. Its 95% interval includes zero even before accounting for shared pairs and blocked signals. The first walk-forward block has no trades. One out-of-sample block is five stops. The other out-of-sample block and the last-25-opportunity window are positive and too small to separate from noise. Buy trades stay in the record and are negative on the full sample. The pooled plus sign disappears if GBP/USD and AUD/USD are removed together. Cost, weekend handling, and the exit experiments move the average inside the same wide interval.

This is not a practice-readiness result. No order should be sent from it.

## Files

Created: `PHASE_17_ROBUSTNESS_VALIDATION_REPORT.md` only.

No source file, test, candle ledger, database, threshold, execution flag, or halt state was modified. No candle was collected. No broker request was made. No package was installed.
