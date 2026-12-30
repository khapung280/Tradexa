# PHASE 34 — Trader-Scanner Real-Market Detection Validation

Run window: 2026-12-21 16:03 UTC.  
Scope: read-only validation of the four existing Trader-Scanner strategies on real Alpaca IEX completed daily OHLCV.  
No stock order was submitted. Forex strategies, OANDA configuration, risk limits, execution, and the emergency halt were not changed. Detection thresholds were not changed. No paid subscription was purchased. `.env` was not modified. No API key or secret was printed, logged, or written to this report. Fixture candles were not used as real-market evidence.

## Verdict

**REAL_IEX_DETECTION_VALIDATED / NO_SETUP_FOUND**

The existing Breakout, Bull Flag, Bear Flag, and Oversold Bounce detectors ran on completed daily IEX candles for the 20-stock starter universe. The latest completed session was 2026-12-18. No current setup matched. Historical replay produced 103 later detections on earlier completed closes. Those replay outcomes are recorded separately and are not a claim of predictive accuracy.

| Checkpoint | Result |
| --- | --- |
| Provider / feed | `alpaca_iex` / `iex` |
| Universe fetched and scanned | 20 / 20 |
| Completed daily bars per symbol | 83 |
| Latest completed candle | 2026-12-18T05:00:00.000Z |
| Current scan status | `NO_SETUP_FOUND` |
| Replay detections | 103 |
| Look-ahead used | false |
| Orders / execution | false / false |

## 1. Existing detection rules

These rules were audited before any Phase 34 wiring. Detector source files and `src/trader-scanner/config.ts` were not modified. Thresholds remain:

| Rule | Value |
| --- | --- |
| Minimum completed daily bars | 30 |
| Breakout lookback | 20 |
| Breakout relative volume | 1.5 |
| Flag pole bars | 10 |
| Flag bars | 5 |
| Flag minimum impulse | 8% |
| Flag maximum range | 6% of latest close |
| Flag maximum retrace | 50% of pole move |
| RSI period | 14 |
| RSI oversold | strictly below 30 |
| Stale daily max age | 4 days |
| Stale quote max age | 15,000 ms |
| ETFs | excluded |

Shared scan gates: completed candles only; incomplete, stale, duplicate, invalid, and short histories are rejected; missing latest volume is recorded; a stale quote does not invent a price and does not block the daily scan.

### Breakout

- Resistance is the highest high of the previous 20 completed candles.
- A latest high above resistance with a close that is not strictly above resistance is `false_breakout`.
- The latest close must be strictly above resistance.
- Latest volume must be at least 1.5 times the lookback average. Missing volume is `missing_volume`. Volume below the multiple is `relative_volume_unconfirmed`.
- Invalidation is the resistance level.
- Score weights: resistance 20, close above 30, relative volume 25, strength 15, invalidation 10.

### Bull Flag

- Window is the last 15 completed candles: 10 pole bars, then 5 flag bars.
- Pole impulse must be at least +8% from pole-start close to pole-end close.
- Flag range must be greater than 0 and at most 6% of the latest close.
- Retrace from pole-end close to flag low must be between 0% and 50% of the pole move.
- Flag low must stay strictly above the pole-start close.
- Continuation is a latest close strictly above the prior flag high. Under the current detector, continuation affects the score only. A flag can still match when continuation is missing.
- Invalidation is the flag low.
- Score weights: impulse 25, flag range 25, retrace 20, continuation 20, invalidation 10.

### Bear Flag

- Same window and thresholds as Bull Flag, mirrored.
- Pole impulse must be at most -8%.
- Flag high must stay strictly below the pole-start close.
- Continuation is a latest close strictly below the prior flag low. Continuation currently affects the score only.
- Invalidation is the flag high.

### Oversold Bounce

- Previous completed RSI(14) must be strictly below 30.
- Latest close must be strictly above the previous close. RSI without that reversal is `falling_without_reversal`.
- Stabilization requires the latest low to hold the previous low, or the latest close to finish above the latest open.
- Volume confirmation is optional and affects the score only when volume is present.
- An RSI threshold cross alone is not a match.
- Invalidation is the lower of the latest low and the previous low.
- Score weights: RSI 25, reversal 30, stabilization 20, volume 15, not-RSI-only 10.

Heuristic scores are `Math.round(earned / total * 100)`. They are not win probabilities.

OHLCV normalization keeps Alpaca timestamps, marks daily completion from the New York cash close, and drops the incomplete current-session bar. Exchange labels come from the configured starter universe, not a live listing lookup.

## 2. Real-data coverage

Live validation used the existing Alpaca IEX adapter. All historical requests used `https://data.alpaca.markets` with `feed=iex`. HTTP status was 200. SIP was not requested.

The scan ran at 2026-12-21T16:03:57.529Z, during the Monday cash session. The incomplete 2026-12-21 bar was not scanned. Latest completed candle: 2026-12-18T05:00:00.000Z.

Each of the 20 symbols returned 83 completed daily bars from 2026-08-24T04:00:00.000Z through 2026-12-18T05:00:00.000Z. That history is sufficient for all four strategies. Every series was complete, OHLCV-consistent, and had latest volume present. Source was `alpaca_iex`. Feed was `iex`.

| Symbol | Exchange | Completed bars | First timestamp | Latest completed timestamp | Volume present |
| --- | --- | ---: | --- | --- | --- |
| AAPL | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| MSFT | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| NVDA | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| AMZN | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| GOOGL | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| META | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| TSLA | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| AVGO | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| COST | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| NFLX | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| JPM | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| V | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| JNJ | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| XOM | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| UNH | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| WMT | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| PG | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| HD | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| BAC | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |
| DIS | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | yes |

IEX remains a single-venue feed. It is not consolidated SIP volume. Raw candle series are omitted from this report. Invalidation levels below are recorded because this phase requires setup explainability.

Daily scan freshness was `fresh`. Nineteen symbols recorded `stale_quote`. UNH was the only evaluation set marked `fresh`. Stale quotes did not block the completed-candle scan.

## 3. Per-strategy validation results

Current scan, latest completed close 2026-12-18:

| Strategy | Scanned | Setups | Rejected | Rejection reasons |
| --- | ---: | ---: | ---: | --- |
| Breakout | 20 | 0 | 20 | `no_breakout` 18, `relative_volume_unconfirmed` 2 |
| Bull Flag | 20 | 0 | 20 | `impulse_too_weak` 18, `flag_range_invalid` 2 |
| Bear Flag | 20 | 0 | 20 | `impulse_too_weak` 16, `flag_range_invalid` 4 |
| Oversold Bounce | 20 | 0 | 20 | `rsi_not_oversold` 20 |

### Breakout

Resistance was identified on every scanned symbol. Eighteen latest closes were not strictly above resistance. META and AVGO closed above resistance, so close-above, strength, and invalidation were recorded, but IEX relative volume was below 1.5. Those two cases were rejected as `relative_volume_unconfirmed`. No latest close produced `false_breakout`. Invalidation on rejected breakouts is the recorded resistance level.

### Bull Flag

Eighteen symbols lacked the required +8% pole impulse. META and AVGO had a sufficient impulse, but the flag range exceeded 6% of the latest close. No current bull flag matched. Continuation was therefore not confirmed on the latest close.

### Bear Flag

Sixteen symbols lacked the required -8% pole impulse. MSFT, NVDA, GOOGL, and TSLA had a bearish impulse, but the flag range was invalid. No current bear flag matched.

### Oversold Bounce

All 20 symbols failed the RSI(14) oversold gate. No RSI-only bounce was accepted. Because RSI was not oversold, reversal and stabilization were not used as match conditions on this close.

Current rejected evaluations, including reconstructed condition scores and invalidation levels:

| Symbol | Strategy | Rejection | Score | Invalidation |
| --- | --- | --- | ---: | ---: |
| AAPL | breakout | no_breakout | 30 | 359.49 |
| AAPL | bull_flag | impulse_too_weak | 35 | 323.25 |
| AAPL | bear_flag | impulse_too_weak | 55 | 340.45 |
| AAPL | oversold_bounce | rsi_not_oversold | 65 | 324.99 |
| MSFT | breakout | no_breakout | 30 | 526.49 |
| MSFT | bull_flag | impulse_too_weak | 30 | 418.67 |
| MSFT | bear_flag | flag_range_invalid | 55 | 453.76 |
| MSFT | oversold_bounce | rsi_not_oversold | 65 | 431.47 |
| NVDA | breakout | no_breakout | 30 | 171.47 |
| NVDA | bull_flag | impulse_too_weak | 30 | 118.27 |
| NVDA | bear_flag | flag_range_invalid | 35 | 141.7 |
| NVDA | oversold_bounce | rsi_not_oversold | 50 | 130.41 |
| AMZN | breakout | no_breakout | 30 | 274 |
| AMZN | bull_flag | impulse_too_weak | 30 | 245.57 |
| AMZN | bear_flag | impulse_too_weak | 10 | 266.705 |
| AMZN | oversold_bounce | rsi_not_oversold | 65 | 253.87 |
| GOOGL | breakout | no_breakout | 30 | 301.645 |
| GOOGL | bull_flag | impulse_too_weak | 30 | 259.17 |
| GOOGL | bear_flag | flag_range_invalid | 35 | 283.25 |
| GOOGL | oversold_bounce | rsi_not_oversold | 50 | 270.98 |
| META | breakout | relative_volume_unconfirmed | 75 | 712.02 |
| META | bull_flag | flag_range_invalid | 55 | 657.2 |
| META | bear_flag | impulse_too_weak | 10 | 716.245 |
| META | oversold_bounce | rsi_not_oversold | 50 | 687.97 |
| TSLA | breakout | no_breakout | 30 | 430.41 |
| TSLA | bull_flag | impulse_too_weak | 30 | 356.23 |
| TSLA | bear_flag | flag_range_invalid | 35 | 393.81 |
| TSLA | oversold_bounce | rsi_not_oversold | 65 | 371.52 |
| AVGO | breakout | relative_volume_unconfirmed | 75 | 389.64 |
| AVGO | bull_flag | flag_range_invalid | 75 | 348.11 |
| AVGO | bear_flag | impulse_too_weak | 10 | 394 |
| AVGO | oversold_bounce | rsi_not_oversold | 65 | 368.06 |
| COST | breakout | no_breakout | 30 | 1122.67 |
| COST | bull_flag | impulse_too_weak | 35 | 998.05 |
| COST | bear_flag | impulse_too_weak | 35 | 1047.62 |
| COST | oversold_bounce | rsi_not_oversold | 50 | 1008.46 |
| NFLX | breakout | no_breakout | 30 | 62.7 |
| NFLX | bull_flag | impulse_too_weak | 10 | 57.96 |
| NFLX | bear_flag | impulse_too_weak | 10 | 62.27 |
| NFLX | oversold_bounce | rsi_not_oversold | 50 | 59.23 |
| JPM | breakout | no_breakout | 30 | 329.89 |
| JPM | bull_flag | impulse_too_weak | 30 | 288.23 |
| JPM | bear_flag | impulse_too_weak | 30 | 306.63 |
| JPM | oversold_bounce | rsi_not_oversold | 50 | 293.9 |
| V | breakout | no_breakout | 30 | 441.43 |
| V | bull_flag | impulse_too_weak | 35 | 413.32 |
| V | bear_flag | impulse_too_weak | 35 | 431.91 |
| V | oversold_bounce | rsi_not_oversold | 50 | 417.5 |
| JNJ | breakout | no_breakout | 30 | 278.48 |
| JNJ | bull_flag | impulse_too_weak | 35 | 249.95 |
| JNJ | bear_flag | impulse_too_weak | 55 | 262.04 |
| JNJ | oversold_bounce | rsi_not_oversold | 50 | 249.95 |
| XOM | breakout | no_breakout | 30 | 166.015 |
| XOM | bull_flag | impulse_too_weak | 55 | 145.7 |
| XOM | bear_flag | impulse_too_weak | 55 | 154.46 |
| XOM | oversold_bounce | rsi_not_oversold | 50 | 148.24 |
| UNH | breakout | no_breakout | 30 | 370.59 |
| UNH | bull_flag | impulse_too_weak | 10 | 325.49 |
| UNH | bear_flag | impulse_too_weak | 10 | 351.06 |
| UNH | oversold_bounce | rsi_not_oversold | 20 | 337.305 |
| WMT | breakout | no_breakout | 30 | 133.17 |
| WMT | bull_flag | impulse_too_weak | 35 | 118.29 |
| WMT | bear_flag | impulse_too_weak | 55 | 124.83 |
| WMT | oversold_bounce | rsi_not_oversold | 50 | 118.29 |
| PG | breakout | no_breakout | 30 | 178.165 |
| PG | bull_flag | impulse_too_weak | 35 | 170.035 |
| PG | bear_flag | impulse_too_weak | 35 | 175.05 |
| PG | oversold_bounce | rsi_not_oversold | 50 | 170.81 |
| HD | breakout | no_breakout | 30 | 363.55 |
| HD | bull_flag | impulse_too_weak | 10 | 323.55 |
| HD | bear_flag | impulse_too_weak | 30 | 348.46 |
| HD | oversold_bounce | rsi_not_oversold | 65 | 323.55 |
| BAC | breakout | no_breakout | 30 | 49.34 |
| BAC | bull_flag | impulse_too_weak | 30 | 43.55 |
| BAC | bear_flag | impulse_too_weak | 30 | 46.91 |
| BAC | oversold_bounce | rsi_not_oversold | 50 | 45.07 |
| DIS | breakout | no_breakout | 30 | 134.34 |
| DIS | bull_flag | impulse_too_weak | 10 | 123.615 |
| DIS | bear_flag | impulse_too_weak | 10 | 134.34 |
| DIS | oversold_bounce | rsi_not_oversold | 50 | 125.06 |

Scores on rejected rows are reconstructed condition scores for explainability. They are not watchlist matches and not win probabilities.

## 4. Historical replay results

Replay walked each symbol chronologically. Detection at completed close `i` used only candles `0..i`. Later candles were used only for a separate 5-bar outcome label: `continued`, `invalidated`, `unconfirmed`, or `insufficient_followthrough`. `lookAheadUsed` was false on every symbol.

Each symbol had 54 evaluated closes after the 30-bar warm-up. AAPL produced no replay detection. The other 19 symbols produced 103 detections.

| Strategy | Detections | Continued | Invalidated | Unconfirmed | Insufficient follow-through |
| --- | ---: | ---: | ---: | ---: | ---: |
| Breakout | 20 | 5 | 14 | 0 | 1 |
| Bull Flag | 35 | 12 | 16 | 5 | 2 |
| Bear Flag | 10 | 4 | 5 | 0 | 1 |
| Oversold Bounce | 38 | 11 | 17 | 3 | 7 |
| Total | 103 | 32 | 52 | 8 | 11 |

Of the 45 flag detections, 34 matched without continuation: 26 bull flags and 8 bear flags. That is current detector behavior, not a Phase 34 rule change.

Replay detections:

| Symbol | Strategy | Detection timestamp | Score | Invalidation | Continuation missing | Outcome |
| --- | --- | --- | ---: | ---: | --- | --- |
| MSFT | breakout | 2026-11-04T05:00:00.000Z | 100 | 551.08 | no | invalidated |
| MSFT | oversold_bounce | 2026-12-07T05:00:00.000Z | 85 | 446.22 | no | invalidated |
| MSFT | bear_flag | 2026-12-17T05:00:00.000Z | 80 | 443.235 | yes | insufficient_followthrough |
| MSFT | oversold_bounce | 2026-12-17T05:00:00.000Z | 100 | 418.67 | no | insufficient_followthrough |
| NVDA | bear_flag | 2026-10-23T04:00:00.000Z | 100 | 222.18 | no | continued |
| NVDA | bear_flag | 2026-10-26T04:00:00.000Z | 80 | 222.18 | yes | continued |
| NVDA | bear_flag | 2026-10-27T04:00:00.000Z | 80 | 222.18 | yes | continued |
| NVDA | oversold_bounce | 2026-11-06T05:00:00.000Z | 100 | 181.48 | no | invalidated |
| NVDA | oversold_bounce | 2026-11-11T05:00:00.000Z | 85 | 165.89 | no | invalidated |
| NVDA | oversold_bounce | 2026-11-23T05:00:00.000Z | 100 | 124.51 | no | unconfirmed |
| NVDA | oversold_bounce | 2026-12-16T05:00:00.000Z | 100 | 118.27 | no | insufficient_followthrough |
| AMZN | breakout | 2026-11-04T05:00:00.000Z | 100 | 265.28 | no | invalidated |
| GOOGL | oversold_bounce | 2026-10-27T04:00:00.000Z | 100 | 316.605 | no | invalidated |
| GOOGL | oversold_bounce | 2026-11-04T05:00:00.000Z | 85 | 277.205 | no | invalidated |
| GOOGL | oversold_bounce | 2026-11-06T05:00:00.000Z | 85 | 277.14 | no | continued |
| GOOGL | oversold_bounce | 2026-11-09T05:00:00.000Z | 85 | 284.64 | no | invalidated |
| GOOGL | oversold_bounce | 2026-11-23T05:00:00.000Z | 85 | 264.275 | no | invalidated |
| META | bull_flag | 2026-10-06T04:00:00.000Z | 80 | 721.43 | yes | invalidated |
| META | bull_flag | 2026-10-08T04:00:00.000Z | 80 | 711.74 | yes | continued |
| META | bear_flag | 2026-11-02T05:00:00.000Z | 100 | 634.67 | no | invalidated |
| META | bear_flag | 2026-11-03T05:00:00.000Z | 80 | 634.67 | yes | invalidated |
| META | bear_flag | 2026-11-04T05:00:00.000Z | 80 | 643.005 | yes | invalidated |
| TSLA | breakout | 2026-10-26T04:00:00.000Z | 100 | 388.84 | no | invalidated |
| AVGO | breakout | 2026-11-12T05:00:00.000Z | 100 | 356.85 | no | invalidated |
| AVGO | breakout | 2026-12-17T05:00:00.000Z | 100 | 369.1 | no | insufficient_followthrough |
| COST | breakout | 2026-11-02T05:00:00.000Z | 100 | 1021.17 | no | invalidated |
| COST | breakout | 2026-11-05T05:00:00.000Z | 100 | 1053.61 | no | invalidated |
| COST | bull_flag | 2026-11-23T05:00:00.000Z | 80 | 1083.71 | yes | invalidated |
| NFLX | oversold_bounce | 2026-10-05T04:00:00.000Z | 85 | 66.54 | no | continued |
| NFLX | bear_flag | 2026-11-03T05:00:00.000Z | 80 | 63.47 | yes | invalidated |
| NFLX | oversold_bounce | 2026-11-23T05:00:00.000Z | 85 | 56.565 | no | continued |
| JPM | oversold_bounce | 2026-12-16T05:00:00.000Z | 100 | 288.23 | no | insufficient_followthrough |
| JPM | oversold_bounce | 2026-12-17T05:00:00.000Z | 85 | 288.23 | no | insufficient_followthrough |
| V | breakout | 2026-10-15T04:00:00.000Z | 100 | 396.13 | no | continued |
| V | breakout | 2026-10-20T04:00:00.000Z | 100 | 404.64 | no | invalidated |
| V | bull_flag | 2026-10-20T04:00:00.000Z | 100 | 389.575 | no | unconfirmed |
| V | breakout | 2026-10-22T04:00:00.000Z | 100 | 409.48 | no | invalidated |
| V | bull_flag | 2026-10-22T04:00:00.000Z | 100 | 398.765 | no | invalidated |
| V | bull_flag | 2026-10-23T04:00:00.000Z | 80 | 398.765 | yes | invalidated |
| V | bull_flag | 2026-10-26T04:00:00.000Z | 80 | 402.7 | yes | invalidated |
| V | bull_flag | 2026-10-27T04:00:00.000Z | 80 | 397.495 | yes | invalidated |
| V | bull_flag | 2026-10-28T04:00:00.000Z | 80 | 394.85 | yes | continued |
| JNJ | oversold_bounce | 2026-10-06T04:00:00.000Z | 85 | 251.29 | no | invalidated |
| XOM | bull_flag | 2026-10-23T04:00:00.000Z | 100 | 174.64 | no | continued |
| XOM | bull_flag | 2026-10-26T04:00:00.000Z | 100 | 174.64 | no | unconfirmed |
| XOM | bull_flag | 2026-10-27T04:00:00.000Z | 80 | 174.64 | yes | unconfirmed |
| XOM | breakout | 2026-10-30T04:00:00.000Z | 100 | 184.84 | no | invalidated |
| XOM | bear_flag | 2026-11-17T05:00:00.000Z | 80 | 171.395 | yes | continued |
| XOM | oversold_bounce | 2026-12-17T05:00:00.000Z | 100 | 145.7 | no | insufficient_followthrough |
| UNH | breakout | 2026-10-15T04:00:00.000Z | 100 | 399.59 | no | invalidated |
| UNH | breakout | 2026-10-20T04:00:00.000Z | 100 | 414.11 | no | invalidated |
| UNH | bull_flag | 2026-10-27T04:00:00.000Z | 80 | 408.23 | yes | invalidated |
| UNH | bull_flag | 2026-10-28T04:00:00.000Z | 80 | 405.14 | yes | invalidated |
| UNH | bull_flag | 2026-10-29T04:00:00.000Z | 80 | 404.39 | yes | invalidated |
| UNH | bull_flag | 2026-10-30T04:00:00.000Z | 80 | 404.39 | yes | invalidated |
| UNH | bull_flag | 2026-11-02T05:00:00.000Z | 80 | 394.18 | yes | invalidated |
| UNH | oversold_bounce | 2026-11-20T05:00:00.000Z | 100 | 324.7 | no | invalidated |
| UNH | oversold_bounce | 2026-11-24T05:00:00.000Z | 85 | 321.04 | no | continued |
| UNH | bear_flag | 2026-12-03T05:00:00.000Z | 80 | 366.92 | yes | invalidated |
| WMT | breakout | 2026-10-14T04:00:00.000Z | 100 | 114.81 | no | continued |
| WMT | breakout | 2026-10-15T04:00:00.000Z | 100 | 116.24 | no | continued |
| WMT | bull_flag | 2026-10-22T04:00:00.000Z | 100 | 116.63 | no | continued |
| WMT | bull_flag | 2026-10-23T04:00:00.000Z | 80 | 116.63 | yes | continued |
| WMT | bull_flag | 2026-10-26T04:00:00.000Z | 80 | 116.63 | yes | continued |
| WMT | bull_flag | 2026-10-27T04:00:00.000Z | 80 | 116.63 | yes | continued |
| WMT | bull_flag | 2026-10-29T04:00:00.000Z | 80 | 118.125 | yes | continued |
| PG | breakout | 2026-10-15T04:00:00.000Z | 100 | 156.61 | no | continued |
| PG | breakout | 2026-10-22T04:00:00.000Z | 100 | 159.95 | no | invalidated |
| PG | breakout | 2026-11-04T05:00:00.000Z | 100 | 166.83 | no | invalidated |
| HD | oversold_bounce | 2026-10-06T04:00:00.000Z | 85 | 279.79 | no | continued |
| HD | oversold_bounce | 2026-10-08T04:00:00.000Z | 100 | 283.06 | no | continued |
| HD | bull_flag | 2026-10-27T04:00:00.000Z | 80 | 311.235 | yes | continued |
| HD | bull_flag | 2026-10-29T04:00:00.000Z | 100 | 316.25 | no | continued |
| HD | bull_flag | 2026-10-30T04:00:00.000Z | 100 | 316.25 | no | continued |
| HD | breakout | 2026-11-04T05:00:00.000Z | 100 | 341.54 | no | invalidated |
| HD | bull_flag | 2026-11-12T05:00:00.000Z | 80 | 338.39 | yes | invalidated |
| HD | bull_flag | 2026-11-16T05:00:00.000Z | 80 | 343.415 | yes | invalidated |
| BAC | oversold_bounce | 2026-10-05T04:00:00.000Z | 85 | 53.305 | no | invalidated |
| BAC | oversold_bounce | 2026-10-06T04:00:00.000Z | 85 | 53.69 | no | invalidated |
| BAC | oversold_bounce | 2026-10-08T04:00:00.000Z | 100 | 52.24 | no | invalidated |
| BAC | oversold_bounce | 2026-10-09T04:00:00.000Z | 85 | 52.24 | no | invalidated |
| BAC | oversold_bounce | 2026-10-15T04:00:00.000Z | 85 | 49.255 | no | unconfirmed |
| BAC | oversold_bounce | 2026-10-20T04:00:00.000Z | 85 | 50.02 | no | continued |
| BAC | oversold_bounce | 2026-10-21T04:00:00.000Z | 85 | 50.02 | no | continued |
| BAC | oversold_bounce | 2026-10-22T04:00:00.000Z | 85 | 50.3 | no | continued |
| BAC | oversold_bounce | 2026-10-27T04:00:00.000Z | 85 | 50.46 | no | invalidated |
| BAC | oversold_bounce | 2026-10-28T04:00:00.000Z | 85 | 50.5 | no | invalidated |
| BAC | oversold_bounce | 2026-10-29T04:00:00.000Z | 100 | 50.615 | no | invalidated |
| BAC | oversold_bounce | 2026-11-03T05:00:00.000Z | 100 | 49.17 | no | continued |
| BAC | oversold_bounce | 2026-11-04T05:00:00.000Z | 85 | 49.17 | no | unconfirmed |
| BAC | oversold_bounce | 2026-11-23T05:00:00.000Z | 100 | 46.885 | no | continued |
| BAC | oversold_bounce | 2026-12-11T05:00:00.000Z | 100 | 45.05 | no | invalidated |
| BAC | oversold_bounce | 2026-12-16T05:00:00.000Z | 100 | 43.55 | no | insufficient_followthrough |
| BAC | oversold_bounce | 2026-12-17T05:00:00.000Z | 85 | 43.55 | no | insufficient_followthrough |
| DIS | bull_flag | 2026-10-22T04:00:00.000Z | 100 | 109.18 | no | invalidated |
| DIS | bull_flag | 2026-11-16T05:00:00.000Z | 80 | 117.5 | yes | invalidated |
| DIS | bull_flag | 2026-11-17T05:00:00.000Z | 80 | 116.13 | yes | continued |
| DIS | breakout | 2026-11-25T05:00:00.000Z | 100 | 123.345 | no | continued |
| DIS | bull_flag | 2026-12-07T05:00:00.000Z | 100 | 128.03 | no | unconfirmed |
| DIS | bull_flag | 2026-12-08T05:00:00.000Z | 80 | 129.4 | yes | unconfirmed |
| DIS | bull_flag | 2026-12-10T05:00:00.000Z | 80 | 129.63 | yes | invalidated |
| DIS | bull_flag | 2026-12-14T05:00:00.000Z | 80 | 131.59 | yes | insufficient_followthrough |
| DIS | bull_flag | 2026-12-15T05:00:00.000Z | 80 | 129.615 | yes | insufficient_followthrough |

These outcome labels describe later completed closes. They are not trade results and not a measured win rate.

## 5. False-positive analysis

Current scan:

- No setup matched, so the latest close produced no watchlist false positive.
- META and AVGO closed above recorded resistance and were still rejected because IEX relative volume was below 1.5. That is the current volume gate working on real IEX data.
- No latest close was labeled `false_breakout`.
- No oversold bounce matched, so no RSI-only bounce was accepted.

Replay:

- 52 of 103 detections later traded through the recorded invalidation within 5 completed candles. Those are recorded as invalidated outcomes.
- 8 detections neither continued nor invalidated.
- 11 detections did not have 5 later completed candles, so the outcome was left unconfirmed.
- 32 detections had a later close beyond the detection close without trading invalidation. That continuation label is not evidence of predictive accuracy.
- 34 flag detections matched without continuation. Several of those later continued or invalidated. The current detector still treats them as matches.

The sample is 20 names and about four months of daily IEX bars. It is too small for an accuracy claim. No outcome label was invented.

## 6. Setup and rejection counts

Current scan:

- Symbols fetched: 20
- Symbols scanned: 20
- Valid setups: 0
- Evaluations: 80, all rejected
- Scan status: `NO_SETUP_FOUND`
- Issues: 19 `stale_quote`

Replay:

- Evaluated closes: 54 per symbol, 1,080 total
- Detections: 103
- AAPL detections: 0

## 7. Dashboard changes

The Trader-Scanner page now shows:

- Strategy-wise scan counts and setup counts
- Rejection-reason tallies
- Setup explanation details for matches
- Rejected evaluations with satisfied conditions, missing conditions, score, invalidation, freshness, source, and feed
- Latest completed candle
- Data freshness
- Provider and feed

The existing Forex overview, OANDA readiness page, and Trader-Scanner filters remain available. `GET /api/trader-scanner` is still read-only. POST still returns 405.

Live dashboard after restart:

- Provider Alpaca, feed `iex`, live data enabled
- Latest completed candle 2026-12-18T05:00:00.000Z
- Freshness fresh
- Symbols fetched 20, scanned 20, valid setups 0
- Scan status `NO_SETUP_FOUND`
- Strategy counts and rejection reasons matched the live validation run
- Orders false, execution false

OANDA readiness remained available and still cannot submit an order. Halt stayed `fail_closed`. Active provider stayed `jforex`. Cutover stayed `not_approved`.

## 8. Tests and TypeScript results

```
npx vitest run tests/trader-scanner-detection-validation.test.ts tests/trader-scanner.test.ts tests/trader-scanner-provider.test.ts tests/trader-scanner-iex-activation.test.ts tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts
```

Result: 6 files, 36 tests, passed.

`tests/trader-scanner-detection-validation.test.ts` covers valid and invalid cases for all four strategies, false breakout, false flag, RSI-only rejection, look-ahead bias, incomplete candles, stale data, missing volume, insufficient history, deterministic scoring, and invalidation.

```
npx tsc --noEmit
```

Exit code 0.

Protected hashes remained unchanged:

| File | SHA-256 |
| --- | --- |
| `src/backtest/strategies.ts` | `54e224089e00a60e93d0ff0bfa1ed13c78af023be063dbf55051761d40f17123` |
| `src/risk/limits.ts` | `bc044d4454bac3c7baa7f1f2657b3ba747b2b3e976fb299f1cb462eb9eee9a62` |
| `src/risk/calculate.ts` | `03def1e19cb0562c6bae9117066f4433ce0d8d84948417d7a3ed426222053d2e` |
| `src/oanda/practiceExecution.ts` | `665d64e5ab481f8939f5c0df4ccc7c26d7b21aa88ef157a7f9ffb54a52509f67` |
| `src/analysis/indicators.ts` | `06d54f7141884ca44ea158827f6cc058f8cbe0bce5be27f45c3531cae6cac4a8` |

Detector files were not edited:

| File | SHA-256 |
| --- | --- |
| `src/trader-scanner/config.ts` | `a9c4926e5e7c2005272dfefa1b4d8ff45d9aa7d4a754773caada3271e6abea84` |
| `src/trader-scanner/strategies/breakout.ts` | `9b1769a09d8d405ac36d38068006fd02862d752b2a14eb10c8b0b086a62fea90` |
| `src/trader-scanner/strategies/flag.ts` | `ac0795c5de815698ced07f80a8853b5f7aec67ebd2805713d763a2db5fd91f80` |
| `src/trader-scanner/strategies/oversoldBounce.ts` | `f436433abfd8df484f29e5bb3e395f49bcdedd29e6d49c14c4f5fb62631a9cff` |

## 9. Remaining weaknesses

1. Flag detection can match without continuation. Replay found 34 such matches.
2. IEX volume is single-venue volume. META and AVGO closed above resistance and still failed the 1.5 relative-volume gate.
3. The starter universe is 20 names, not full-market coverage.
4. Replay used 83 completed daily bars. That is enough to run the detectors and too small for an accuracy claim.
5. Latest IEX quotes were stale on 19 of 20 symbols versus the 15-second quote window.
6. Scan-level freshness reports completed daily candles. Evaluation rows inherit stale-quote freshness when the quote is stale.
7. Oversold Bounce treats volume as optional.
8. Heuristic scores remain rule counts, including reconstructed scores on rejected rows.

## 10. Recommended next step

Keep the current thresholds unchanged until a later authorized phase decides whether flag continuation should become a match requirement. Any later change should be revalidated on the same completed IEX history, still without orders.

Phase 34 stops here. Phase 35 was not started.
