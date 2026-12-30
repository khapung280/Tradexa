# PHASE 28 — CONFIRMATION POLICY IMPROVEMENT REVIEW

Run window: 2026-12-21 14:35–14:45 UTC.  
Mode: research-only. Existing OANDA Practice ledgers only. No candle was downloaded or appended. Production strategies, classifier, thresholds, provider, cutover, halt, risk settings, and execution flags were not changed. No order was submitted.

Phase 20/21 shadow policies B–D are not the Phase 28 policies. Those earlier policies remain in `src/oanda/shadowClassifiers.ts`. Phase 28 Policy B and Policy C are new shadow definitions in `src/oanda/confirmationPolicyResearch.ts`. Production paths do not import that file.

## 1. Current baseline results

Policy A is the production classifier in `classifyStrategyDecisions`. A confirmation needs at least two same-direction entries, and those entries cannot all be `EMA_TREND`. One opposing entry rejects the bar. Trend-only bars stay unconfirmed.

Replay rules, fixed before the results were read:

- Completed candles only
- H4 close at or before the H1 close; equal closes kept
- Indicators at each bar used that bar and earlier bars only
- Five production strategies on H1 and H4, called with position `flat`
- Simulator: 30-pip stop, 60-pip target, 1 pip spread, 0.2 pip slippage, commission 0, 1% risk, one position, reverse on opposite, fill at the next H1 open
- Each instrument is its own 10,000 USD account
- USD-quoted pairs use rate 1. USDJPY, USDCHF, and USDCAD use `1 / first H1 close`
- Only the first bar of a same-direction confirmed run is sent as an entry
- Default gap classifier: weekend holes close an open trade at the next real open
- R = closed-trade `pnl / initialRisk`
- 95% interval = mean ± 1.96 × sample standard error, requiring at least two closed trades, treating trades as independent

Warmed aligned H1 bars: 1,855. Future H4 pairings: 0.

EUR/USD now includes the Phase 25 Monday recovery through H1 close `2026-12-21T12:00Z`. Non-EUR books still end on 2026-12-18. Shared-clock in-sample / out-of-sample still stops at the earliest common H1 close, `2026-12-18T13:00Z`.

### Policy A full sample

| Measure | Value |
| --- | ---: |
| Confirmed signal bars | 129 |
| Same-direction runs | 84 |
| Unique trades opened | 44 |
| Closed trades | 43 |
| Still open | 1 |
| Win rate | 44.2% |
| Net R | +9.214 |
| Average R per trade | +0.214 |
| Profit factor | 1.40 |
| Worst pair drawdown | 4.49% |
| 95% interval | −0.197 R to +0.626 R |

The shared-clock Policy A in-sample and out-of-sample closed-trade counts match Phase 21: 22 closed / −0.178 R in-sample, 21 closed / +0.505 R out-of-sample. Non-EUR full-sample Policy A results also match Phase 21. The extra EUR/USD Monday bars add one closed trade versus the Phase 21 EUR/USD book, which is why the full-sample closed count is 43 rather than 42. The pooled interval still includes zero.

Pooled maximum drawdown across one combined equity curve is unavailable. `simulate` keeps a separate account per instrument. The reported drawdown is the worst pair drawdown.

### Policy A per instrument, full sample

| Instrument | Warmed | Signals | Unique trades | Closed | Win rate | Net R | Avg R | PF | Max DD | 95% CI |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| EUR_USD | 348 | 23 | 9 | 9 | 33.3% | +0.359 | +0.040 | 1.07 | 4.49% | −0.846 to +0.926 |
| GBP_USD | 301 | 17 | 8 | 7 | 57.1% | +4.345 | +0.621 | 2.62 | 3.49% | −0.453 to +1.695 |
| USD_JPY | 302 | 21 | 7 | 7 | 28.6% | −2.723 | −0.389 | 0.46 | 3.46% | −1.222 to +0.444 |
| AUD_USD | 301 | 25 | 5 | 5 | 60.0% | +3.882 | +0.776 | 2.94 | 2.48% | −0.645 to +2.198 |
| USD_CHF | 302 | 21 | 8 | 8 | 50.0% | +1.659 | +0.207 | 1.41 | 3.68% | −0.776 to +1.191 |
| USD_CAD | 301 | 22 | 7 | 7 | 42.9% | +1.693 | +0.242 | 1.42 | 3.71% | −0.906 to +1.390 |

Every Policy A instrument sample is below 10 closed trades.

### Policy A timeframe contribution on confirmed bars

| Measure | Count |
| --- | ---: |
| Confirmed bars with an H1 entry | 115 |
| Confirmed bars with an H4 entry | 125 |
| Both timeframes | 111 |
| H1 only | 4 |
| H4 only | 14 |

## 2. Alternative policy definitions

These definitions were locked before the performance numbers were read.

### Policy A — current baseline

Keep the current classifier and confirmation requirements unchanged.

### Policy B — EMA_TREND confirmation review

- Keep every Policy A confirmation.
- Evaluate `EMA_TREND`-only bars separately.
- Do not accept `EMA_TREND`-only bars automatically.
- Confirm a trend-only bar only when independently defined MACD-state evidence agrees on both H1 and H4.
- MACD state is the existing MACD line versus its existing signal line: buy when MACD > signal, sell when MACD < signal. No new threshold is introduced.
- Market-intelligence direction is not used. `describeTimeframe` uses the same EMA20/50/200 stack and close filter as `EMA_TREND`, so it is not independent evidence.
- RSI 50 is not used. That would be a new threshold.
- H1/H4 `EMA_TREND` agreement is measured, but it is the same indicator family and is not treated as independent confirmation by itself.

A diagnostic case that automatically accepts every `EMA_TREND`-only bar was measured and is labeled AUTO. AUTO is not Policy B.

### Policy C — persistent crossover confirmation

Production event strategies fire on one completed bar only. Policy C keeps a post-cross inequality while that inequality remains true on later completed bars:

- `EMA_CROSSOVER` stays buy while EMA20 remains above EMA50 after a bullish cross, and stays sell while EMA20 remains below EMA50 after a bearish cross
- `MACD` stays buy while MACD remains above signal after a bullish cross, and stays sell while MACD remains below signal after a bearish cross
- `RSI` stays buy while RSI14 remains above 30 after a buy cross, and stays sell while RSI14 remains below 70 after a sell cross
- `EMA_RSI` persists only while the RSI persistence and the existing EMA20/50 alignment both still hold
- `EMA_TREND` is unchanged

Policy C then applies the unchanged production classifier to the persistent ten-decision book. Duplicate entries for the same underlying run are avoided by sending only the first bar of a same-direction confirmed run.

No new indicator period or threshold was added.

## 3. Comparative performance table

Full sample, default costs, all six instruments.

| Policy | Confirmed signals | Unique trades | Closed | Win rate | Net R | Avg R | PF | Worst pair DD | 95% CI |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| A baseline | 129 | 44 | 43 | 44.2% | +9.214 | +0.214 | 1.40 | 4.49% | −0.197 to +0.626 |
| B MACD-state trend review | 467 | 51 | 50 | 40.0% | +5.080 | +0.102 | 1.18 | 5.24% | −0.275 to +0.478 |
| C persistent crossover | 134 | 21 | 21 | 19.0% | −9.252 | −0.441 | 0.46 | 4.25% | −0.946 to +0.065 |
| AUTO trend-only, diagnostic only | 1,202 | 73 | 72 | 43.1% | +8.339 | +0.116 | 1.22 | 4.11% | −0.184 to +0.416 |

Policy B raises confirmed bars from 129 to 467. Unique trades rise only from 44 to 51. Average R, win rate, and profit factor all fall versus Policy A. Worst pair drawdown rises.

Policy C confirmed-bar count stays close to Policy A, but the confirmed set is different. Of 129 Policy A bars, 114 are rejected under Policy C because persistence creates an opposing entry. Policy C adds 119 other bars. The resulting closed-trade sample is smaller and negative.

AUTO raises availability sharply and still produces a weaker average R than Policy A. Higher signal count is not treated as an improvement.

Every full-sample interval includes zero.

### Policy B per instrument, full sample

| Instrument | Signals | Unique trades | Closed | Win rate | Net R | Avg R | PF | Max DD | 95% CI |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| EUR_USD | 88 | 9 | 9 | 33.3% | +0.359 | +0.040 | 1.07 | 5.24% | −0.846 to +0.926 |
| GBP_USD | 76 | 10 | 9 | 44.4% | +2.345 | +0.261 | 1.50 | 5.03% | −0.683 to +1.204 |
| USD_JPY | 57 | 9 | 9 | 22.2% | −4.723 | −0.525 | 0.33 | 4.66% | −1.185 to +0.136 |
| AUD_USD | 93 | 6 | 6 | 50.0% | +2.882 | +0.480 | 1.96 | 2.65% | −0.817 to +1.778 |
| USD_CHF | 81 | 9 | 9 | 55.6% | +3.525 | +0.392 | 1.88 | 2.44% | −0.548 to +1.332 |
| USD_CAD | 72 | 8 | 8 | 37.5% | +0.693 | +0.087 | 1.14 | 3.71% | −0.953 to +1.126 |

EUR/USD Policy B closed-trade results match Policy A. The extra Policy B bars on EUR/USD did not create extra closed trades in this sample. USD_JPY remains negative and is worse than Policy A.

### Policy C per instrument, full sample

| Instrument | Signals | Unique trades | Closed | Win rate | Net R | Avg R | PF | Max DD | 95% CI |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| EUR_USD | 18 | 3 | 3 | 0.0% | −3.000 | −1.000 | 0.00 | 3.61% | −1.000 to −1.000 |
| GBP_USD | 41 | 4 | 4 | 50.0% | +1.921 | +0.480 | 1.96 | 4.03% | −1.195 to +2.155 |
| USD_JPY | 11 | 4 | 4 | 0.0% | −4.000 | −1.000 | 0.00 | 3.94% | −1.000 to −1.000 |
| AUD_USD | 37 | 3 | 3 | 33.3% | −0.039 | −0.013 | 0.98 | 1.89% | −1.947 to +1.921 |
| USD_CHF | 15 | 3 | 3 | 33.3% | −0.134 | −0.045 | 0.93 | 2.61% | −1.917 to +1.828 |
| USD_CAD | 12 | 4 | 4 | 0.0% | −4.000 | −1.000 | 0.00 | 4.25% | −1.000 to −1.000 |

Every Policy C instrument sample is below 10 closed trades. EUR_USD, USD_JPY, and USD_CAD closed only losing trades.

### Timeframe contribution on confirmed bars

| Policy | H1 entry bars | H4 entry bars | Both | H1 only | H4 only |
| --- | ---: | ---: | ---: | ---: | ---: |
| A | 115 | 125 | 111 | 4 | 14 |
| B | 452 | 452 | 437 | 15 | 15 |
| C | 134 | 134 | 134 | 0 | 0 |

Policy C confirmations all required entries on both timeframes. Persistence made one-timeframe event bars more likely to collide with a still-active opposite regime.

### In-sample versus out-of-sample

Shared clock, matching Phase 21:

- Start: `2026-11-19T17:00Z`
- End: `2026-12-18T13:00Z`
- 70/30 split: `2026-12-09T21:24Z`
- In-sample bars close at or before the split. Out-of-sample bars open at or after the split. A straddling bar is in neither window.
- Each window starts flat. Later candles after the window are not used to close window trades.
- First-bar-of-run is computed on the full chronological series, so a run that began before the split is not treated as a new out-of-sample entry.

| Policy | IS signals | IS closed | IS win rate | IS avg R | IS PF | IS 95% CI | OOS signals | OOS closed | OOS win rate | OOS avg R | OOS PF | OOS 95% CI |
| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | --- |
| A | 63 | 22 | 27.3% | −0.178 | 0.75 | −0.730 to +0.375 | 64 | 21 | 57.1% | +0.505 | 2.28 | −0.080 to +1.089 |
| B | 172 | 25 | 28.0% | −0.162 | 0.77 | −0.682 to +0.359 | 293 | 24 | 50.0% | +0.317 | 1.67 | −0.232 to +0.866 |
| C | 21 | 5 | 20.0% | −0.427 | 0.47 | −1.550 to +0.697 | 113 | 16 | 18.8% | −0.445 | 0.45 | −1.030 to +0.140 |

Policy A and Policy B are both negative in-sample. Policy A out-of-sample is stronger than Policy B out-of-sample. Policy C is negative in both windows. Every split interval includes zero.

Walk-forward uses the same shared clock, 3 folds, 70% in-sample inside each fold.

| Fold | Out-of-sample window | A closed / avg R | B closed / avg R | C closed / avg R |
| --- | --- | --- | --- | --- |
| 1 | 2026-11-26T10:28Z to 2026-11-29T07:40Z | 0 / unavailable | 0 / unavailable | 0 / unavailable |
| 2 | 2026-12-06T01:08Z to 2026-12-08T22:20Z | 5 / −1.000 | 5 / −1.000 | 0 / unavailable |
| 3 | 2026-12-15T15:48Z to 2026-12-18T13:00Z | 7 / +0.255 | 9 / −0.024 | 5 / −0.408 |

Fold 1 closed no trades. Fold 2 is stop-dominated for A and B. Fold 3 is positive for A and negative for B and C. Fold samples are too small for a replacement claim.

## 4. EMA_RSI rejection investigation

H1 RSI14 produced 55 crosses on warmed aligned bars. `EMA_RSI` accepted 0 of them.

| Instrument | H1 RSI buy crosses | H1 RSI sell crosses | EMA_RSI accepted | Rejected |
| --- | ---: | ---: | ---: | ---: |
| EUR_USD | 12 | 2 | 0 | 14 |
| GBP_USD | 10 | 1 | 0 | 11 |
| USD_JPY | 2 | 5 | 0 | 7 |
| AUD_USD | 6 | 1 | 0 | 7 |
| USD_CHF | 0 | 7 | 0 | 7 |
| USD_CAD | 2 | 7 | 0 | 9 |
| Total | 32 | 23 | 0 | 55 |

Rejection reasons, using only the implemented `EMA_RSI` rule:

| Reason | Count |
| --- | ---: |
| RSI buy cross, H1 EMA20 not above EMA50 | 32 |
| RSI sell cross, H1 EMA20 not below EMA50 | 23 |
| Accepted | 0 |

Every H1 RSI buy cross occurred while H1 EMA20 was not above EMA50. Every H1 RSI sell cross occurred while H1 EMA20 was not below EMA50. None of the 32 buy crosses occurred while H1 `EMA_TREND` was buy. None of the 23 sell crosses occurred while H1 `EMA_TREND` was sell.

H4 context on those same H1 crosses:

| H1 RSI cross | H4 EMA20 above EMA50 | H4 EMA20 below EMA50 | H4 trend opposite to the RSI cross |
| --- | ---: | ---: | ---: |
| 32 buys | 2 | 30 | 28 H4 `EMA_TREND` sells |
| 23 sells | 18 | 5 | 17 H4 `EMA_TREND` buys |

The H1 RSI rule is a reversal cross out of 30 or 70. In this sample those reversal crosses arrived while the H1 EMA20/50 pair was still on the opposite side. `EMA_RSI` requires the RSI cross and the EMA alignment on the same bar, so the filter rejected the entire H1 set. This is the implemented rule, not a missed indicator calculation. No new RSI or EMA threshold was introduced.

H4 unique `EMA_RSI` entries remain outside this H1 rejection count. Phase 27 already recorded two unique H4 `EMA_RSI` buys that did not land on a warmed aligned H1 evaluation.

## 5. Statistical confidence and robustness

### Independence of confirmation evidence

The ten production decisions are not ten independent votes.

| Check | Result |
| --- | --- |
| Warmed aligned bars | 1,855 |
| `EMA_TREND`-only bars | 1,073 |
| Bars where H1 and H4 `EMA_TREND` were both entries | 1,018 |
| Of those, same direction | 1,018 / 1,018 |
| H1 `EMA_TREND` entry bars | 1,068 |
| H1 MACD state agrees with H1 `EMA_TREND` | 628 / 1,068 = 58.8% |
| H1 MACD state opposes H1 `EMA_TREND` | 440 / 1,068 = 41.2% |
| Trend-only bars with H1 and H4 MACD state both agreeing | 338 |
| Policy B bars added beyond Policy A | 338 |
| Persistent H1 EMA crossover agrees with H1 `EMA_TREND` when both are entries | 1,068 / 1,068 |
| Persistent H1 MACD agrees with H1 `EMA_TREND` | 628 |

H1 and H4 `EMA_TREND` repeated the same regime whenever both were active. Persistent EMA20/50 inequality is not independent of `EMA_TREND`, because `EMA_TREND` already requires that same EMA20/50 ordering. MACD state is a different indicator family, but it still agreed with H1 trend on 58.8% of H1 trend bars. Policy B therefore uses partially related evidence, not a fully independent second voter.

Policy C persistence also converts one-bar events into longer regimes. That increases collisions: 114 Policy A confirmations became disagreements once opposite persistent events stayed active.

### One-instrument dependence

Leave-one-instrument-out pooled average R, full sample, default costs:

| Omitted | A | B | C |
| --- | ---: | ---: | ---: |
| EUR_USD | +0.260 | +0.115 | −0.347 |
| GBP_USD | +0.135 | +0.067 | −0.657 |
| USD_JPY | +0.332 | +0.239 | −0.309 |
| AUD_USD | +0.140 | +0.050 | −0.512 |
| USD_CHF | +0.216 | +0.038 | −0.507 |
| USD_CAD | +0.209 | +0.104 | −0.309 |

Policy A stays positive after any one instrument is removed. Omitting GBP_USD or AUD_USD cuts the Policy A point estimate from +0.214 R to about +0.14 R. Policy B also stays positive after each omission, but the remaining estimate falls to +0.038 R when USD_CHF is removed and +0.050 R when AUD_USD is removed. Policy C stays negative after every omission.

USD_JPY is negative for A and B. Policy C is negative on five of six instruments.

### Small-trade dependence

| Policy | Full-sample avg R | Avg R after removing the single best trade |
| --- | ---: | ---: |
| A | +0.214 | +0.173 |
| B | +0.102 | +0.064 |
| C | −0.441 | −0.561 |

Removing one winning trade does not flip Policy A or Policy B from positive to negative, and it makes Policy C worse. The samples remain small. Almost every instrument book is below 10 closed trades.

### Transaction costs

Same signals, three cost settings fixed before the results were read:

| Policy | Spread 0 / slip 0 avg R | Spread 1 / slip 0.2 avg R | Spread 2 / slip 0.2 avg R |
| --- | ---: | ---: | ---: |
| A | +0.248 | +0.214 | +0.197 |
| B | +0.134 | +0.102 | +0.085 |
| C | −0.429 | −0.441 | −0.445 |

Policy A and Policy B stay positive after the default costs and after the wider 2-pip spread. Policy C is already negative at zero cost. Costs change the R result. They do not create the Policy C failure.

### Time-split stability

Policy A and Policy B are negative in-sample and positive out-of-sample. That sign change is the same instability Phase 20 and Phase 21 already recorded. Policy B out-of-sample average R is lower than Policy A. Policy C is negative in-sample, out-of-sample, and in walk-forward fold 3. Fold 2 out-of-sample is −1.000 R for A and B.

### Confidence limits

- The stored H1 window is about one month, 18 November through 21 December 2026 for EUR/USD, and through 18 December for the other five instruments.
- Closed-trade counts are 21 to 50. Pair samples are smaller.
- The 95% interval treats closed-trade R values as independent. Trades on different pairs overlap in time, so pooled intervals are too narrow.
- One open position blocks later same-direction signals.
- Spread and slippage are constant. They are not historical OANDA spreads.
- The 30-pip stop and 60-pip target belong to the simulator. The classifiers do not emit them.
- No parameter was fit on the out-of-sample windows.
- Combined-account drawdown is unavailable.
- Profit factor is unavailable when a sample has no losing trade. That occurred on GBP_USD Policy A out-of-sample, 3 winning trades.

## 6. Best-supported recommendation

Keep Policy A as the production confirmation policy.

- Policy A is the tested production rule. Shared-clock in-sample and out-of-sample results match Phase 21. Full-sample non-EUR results match Phase 21. The interval still includes zero.
- Policy B does not automatically accept `EMA_TREND`-only bars. It adds 338 MACD-state-validated trend-only bars and 338 extra confirmed bars, but unique trades rise only from 44 to 51. Average R falls from +0.214 to +0.102. Out-of-sample average R falls from +0.505 to +0.317. Fold 3 out-of-sample is negative. MACD state is only partly independent of trend.
- Policy C tests persistent confirmation and avoids duplicate run entries. It does not improve availability in unique-trade terms: unique trades fall from 44 to 21. Win rate falls to 19.0%. Average R is −0.441. Persistence creates opposite entries that reject 114 current Policy A bars.
- AUTO shows that accepting every trend-only bar increases signals to 1,202 and still produces a weaker average R than Policy A. That diagnostic is rejected.
- The 55 H1 `EMA_RSI` rejections are explained by the implemented EMA20/50 filter meeting reversal RSI crosses. That finding does not support a threshold change.

The current confirmation rule is restrictive. The stored sample does not show that the restriction is discarding a demonstrated better set of trades.

## 7. Whether any policy is sufficiently validated for a future production-change proposal

No alternative policy is sufficiently validated for a future production-change proposal.

Policy B and Policy C remain shadow research only. Neither has a full-sample, in-sample, and out-of-sample interval that excludes zero in the same direction. Neither improves average R versus Policy A. Policy C is negative even before transaction costs. A later production-change proposal would need a longer stored history under a separate collection authorization, the same fail-closed execution gates, and a new sample that is not this month.

Production strategy files, classifier, thresholds, provider, cutover, candle ledgers, halt, and execution flags stay unchanged.

## Verification

### Tests and typecheck

```
npx vitest run tests/oanda-confirmation-policy-research.test.ts tests/oanda-shadow-classifiers.test.ts tests/oanda-multi-instrument-research.test.ts tests/oanda-h1-h4-alignment.test.ts tests/oanda-decision-aggregate.test.ts tests/oanda-signal-report.test.ts tests/jforex-strategy-signals.test.ts tests/multi-pair.test.ts
```

Result: 8 files, 37 tests, passed.

```
npx tsc --noEmit
```

Result: passed.

### Production files and ledgers unchanged

| File | SHA-256 |
| --- | --- |
| `src/backtest/strategies.ts` | `54e224089e00a60e93d0ff0bfa1ed13c78af023be063dbf55051761d40f17123` |
| `src/jforex/liveCandles.ts` | `a3b9a782b792ac8a00fd6d6e241714e47b44a440c04fb57975cdc83d74cb32f7` |
| `src/analysis/indicators.ts` | `06d54f7141884ca44ea158827f6cc058f8cbe0bce5be27f45c3531cae6cac4a8` |
| `src/oanda/readSignalReport.ts` | `22d66426ba1f0e0f20dcd5285338fbb771e9db802dbf6b5a991f0d7db0945193` |
| `src/oanda/h4Alignment.ts` | `140069bf48920888db774d846c924add309ad00a9f318148a87aa3b26862d29d` |
| `src/oanda/decisionAggregate.ts` | `e3b05f6b2ea991a7129b9d3d8bf32ff0915de31b6314bfc8ec581af7f401073e` |
| `output/oanda-practice-candles/eurusd-bid.jsonl` | `0c76258f56816011ee758f0842c197eb6bb2143b707e33aec0848519fd30f388` |
| `gbp-usd-h1-bid.jsonl` | `31008358ab6001fd46b7cad4f62f994ad2a6f22347e2a9072e706f25243101fb` |
| `gbp-usd-h4-bid.jsonl` | `8eac033a53b834df2188ef63f5eb8cc007b1ea353992b86f173b2ced2729205b` |
| `usd-jpy-h1-bid.jsonl` | `252e01875bd3c3c810e12ce33b470e3406c3dd19cd4d1176f26e531bf82b04e9` |
| `usd-jpy-h4-bid.jsonl` | `7c6d41508944cb6917617a6e0bb16d3884ababe1d710cf02af40a5c1e86ed6e9` |
| `aud-usd-h1-bid.jsonl` | `eb3801bd046c20de79021217b4a3bf057cc7d50c59d4b1d2dcd466b72a5bbcf0` |
| `aud-usd-h4-bid.jsonl` | `3a226bd10764ea59ac56514080a63e8316c37e2d62f637b8e40a6dcb0bd6c083` |
| `usd-chf-h1-bid.jsonl` | `6980cf0e69630f571866fffe571cc59f49caeac6f7c7cf1ef2d6a7d3a6f6fb67` |
| `usd-chf-h4-bid.jsonl` | `14a9fec9d7cdca3f5a4e9fff3a9d9903071ee6d78243dff4c7160cbd76bb2df8` |
| `usd-cad-h1-bid.jsonl` | `cbbd668e8ad01b2983a84a670afca3aeafed3fce640aa7a3f821004ed0e32d12` |
| `usd-cad-h4-bid.jsonl` | `cd3ba94c95fd5d8b1a5c0aa5eabddc7992c961a7864cd8a6bd18e1bb682c143b` |
| JForex `eurusd-bid.jsonl` | `f0b22be44a51799623590eccdb341d299b71566c3ef4ef502ee9fdd9fdf690b2` |

`classifyStrategyDecisions` still returns `NO VALID SIGNAL` for two `EMA_TREND` sells.

### Safety

| Gate | State |
| --- | --- |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `manualDemoExecutionEnabled` | false |
| `liveTradingEnabled` | false |
| `signalEligible` | false |
| `PRACTICE_ORDER_NETWORK_ENABLED` | false |
| Emergency halt | `fail_closed` |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| Order transport calls | 0 |

No OANDA request was sent. No collector was started. Candle ledgers were read, not written.

## What changed

Research only, not imported by production:

- `src/oanda/confirmationPolicyResearch.ts`

Tests:

- `tests/oanda-confirmation-policy-research.test.ts`

Report:

- `PHASE_28_CONFIRMATION_POLICY_REVIEW_REPORT.md`

This phase stops here. Phase 29 was not started. No alternative production classifier was activated.
