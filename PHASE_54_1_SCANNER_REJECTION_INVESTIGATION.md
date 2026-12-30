# PHASE 54.1 — Trader-Scanner Rejection Investigation

Observation timestamp: **2026-12-23T16:41:01Z** / **2026-12-23 11:41:01 America/New_York**.  
Observation kind: **live open-session completed-daily scan**. The US cash session was open.  
Scope: diagnostic investigation of why the 20-symbol production Trader-Scanner returned no genuine setup.  
This phase did not change production strategy behavior, scanner rules, risk or budget settings, Alpaca credentials, `.env`, Forex, OANDA, JForex, or Dukascopy modules. No order was submitted, modified, or cancelled. No artificial candidate was generated. Nothing was committed or pushed. Phase 54.2 was not started.

Confirmed findings and hypotheses are labeled separately.

## 1. Verdict

**Scanner functioning correctly. Scan status `NO_SETUP_FOUND`. Valid setups: 0.**

The production scanner fetched and scanned all 20 universe symbols on completed Alpaca IEX daily candles. All 80 strategy evaluations ran. Every rejection on this observation is a genuine strategy rejection under the unchanged Phase 34–36 thresholds. Missing candles, invalid candles, missing volume, and provider/authentication failure were not observed.

Stale IEX quotes were recorded for 16 symbols. Production code records `stale_quote` and continues daily evaluation. Those quote issues did not cause `NO_SETUP_FOUND`.

The current thresholds match the existing approved strategy specifications. Weakening those thresholds is not recommended.

## 2. Implementation inspected

Inspected production scanner and related display/test/report surfaces:

- `src/trader-scanner/config.ts`, `universe.ts`, `scan.ts`, `evaluate.ts`, `candles.ts`, `dashboard.ts`, `experimental.ts`
- `src/trader-scanner/strategies/breakout.ts`, `flag.ts`, `oversoldBounce.ts`
- `src/trader-scanner/provider/alpaca.ts`, `select.ts`, `normalize.ts`
- `src/analysis/indicators.ts` Wilder RSI
- `src/web/api.ts` `/api/trader-scanner` and `/api/trader-market-monitor`
- `src/trader-market-monitor/cycle.ts` `compactRows`
- `src/web/public/app.js` Scanner activity table
- Phase 34, 35, 36, and 53 reports
- `tests/trader-scanner.test.ts`, `tests/trader-scanner-acceptance.test.ts`, `tests/trader-scanner-calibration.test.ts`, `tests/trader-scanner-detection-validation.test.ts`, `tests/trader-scanner-iex-activation.test.ts`, `tests/trader-scanner-provider.test.ts`

### Universe

Starter liquid US equity universe, 20 names, ETFs excluded:

AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA, AVGO, COST, NFLX, JPM, V, JNJ, XOM, UNH, WMT, PG, HD, BAC, DIS.

This is not full-market coverage.

### Production rules

`DEFAULT_TRADER_SCANNER_RULES` on this observation:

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
| Include ETFs | false |

SHA-256 hashes still match Phase 36:

| File | SHA-256 |
| --- | --- |
| `src/trader-scanner/config.ts` | `a9c4926e5e7c2005272dfefa1b4d8ff45d9aa7d4a754773caada3271e6abea84` |
| `src/trader-scanner/strategies/breakout.ts` | `9b1769a09d8d405ac36d38068006fd02862d752b2a14eb10c8b0b086a62fea90` |
| `src/trader-scanner/strategies/flag.ts` | `ac0795c5de815698ced07f80a8853b5f7aec67ebd2805713d763a2db5fd91f80` |
| `src/trader-scanner/strategies/oversoldBounce.ts` | `f436433abfd8df484f29e5bb3e395f49bcdedd29e6d49c14c4f5fb62631a9cff` |

### Strategy gates used by production

**Breakout.** Resistance is the highest high of the previous 20 completed candles. Latest high above resistance without a strictly higher close is `false_breakout`. Latest close must be strictly above resistance. Relative volume must be at least 1.5 versus the 20-bar lookback average. Missing volume is rejected.

**Bull Flag / Bear Flag.** Impulse is the 10-bar pole close-to-close percent. Bull impulse must be at least +8%. Bear impulse must be at most -8%. Flag range of the later 5 candles must be at most 6% of latest close. Retrace must be between 0% and 50% of the pole move. The flag must not fully reverse the impulse. Continuation is scored and is not required for a production match.

**Oversold Bounce.** Previous completed RSI(14) must be strictly below 30. Latest close must be strictly above previous close. Latest candle must hold the prior low or close above its open. Volume is scored when available and is not a hard reject.

### Data path

Daily candles: Alpaca IEX GET, `feed=iex`, `adjustment=raw`, 120-day lookback. Incomplete current-session daily bars are dropped. Dashboard scanner and Stock Monitor use paper IEX GET credentials through `selectPaperIexEnv`. IEX is a single-venue feed covering about 2.5% of US volume. It is not consolidated SIP coverage.

Stock Monitor Scanner activity copies `scan.evaluations` rejection reasons. Watchlist last price prefers IEX minute-bar close. Watchlist LIVE/DELAYED windows are 90s/180s. Scanner quote stale rule is 15 seconds. Those two freshness windows are separate.

## 3. Fresh read-only observation

US cash session was open. A live production scan was obtained with the existing Alpaca IEX configuration.

| Item | Result |
| --- | --- |
| Observation timestamp | 2026-12-23T16:41:01Z |
| New York time | 2026-12-23 11:41:01 Wednesday |
| Session | regular, cash session open |
| Observation kind | live_open_session_completed_daily_scan |
| Provider / feed | `alpaca_iex` / `iex` |
| Credential source | paper |
| Live data enabled | true |
| Scan status | `NO_SETUP_FOUND` |
| Symbols fetched / scanned | 20 / 20 |
| Valid setups | 0 |
| Daily freshness | `fresh` |
| Latest completed candle | `2026-12-22T05:00:00.000Z` |
| Completed bars per symbol | 83 |
| Orders enabled / execution available | false / false |

The current-session 2026-12-23 daily bar was incomplete and was excluded. Evaluation used the latest completed daily candle, 2026-12-22.

A later dashboard GET `/api/trader-scanner` at 2026-12-23T16:41:44Z independently returned the same scan status, 20/20 scanned, 0 setups, same latest completed candle, and the same strategy rejection counts. Stock Monitor state also showed `NO_SETUP_FOUND` and 80 scanner rows with the same rejection counts. Watchlist scanner status was `Rejected`.

## 4. Data-quality findings

| Check | Result | Classification |
| --- | --- | --- |
| Provider available | Yes | none |
| Authentication | Succeeded. 20/20 daily histories fetched | none |
| Completed daily candles | 83 per symbol, all 20 symbols | none |
| Latest completed candle timestamp | `2026-12-22T05:00:00.000Z` for every symbol | none |
| Daily freshness vs 4-day rule | fresh | none |
| Invalid OHLC | none | none |
| Incomplete candle scanned | none | none |
| Missing latest volume | none. All 20 latest volumes were positive | none |
| Missing lookback volume | none. Relative volume was computable for every breakout | none |
| Stale quote vs 15s rule | 16 symbols | Stale quote |
| Fresh quote on this scan | AAPL, COST, JNJ, HD | none |

Production scan issues, all `stale_quote`:

MSFT, NVDA, AMZN, GOOGL, META, TSLA, AVGO, NFLX, JPM, V, XOM, UNH, WMT, PG, BAC, DIS.

Issue detail recorded by production: `The latest quote is stale. Completed daily candles were still scanned.`

Exact scan-time quote ages were not persisted in the observation artifact. Later diagnostic quote refetches used timestamps after the scan clock and are not used as scan-time evidence.

The later dashboard scan at 16:41:44Z recorded 18 `stale_quote` issues. Quote freshness changes between polls. Strategy rejection counts stayed the same.

Stock Monitor watchlist at a later poll showed AAPL and MSFT as `LIVE` from minute-bar timestamps. That watchlist freshness window is 90 seconds. Scanner quote freshness remains 15 seconds. A `LIVE` watchlist row can coexist with a scanner `stale_quote` issue.

**Confirmed:** stale quotes did not block daily evaluation and did not produce the 80 strategy rejections.  
**Confirmed:** no missing/incomplete/invalid candle, missing volume, or authentication failure was present on this scan.

## 5. Ranked rejection reasons

80 evaluations, 0 matches.

| Rank | Rejection reason | Count | Strategies |
| ---: | --- | ---: | --- |
| 1 | `impulse_too_weak` | 33 | Bull Flag 20, Bear Flag 13 |
| 2 | `rsi_not_oversold` | 20 | Oversold Bounce 20 |
| 3 | `no_breakout` | 17 | Breakout 17 |
| 4 | `flag_range_invalid` | 7 | Bear Flag 7 |
| 5 | `false_breakout` | 2 | Breakout 2 |
| 6 | `relative_volume_unconfirmed` | 1 | Breakout 1 |

No evaluation was rejected for `insufficient_history`, `missing_volume`, `flag_retrace_invalid`, `flag_reversed_impulse`, `falling_without_reversal`, or `no_stabilization`. Those later gates were not reached, or were reached only after an earlier gate had already failed.

### Strategy totals

| Strategy | Scanned | Matched | Rejected | Rejection reasons |
| --- | ---: | ---: | ---: | --- |
| Breakout | 20 | 0 | 20 | `no_breakout` 17, `false_breakout` 2, `relative_volume_unconfirmed` 1 |
| Bull Flag | 20 | 0 | 20 | `impulse_too_weak` 20 |
| Bear Flag | 20 | 0 | 20 | `impulse_too_weak` 13, `flag_range_invalid` 7 |
| Oversold Bounce | 20 | 0 | 20 | `rsi_not_oversold` 20 |

Bull Flag and Oversold Bounce found the fewest setups: zero matches, and every name failed the first production gate. Breakout found zero matches. Bear Flag found zero matches; 7 names passed the -8% impulse gate and then failed the 6% flag-range gate.

Phase 36 on 2026-12-21 also reported `NO_SETUP_FOUND` with the same four first-gate families. Phase 53 on 2026-12-23 also reported `NO_SETUP_FOUND` and 0 live candidates. This observation is consistent with those earlier live scans.

## 6. 20-symbol rejection breakdown

All 20 symbols: 83 completed bars, latest completed candle `2026-12-22T05:00:00.000Z`, daily freshness `fresh`, latest volume present, validation ok. Classification of every strategy rejection below: **Genuine strategy rejection**.

Measured values were recomputed from the same completed candles with the production formulas. Prices below are the completed daily candle values used by the scanner.

### AAPL

Latest close 341.62, high 345.485, volume 825749. Quote on this scan: fresh.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 359.49. Close 341.62 is 17.87 below resistance. High 345.485 is 14.005 below resistance. Relative volume 0.5796 vs required 1.5. Latest volume 825749 vs lookback average 1424729.7. |
| Bull Flag | `impulse_too_weak` | Impulse -6.6681 vs required +8. Pole 351.075 → 327.665. Flag range 6.5087 vs max 6. Retrace 18.8595 vs max 50. Later gates were measured and were not the production rejection. |
| Bear Flag | `impulse_too_weak` | Impulse -6.6681 vs required -8. Same pole. Flag range 6.5087 vs max 6. Retrace 76.1213 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 49.3521 vs required strictly below 30. Latest RSI 49.0763. Previous close 341.92, latest close 341.62, latest open 345.01, latest low 340.73, previous low 336.335. Reversal false. Stabilized true. |

### MSFT

Latest close 458.785, high 462.61, volume 399992. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 508.64. Close 458.785 is 49.855 below. High 462.61 is 46.03 below. Relative volume 0.4384 vs 1.5. Latest volume 399992 vs average 912324.65. |
| Bull Flag | `impulse_too_weak` | Impulse -11.395 vs +8. Pole 476.655 → 422.34. Flag range 10.2575 vs max 6. Retrace 6.7569 vs max 50. |
| Bear Flag | `flag_range_invalid` | Impulse -11.395 passed required -8. Flag range 10.2575 vs max 6. Retrace 79.8859 vs max 50. Flag 418.67–465.73. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 46.1093 vs strictly below 30. Latest RSI 46.0365. Previous close 458.98, latest close 458.785. Reversal false. Stabilized false. |

### NVDA

Latest close 134.91, high 136.445, volume 4954266. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 171.47. Close 134.91 is 36.56 below. High 136.445 is 35.025 below. Relative volume 0.6422 vs 1.5. Latest volume 4954266 vs average 7714540.4. |
| Bull Flag | `impulse_too_weak` | Impulse -21.478 vs +8. Pole 151.83 → 119.22. Flag range 20.4877 vs max 6. Retrace 2.9132 vs max 50. |
| Bear Flag | `flag_range_invalid` | Impulse -21.478 passed -8. Flag range 20.4877 vs max 6. Retrace 81.8461 vs max 50. Flag 118.27–145.91. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 46.2964 vs strictly below 30. Latest RSI 42.5851. Previous close 141.45, latest close 134.91. Reversal false. Stabilized false. |

### AMZN

Latest close 272.8, high 273, volume 989011. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `relative_volume_unconfirmed` | Resistance 270.19. Close 272.8 is 2.61 above resistance. High 273 is 2.81 above. Close-above passed. Relative volume 0.6591 vs required 1.5. Latest volume 989011 vs average 1500551.6. |
| Bull Flag | `impulse_too_weak` | Impulse -4.4369 vs +8. Pole 262.57 → 250.92. Flag range 10.055 vs max 6. Retrace 45.9227 vs max 50. |
| Bear Flag | `impulse_too_weak` | Impulse -4.4369 vs -8. Same pole. Flag range 10.055 vs max 6. Retrace 189.5279 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 60.5776 vs strictly below 30. Latest RSI 62.6985. Previous close 269.51, latest close 272.8. Reversal true. Stabilized true. |

### GOOGL

Latest close 289.8, high 290.16, volume 660184. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 301.645. Close 289.8 is 11.845 below. High 290.16 is 11.485 below. Relative volume 0.576 vs 1.5. Latest volume 660184 vs average 1146203. |
| Bull Flag | `impulse_too_weak` | Impulse -10.0338 vs +8. Pole 291.765 → 262.49. Flag range 12.9331 vs max 6. Retrace 11.3407 vs max 50. |
| Bear Flag | `flag_range_invalid` | Impulse -10.0338 passed -8. Flag range 12.9331 vs max 6. Retrace 116.6866 vs max 50. Flag 259.17–296.65. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 54.1133 vs strictly below 30. Latest RSI 53.9809. Previous close 289.985, latest close 289.8. Reversal false. Stabilized true. |

### META

Latest close 731.92, high 735.81, volume 555092. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `false_breakout` | Resistance 735.7. High 735.81 is 0.11 above resistance. Close 731.92 is 3.78 below resistance. Relative volume 0.9506 vs 1.5. Latest volume 555092 vs average 583936.5. |
| Bull Flag | `impulse_too_weak` | Impulse 1.7962 vs +8. Pole 646.37 → 657.98. Flag range 10.0496 vs max 6. Retrace -36.8217. |
| Bear Flag | `impulse_too_weak` | Impulse 1.7962 vs -8. Same pole. Flag range 10.0496 vs max 6. Retrace 670.3704 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 66.6485 vs strictly below 30. Latest RSI 68.2216. Previous close 722.375, latest close 731.92. Reversal true. Stabilized true. |

### TSLA

Latest close 392.13, high 393.08, volume 435410. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 430.41. Close 392.13 is 38.28 below. High 393.08 is 37.33 below. Relative volume 0.4838 vs 1.5. Latest volume 435410 vs average 900056.75. |
| Bull Flag | `impulse_too_weak` | Impulse -13.7626 vs +8. Pole 424.63 → 366.19. Flag range 11.9769 vs max 6. Retrace 12.2091 vs max 50. |
| Bear Flag | `flag_range_invalid` | Impulse -13.7626 passed -8. Flag range 11.9769 vs max 6. Retrace 68.1554 vs max 50. Flag 359.055–406.02. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 54.5996 vs strictly below 30. Latest RSI 54.8347. Previous close 391.455, latest close 392.13. Reversal true. Stabilized true. |

### AVGO

Latest close 389.035, high 389.67, volume 552429. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 402.89. Close 389.035 is 13.855 below. High 389.67 is 13.22 below. Relative volume 0.5121 vs 1.5. Latest volume 552429 vs average 1078813.95. |
| Bull Flag | `impulse_too_weak` | Impulse 2.8121 vs +8. This is the strongest bull impulse on the scan and is still below +8. Pole 340.31 → 349.88. Flag range 13.0528 vs max 6. Retrace -23.302. |
| Bear Flag | `impulse_too_weak` | Impulse 2.8121 vs -8. Same pole. Flag range 13.0528 vs max 6. Retrace 553.9185 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 69.4696 vs strictly below 30. This is the highest previous RSI on the scan. Latest RSI 64.5149. Previous close 399.81, latest close 389.035. Reversal false. Stabilized true. |

### COST

Latest close 1047.61, high 1049.03, volume 63006. Quote: fresh.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 1118.43. Close 1047.61 is 70.82 below. High 1049.03 is 69.4 below. Relative volume 0.6904 vs 1.5. Latest volume 63006 vs average 91262.4. |
| Bull Flag | `impulse_too_weak` | Impulse -7.1956 vs +8. Pole 1090.52 → 1012.05. Flag range 4.8663 vs max 6. Retrace 17.8412 vs max 50. |
| Bear Flag | `impulse_too_weak` | Impulse -7.1956 vs required -8. This is the closest bear impulse miss. Flag range 4.8663 vs max 6. Retrace 47.1263 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 41.816 vs strictly below 30. Latest RSI 47.7829. Previous close 1031.04, latest close 1047.61. Reversal true. Stabilized true. |

### NFLX

Latest close 63.21, high 64.22, volume 1240063. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `false_breakout` | Resistance 63.275. High 64.22 is 0.945 above resistance. Close 63.21 is 0.065 below resistance. Relative volume 0.5259 vs 1.5. Latest volume 1240063 vs average 2358010.25. |
| Bull Flag | `impulse_too_weak` | Impulse -2.7732 vs +8. Pole 60.22 → 58.55. Flag range 8.9859 vs max 6. Retrace 0.5988 vs max 50. |
| Bear Flag | `impulse_too_weak` | Impulse -2.7732 vs -8. Same pole. Flag range 8.9859 vs max 6. Retrace 339.521 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 57.1154 vs strictly below 30. Latest RSI 57.5653. Previous close 63.06, latest close 63.21. Reversal true. Stabilized true. |

### JPM

Latest close 307.53, high 308.05, volume 175074. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 329.89. Close 307.53 is 22.36 below. High 308.05 is 21.84 below. Relative volume 0.6206 vs 1.5. Latest volume 175074 vs average 282104.15. |
| Bull Flag | `impulse_too_weak` | Impulse -10.6461 vs +8. Pole 325.095 → 290.485. Flag range 6.4449 vs max 6. Retrace 6.5155 vs max 50. |
| Bear Flag | `flag_range_invalid` | Impulse -10.6461 passed -8. Flag range 6.4449 vs max 6. Retrace 50.7512 vs max 50, also above the retrace cap. Production stopped at flag range. Flag 288.23–308.05. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 42.6245 vs strictly below 30. Latest RSI 44.3132. Previous close 305.96, latest close 307.53. Reversal true. Stabilized true. |

### V

Latest close 438.64, high 439.44, volume 173318. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 441.43. Close 438.64 is 2.79 below. High 439.44 is 1.99 below. Relative volume 0.5864 vs 1.5. Latest volume 173318 vs average 295565.9. |
| Bull Flag | `impulse_too_weak` | Impulse -3.7035 vs +8. Pole 433.105 → 417.065. Flag range 5.9548 vs max 6. Retrace 23.3479 vs max 50. |
| Bear Flag | `impulse_too_weak` | Impulse -3.7035 vs -8. Same pole. Flag range 5.9548 vs max 6. Retrace 139.495 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 57.5324 vs strictly below 30. Latest RSI 61.355. Previous close 432.81, latest close 438.64. Reversal true. Stabilized true. |

### JNJ

Latest close 254.35, high 258.36, volume 126112. Quote: fresh.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 278.48. Close 254.35 is 24.13 below. High 258.36 is 20.12 below. Relative volume 0.4191 vs 1.5. This is the lowest relative volume on the scan. Latest volume 126112 vs average 300941.4. |
| Bull Flag | `impulse_too_weak` | Impulse -4.4136 vs +8. Pole 267.58 → 255.77. Flag range 3.3065 vs max 6. Retrace 49.2803 vs max 50. |
| Bear Flag | `impulse_too_weak` | Impulse -4.4136 vs -8. Same pole. Flag range 3.3065 vs max 6. Retrace 21.9306 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 36.4685 vs strictly below 30. This is the lowest previous RSI on the scan and is still 6.4685 above the oversold gate. Latest RSI 36.2769. Previous close 254.53, latest close 254.35. Reversal false. Stabilized true. |

### XOM

Latest close 158.69, high 159.54, volume 665244. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 166.015. Close 158.69 is 7.325 below. High 159.54 is 6.475 below. Relative volume 1.3364 vs 1.5. This is the highest relative volume on the scan and is still below 1.5. Close was also below resistance. Latest volume 665244 vs average 497774.2. |
| Bull Flag | `impulse_too_weak` | Impulse -10.0656 vs +8. Pole 163.08 → 146.665. Flag range 8.7214 vs max 6. Retrace 5.8788 vs max 50. |
| Bear Flag | `flag_range_invalid` | Impulse -10.0656 passed -8. Flag range 8.7214 vs max 6. Retrace 78.4344 vs max 50. Flag 145.7–159.54. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 44.831 vs strictly below 30. Latest RSI 49.5492. Previous close 155.91, latest close 158.69. Reversal true. Stabilized true. |

### UNH

Latest close 344.11, high 351.75, volume 226841. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 370.59. Close 344.11 is 26.48 below. High 351.75 is 18.84 below. Relative volume 0.7689 vs 1.5. Latest volume 226841 vs average 295001.9. |
| Bull Flag | `impulse_too_weak` | Impulse -5.9647 vs +8. Pole 359.28 → 337.85. Flag range 7.6313 vs max 6. Retrace 57.6762 vs max 50. |
| Bear Flag | `impulse_too_weak` | Impulse -5.9647 vs -8. Same pole. Flag range 7.6313 vs max 6. Retrace 64.8623 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 43.1787 vs strictly below 30. Latest RSI 40.4403. Previous close 348.71, latest close 344.11. Reversal false. Stabilized true. |

### WMT

Latest close 122.93, high 123.655, volume 583951. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 133.17. Close 122.93 is 10.24 below. High 123.655 is 9.515 below. Relative volume 0.649 vs 1.5. Latest volume 583951 vs average 899711.4. |
| Bull Flag | `impulse_too_weak` | Impulse -4.9439 vs +8. Pole 126.62 → 120.36. Flag range 4.3643 vs max 6. Retrace 33.0671 vs max 50. |
| Bear Flag | `impulse_too_weak` | Impulse -4.9439 vs -8. Same pole. Flag range 4.3643 vs max 6. Retrace 52.6358 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 42.1266 vs strictly below 30. Latest RSI 46.7189. Previous close 121.61, latest close 122.93. Reversal true. Stabilized true. |

### PG

Latest close 174, high 175.01, volume 244579. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 178.165. Close 174 is 4.165 below. High 175.01 is 3.155 below. Relative volume 0.6358 vs 1.5. Latest volume 244579 vs average 384692. |
| Bull Flag | `impulse_too_weak` | Impulse -1.4223 vs +8. Pole 174.37 → 171.89. Flag range 2.8822 vs max 6. Retrace 74.7984 vs max 50. |
| Bear Flag | `impulse_too_weak` | Impulse -1.4223 vs -8. Same pole. Flag range 2.8822 vs max 6. Retrace 127.4194 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 54.8178 vs strictly below 30. Latest RSI 57.2523. Previous close 173.07, latest close 174. Reversal true. Stabilized true. |

### HD

Latest close 330.4, high 331.12, volume 82779. Quote: fresh.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 363.55. Close 330.4 is 33.15 below. High 331.12 is 32.43 below. Relative volume 0.5177 vs 1.5. Latest volume 82779 vs average 159892.9. |
| Bull Flag | `impulse_too_weak` | Impulse -7.2927 vs +8. Pole 356.315 → 330.33. Flag range 3.2203 vs max 6. Retrace 26.092 vs max 50. |
| Bear Flag | `impulse_too_weak` | Impulse -7.2927 vs -8. Second-closest bear impulse miss after COST. Flag range 3.2203 vs max 6. Retrace 14.8547 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 37.1284 vs strictly below 30. Second-lowest previous RSI after JNJ. Latest RSI 40.3884. Previous close 327.685, latest close 330.4. Reversal true. Stabilized true. |

### BAC

Latest close 46.535, high 47.04, volume 1838440. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 49.34. Close 46.535 is 2.805 below. High 47.04 is 2.3 below. Relative volume 0.5825 vs 1.5. Latest volume 1838440 vs average 3156100.3. |
| Bull Flag | `impulse_too_weak` | Impulse -8.8848 vs +8. Pole 48.51 → 44.2. Flag range 7.6072 vs max 6. Retrace 15.0812 vs max 50. |
| Bear Flag | `flag_range_invalid` | Impulse -8.8848 passed -8. Flag range 7.6072 vs max 6. Retrace 67.0534 vs max 50. Flag 43.55–47.09. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 46.5771 vs strictly below 30. Latest RSI 44.2495. Previous close 46.91, latest close 46.535. Reversal false. Stabilized false. |

### DIS

Latest close 132.16, high 132.385, volume 374418. Quote: stale.

| Strategy | Result | Measured vs required |
| --- | --- | --- |
| Breakout | `no_breakout` | Resistance 134.34. Close 132.16 is 2.18 below. High 132.385 is 1.955 below. Relative volume 0.5963 vs 1.5. Latest volume 374418 vs average 627953.45. |
| Bull Flag | `impulse_too_weak` | Impulse -1.2297 vs +8. Pole 131.335 → 129.72. Flag range 6.6359 vs max 6. Retrace 378.0186 vs max 50. |
| Bear Flag | `impulse_too_weak` | Impulse -1.2297 vs -8. Same pole. Flag range 6.6359 vs max 6. Retrace 165.0155 vs max 50. |
| Oversold Bounce | `rsi_not_oversold` | Previous RSI 60.8346 vs strictly below 30. Latest RSI 63.4693. Previous close 130.73, latest close 132.16. Reversal true. Stabilized true. |

### Cross-symbol measured ranges

| Measurement | Observed range | Required |
| --- | --- | --- |
| Previous RSI(14) | 36.4685 JNJ to 69.4696 AVGO | strictly below 30 |
| Breakout relative volume | 0.4191 JNJ to 1.3364 XOM | at least 1.5 |
| Bull impulse | -21.478 NVDA to 2.8121 AVGO | at least +8 |
| Bear impulse names that passed -8 | MSFT, NVDA, GOOGL, TSLA, JPM, XOM, BAC | at most -8, then range at most 6 |
| Bear flag ranges after impulse passed | 6.4449 JPM to 20.4877 NVDA | at most 6 |

## 7. Strategy rejection versus data problems

Every one of the 80 strategy rejections is a **Genuine strategy rejection**.

| Issue class | Present on this scan? | Effect on setup production |
| --- | --- | --- |
| Genuine strategy rejection | Yes, 80/80 evaluations | Caused `NO_SETUP_FOUND` |
| Missing or incomplete candle | No | none |
| Stale quote | Yes, 16 symbols | Recorded. Daily evaluation continued |
| Missing volume | No | none |
| Invalid candle | No | none |
| Provider/authentication failure | No | none |
| Other data-quality issue | No | none |

The rejections are caused by current completed-daily market conditions versus the approved thresholds. They are not caused by unreliable daily candles.

Stale quotes are a separate recorded data-quality observation. They did not prevent valid daily evaluations.

## 8. Biggest blockers and strategy health

1. **Flag impulse too weak (33).** No name had a +8% bull pole. Thirteen names lacked a -8% bear pole. Bull Flag never reached the range gate.
2. **RSI not oversold (20).** Lowest previous RSI was JNJ 36.4685, still above 30. Oversold Bounce never reached reversal or stabilization.
3. **No breakout close (17).** Seventeen latest closes were not strictly above 20-bar resistance.
4. **Bear flag range invalid (7).** Seven names had a qualifying downside impulse, then a flag range wider than 6%.
5. **False breakout (2).** META and NFLX wicked above resistance and closed back below it.
6. **Relative volume unconfirmed (1).** AMZN closed above resistance and failed the 1.5 IEX relative-volume gate at 0.6591.

All four strategies functioned correctly on this observation:

- Each strategy evaluated all 20 symbols.
- Each rejection reason matches the production gate order and the recomputed measurements.
- Dashboard and Stock Monitor displayed the same rejection reasons.
- Fixture tests still detect setups when the configured conditions are present.

No implementation or daily-data issue prevented valid evaluations.

Current thresholds match the approved Phase 34–36 specifications. Hashes are unchanged. Phase 35 concluded that production rules should remain unchanged and that relative volume, RSI, impulse, range, and retrace should not be loosened to increase setup counts. This investigation does not recommend weakening thresholds.

## 9. Tests and safety

| Check | Result |
| --- | --- |
| `npx vitest run tests/trader-scanner.test.ts tests/trader-scanner-acceptance.test.ts tests/trader-scanner-calibration.test.ts tests/trader-scanner-detection-validation.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-scanner-provider.test.ts` | 6 files, 36 tests passed |
| `npx tsc --noEmit` | passed |
| `npm run build` (`tsc`) | passed |

Safety state on the live scan and dashboard: `ordersEnabled` false, `executionAvailable` false. Stock Monitor `submissionEnabled` false. No order path was used.

## 10. Root cause assessment

### Confirmed

- The 20-symbol production scanner completed a live open-session scan at 2026-12-23T16:41:01Z.
- All 20 symbols had 83 completed IEX daily bars. Latest completed candle was `2026-12-22T05:00:00.000Z`. Daily freshness was `fresh`.
- All four strategies evaluated every symbol. Valid setups: 0. Status: `NO_SETUP_FOUND`.
- The 80 rejections are genuine strategy rejections under unchanged production thresholds.
- The largest blockers are weak flag impulse, RSI above 30, and closes that did not clear 20-bar resistance.
- AMZN was the only close above resistance and failed IEX relative volume 0.6591 versus 1.5.
- Seven bear flags passed the -8% impulse gate and failed the 6% range gate.
- Stale quotes were recorded and did not block daily scanning.
- Detector and config hashes match Phase 36. Tests, typecheck, and build passed.
- Dashboard scanner API and Stock Monitor scanner activity displayed the same rejection counts.

### Hypotheses, not confirmed on this scan

- IEX single-venue volume may differ from consolidated SIP relative volume. SIP relative volume was not requested and was not measured. AMZN IEX relative volume 0.6591 is far below 1.5; whether SIP volume would have reached 1.5 is unknown.
- Some scanner `stale_quote` records may come from IEX quote timestamps that are older than 15 seconds, or from quote timestamps slightly ahead of the scan clock. Production treats a future quote timestamp as stale. Exact scan-time quote ages were not stored, so the mix of those two causes is unconfirmed.
- Watchlist `LIVE` minute-bar freshness and scanner 15-second quote freshness can disagree. That display difference did not change daily strategy results.

## 11. Recommended next step

Keep production thresholds unchanged.

The scanner is functioning correctly. Daily candle data on this scan does not need repair. Stale IEX quotes should be investigated as a quote-freshness diagnostic, because 16 of 20 quotes failed the 15-second rule while daily evaluation still succeeded. That investigation should record scan-time quote timestamps and ages. It should not change strategy gates.

A later research step can replay historical completed closes under the same unchanged rules to show when genuine setups last appeared. That is observation work. It is not a reason to loosen impulse, RSI, breakout, range, retrace, or relative-volume thresholds.

Phase 54.2 was not started.

## 12. Safety confirmation

- Scanner rules and strategy thresholds were not modified.
- Risk and budget settings were not modified.
- No artificial candidate was generated.
- Alpaca credentials and `.env` were not changed.
- Order submission stayed disabled.
- No order was submitted, modified, or cancelled.
- Forex, OANDA, JForex, and Dukascopy modules were not changed.
- No commit or push was made.
