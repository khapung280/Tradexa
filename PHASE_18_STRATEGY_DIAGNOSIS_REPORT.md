# PHASE 18 Strategy Diagnosis

Model A’s historical result is weak because the closed-trade average is noise, not because one measured defect has been isolated and shown to cause it. The buy/sell gap, the GBP/AUD versus EUR/JPY gap, trend age, bar range, and confirmation count all have intervals that include zero, or they rest on fewer than ten trades. The path of the trades does show a repeated shape: the 60-pip target is often never reached before the 30-pip stop.

No production change follows from this file. No trade is authorized.

## Evidence used

The signals are the 83 Model A opportunities from Phase 15B. All 83 had a next H1 candle one hour later, so every one could be measured from the next open. The performance numbers use the same 44 simulator entries as Phase 16: 42 closed and 2 still open, with the 30-pip stop, 60-pip target, 1 pip spread, and 0.2 pip slippage. The other 39 signals were blocked by an open same-direction position and are included in the path measurements only.

Favorable and adverse excursion are bid pips from that next open. A buy uses the high as favorable and the low as adverse. A sell uses the low as favorable and the high as adverse. The 6-hour and 24-hour windows were fixed before the results were read. “Stop distance first” means the path reached 30 adverse pips before 60 favorable pips. A same-bar touch of both is counted separately. There were none.

A 95% interval is a mean interval for that group. A comparison is treated as supported only when that interval excludes zero and both sides have at least ten trades. Smaller cells are described and then left alone. The pair contrast was already known from Phase 16, so its interval is post-hoc.

## Pair differences

GBP/USD and AUD/USD are the two positive closed-trade pairs. EUR/USD and USD/JPY are the two negative ones. Putting those four together, the positive pair group averages 0.94 R more than the negative pair group. The interval is −0.14 R to +2.03 R and includes zero. Twelve trades against fifteen cannot establish that those pairs are different.

The market around the signals does not rank the same way as the trade results.

| Pair | Warmed H1 bars | Share in an H1 trend | Mean trend run | Median H1 range | Signals | 24h median favorable | 24h median adverse | 24h stop first | 24h target first | Closed-trade average |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| EUR/USD | 326 | 55% | 16.3 bars | 9.6 pips | 14 | 36.1 | 10.6 | 4 | 1 | −0.15 R |
| GBP/USD | 301 | 54% | 12.6 bars | 11.7 pips | 10 | 38.6 | 16.1 | 3 | 3 | +0.62 R |
| USD/JPY | 302 | 58% | 8.7 bars | 13.2 pips | 14 | 25.0 | 30.8 | 7 | 2 | −0.39 R |
| AUD/USD | 301 | 58% | 8.7 bars | 8.7 pips | 14 | 49.3 | 9.3 | 1 | 4 | +0.78 R |
| USD/CHF | 302 | 69% | 11.0 bars | 10.6 pips | 17 | 31.7 | 28.7 | 8 | 1 | +0.21 R |
| USD/CAD | 301 | 50% | 11.6 bars | 11.4 pips | 14 | 34.9 | 28.1 | 7 | 3 | +0.24 R |

EUR/USD has the longest average trend run and a negative trade average. AUD/USD has a shorter run, the smallest typical bar, and the most room in favor inside 24 hours. USD/JPY has the largest typical bar and the largest 24-hour adverse excursion, and 7 of its 14 signals reach 30 adverse pips before 60 favorable pips. When the H1 trend is on, the paired H4 trend agrees about 97% to 100% of the time for EUR, GBP, JPY, AUD, and CHF. USD/CAD agrees on 74%. Trend persistence does not mark the profitable pairs. These pair results are a property of this month. They are not a forecast that GBP/USD or AUD/USD will stay positive.

Median signal age is 2.5 to 5 H1 bars after the H1 trend turns. The next open is within a fraction of a pip of the signal close. The median gap is 0.0 pips, and none of the 83 fills is worse than 1 pip. The entries are early in the trend. They are not chasing a stale move, and they are not losing a gap at the fill.

## Buy and sell

Closed buys average −0.039 R on 21 trades. Closed sells average +0.405 R on 21 trades. The sell minus buy difference is +0.44 R. Its interval is −0.41 R to +1.30 R and includes zero. The difference is not statistically supported.

The 24-hour paths lean the same way and also fail that test. Buy signals have a median favorable excursion of 30.0 pips and a median adverse excursion of 26.0 pips. Sell signals have 36.7 and 12.4. The mean adverse gap, buys minus sells, is +7.3 pips, with an interval from −3.1 to +17.6. Within 24 hours, 17 of 41 buy signals hit the 30-pip adverse distance first, against 13 of 42 sell signals. Six buy signals hit 60 pips favorable first, against eight sell signals. Eighteen buys and 21 sells are still inside both distances at 24 hours.

Among the trades the simulator actually stopped, the shape differs. Eleven buy stops had a median of 21.7 favorable pips before the stop bar, and only one had fewer than 10. Ten sell stops had a median of 9.3, and six had fewer than 10. That is a description of ten and eleven trades. It does not justify dropping buys or trading sells only. Phase 17 already kept both sides, and both of those intervals included zero.

## Entry paths

Across all 83 signals:

| Window | 30 adverse pips first | 60 favorable pips first | Still inside both | Short of a full window |
| --- | ---: | ---: | ---: | ---: |
| 6 hours | 11 | 3 | 69 | 2 |
| 24 hours | 30 | 14 | 39 | 3 |

Most signals have not reached either distance after six hours. By 24 hours, the 30-pip adverse distance has arrived first about twice as often as the 60-pip favorable distance, and 39 signals have reached neither. The common entry is not an immediate failure. It is a move that, over the next day, more often exhausts 30 pips against the trade than 60 pips with it.

Closed trades by age of the H1 trend at the signal:

| Trend age | Closed trades | Average | 95% range |
| --- | ---: | ---: | --- |
| 1 to 6 bars | 22 | +0.57 R | −0.04 R to +1.18 R |
| 7 to 24 bars | 10 | −0.11 R | −1.14 R to +0.91 R |
| 25 bars or more | 3 | −0.04 R | −4.16 R to +4.07 R |
| H1 trend not in the trade direction | 7 | −0.52 R | −1.50 R to +0.46 R |

The early bin holds the positive point estimate and its interval still includes zero. The late bin has three trades. Entering late is not the pattern in this sample. Entering in the first six bars of a trend is the pattern, and it is not a demonstrated edge.

## The 30-pip stop and 60-pip target

Of the 42 closed trades, 21 end at the stop, 15 at the target, and 6 at a weekend gap. None of the 21 stops occurs on the entry bar. None of the stop bars also reaches 60 favorable pips, so the stop is not taking a same-bar target away.

Before the stop bar, favorable travel has a median of 20.1 pips and a mean of 20.3 pips. Seven stops have seen fewer than 10 favorable pips. Nine have seen 10 to 29. Five have seen at least 30 and still reverse through the stop. None has seen 60 before the stop bar. The target is beyond the favorable move that precedes these stops.

The 15 target exits have a median adverse excursion of 13.1 pips before the target bar. Six of them stay under 10 pips adverse. Four exceed 20. Reaching the target is not confined to trades that never went near the stop.

Phase 17 already ran the isolated alternatives: no target, 20/40, 45/90, and 30/30. Every one of those intervals included zero. The path measured here explains why a 60-pip target is often missed. It does not identify a replacement distance.

## Which confirmations are present

`EMA_TREND` is the state that stays on. The event that lets the classifier confirm is usually a single cross. On the 42 closed trades, 39 have exactly one event in the trade direction and 3 have two. There is no closed trade with three or more. The three double-event trades average −0.83 R. Their interval excludes zero only because three similar losses have a tiny spread. Three trades are not a finding that more confirmation is harmful, and they are not a finding that it helps.

| Confirming events on the signal bar | Closed trades | Average | 95% range |
| --- | ---: | ---: | --- |
| H1 MACD only | 24 | +0.23 R | −0.36 R to +0.82 R |
| H1 EMA crossover only | 7 | +0.97 R | −0.30 R to +2.24 R |
| H4 MACD only | 6 | −0.51 R | −1.78 R to +0.76 R |
| Any other combination | 5, across 4 combinations | not pooled | each cell has one or two trades |

H1-only events cover 32 closed trades and average +0.35 R, interval −0.15 R to +0.86 R. H4-only events cover 9 and average −0.29 R, interval −1.26 R to +0.67 R. One trade has both, and it is a stop. RSI is part of the confirmation on the same three double-event trades, and on no others. The working confirmation in this month is one H1 event beside the trend, most often MACD. That is a description of frequency. Its average still includes zero.

Aligned H1 and H4 trends cover 31 of the 42 closed trades and average +0.31 R, interval −0.21 R to +0.82 R. The 7 trades taken while the H1 trend is flat or opposed average −0.52 R, interval −1.50 R to +0.46 R. Four trades have only the H1 trend aligned. A signal bar whose range is above that pair’s own median averages +0.19 R on 25 trades. A quieter signal bar averages +0.18 R on 17. Bar range does not separate the results. No new indicator was added.

## What is verified

- The +0.183 R average on 42 closed trades has an interval from −0.246 R to +0.612 R. Phase 17 already recorded that, and this pass uses the same trades.
- The sell-minus-buy difference of +0.44 R includes zero. Buy signals show more 24-hour adverse movement, and that pip difference includes zero as well.
- GBP/USD plus AUD/USD versus EUR/USD plus USD/JPY is +0.94 R and includes zero. The positive pairs are not the pairs with the longer trends. EUR/USD has the longest average trend run and a negative trade average.
- Within 24 hours, 30 of 83 signals reach 30 adverse pips before 60 favorable pips. Fourteen do the reverse. Thirty-nine reach neither.
- All 21 stop exits happen after the entry bar. Their median favorable travel before the stop is 20 pips. None has reached 60 pips before the stop. Seven have seen fewer than 10.
- Thirty-nine of 42 closed trades have a single confirming event. Twenty-four of those are H1 MACD alone. The average for that group includes zero.
- The next open matches the signal close. Losses are not coming from a bad fill gap, and the signals are early in the H1 trend rather than late.

## Plausible explanations

The 60-pip target asks for more continuation than these entries usually deliver before a 30-pip reversal. Typical warmed H1 ranges are about 9 to 13 pips, so 60 pips is several bars of travel. The stop record matches that: favorable movement is real and usually stalls between 10 and 30 pips, then the stop is hit. Phase 17’s other distances did not turn that shape into a supported result, so the distance is a description of the exits rather than a defect with a proven repair.

USD/JPY’s negative trades line up with a larger 24-hour adverse path. AUD/USD’s positive trades line up with a smaller adverse path and more signals that reach 60 pips first. EUR/USD is quiet and still rarely reaches 60 pips inside a day. Those are coherent stories for this month. The intervals say the stories are still compatible with chance, and the trend-length ranking runs against a simple “stronger trend, better pair” account.

Buys give back more ground in the first day than sells. The R gap that results is well inside a wide interval. A sell-only rule would be fitted to that interval.

The classifier is mostly admitting one fresh H1 cross while the trend state is already on. A second event is too rare here to judge. Nothing in the confirmation table shows that demanding more agreement would have selected the better trades.

## What should be retained

Retain the production classifier, all five strategy definitions, both directions, and all six pairs. Retain the refusal to trade from this sample. The simulator’s 30/60 baseline stays the reference point for any later comparison. The one-position rule stays as it is. Phase 17’s walk-forward and cost results stay the uncertainty record.

## What should be reconsidered

Nothing in production. The open descriptive questions are the 24-hour adverse gap between buys and sells, the weaker point estimate on H4-only MACD, and the concentration of the positive average in GBP/USD and AUD/USD. Each one was checked against a precommitted interval or against the Phase 17 tests, and none cleared it. Changing the stop, the target, the pair list, or the confirmation count on these candles would be fitting the same month again.

## Further development

Further strategy development on this history is not justified. The sample is 42 closed trades from about one month, the trades are blocked and paired so they are not independent, and the measured subgroups do not separate from zero once they have enough trades to measure. A later sample, registered before it is seen, would be required before any of these descriptions could become a rule. This diagnosis does not authorize a change, an order, or a practice review.

## Files

Created: `PHASE_18_STRATEGY_DIAGNOSIS_REPORT.md` only.

No source file, test, candle ledger, database, threshold, execution flag, or halt state was modified. No candle was collected. No broker request was made. No package was installed.
