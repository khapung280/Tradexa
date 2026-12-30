# PHASE 35 — Trader-Scanner Strategy Calibration & Reliability

Run window: 2026-12-21 16:13 UTC.  
Scope: research and watchlist calibration of the four existing Trader-Scanner strategies on real Alpaca IEX completed daily OHLCV.  
No stock order was submitted. Forex strategies, OANDA configuration, risk limits, execution, and the emergency halt were not changed. Production detection thresholds were not changed. No paid subscription was purchased. SIP data was not substituted. `.env` was not modified. No API key or secret was printed, logged, or written to this report. Fixture candles were not used as real-market evidence.

## Verdict

**PRODUCTION_RULES_UNCHANGED / EXPERIMENTAL_FLAG_CONTINUATION_ISOLATED**

Phase 34 weaknesses were investigated on real IEX history. The main detector defect is that Bull Flag and Bear Flag can match without continuation. A tighter experimental filter requiring continuation was implemented in isolation and compared with the production baseline. Sample sizes after that filter are small, and the filter was not promoted. Production rules remain unchanged.

| Checkpoint | Result |
| --- | --- |
| Provider / feed | `alpaca_iex` / `iex` |
| Production lookback | 120 calendar days, 83 completed bars |
| Research lookback | 365 calendar days, 250 completed bars |
| Latest completed candle | 2026-12-18T05:00:00.000Z |
| Current production scan | `NO_SETUP_FOUND` |
| Production rules changed | No |
| Experimental status | `isolated_not_promoted` |
| Orders / execution | false / false |

## 1. Phase 34 weaknesses investigated

Phase 34 recorded 103 replay detections on the 120-day production window, including 34 flag matches without continuation and 52 invalidated outcomes. Those findings were rechecked.

| Phase 34 item | Investigation result |
| --- | --- |
| 34 flag matches without continuation | Confirmed on the same 120-day window. On the 365-day research window, 122 of 143 bull flags and 57 of 64 bear flags matched without continuation. |
| 52 invalidated historical detections | Rechecked. Invalidation is often a later trade through a nearby level, especially breakout resistance and bounce lows. This is an outcome label, not proof that every rejection rule is wrong. |
| Breakout relative volume below 1.5 | META latest IEX relative volume was 0.66. AVGO was 1.35. Both closed above resistance and correctly failed the 1.5 gate. |
| Oversold Bounce RSI not oversold | Latest previous RSI(14) ranged from 33.33 (XOM) to 67.16 (AVGO). None of the 20 names was below 30. |
| Rejected setups as detector defects | Most current rejections are market conditions: no close above resistance, weak flag impulse, RSI not oversold. Those are not treated as defects. |

The continuation gap is a detector weakness. The RSI and relative-volume rejections on the latest close are not.

## 2. Data-quality findings

Production scanning continued to use the existing Alpaca IEX adapter, `feed=iex`, and `adjustment=raw`. Research requests used the same IEX host and feed. SIP was not requested.

| Check | Result |
| --- | --- |
| Research HTTP status, raw and split | 200 / 200 |
| Symbols | 20 / 20 |
| Research bars per symbol | 250, from 2025-12-22T05:00:00.000Z to 2026-12-18T05:00:00.000Z |
| 2026 sessions through 2026-12-18 | 243 / 243, no missing or extra sessions |
| Timestamp hours | `04:00:00` UTC in daylight time, `05:00:00` UTC in standard time |
| Incomplete current-session bar | Dropped. 2026-12-21 was not scanned as completed. |
| Missing or non-positive volume | 0 |
| Raw vs split close difference | 0% on all compared bars in this window |
| Exchange mapping | Configured starter-universe labels, not a live listing lookup |
| Stale quotes | Daily candles remained usable. Quote staleness did not invent prices. |

The research completeness check first flagged 2025-12-25. That date is Christmas 2025 and sits outside the verified 2026 holiday calendar. It is not a 2026 IEX gap.

Relative volume uses the existing 20-bar lookback on IEX volume only. Across research bars, median relative volume was about 0.88 to 0.95 and the 90th percentile was often near 1.5. IEX volume is single-venue volume, about 2.5% of US consolidated volume, so it is not a SIP substitute. It is still internally comparable: latest IEX volume is divided by the same symbol's prior IEX lookback. Lowering 1.5 to create more breakouts would loosen the rule and was not done.

Raw and split-adjusted IEX closes matched in this window, so no corporate-action discontinuity was observed here. Production remains on raw prices.

## 3. Per-strategy analysis

Production detectors and `DEFAULT_TRADER_SCANNER_RULES` were not edited.

### Breakout

Resistance remains the highest high of the previous 20 completed candles. A wick above resistance without a close above it is `false_breakout`. A close above resistance still needs relative volume of at least 1.5. Invalidation remains resistance.

On the 365-day window, breakout rejections were `no_breakout` 3,809, `false_breakout` 283, and `relative_volume_unconfirmed` 260. The volume gate is doing work. Breakout invalidation is tight: 45 of 67 labeled research detections later traded back through resistance. That is a reliability limitation of the current invalidation level, not a reason to loosen the volume rule.

### Bull Flag

Impulse, 5-bar consolidation, 6% range, and 50% retrace rules were left unchanged. Continuation is currently a score component only. On the research window, bull flags without continuation had an invalidated-outcome rate of 0.6083 on 120 labeled detections. Bull flags with continuation had 0.0952 on 21 labeled detections, with 10 of those 21 later unconfirmed rather than continued. Continuation is a real confirmation gap. The confirmed sample is still small.

### Bear Flag

The same continuation gap exists on the downside. Bear flags without continuation: 57 detections, invalidated-outcome rate 0.5179 on 56 labeled cases. Bear flags with continuation: 7 detections, invalidated-outcome rate 0.2857. Average subsequent bearish movement after continuation-confirmed bear flags was negative, meaning the later close moved against the setup on average. Seven detections are not enough to promote a production change.

### Oversold Bounce

RSI(14) uses the existing Wilder calculation. The oversold gate remains previous RSI strictly below 30. Reversal still requires a higher close. Stabilization and the RSI-only rejection remain in place. Volume confirmation remains optional in production.

On the research window, bounce rejections were `rsi_not_oversold` 4,265, `falling_without_reversal` 65, and `no_stabilization` 6. The latest close failed because RSI was not oversold. Raising the RSI threshold would loosen the rule and was not done.

A candidate experiment requiring bounce volume was measured and not adopted. On the test split, requiring volume raised the bounce invalidated-outcome rate from 0.6286 to 0.7692.

## 4. Baseline performance metrics

Research baseline, 365-day IEX raw history, 4,420 evaluated closes, chronological splits:

- Train end: 2026-06-23
- Validation end: 2026-09-21
- Test end: 2026-12-18

Follow-through is 5 later completed candles. Hypothetical net movement subtracts 10 bps cost and 5 bps slippage. These figures are not win rates or profitability estimates.

| Strategy | Detections | Continued | Invalidated | Unconfirmed | Insufficient follow-through | Labeled sample | Invalidated-outcome rate | Avg subsequent move % | Avg MAE % | Avg MFE % | Avg net move % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Breakout | 68 | 20 | 45 | 2 | 1 | 67 | 0.6716 | -0.688 | 3.999 | 3.327 | -0.838 |
| Bull Flag | 143 | 50 | 75 | 16 | 2 | 141 | 0.5319 | 0.219 | 3.030 | 3.289 | 0.069 |
| Bear Flag | 64 | 22 | 31 | 10 | 1 | 63 | 0.4921 | -0.127 | 3.057 | 3.050 | -0.277 |
| Oversold Bounce | 84 | 29 | 40 | 8 | 7 | 77 | 0.5195 | -0.409 | 3.825 | 3.325 | -0.559 |

The production 120-day dashboard calibration reproduced the Phase 34 baseline: 20 breakouts, 35 bull flags, 10 bear flags, 38 oversold bounces.

Split baseline totals:

| Split | Detections | Continued | Invalidated | Unconfirmed | Labeled sample | Invalidated-outcome rate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Train | 164 | 58 | 83 | 23 | 164 | 0.5061 |
| Validation | 83 | 29 | 49 | 5 | 83 | 0.5904 |
| Test | 112 | 34 | 59 | 8 | 101 | 0.5842 |

## 5. Experimental configuration and results

Experimental configuration `phase35_flag_continuation_required`:

- Isolated from production scan results
- `productionPromoted: false`
- Requires flag continuation
- Leaves bounce volume optional
- Leaves all numeric production thresholds unchanged

This filter was specified because continuation is part of the flag definition and Phase 34 already showed unmatched continuation. It was not selected by searching for the best historical score.

| Strategy | Baseline detections | Experimental detections | Baseline invalidated | Experimental invalidated | Experimental labeled sample | Experimental invalidated-outcome rate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Breakout | 68 | 68 | 45 | 45 | 67 | 0.6716 |
| Bull Flag | 143 | 21 | 75 | 2 | 21 | 0.0952 |
| Bear Flag | 64 | 7 | 31 | 2 | 7 | 0.2857 |
| Oversold Bounce | 84 | 84 | 40 | 40 | 77 | 0.5195 |

Experimental split totals:

| Split | Detections | Continued | Invalidated | Unconfirmed | Labeled sample | Invalidated-outcome rate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Train | 55 | 18 | 27 | 10 | 55 | 0.4909 |
| Validation | 24 | 13 | 8 | 3 | 24 | 0.3333 |
| Test | 52 | 14 | 28 | 4 | 46 | 0.6087 |

The combined experimental test split did not improve on the baseline test split, because breakout and bounce detections are unchanged and dominate the remaining sample. Bull-flag test detections fell from 36 to 9. Bear-flag validation experimental detections were 0. Those samples are too small for promotion.

On the live dashboard, current experimental matches were also 0. Historical experimental counts on the 120-day window were 20 breakouts, 9 bull flags, 2 bear flags, and 38 bounces.

## 6. False-positive analysis

Invalidated-outcome rate is the share of labeled detections that later traded through the recorded invalidation. It is not a false-positive rate in the classification sense, and it is not a win rate.

- Breakout invalidation is close to the detection price, so many later bars invalidate the setup.
- Flag matches without continuation account for most flag detections and a higher invalidated-outcome rate than continuation-confirmed flags.
- Oversold Bounce invalidation is the lower of the latest and previous lows, which is also close to the detection area.
- Current-scan rejections for RSI and relative volume were not counted as false positives. They were non-matches.

No labels were invented. Insufficient follow-through was left unconfirmed.

## 7. Recommended production changes

None.

Production thresholds and detector match rules should remain unchanged. Flag continuation is a justified experimental confirmation filter, but the confirmed samples are too small, bear-flag continuation did not show reliable later movement, and the combined test split did not support promotion.

Do not loosen relative volume, RSI, impulse, range, or retrace thresholds to increase setup counts.

## 8. Tests and TypeScript results

```
npx vitest run tests/trader-scanner-calibration.test.ts tests/trader-scanner-detection-validation.test.ts tests/trader-scanner.test.ts tests/trader-scanner-provider.test.ts tests/trader-scanner-iex-activation.test.ts tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts
```

Result: 7 files, 40 tests, passed.

`tests/trader-scanner-calibration.test.ts` covers calibration reproducibility, chronological splitting, no look-ahead bias, baseline rule preservation, experimental isolation, relative-volume calculation, flag impulse and consolidation, RSI reversal, invalidated setups, insufficient history, and stale or incomplete candles.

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
| `src/trader-scanner/config.ts` | `a9c4926e5e7c2005272dfefa1b4d8ff45d9aa7d4a754773caada3271e6abea84` |
| `src/trader-scanner/strategies/breakout.ts` | `9b1769a09d8d405ac36d38068006fd02862d752b2a14eb10c8b0b086a62fea90` |
| `src/trader-scanner/strategies/flag.ts` | `ac0795c5de815698ced07f80a8853b5f7aec67ebd2805713d763a2db5fd91f80` |
| `src/trader-scanner/strategies/oversoldBounce.ts` | `f436433abfd8df484f29e5bb3e395f49bcdedd29e6d49c14c4f5fb62631a9cff` |

Dashboard after restart showed production `NO_SETUP_FOUND`, experimental status `isolated_not_promoted`, production promoted false, and baseline versus experimental detection counts. `GET /api/trader-scanner` remains read-only. POST returns 405. OANDA readiness remained available and still cannot submit an order.

## 9. Remaining limitations

1. Production flag detection can still match without continuation.
2. IEX volume is not SIP volume. Relative volume is internally consistent on IEX and still not consolidated.
3. The starter universe is 20 names.
4. Continuation-confirmed flag samples are small: 21 bull flags and 7 bear flags on the research window.
5. Breakout and bounce invalidation levels sit close to the detection price.
6. Dashboard calibration uses the production 120-day lookback. The longer 365-day window was research-only.
7. Cost and slippage assumptions are hypothetical and are not broker fills.
8. Latest IEX quotes can be stale versus the 15-second quote window.

## 10. Whether production rules should remain unchanged

Yes. Production rules should remain unchanged.

The experimental continuation filter stays isolated and is not a production signal. Phase 35 stops here. Phase 36 was not started.
