# PHASE 27 — SIGNAL ENGINE DEEP DIAGNOSIS

Run window: 2026-12-21 14:35:42–14:37 UTC.  
Mode: read-only. Existing OANDA Practice ledgers only. No candle was downloaded or appended. Production strategy logic, thresholds, classifier, provider, cutover, halt, risk settings, and execution flags were not changed. No order was submitted.

## 1. Executive summary

The five production strategies return `NO_SIGNAL` on the latest stored bar of every practice instrument because the current market state does not satisfy the implemented entry rules, and because the classifier will not confirm `EMA_TREND` alone.

On the latest stored bars:

| Instrument | Latest H1 open | Aligned H4 open | Classifier reason |
| --- | --- | --- | --- |
| EUR_USD | `2026-12-21T11:00Z` | `2026-12-21T08:00Z` | `no_entries` |
| GBP_USD | `2026-12-18T12:00Z` | `2026-12-18T08:00Z` | `ema_trend_only` |
| USD_JPY | `2026-12-18T13:00Z` | `2026-12-18T08:00Z` | `no_entries` |
| AUD_USD | `2026-12-18T12:00Z` | `2026-12-18T08:00Z` | `no_entries` |
| USD_CHF | `2026-12-18T13:00Z` | `2026-12-18T08:00Z` | `no_entries` |
| USD_CAD | `2026-12-18T12:00Z` | `2026-12-18T08:00Z` | `ema_trend_only` |

The live scanner evaluates only that latest aligned pair. Historical replay of the same functions on 1,855 warmed aligned H1 bars found 129 confirmed bars (7.0%). The other 1,726 bars were rejected as `ema_trend_only` (1,073), `no_entries` (329), `strategy_disagreement` (264), or `single_entry` (60).

Root cause: **E. Several causes are contributing.**

- A. Latest bars did not produce the required crosses, and EUR/USD `EMA_TREND` was `flat`.
- B. Four strategies fire only on a one-bar cross. Confirmation needs a second agreeing entry, and `EMA_TREND`-only is rejected.
- C. The `EMA_RSI` EMA filter rejected every H1 RSI cross in this sample (55/55). The `EMA_TREND` close filter rejected 396 H1 bars that already had a 20/50/200 stack.
- D. No implementation or alignment defect was found. Replay mismatches: 0. Future H4 pairings: 0. `EMA_RSI` never fired without a matching RSI cross.

The production RSI id is `RSI`. It uses RSI14 with thresholds 30 and 70 from `listStrategies()`.

## 2. Actual production signal pipeline

```
stored completed H1/H4 bid candles
  -> validateOandaClosedSeries (completed, ordered, >= 200 bars)
  -> alignH4ToLatestH1 (H4 close <= H1 close; equal closes kept)
  -> ema 20/50/200, rsi 14, macd 12/26/9 on the closed series
  -> latest bar only, listStrategies().onBar(bar, "flat")
  -> ten decisions: 5 strategies x H1/H4
  -> classifyStrategyDecisions
  -> report maps hold/flat to NO_SIGNAL
  -> signalEligible remains false
```

| Step | File | Function |
| --- | --- | --- |
| Indicator formulas | `src/analysis/indicators.ts` | `ema`, `rsi`, `macd`, `crossoverFromDiffs` |
| Strategy rules | `src/backtest/strategies.ts` | `listStrategies`, each `onBar` |
| Latest-bar OANDA decisions | `src/oanda/readSignalReport.ts` | `oandaStrategyDecisions` |
| H4 alignment | `src/oanda/h4Alignment.ts` | `alignH4ToLatestH1` |
| Six-pair latest scan | `src/oanda/multiPairScan.ts` | `scanPracticeDirectory`, `confirmPracticeDecisions` |
| Ten-decision verdict | `src/jforex/liveCandles.ts` | `classifyStrategyDecisions` |
| Reason labels | `src/oanda/decisionAggregate.ts` | `reasonFor` |
| Evidence replay | `src/oanda/candidateEvidence.ts` | `validateOandaCandidateEvidence` |
| Hold/flat display | `src/oanda/signalReport.ts` | `NO_SIGNAL` |

Live and OANDA paths call `onBar(bar, "flat")`. `EMA_RSI` therefore never takes its open-position flat-exit branch.

### Exact entry conditions from the implementation

`crossoverFromDiffs(previous, current)` is bullish when `previous <= 0 && current > 0`, and bearish when `previous >= 0 && current < 0`.

| Strategy | BUY | SELL | Otherwise |
| --- | --- | --- | --- |
| EMA_CROSSOVER | EMA20 crosses above EMA50 on this close | EMA20 crosses below EMA50 | `hold` |
| EMA_TREND continuous | `ema20 > ema50 && ema50 > ema200 && close > ema20` | reverse stack and `close < ema20` | `flat` |
| RSI / RSI14 | `previousRsi14 <= 30 && rsi14 > 30` | `previousRsi14 >= 70 && rsi14 < 70` | `hold` |
| MACD | MACD crosses above signal | MACD crosses below signal | `hold` |
| EMA_RSI | RSI buy cross **and** `ema20 > ema50` | RSI sell cross **and** `ema20 < ema50` | `hold` |

`classifyStrategyDecisions` then:

1. Invalid series → `INSUFFICIENT DATA`
2. Both buy and sell present → `STRATEGY DISAGREEMENT`
3. No buy or sell → `NO VALID SIGNAL` / `no_entries`
4. Exactly one entry while others are hold/flat → `NO VALID SIGNAL` / `single_entry`
5. Every entry is `EMA_TREND` → `NO VALID SIGNAL` / `ema_trend_only`
6. Otherwise `BUY CANDIDATE` or `SELL CANDIDATE`

A confirmation therefore needs at least one non-trend entry, no opposite entry, and a second agreeing entry when the rest of the book is hold or flat.

## 3. Per-strategy diagnostic tables

Population: 1,855 warmed H1 bars, where both the H1 bar and its aligned H4 bar already have EMA200, RSI14, and MACD signal. H4 unique counts use 1,898 warmed closed H4 candles, counted once each.

### H1, 1,855 warmed bars

| Strategy | BUY | SELL | NO_SIGNAL | Entry share |
| --- | ---: | ---: | ---: | ---: |
| EMA_CROSSOVER | 10 | 12 | 1,833 | 1.2% |
| EMA_TREND | 498 | 570 | 787 | 57.6% |
| RSI14 | 32 | 23 | 1,800 | 3.0% |
| MACD | 78 | 78 | 1,699 | 8.4% |
| EMA_RSI | 0 | 0 | 1,855 | 0.0% |

### H4 unique, 1,898 warmed candles

| Strategy | BUY | SELL | NO_SIGNAL | Entry share |
| --- | ---: | ---: | ---: | ---: |
| EMA_CROSSOVER | 17 | 17 | 1,864 | 1.8% |
| EMA_TREND | 476 | 565 | 857 | 54.8% |
| RSI14 | 48 | 32 | 1,818 | 4.2% |
| MACD | 73 | 72 | 1,753 | 7.6% |
| EMA_RSI | 2 | 0 | 1,896 | 0.1% |

On the 1,855 aligned evaluations, reused H4 decisions contributed 4 EMA_CROSSOVER buys, 1,407 EMA_TREND entries, 112 RSI entries, 140 MACD entries, and 0 EMA_RSI entries. The two unique H4 EMA_RSI buys did not land on an aligned H4 bar used by a warmed H1 evaluation.

### Entry-condition satisfaction, H1

| Condition | Times true |
| --- | ---: |
| EMA20/50 bullish cross | 10 |
| EMA20/50 bearish cross | 12 |
| EMA20 > EMA50 | 976 |
| EMA20 < EMA50 | 879 |
| EMA_TREND bull stack | 682 |
| EMA_TREND bear stack | 782 |
| Close above EMA20 | 951 |
| Close below EMA20 | 904 |
| EMA_TREND buy, all three clauses | 498 |
| EMA_TREND sell, all three clauses | 570 |
| RSI previous <= 30 | 143 |
| RSI cross up through 30 | 32 |
| RSI previous >= 70 | 75 |
| RSI cross down through 70 | 23 |
| MACD bullish cross | 78 |
| MACD bearish cross | 78 |
| EMA_RSI buy, RSI cross and EMA alignment | 0 |
| EMA_RSI sell, RSI cross and EMA alignment | 0 |

The stack and the RSI zone occur often. The one-bar cross does not.

## 4. Per-instrument and timeframe breakdown

Non-EUR ledgers still end on 2026-12-18. This phase did not collect later candles. EUR/USD includes the Phase 25 Monday recovery through H1 `2026-12-21T11:00Z`.

### Latest stored decisions

| Instrument | H1 EMA_TREND | H4 EMA_TREND | Other nine decisions | Reason |
| --- | --- | --- | --- | --- |
| EUR_USD | flat | flat | all hold | `no_entries` |
| GBP_USD | flat | sell | all hold | `ema_trend_only` |
| USD_JPY | flat | flat | all hold | `no_entries` |
| AUD_USD | flat | flat | all hold | `no_entries` |
| USD_CHF | flat | flat | all hold | `no_entries` |
| USD_CAD | flat | buy | all hold | `ema_trend_only` |

EUR/USD production report: H1 `2026-12-21T11:00Z`, aligned H4 `2026-12-21T08:00Z`, all ten report rows `NO_SIGNAL`, original decisions hold/flat, `NO VALID SIGNAL` / `no_entries`, evidence `EVIDENCE_VALID`, `signalEligible=false`.

Latest EUR/USD H1 indicators: EMA20−EMA50 = −0.000725 (same sign as previous −0.000854, no cross); EMA50−EMA200 = −0.005046 (bear stack) but close−EMA20 = +0.001534, so the sell close filter fails and `EMA_TREND` is `flat`. RSI14 = 58.01 from 57.88, inside 30/70. MACD−signal = +0.000394 from +0.000328, same side, no cross.

### Historical classifier results by instrument

| Instrument | Warmed aligned bars | Confirmed | ema_trend_only | no_entries | disagreement | single_entry |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| EUR_USD | 348 | 23 | 197 | 67 | 47 | 14 |
| GBP_USD | 301 | 17 | 183 | 56 | 37 | 8 |
| USD_JPY | 302 | 21 | 186 | 48 | 44 | 3 |
| AUD_USD | 301 | 25 | 173 | 48 | 46 | 9 |
| USD_CHF | 302 | 21 | 200 | 25 | 52 | 4 |
| USD_CAD | 301 | 22 | 134 | 85 | 38 | 22 |
| Total | 1,855 | 129 | 1,073 | 329 | 264 | 60 |

### H1 BUY/SELL by instrument

| Instrument | Bars | CROSS | TREND | RSI | MACD | EMA_RSI |
| --- | ---: | --- | --- | --- | --- | --- |
| EUR_USD | 348 | 2/2 | 0/197 | 12/2 | 14/14 | 0/0 |
| GBP_USD | 301 | 1/1 | 4/160 | 10/1 | 12/12 | 0/0 |
| USD_JPY | 302 | 1/2 | 174/0 | 2/5 | 11/11 | 0/0 |
| AUD_USD | 301 | 3/2 | 0/174 | 6/1 | 12/12 | 0/0 |
| USD_CHF | 302 | 1/2 | 208/0 | 0/7 | 15/15 | 0/0 |
| USD_CAD | 301 | 2/3 | 112/39 | 2/7 | 14/14 | 0/0 |

EUR_USD and AUD_USD H1 `EMA_TREND` produced only sells in this window. USD_JPY and USD_CHF H1 `EMA_TREND` produced only buys. That is regime, not a pair-specific code path: every instrument uses the same `listStrategies()` defaults.

### H4 unique BUY/SELL by instrument

| Instrument | Bars | CROSS | TREND | RSI | MACD | EMA_RSI |
| --- | ---: | --- | --- | --- | --- | --- |
| EUR_USD | 313 | 3/3 | 0/189 | 14/0 | 11/11 | 0/0 |
| GBP_USD | 317 | 3/3 | 27/148 | 12/4 | 13/12 | 0/0 |
| USD_JPY | 317 | 4/4 | 180/0 | 3/7 | 13/13 | 1/0 |
| AUD_USD | 317 | 2/2 | 0/180 | 10/0 | 15/14 | 0/0 |
| USD_CHF | 317 | 3/3 | 152/17 | 2/12 | 9/10 | 0/0 |
| USD_CAD | 317 | 2/2 | 117/31 | 7/9 | 12/12 | 1/0 |

### H1 versus H4 contribution on aligned evaluations

| Measure | Count |
| --- | ---: |
| H1 entries, all strategies | 1,301 |
| H4 entries, all strategies | 1,663 |
| Bars with entries on both timeframes | 1,057 |
| H1-only entry bars | 87 |
| H4-only entry bars | 382 |
| Bars with no entry on either timeframe | 329 |

H4 supplies more entries because continuous `EMA_TREND` stays active across the four H1 hours that reuse one H4 bar. Cross strategies remain rare on both timeframes.

## 5. NO_SIGNAL rejection analysis

### Strategy-level H1 NO_SIGNAL reasons

| Strategy | Reason | Count |
| --- | --- | ---: |
| EMA_CROSSOVER | no EMA20/50 cross | 1,833 |
| EMA_TREND | stack not aligned | 391 |
| EMA_TREND | bear stack, close not below EMA20 | 212 |
| EMA_TREND | bull stack, close not above EMA20 | 184 |
| RSI14 | RSI between 30 and 70, no cross | 1,584 |
| RSI14 | RSI <= 30 without cross up | 143 |
| RSI14 | RSI >= 70 without cross down | 73 |
| MACD | no MACD/signal cross | 1,699 |
| EMA_RSI | EMA aligned, no RSI cross | 1,800 |
| EMA_RSI | RSI buy cross rejected, EMA20 not above EMA50 | 32 |
| EMA_RSI | RSI sell cross rejected, EMA20 not below EMA50 | 23 |

### Filter rejections of an otherwise valid setup

| Filter | H1 | H4 unique |
| --- | ---: | ---: |
| EMA_TREND close filter rejected bull stack | 184 | 163 |
| EMA_TREND close filter rejected bear stack | 212 | 236 |
| EMA_RSI rejected RSI buy cross | 32 | 46 |
| EMA_RSI rejected RSI sell cross | 23 | 32 |

On H1, the EMA_RSI filter rejected **100%** of RSI crosses (55/55). On unique H4, it rejected 78 of 80 RSI crosses and accepted 2 buys.

The classifier then rejects remaining entries:

- 1,073 bars had only `EMA_TREND` entries.
- 60 bars had exactly one non-confirming entry.
- 264 bars had both buy and sell somewhere in the ten decisions.

`EMA_TREND` is doing most of the entry work and is then discarded unless a cross agrees on the same evaluation.

## 6. Near-miss analysis

Near-miss bands below are diagnostic measurements against the implemented thresholds. They are not new production rules.

### RSI14, H1 NO_SIGNAL bars

| Measure | Value |
| --- | --- |
| Median distance from 30 | 20.90 |
| Minimum distance from 30 | 0.010 |
| Median distance from 70 | 19.10 |
| Minimum distance from 70 | 0.0065 |
| Bars with RSI near 30 without a cross | 63 |
| Bars with RSI near 70 without a cross | 37 |
| Still oversold, previous and current <= 30 | 111 |
| Still overbought | 52 |

Most RSI holds sit near the middle of the range. A few bars came within 0.01 of a threshold and still did not complete the required cross. Latest EUR/USD RSI14 is 58.01, 28 points from 30 and 12 points from 70.

### EMA_CROSSOVER and MACD

| Measure | H1 no-cross bars |
| --- | --- |
| Median \|EMA20−EMA50\| | 0.001685 |
| Minimum \|EMA20−EMA50\| | 0.00000159 |
| Spread narrowed without a cross | 960 / 1,833 |
| Median \|MACD−signal\| | 0.000221 |
| Minimum \|MACD−signal\| | 0.00000117 |
| Histogram narrowed without a cross | 879 / 1,699 |

Latest EUR/USD H1 EMA spread stayed negative on both bars. MACD histogram stayed positive on both bars. Those are not near-crosses.

Latest GBP/USD H1 EMA20−EMA50 is −0.000012, the closest latest-bar EMA pair, still no cross because both bars are negative.

### EMA_TREND close filter

396 H1 bars had a valid 20/50/200 stack and failed only the close-versus-EMA20 clause. Median gap on those rejected stacked bars: 0.001280. Latest EUR/USD H1 is one of those cases: bear stack, close 0.001534 above EMA20, decision `flat`.

## 7. Strategy correlation findings

The five strategies are not five independent votes.

| Pair | Same-direction entries on the same aligned evaluation |
| --- | ---: |
| H1 EMA_TREND and H4 EMA_TREND | 1,018 |
| H1 MACD and H4 EMA_TREND | 55 |
| H1 EMA_TREND and H4 MACD | 55 |
| H4 EMA_TREND and H4 MACD | 52 |
| H1 EMA_TREND and H1 MACD | 51 |
| H4 RSI and H4 MACD | 16 |
| H1 EMA_CROSSOVER and H1 EMA_TREND | 9 |

`EMA_TREND` on H1 and H4 repeats the same regime on 1,018 of 1,855 bars. Cross strategies rarely coincide with each other. MACD is the cross that most often agrees with trend, which is why some bars confirm.

Opposite-direction collisions are also common when a reversal cross fires against a still-active trend:

| Pair | Opposite entries |
| --- | ---: |
| H4 EMA_TREND and H4 RSI | 104 |
| H1 MACD and H4 EMA_TREND | 64 |
| H4 EMA_TREND and H4 MACD | 56 |
| H1 EMA_TREND and H1 MACD | 49 |
| H1 EMA_TREND and H1 RSI | 48 |

`EMA_RSI` is a subset of `RSI`: 0 cases of an EMA_RSI entry without the same RSI decision. Combined with the EMA filter, H1 EMA_RSI added no independent entries.

The book is therefore one continuous trend voter plus four sparse event voters, not five similar oscillators.

## 8. Evidence-backed root cause

**Classification: E. Several causes are contributing.**

### A. Market conditions did not satisfy the strategies

On all six latest stored evaluations, EMA_CROSSOVER, RSI, MACD, and EMA_RSI were `hold`. Four instruments also had `EMA_TREND` `flat` on both timeframes. Latest EUR/USD RSI is mid-range, MACD did not cross, and EMA20 remained below EMA50.

### B. Entry thresholds and confirmation rules are restrictive by design

EMA_CROSSOVER, RSI, MACD, and EMA_RSI emit buy/sell only on the cross bar. After that bar they return `hold` even if the new regime continues. Historical H1 entry rates were 1.2%, 3.0%, 8.4%, and 0.0%. The classifier then requires a second agreeing entry and rejects `EMA_TREND`-only sets. That rule alone accounts for 1,073 of 1,855 warmed bars.

### C. Filters reject otherwise valid setups

- `EMA_RSI` discarded every H1 RSI cross in this sample.
- `EMA_TREND` discarded 396 H1 stacked bars because close was not beyond EMA20.
- The classifier discarded 264 disagreements, many of them a reversal cross against continuous trend.

### D. Implementation or alignment defect: not supported

| Check | Result |
| --- | --- |
| Production `oandaStrategyDecisions` replay vs diagnostic `onBar` | 0 mismatches |
| Future H4 pairing | 0 |
| Missing H4 pairing | 0 |
| EMA_RSI entry without matching RSI entry | 0 |
| Evidence on latest EUR/USD report | `EVIDENCE_VALID` |
| Closed-series validation, all six instruments | passed |

Hold/flat mapping to report `NO_SIGNAL` is display labeling. The original decisions remain `hold` or `flat`.

The latest empty reports are therefore the current stored market state plus the implemented one-bar and confirmation rules. They are not evidence that the engine failed to compute indicators or paired a future H4 candle.

## 9. Recommended next development action

Keep production strategy logic, thresholds, and `classifyStrategyDecisions` unchanged.

The next authorized development step, if one is wanted, is a confirmation-policy review using these measurements: 57.8% of warmed bars are `ema_trend_only`, H1 EMA_RSI contributed 0 entries, and latest-bar scanning hides the 129 historical confirmations. Phase 20 already measured shadow policies B–D and did not find enough evidence to replace the current classifier. Any later change needs a separate authorization, a new sample, and the same fail-closed execution gates.

Do not relax RSI 30/70, EMA periods, or MACD 12/26/9 from this diagnosis. Do not collect candles in this phase. Non-EUR books remain at 2026-12-18 until a later authorized recovery.

## 10. Files inspected and verification results

### Files inspected

- `src/backtest/strategies.ts`
- `src/backtest/types.ts`
- `src/analysis/indicators.ts`
- `src/jforex/liveCandles.ts`
- `src/oanda/readSignalReport.ts`
- `src/oanda/h4Alignment.ts`
- `src/oanda/signalReport.ts`
- `src/oanda/decisionAggregate.ts`
- `src/oanda/candidateEvidence.ts`
- `src/oanda/multiPairScan.ts`
- `src/oanda/instruments.ts`
- `src/oanda/instrumentLedger.ts`
- `src/oanda/seriesCheck.ts`
- `src/oanda/eligibility.ts`
- `src/oanda/practiceExecution.ts`

### Ledgers used, hashes unchanged

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `eurusd-bid.jsonl` | 477351 | `0c76258f56816011ee758f0842c197eb6bb2143b707e33aec0848519fd30f388` |
| `gbp-usd-h1-bid.jsonl` | 229481 | `31008358ab6001fd46b7cad4f62f994ad2a6f22347e2a9072e706f25243101fb` |
| `gbp-usd-h4-bid.jsonl` | 237144 | `8eac033a53b834df2188ef63f5eb8cc007b1ea353992b86f173b2ced2729205b` |
| `usd-jpy-h1-bid.jsonl` | 229971 | `252e01875bd3c3c810e12ce33b470e3406c3dd19cd4d1176f26e531bf82b04e9` |
| `usd-jpy-h4-bid.jsonl` | 237193 | `7c6d41508944cb6917617a6e0bb16d3884ababe1d710cf02af40a5c1e86ed6e9` |
| `aud-usd-h1-bid.jsonl` | 229264 | `eb3801bd046c20de79021217b4a3bf057cc7d50c59d4b1d2dcd466b72a5bbcf0` |
| `aud-usd-h4-bid.jsonl` | 236940 | `3a226bd10764ea59ac56514080a63e8316c37e2d62f637b8e40a6dcb0bd6c083` |
| `usd-chf-h1-bid.jsonl` | 229764 | `6980cf0e69630f571866fffe571cc59f49caeac6f7c7cf1ef2d6a7d3a6f6fb67` |
| `usd-chf-h4-bid.jsonl` | 237004 | `14a9fec9d7cdca3f5a4e9fff3a9d9903071ee6d78243dff4c7160cbd76bb2df8` |
| `usd-cad-h1-bid.jsonl` | 229274 | `cbbd668e8ad01b2983a84a670afca3aeafed3fce640aa7a3f821004ed0e32d12` |
| `usd-cad-h4-bid.jsonl` | 237092 | `cd3ba94c95fd5d8b1a5c0aa5eabddc7992c961a7864cd8a6bd18e1bb682c143b` |
| JForex `eurusd-bid.jsonl` | 53490 | `f0b22be44a51799623590eccdb341d299b71566c3ef4ef502ee9fdd9fdf690b2` |

Protected source hashes also matched before and after, including `src/backtest/strategies.ts` `54e224089e00a60e93d0ff0bfa1ed13c78af023be063dbf55051761d40f17123`.

### Tests and typecheck

```
npx vitest run tests/jforex-strategy-signals.test.ts tests/jforex-signal-pipeline.test.ts tests/oanda-h1-h4-alignment.test.ts tests/oanda-decision-aggregate.test.ts tests/oanda-signal-report.test.ts tests/oanda-candidate-evidence.test.ts tests/multi-pair.test.ts
```

Result: 7 files, 33 tests, passed.

```
npx tsc --noEmit
```

Result: passed.

No new diagnostic test file was added. Existing tests plus the replay already covered strategy rules, alignment, and classifier reasons.

### Safety

| Gate | State |
| --- | --- |
| `ordersEnabled` | false |
| `liveTradingEnabled` | false |
| `PRACTICE_ORDER_NETWORK_ENABLED` | false |
| Emergency halt | `fail_closed` |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| `signalEligible` | false |

No OANDA request was sent. No order transport was used. Candle ledgers were read, not written.

This phase stops here. Phase 28 was not started.
