# PHASE 20 Signal Availability Improvement

The OANDA evaluation path now pairs each H1 close with the latest H4 candle whose close is at or before that H1 close. The production classifier is unchanged. Shadow policies B, C, and D were measured on the same stored ledgers and the same simulator settings. None of them has enough evidence to replace the current classifier.

No order was submitted. Execution stayed disabled. The emergency halt was not cleared. Provider and cutover were not changed. No collector was started. No candle was downloaded. Strategy thresholds were not changed.

## 1. H1/H4 alignment fix and tests

### Where pairing happened

Before this phase, three OANDA evaluation paths took the latest stored H1 bar and the latest stored H4 bar independently:

| Path | File | Function |
| --- | --- | --- |
| EUR/USD report | `src/oanda/readSignalReport.ts` | `readOandaSignalReport` |
| Six-pair scanner | `src/oanda/multiPairScan.ts` | `scanOne` |
| EUR/USD monitor | `src/oanda/signalMonitor.ts` | `evaluateSignalSeries` |

On the current EUR/USD ledger, the latest H1 open is `2026-12-18T21:00:00Z` and closes at `22:00Z`. The latest stored H4 open is `2026-12-18T20:00:00Z` and closes at `2026-12-19T00:00:00Z`. That H4 close is later than the H1 evaluation timestamp.

### Correction

`src/oanda/h4Alignment.ts` keeps only H4 candles whose close is at or before the H1 close. Equal closes stay included. The three evaluation paths now:

1. Validate the stored H1 and H4 series with the existing `validateOandaClosedSeries` checks.
2. Align H4 to the latest H1 close.
3. Re-validate the aligned H4 prefix with the same closed-series checks, including the 200-bar minimum.
4. Run the unchanged strategy list and the unchanged `classifyStrategyDecisions`.

Incomplete candles still fail before pairing. Missing H4 still fails as insufficient data. Ledger files are read, not written.

The monitor's previous-bar comparison now uses the previous H1 close as the evaluation timestamp, so a later H4 close cannot pull the current H1 into the previous snapshot.

### Latest EUR/USD result after alignment

| Field | Value |
| --- | --- |
| H1 evaluated | `2026-12-18T21:00:00Z` |
| H4 evaluated | `2026-12-18T16:00:00Z` |
| Stored latest H4 | `2026-12-18T20:00:00Z`, unused for this H1 close |
| H1 decisions | EMA_TREND sell; other four hold |
| H4 decisions | EMA_TREND sell; other four hold |
| Classifier | `NO VALID SIGNAL` / `ema_trend_only` |
| Final status | `NO_CONFIRMED_SIGNAL` |
| Evidence | `EVIDENCE_VALID` |
| `signalEligible` / `ordersEnabled` | false / false |

The aligned H4 bar and the later stored H4 bar both have the same five decisions on this snapshot, so the verdict is the same as the pre-alignment report. The timestamps are now consistent.

The other five pairs already had H4 closes at or before their latest H1 close, so alignment did not drop an H4 candle there.

### Tests

`tests/oanda-h1-h4-alignment.test.ts` covers:

- H1/H4 timestamp mismatch, including an H4 close later than the H1 close
- Equal H1 and H4 close timestamps
- Missing H4 data
- Incomplete H4 candles
- Report, scanner, and monitor using the aligned H4 open
- Production classifier still rejecting two `EMA_TREND` sells

Focused runs:

- `tests/oanda-h1-h4-alignment.test.ts`
- `tests/oanda-shadow-classifiers.test.ts`
- `tests/oanda-decision-aggregate.test.ts`
- `tests/multi-pair.test.ts`
- `tests/eurusd-signal-monitor.test.ts`
- `tests/oanda-signal-report.test.ts`
- `tests/oanda-candidate-evidence.test.ts`
- `tests/oanda-signal-api.test.ts`
- `tests/jforex-strategy-signals.test.ts`
- `tests/oanda-forward-collector.test.ts`

Result: 10 files, 47 tests, all passed. `npx tsc --noEmit` passed.

EUR/USD ledger bytes, mtime, and SHA-256 were unchanged: 469736 bytes, last write 2026-12-20 22:15:02 UTC, SHA-256 `e122403758d792c7ebbffe1def7ffb668ce60c15f3589efb9fce74389931e554`.

## 2. Current classifier baseline

Policy A is the production classifier in `classifyStrategyDecisions`. A confirmation needs at least two same-direction entries, and those entries cannot all be `EMA_TREND`. One opposing entry rejects the bar. Trend-only bars stay unconfirmed.

Historical replay used close-aligned H4, completed candles only, and chronological H1 order. Indicators at each bar used that bar and earlier bars only.

Warmed aligned H1 rows on the six practice ledgers: 1,841.

| Policy A count | Value |
| --- | ---: |
| Signal bars | 129 |
| Frequency | 7.0% |
| Buy / sell bars | 63 / 66 |
| Distinct same-direction runs | 84 |

EUR/USD contributed 23 signal bars, matching the bottleneck investigation. Phase 16 counted 128 signal bars and 83 runs on the earlier ledger end. The extra EUR/USD Friday bars add one confirmation and one run.

Simulator settings, fixed before the results were read, match Phase 16: 30-pip stop, 60-pip target, 1 pip spread, 0.2 pip slippage, commission 0, 1% risk, one position, reverse on an opposite signal, fill at the next H1 open. Each pair is its own 10,000 USD account. Only the first bar of a same-direction run is sent as an entry.

| Policy A closed-trade result | Value |
| --- | ---: |
| Closed trades | 42 |
| Still open | 2 |
| Buy / sell closed | 21 / 21 |
| Win rate | 42.9% |
| Expectancy | +0.183 R |
| R profit factor | 1.34 |
| Worst pair drawdown | 4.49% |
| Approximate 95% mean interval | −0.233 R to +0.600 R |

This reproduces the Phase 16 closed-trade count, win rate, and expectancy. The interval includes zero.

## 3. Alternative classifier comparison

The alternatives were defined before the replay. They are implemented only in `src/oanda/shadowClassifiers.ts`. No production path imports that file.

| Policy | Rule |
| --- | --- |
| A | Current `classifyStrategyDecisions` |
| B | `EMA_TREND` supplies the direction. At least one event strategy must agree. An opposing event rejects the bar. Two events without a trend do not confirm. |
| C | One event-strategy direction can confirm. A second simultaneous entry is not required. Trend-only bars stay unconfirmed. An opposing trend or event rejects the bar. |
| D | H1 and H4 `EMA_TREND` must both be the same direction, and at least one event strategy must confirm that direction. |

Event strategies are `EMA_CROSSOVER`, `RSI`, `MACD`, and `EMA_RSI`.

| Policy | Signal bars | Frequency | Buy / sell bars | Runs | Closed | Win rate | Expectancy | R profit factor | Worst pair DD | 95% interval |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| A | 129 | 7.0% | 63 / 66 | 84 | 42 | 42.9% | +0.183 R | 1.34 | 4.49% | −0.233 to +0.600 |
| B | 120 | 6.5% | 54 / 66 | 81 | 39 | 46.2% | +0.261 R | 1.50 | 3.72% | −0.178 to +0.700 |
| C | 189 | 10.3% | 99 / 90 | 130 | 78 | 33.3% | +0.056 R | 1.13 | 9.49% | −0.194 to +0.306 |
| D | 98 | 5.3% | 50 / 48 | 68 | 32 | 50.0% | +0.355 R | 1.74 | 3.72% | −0.130 to +0.839 |

Policy B removes the bars that Policy A confirmed from two event strategies without a trend. Policy C adds single-event bars, including events while the trend is flat. Policy D drops bars where one timeframe's trend is flat.

Policy C raises signal count and lowers win rate, expectancy, and profit factor. Its worst pair drawdown is larger. Policy D has the highest full-sample point estimate and the smallest sample. Every full-sample interval includes zero.

## 4. Historical and out-of-sample results

Two out-of-sample cuts were fixed before the results were read.

1. Clock split: first 70% of each pair's H1 clock is in-sample, last 30% is out-of-sample. A position does not carry across the cut.
2. Existing `walkForward` in `src/backtest/walk.ts`: 3 folds, 70% in-sample inside each fold.

### Clock 70/30

| Policy | In-sample closed | In-sample expectancy | In-sample interval | Out-of-sample closed | Out-of-sample win rate | Out-of-sample expectancy | Out-of-sample PF | Out-of-sample interval |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | --- |
| A | 22 | −0.178 R | −0.730 to +0.375 | 21 | 57.1% | +0.505 R | 2.28 | −0.080 to +1.089 |
| B | 19 | −0.075 R | −0.704 to +0.554 | 21 | 57.1% | +0.505 R | 2.28 | −0.080 to +1.089 |
| C | 49 | −0.197 R | −0.464 to +0.071 | 29 | 58.6% | +0.482 R | 2.39 | +0.018 to +0.946 |
| D | 14 | +0.044 R | −0.718 to +0.805 | 18 | 61.1% | +0.596 R | 2.71 | −0.026 to +1.218 |

Policies A and B share the same 21 out-of-sample closed trades on this cut. Policy C's out-of-sample interval sits just above zero, while its in-sample expectancy is negative. That split is not a stable edge. Policy D's out-of-sample interval still includes zero.

### Walk-forward out-of-sample

Fold 1 out-of-sample closed no trades for any policy. That fold is the warm-up calendar.

| Policy | Fold 2 OOS closed | Fold 2 OOS expectancy | Fold 3 OOS closed | Fold 3 OOS expectancy |
| --- | ---: | ---: | ---: | ---: |
| A | 5 | −1.000 R | 7 | +0.255 R |
| B | 5 | −1.000 R | 7 | +0.255 R |
| C | 13 | −0.625 R | 10 | +0.160 R |
| D | 3 | −1.000 R | 6 | +0.465 R |

Fold 2 out-of-sample is a stop-dominated window for every policy. Fold 3 is positive on the point estimate and still a handful of trades. Phase 17 already recorded the same Fold 2 failure for Policy A.

### Statistical limitations

- The stored H1 window is about one month, 18 November through 18 December 2026.
- Closed-trade counts are 32 to 78. Pair samples are smaller.
- Trades on different pairs overlap in time. The intervals treat closed-trade R values as independent, so they are too narrow.
- One open position blocks later same-direction signals.
- Spread and slippage are constant. They are not historical OANDA spreads.
- The 30-pip stop and 60-pip target belong to the simulator. The classifiers do not emit them.
- No parameter was fit on the out-of-sample windows. The later window still cannot confirm an edge.
- Other pairs still end earlier on 18 December than EUR/USD. Those missing candles were not collected.

## 5. Best evidence-supported candidate

The evidence supports keeping Policy A as the production classifier.

- Policy A is the tested rule, and this replay matches the Phase 16 baseline.
- Policy B is close to A and does not add availability. Its interval includes zero.
- Policy C increases availability and produces a weaker full-sample result, a negative in-sample result, and a larger drawdown.
- Policy D has a higher point estimate on fewer trades. Its full-sample and out-of-sample intervals include zero, and Fold 2 out-of-sample is −1.000 R.

The alignment fix improves timestamp consistency. It does not change the latest EUR/USD `ema_trend_only` result. The current classifier is restrictive by design. The shadow results do not show that this restriction is discarding a demonstrated better set of trades.

## 6. Recommended next implementation phase

1. Leave Policy A in production. Do not activate B, C, or D.
2. Keep the H1/H4 close-time alignment. It is the consistency correction from this phase.
3. Keep RSI 30/70, MACD 12/26/9, EMA 20/50/200, and the trend-only rejection unchanged.
4. If a later phase wants more evidence, use a longer stored history under a separate collection authorization. Do not retune thresholds on this month.
5. Keep execution closed, halt fail-closed, provider `jforex`, and cutover `not_approved`.

This phase stops after the report. No alternative production classifier was activated.

## What changed

Production evaluation:

- `src/oanda/h4Alignment.ts` added
- `src/oanda/readSignalReport.ts`
- `src/oanda/multiPairScan.ts`
- `src/oanda/signalMonitor.ts`

Research only, not imported by production:

- `src/oanda/shadowClassifiers.ts`

Tests:

- `tests/oanda-h1-h4-alignment.test.ts`
- `tests/oanda-shadow-classifiers.test.ts`

`classifyStrategyDecisions` was not edited. No ledger, halt, flag, provider, or cutover was changed.
