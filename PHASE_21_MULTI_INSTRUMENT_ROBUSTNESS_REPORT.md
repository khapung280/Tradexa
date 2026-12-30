# PHASE 21 Multi-Instrument Robustness Validation

This phase measured whether the production classifier and the Phase 20 shadow policies behave consistently across the stored Forex practice ledgers. Production trading behavior was not changed. No order was submitted. Execution stayed disabled. The emergency halt stayed fail-closed. Provider and cutover were not changed. No candle was downloaded, appended, or rewritten.

## 1. Preflight and dataset inventory

Phase 20 left three facts in place:

- H1 evaluation pairs only H4 candles whose close is at or before the H1 close. Equal closes stay included.
- Production evaluation still calls `classifyStrategyDecisions`.
- Shadow policies A–D live in `src/oanda/shadowClassifiers.ts` and are not imported by production paths.

This replay reused the same pairing rule, the same five strategies on H1 and H4, and the same simulator settings as Phase 16 and Phase 20: 30-pip stop, 60-pip target, 1 pip spread, 0.2 pip slippage, commission 0, 1% risk, one position, reverse on an opposite signal, fill at the next H1 open. Each instrument used its own 10,000 USD account. USD-quoted pairs used rate 1. USDJPY, USDCHF, and USDCAD used `1 / first H1 close` of that instrument. Only the first bar of a same-direction run was sent as an entry. Indicators at each bar used that bar and earlier bars only.

Inventory time: 2026-12-20 22:32:58 UTC. All six practice instruments passed closed-series checks, instrument identity, timeframe identity, warmup, and H4 alignment. Future H4 pairing count was 0 on every instrument. Missing H4 pairing count was 0.

| Instrument | Layout | H1 bars | H1 first open | H1 last close | H1 warmed | H4 bars | H4 first open | H4 last close | H4 warmed | Equal-close pairs | Latest aligned H4 |
| --- | --- | ---: | --- | --- | ---: | ---: | --- | --- | ---: | ---: | --- |
| EUR_USD | combined | 533 | 2026-11-18T17:00Z | 2026-12-18T22:00Z | 334 | 509 | 2026-08-26T20:00Z | 2026-12-19T00:00Z | 310 | 133 | 2026-12-18T16:00Z |
| GBP_USD | split | 500 | 2026-11-19T17:00Z | 2026-12-18T13:00Z | 301 | 516 | 2026-08-25T04:00Z | 2026-12-18T12:00Z | 317 | 125 | 2026-12-18T08:00Z |
| USD_JPY | split | 501 | 2026-11-19T17:00Z | 2026-12-18T14:00Z | 302 | 516 | 2026-08-25T04:00Z | 2026-12-18T12:00Z | 317 | 125 | 2026-12-18T08:00Z |
| AUD_USD | split | 500 | 2026-11-19T17:00Z | 2026-12-18T13:00Z | 301 | 516 | 2026-08-25T04:00Z | 2026-12-18T12:00Z | 317 | 125 | 2026-12-18T08:00Z |
| USD_CHF | split | 501 | 2026-11-19T17:00Z | 2026-12-18T14:00Z | 302 | 516 | 2026-08-25T04:00Z | 2026-12-18T12:00Z | 317 | 125 | 2026-12-18T08:00Z |
| USD_CAD | split | 500 | 2026-11-19T17:00Z | 2026-12-18T13:00Z | 301 | 516 | 2026-08-25T04:00Z | 2026-12-18T12:00Z | 317 | 125 | 2026-12-18T08:00Z |

EUR/USD stored latest H4 open is `2026-12-18T20:00Z`. That candle closes after the latest H1 close, so alignment drops it. The other five instruments already had H4 closes at or before their latest H1 close.

Warmup uses EMA200, first available at index 199. A bar is eligible only when both the H1 series and the aligned H4 series are warmed. Eligible warmed aligned bars: 1,841.

### Ledger hashes after the replay

| File | Bytes | Lines | Last write UTC | SHA-256 |
| --- | ---: | ---: | --- | --- |
| `output/oanda-practice-candles/eurusd-bid.jsonl` | 469736 | 1042 | 2026-12-20T22:15:02.219Z | `e122403758d792c7ebbffe1def7ffb668ce60c15f3589efb9fce74389931e554` |
| `output/oanda-practice-candles/gbp-usd-h1-bid.jsonl` | 229481 | 500 | 2026-12-18T13:58:09.552Z | `31008358ab6001fd46b7cad4f62f994ad2a6f22347e2a9072e706f25243101fb` |
| `output/oanda-practice-candles/gbp-usd-h4-bid.jsonl` | 237144 | 516 | 2026-12-18T14:03:07.715Z | `8eac033a53b834df2188ef63f5eb8cc007b1ea353992b86f173b2ced2729205b` |
| `output/oanda-practice-candles/usd-jpy-h1-bid.jsonl` | 229971 | 501 | 2026-12-18T14:05:55.326Z | `252e01875bd3c3c810e12ce33b470e3406c3dd19cd4d1176f26e531bf82b04e9` |
| `output/oanda-practice-candles/usd-jpy-h4-bid.jsonl` | 237193 | 516 | 2026-12-18T13:59:12.508Z | `7c6d41508944cb6917617a6e0bb16d3884ababe1d710cf02af40a5c1e86ed6e9` |
| `output/oanda-practice-candles/aud-usd-h1-bid.jsonl` | 229264 | 500 | 2026-12-18T13:59:13.096Z | `eb3801bd046c20de79021217b4a3bf057cc7d50c59d4b1d2dcd466b72a5bbcf0` |
| `output/oanda-practice-candles/aud-usd-h4-bid.jsonl` | 236940 | 516 | 2026-12-18T13:59:13.518Z | `3a226bd10764ea59ac56514080a63e8316c37e2d62f637b8e40a6dcb0bd6c083` |
| `output/oanda-practice-candles/usd-chf-h1-bid.jsonl` | 229764 | 501 | 2026-12-18T14:05:56.197Z | `6980cf0e69630f571866fffe571cc59f49caeac6f7c7cf1ef2d6a7d3a6f6fb67` |
| `output/oanda-practice-candles/usd-chf-h4-bid.jsonl` | 237004 | 516 | 2026-12-18T13:59:14.405Z | `14a9fec9d7cdca3f5a4e9fff3a9d9903071ee6d78243dff4c7160cbd76bb2df8` |
| `output/oanda-practice-candles/usd-cad-h1-bid.jsonl` | 229274 | 500 | 2026-12-18T13:59:14.814Z | `cbbd668e8ad01b2983a84a670afca3aeafed3fce640aa7a3f821004ed0e32d12` |
| `output/oanda-practice-candles/usd-cad-h4-bid.jsonl` | 237092 | 516 | 2026-12-18T13:59:15.270Z | `cd3ba94c95fd5d8b1a5c0aa5eabddc7992c961a7864cd8a6bd18e1bb682c143b` |

These hashes and sizes match the Phase 20 EUR/USD fingerprint and the preflight inventory taken before the replay.

## 2. Instruments included and excluded

Included: EUR_USD, GBP_USD, USD_JPY, AUD_USD, USD_CHF, USD_CAD. Each has a practice H1/H4 ledger, valid closed-series checks, 200-bar warmup, and aligned H4 coverage.

Excluded:

| Dataset | Reason |
| --- | --- |
| `output/oanda-historical-staging/eurusd-bid.jsonl` (400 lines, 180482 bytes, last write 2026-12-15) | Older EUR/USD OANDA staging snapshot. Superseded by the practice ledger. Not a six-instrument book. |
| `output/demo-signal-candles/eurusd-bid.jsonl` (135 lines, 53490 bytes, last write 2026-12-05) | JForex/demo EURUSD series. Different provenance. Below the 200-bar minimum. |
| `output/historical-segments/eurusd-m1-*/candles.csv` (about 2161 lines each) | EURUSD M1 segments only. Not H1/H4 multi-instrument five-strategy books. |
| Demo-collection jsonl logs | Collection logs, not candle ledgers. |

No dataset was downloaded or regenerated to fill the later missing hours on the non-EUR pairs.

## 3. Per-instrument policy comparison

Policies, unchanged from Phase 20:

| Policy | Rule |
| --- | --- |
| A | Current `classifyStrategyDecisions` |
| B | `EMA_TREND` supplies the direction. At least one event strategy must agree. An opposing event rejects the bar. |
| C | One event-strategy direction can confirm. Trend-only bars stay unconfirmed. An opposing trend or event rejects the bar. |
| D | H1 and H4 `EMA_TREND` must agree, then at least one event strategy must confirm. |

Full-sample results use every eligible warmed bar on that instrument. A sample with fewer than 10 closed trades is marked insufficient. Profit factor is blank when there is no losing trade.

### Policy A full sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 334 | 23 | 8 | 25.0% | -0.146 | 0.77 | 4.49% | 1.961 | -0.848 | -1.062 to 0.771 | yes |
| GBP_USD | 301 | 17 | 7 | 57.1% | 0.621 | 2.62 | 3.49% | 1.757 | -0.894 | -0.453 to 1.695 | yes |
| USD_JPY | 302 | 21 | 7 | 28.6% | -0.389 | 0.46 | 3.46% | 1.139 | -1.000 | -1.222 to 0.444 | yes |
| AUD_USD | 301 | 25 | 5 | 60.0% | 0.776 | 2.94 | 2.48% | 1.961 | -1.000 | -0.645 to 2.198 | yes |
| USD_CHF | 302 | 21 | 8 | 50.0% | 0.207 | 1.41 | 3.68% | 1.415 | -1.000 | -0.776 to 1.191 | yes |
| USD_CAD | 301 | 22 | 7 | 42.9% | 0.242 | 1.42 | 3.71% | 1.898 | -1.000 | -0.906 to 1.390 | yes |
| Pooled | 1841 | 129 | 42 | 42.9% | 0.183 | 1.34 | — | 1.692 | -0.949 | -0.233 to 0.600 | no |

### Policy B full sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 334 | 19 | 7 | 28.6% | -0.052 | 0.91 | 3.72% | 1.961 | -0.857 | -1.089 to 0.985 | yes |
| GBP_USD | 301 | 13 | 6 | 66.7% | 0.838 | 3.51 | 2.70% | 1.757 | -1.000 | -0.329 to 2.004 | yes |
| USD_JPY | 302 | 21 | 7 | 28.6% | -0.389 | 0.46 | 3.46% | 1.139 | -1.000 | -1.222 to 0.444 | yes |
| AUD_USD | 301 | 25 | 5 | 60.0% | 0.776 | 2.94 | 2.48% | 1.961 | -1.000 | -0.645 to 2.198 | yes |
| USD_CHF | 302 | 21 | 8 | 50.0% | 0.207 | 1.41 | 3.68% | 1.415 | -1.000 | -0.776 to 1.191 | yes |
| USD_CAD | 301 | 21 | 6 | 50.0% | 0.449 | 1.90 | 2.74% | 1.898 | -1.000 | -0.821 to 1.719 | yes |
| Pooled | 1841 | 120 | 39 | 46.2% | 0.261 | 1.50 | — | 1.692 | -0.966 | -0.178 to 0.700 | no |

### Policy C full sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 334 | 37 | 17 | 23.5% | -0.104 | 0.77 | 5.14% | 1.509 | -0.600 | -0.605 to 0.396 | no |
| GBP_USD | 301 | 25 | 15 | 46.7% | 0.490 | 2.72 | 4.61% | 1.658 | -0.532 | -0.116 to 1.095 | no |
| USD_JPY | 302 | 24 | 8 | 37.5% | -0.107 | 0.83 | 3.98% | 1.381 | -1.000 | -1.016 to 0.802 | yes |
| AUD_USD | 301 | 34 | 9 | 55.6% | 0.494 | 2.79 | 2.74% | 1.386 | -0.621 | -0.301 to 1.290 | yes |
| USD_CHF | 302 | 25 | 10 | 40.0% | 0.045 | 1.09 | 3.68% | 1.415 | -0.868 | -0.768 to 0.858 | no |
| USD_CAD | 301 | 44 | 19 | 15.8% | -0.278 | 0.44 | 9.49% | 1.382 | -0.589 | -0.662 to 0.106 | no |
| Pooled | 1841 | 189 | 78 | 33.3% | 0.056 | 1.13 | — | 1.482 | -0.657 | -0.194 to 0.306 | no |

### Policy D full sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 334 | 18 | 7 | 28.6% | -0.052 | 0.91 | 3.72% | 1.961 | -0.857 | -1.089 to 0.985 | yes |
| GBP_USD | 301 | 10 | 4 | 100.0% | 1.757 | — | 2.29% | 1.757 | — | 1.357 to 2.156 | yes |
| USD_JPY | 302 | 20 | 6 | 33.3% | -0.287 | 0.57 | 3.46% | 1.139 | -1.000 | -1.244 to 0.670 | yes |
| AUD_USD | 301 | 20 | 5 | 60.0% | 0.776 | 2.94 | 2.48% | 1.961 | -1.000 | -0.645 to 2.198 | yes |
| USD_CHF | 302 | 20 | 7 | 42.9% | -0.030 | 0.95 | 3.68% | 1.264 | -1.000 | -1.031 to 0.972 | yes |
| USD_CAD | 301 | 10 | 3 | 66.7% | 0.911 | 3.73 | 1.59% | 1.866 | -1.000 | -0.962 to 2.783 | yes |
| Pooled | 1841 | 98 | 32 | 50.0% | 0.355 | 1.74 | — | 1.664 | -0.955 | -0.130 to 0.839 | no |

Pooled full-sample counts match the Phase 20 replay: A 42 closed / +0.183 R, B 39 / +0.261 R, C 78 / +0.056 R, D 32 / +0.355 R. Every pooled full-sample interval includes zero. Every Policy A, B, and D instrument sample is below 10 closed trades. Policy C reaches 10 closed trades on EUR_USD, GBP_USD, USD_CHF, and USD_CAD. Of those four, EUR_USD and USD_CAD are negative, USD_CHF is near zero, and GBP_USD is positive with an interval that still includes zero.

## 4. In-sample and out-of-sample statistics

The chronological split is shared. It does not use each pair's own first and last timestamp.

- Shared clock start: `2026-11-19T17:00:00Z` (first common H1 open)
- Shared clock end: `2026-12-18T13:00:00Z` (earliest last H1 close among the six instruments)
- Split: 70% of that clock, `2026-12-09T21:24:00Z`
- In-sample bars must close at or before the split. Out-of-sample bars must open at or after the split. A bar that straddles the split is in neither window.
- Positions do not carry across the cut. In-sample and out-of-sample simulations start flat.
- Full-sample results still include bars outside the shared clock: EUR/USD hours after 13:00Z on 18 December, and the extra USD_JPY and USD_CHF H1 bar that closes at 14:00Z.

Walk-forward uses the same shared clock, 3 folds, 70% in-sample inside each fold:

| Fold | In-sample | Out-of-sample |
| --- | --- | --- |
| 1 | 2026-11-19T17:00Z to 2026-11-26T10:28Z | 2026-11-26T10:28Z to 2026-11-29T07:40Z |
| 2 | 2026-11-29T07:40Z to 2026-12-06T01:08Z | 2026-12-06T01:08Z to 2026-12-08T22:20Z |
| 3 | 2026-12-08T22:20Z to 2026-12-15T15:48Z | 2026-12-15T15:48Z to 2026-12-18T13:00Z |

### Policy A in-sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 165 | 9 | 4 | 25.0% | -0.210 | 0.70 | 2.86% | 1.961 | -0.933 | -1.631 to 1.211 | yes |
| GBP_USD | 141 | 8 | 4 | 25.0% | -0.180 | 0.73 | 2.79% | 1.961 | -0.894 | -1.587 to 1.226 | yes |
| USD_JPY | 141 | 9 | 4 | 25.0% | -0.283 | 0.62 | 3.46% | 1.866 | -1.000 | -1.688 to 1.121 | yes |
| AUD_USD | 141 | 16 | 2 | 50.0% | 0.480 | 1.96 | 1.53% | 1.961 | -1.000 | -2.421 to 3.382 | yes |
| USD_CHF | 141 | 9 | 4 | 25.0% | -0.283 | 0.62 | 3.68% | 1.866 | -1.000 | -1.688 to 1.121 | yes |
| USD_CAD | 141 | 12 | 4 | 25.0% | -0.260 | 0.65 | 3.36% | 1.961 | -1.000 | -1.711 to 1.191 | yes |
| Pooled | 870 | 63 | 22 | 27.3% | -0.178 | 0.75 | — | 1.929 | -0.968 | -0.730 to 0.375 | no |

### Policy A out-of-sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 159 | 13 | 4 | 25.0% | -0.081 | 0.86 | 3.02% | 1.961 | -0.762 | -1.456 to 1.293 | yes |
| GBP_USD | 159 | 9 | 3 | 100.0% | 1.689 | — | 2.29% | 1.689 | — | 1.156 to 2.222 | yes |
| USD_JPY | 159 | 12 | 3 | 33.3% | -0.530 | 0.21 | 3.19% | 0.411 | -1.000 | -1.451 to 0.392 | yes |
| AUD_USD | 159 | 9 | 3 | 66.7% | 0.974 | 3.92 | 2.48% | 1.961 | -1.000 | -0.961 to 2.908 | yes |
| USD_CHF | 159 | 12 | 4 | 75.0% | 0.698 | 3.79 | 2.22% | 1.264 | -1.000 | -0.690 to 2.086 | yes |
| USD_CAD | 159 | 9 | 4 | 50.0% | 0.433 | 1.87 | 1.66% | 1.866 | -1.000 | -1.189 to 2.055 | yes |
| Pooled | 954 | 64 | 21 | 57.1% | 0.505 | 2.28 | — | 1.574 | -0.921 | -0.080 to 1.089 | no |

### Policy B in-sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 165 | 5 | 3 | 33.3% | -0.013 | 0.98 | 2.08% | 1.961 | -1.000 | -1.947 to 1.921 | yes |
| GBP_USD | 141 | 4 | 3 | 33.3% | -0.013 | 0.98 | 1.99% | 1.961 | -1.000 | -1.947 to 1.921 | yes |
| USD_JPY | 141 | 9 | 4 | 25.0% | -0.283 | 0.62 | 3.46% | 1.866 | -1.000 | -1.688 to 1.121 | yes |
| AUD_USD | 141 | 16 | 2 | 50.0% | 0.480 | 1.96 | 1.53% | 1.961 | -1.000 | -2.421 to 3.382 | yes |
| USD_CHF | 141 | 9 | 4 | 25.0% | -0.283 | 0.62 | 3.68% | 1.866 | -1.000 | -1.688 to 1.121 | yes |
| USD_CAD | 141 | 11 | 3 | 33.3% | -0.013 | 0.98 | 2.38% | 1.961 | -1.000 | -1.947 to 1.921 | yes |
| Pooled | 870 | 54 | 19 | 31.6% | -0.075 | 0.89 | — | 1.929 | -1.000 | -0.704 to 0.554 | no |

### Policy B out-of-sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 159 | 13 | 4 | 25.0% | -0.081 | 0.86 | 3.02% | 1.961 | -0.762 | -1.456 to 1.293 | yes |
| GBP_USD | 159 | 9 | 3 | 100.0% | 1.689 | — | 2.29% | 1.689 | — | 1.156 to 2.222 | yes |
| USD_JPY | 159 | 12 | 3 | 33.3% | -0.530 | 0.21 | 3.19% | 0.411 | -1.000 | -1.451 to 0.392 | yes |
| AUD_USD | 159 | 9 | 3 | 66.7% | 0.974 | 3.92 | 2.48% | 1.961 | -1.000 | -0.961 to 2.908 | yes |
| USD_CHF | 159 | 12 | 4 | 75.0% | 0.698 | 3.79 | 2.22% | 1.264 | -1.000 | -0.690 to 2.086 | yes |
| USD_CAD | 159 | 9 | 4 | 50.0% | 0.433 | 1.87 | 1.66% | 1.866 | -1.000 | -1.189 to 2.055 | yes |
| Pooled | 954 | 64 | 21 | 57.1% | 0.505 | 2.28 | — | 1.574 | -0.921 | -0.080 to 1.089 | no |

Policies A and B share the same 21 out-of-sample closed trades on this cut.

### Policy C in-sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 165 | 17 | 10 | 10.0% | -0.292 | 0.40 | 4.87% | 1.961 | -0.542 | -0.833 to 0.249 | no |
| GBP_USD | 141 | 15 | 11 | 27.3% | 0.029 | 1.08 | 4.61% | 1.527 | -0.532 | -0.585 to 0.643 | no |
| USD_JPY | 141 | 10 | 5 | 40.0% | 0.146 | 1.24 | 3.98% | 1.866 | -1.000 | -1.230 to 1.523 | yes |
| AUD_USD | 141 | 21 | 4 | 25.0% | 0.093 | 1.24 | 1.53% | 1.961 | -0.529 | -1.170 to 1.357 | yes |
| USD_CHF | 141 | 9 | 4 | 25.0% | -0.283 | 0.62 | 3.68% | 1.866 | -1.000 | -1.688 to 1.121 | yes |
| USD_CAD | 141 | 33 | 16 | 6.3% | -0.500 | 0.05 | 9.16% | 0.414 | -0.561 | -0.705 to -0.296 | no |
| Pooled | 870 | 105 | 50 | 18.0% | -0.213 | 0.58 | — | 1.613 | -0.613 | -0.476 to 0.051 | no |

USD_CAD Policy C in-sample is the only per-instrument interval that excludes zero, and it excludes zero on the negative side.

### Policy C out-of-sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 159 | 19 | 7 | 42.9% | 0.164 | 1.39 | 3.52% | 1.359 | -0.732 | -0.793 to 1.121 | yes |
| GBP_USD | 159 | 10 | 4 | 100.0% | 1.757 | — | 2.29% | 1.757 | — | 1.357 to 2.156 | yes |
| USD_JPY | 159 | 14 | 3 | 33.3% | -0.530 | 0.21 | 3.54% | 0.411 | -1.000 | -1.451 to 0.392 | yes |
| AUD_USD | 159 | 13 | 5 | 80.0% | 0.815 | 5.55 | 2.74% | 1.242 | -0.895 | -0.233 to 1.863 | yes |
| USD_CHF | 159 | 16 | 6 | 50.0% | 0.264 | 1.72 | 2.22% | 1.264 | -0.737 | -0.785 to 1.313 | yes |
| USD_CAD | 159 | 10 | 4 | 50.0% | 0.433 | 1.87 | 1.66% | 1.866 | -1.000 | -1.189 to 2.055 | yes |
| Pooled | 954 | 82 | 29 | 58.6% | 0.482 | 2.39 | — | 1.412 | -0.836 | 0.018 to 0.946 | no |

Policy C pooled out-of-sample interval sits just above zero. The same policy is negative in-sample. Every Policy C out-of-sample instrument sample is below 10 closed trades.

### Policy D in-sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 165 | 5 | 3 | 33.3% | -0.013 | 0.98 | 2.08% | 1.961 | -1.000 | -1.947 to 1.921 | yes |
| GBP_USD | 141 | 2 | 1 | 100.0% | 1.961 | — | 0.86% | 1.961 | — | — | yes |
| USD_JPY | 141 | 9 | 4 | 25.0% | -0.283 | 0.62 | 3.46% | 1.866 | -1.000 | -1.688 to 1.121 | yes |
| AUD_USD | 141 | 11 | 2 | 50.0% | 0.480 | 1.96 | 1.53% | 1.961 | -1.000 | -2.421 to 3.382 | yes |
| USD_CHF | 141 | 9 | 4 | 25.0% | -0.283 | 0.62 | 3.68% | 1.866 | -1.000 | -1.688 to 1.121 | yes |
| USD_CAD | 141 | 0 | 0 | — | — | — | 0.00% | — | — | — | yes |
| Pooled | 870 | 36 | 14 | 35.7% | 0.044 | 1.07 | — | 1.923 | -1.000 | -0.718 to 0.805 | no |

### Policy D out-of-sample

| Instrument | Warmed | Signals | Closed | Win rate | Expectancy R | PF | Max DD | Avg win R | Avg loss R | 95% CI | Insufficient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| EUR_USD | 159 | 12 | 4 | 25.0% | -0.081 | 0.86 | 3.02% | 1.961 | -0.762 | -1.456 to 1.293 | yes |
| GBP_USD | 159 | 8 | 3 | 100.0% | 1.689 | — | 2.29% | 1.689 | — | 1.156 to 2.222 | yes |
| USD_JPY | 159 | 11 | 2 | 50.0% | -0.295 | 0.41 | 2.40% | 0.411 | -1.000 | -1.677 to 1.088 | yes |
| AUD_USD | 159 | 9 | 3 | 66.7% | 0.974 | 3.92 | 2.48% | 1.961 | -1.000 | -0.961 to 2.908 | yes |
| USD_CHF | 159 | 11 | 3 | 66.7% | 0.309 | 1.93 | 2.22% | 0.963 | -1.000 | -1.331 to 1.949 | yes |
| USD_CAD | 159 | 9 | 4 | 50.0% | 0.433 | 1.87 | 1.66% | 1.866 | -1.000 | -1.189 to 2.055 | yes |
| Pooled | 954 | 60 | 19 | 57.9% | 0.512 | 2.34 | — | 1.547 | -0.911 | -0.099 to 1.123 | no |

In-sample closed trades plus out-of-sample closed trades need not equal the full-sample closed count. The full-sample account can still be in a position when the later window begins, while the out-of-sample account starts flat.

### Walk-forward pooled out-of-sample

Fold 1 closed no trades for any policy. That fold is the warmup calendar.

| Policy | Fold 2 OOS closed | Fold 2 OOS expectancy | Fold 3 OOS closed | Fold 3 OOS expectancy |
| --- | ---: | ---: | ---: | ---: |
| A | 5 | -1.000 R | 7 | +0.255 R |
| B | 5 | -1.000 R | 7 | +0.255 R |
| C | 13 | -0.625 R | 11 | +0.054 R |
| D | 3 | -1.000 R | 6 | +0.465 R |

Fold 2 out-of-sample is stop-dominated for every policy. Fold 3 is a handful of trades. Every instrument-level walk-forward sample is insufficient.

## 5. Aggregate cross-instrument findings

Pooled full-sample comparison:

| Policy | Signal bars | Closed | Win rate | Expectancy R | PF | Avg win R | Avg loss R | 95% CI | Positive instruments | Negative instruments |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |
| A | 129 | 42 | 42.9% | 0.183 | 1.34 | 1.692 | -0.949 | -0.233 to 0.600 | GBP, AUD, CHF, CAD | EUR, JPY |
| B | 120 | 39 | 46.2% | 0.261 | 1.50 | 1.692 | -0.966 | -0.178 to 0.700 | GBP, AUD, CHF, CAD | EUR, JPY |
| C | 189 | 78 | 33.3% | 0.056 | 1.13 | 1.482 | -0.657 | -0.194 to 0.306 | GBP, AUD, CHF | EUR, JPY, CAD |
| D | 98 | 32 | 50.0% | 0.355 | 1.74 | 1.664 | -0.955 | -0.130 to 0.839 | GBP, AUD, CAD | EUR, JPY, CHF |

Leave-one-instrument-out pooled expectancy:

| Omitted | A | B | C | D |
| --- | ---: | ---: | ---: | ---: |
| EUR_USD | 0.260 | 0.329 | 0.100 | 0.468 |
| GBP_USD | 0.096 | 0.156 | -0.048 | 0.154 |
| USD_JPY | 0.298 | 0.403 | 0.074 | 0.503 |
| AUD_USD | 0.103 | 0.185 | -0.002 | 0.276 |
| USD_CHF | 0.177 | 0.275 | 0.057 | 0.462 |
| USD_CAD | 0.171 | 0.227 | 0.163 | 0.297 |

Findings:

- Positive pooled point estimates are not uniform. EUR_USD and USD_JPY are negative for every policy. Policy D is also negative on USD_CHF. Policy C is negative on USD_CAD, with the largest drawdown in this replay at 9.49%.
- Policy A, B, and D stay positive after any single instrument is removed. Omitting GBP_USD or AUD_USD cuts the Policy A point estimate from +0.183 R to about +0.10 R. The positive pooled sign is sensitive to those two books, even though it does not depend on only one of them.
- Policy C pooled expectancy turns negative if GBP_USD or AUD_USD is omitted. That pooled plus sign depends on those two instruments.
- Policy D has the highest pooled point estimate and the smallest sample. GBP_USD Policy D closed 4 trades, all winners. That interval sits above zero only because the sample is tiny.
- Policy C raises signal count and lowers win rate, expectancy, and profit factor. USD_CAD Policy C in-sample is negative with an interval entirely below zero.
- In-sample pooled expectancy is negative for A, B, and C. Out-of-sample pooled expectancy is positive for all four policies, and every pooled out-of-sample interval except Policy C includes zero. Policy C's out-of-sample interval excludes zero while its in-sample result is negative. That split is unstable.
- No policy is ranked superior here. Higher signal count and a higher point-estimate expectancy are not enough. Every pooled interval that could support a replacement still includes zero, or else the in-sample and out-of-sample signs disagree.

## 6. Statistical limitations and confidence intervals

- The stored H1 window is about one month, 18 November through 18 December 2026.
- Per-instrument closed-trade counts are 3 to 19. Almost every instrument sample is below 10 closed trades. Policy C is the only policy with any instrument reaching that floor, and those four books disagree in sign.
- The 95% interval is a normal approximation on closed-trade R values: mean ± 1.96 × sample standard error. It needs at least two closed trades. It treats trades as independent.
- Trades on different pairs overlap in calendar time, so pooled intervals are too narrow.
- One open position blocks later same-direction signals.
- Spread and slippage are constant. They are not historical OANDA spreads.
- The 30-pip stop and 60-pip target belong to the simulator. The classifiers do not emit them.
- No parameter was fit on the out-of-sample windows. The later window still cannot confirm an edge.
- GBP_USD out-of-sample intervals that sit above zero come from 3 or 4 winning trades. Those samples are insufficient.
- USD_JPY and USD_CHF end one hour later than GBP_USD, AUD_USD, and USD_CAD. EUR_USD ends later still. The shared split stops at the earliest common close. Missing later candles were not collected.

## 7. Whether any shadow policy has sufficient evidence for further research

No shadow policy has sufficient evidence to replace Policy A, and none has sufficient evidence to justify a production change.

- Policy A remains the production classifier. Its pooled full-sample result matches Phase 16 and Phase 20. Its interval includes zero. EUR_USD and USD_JPY are negative.
- Policy B is close to A. Its pooled interval includes zero. It does not add availability.
- Policy C increases availability and produces a weaker full-sample result, a negative in-sample result, a larger drawdown, and a pooled sign that disappears when GBP_USD or AUD_USD is removed.
- Policy D has the highest pooled point estimate on 32 trades. Its full-sample and out-of-sample intervals include zero. Fold 2 out-of-sample is −1.000 R. USD_CHF joins EUR_USD and USD_JPY as negative.

Further research on B, C, or D is not justified by this month of stored data. A later research phase would need a longer stored history under a separate collection authorization. Thresholds should not be retuned on this sample.

## 8. Production safety-state verification

| Check | Result |
| --- | --- |
| `classifyStrategyDecisions` | Unchanged. Two `EMA_TREND` sells still return `NO VALID SIGNAL`. |
| Production imports of `shadowClassifiers` or `multiInstrumentResearch` | None |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `liveTradingEnabled` / `liveTrading` | false |
| `signalEligible` | false |
| `PRACTICE_ORDER_NETWORK_ENABLED` | false |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| Emergency halt | `fail_closed` |
| Candle ledgers | Hashes, sizes, and mtimes unchanged |
| Orders submitted | None |

`resolveCollectionProvider({})` returned `activeProvider=jforex`, `cutover=not_approved`, `ordersEnabled=false`, `liveTradingEnabled=false`. Halt was read from `data/tradexa-demo.db` with `readEmergencyHalt`.

## 9. Recommended next step

1. Leave Policy A in production. Do not activate B, C, or D.
2. Keep the Phase 20 H1/H4 close-time alignment.
3. Keep RSI 30/70, MACD 12/26/9, EMA 20/50/200, and the current confirmation rule unchanged.
4. If a later phase wants more evidence, collect a longer stored history under a separate authorization. Do not retune on this month.
5. Keep execution closed, halt fail-closed, provider `jforex`, and cutover `not_approved`.

This phase stops after the report and tests. No alternative production classifier was activated. No trade was placed.

## Tests and verification

`tests/oanda-multi-instrument-research.test.ts` covers:

- No future H4 candle paired with an earlier H1 close
- Equal H1 and H4 close timestamps kept
- Instrument books isolated
- One chronological split with no bar carried across the cut
- One instrument's policy result independent of another instrument
- Production classifier still rejecting two `EMA_TREND` sells

Focused runs:

- `tests/oanda-multi-instrument-research.test.ts`
- `tests/oanda-h1-h4-alignment.test.ts`
- `tests/oanda-shadow-classifiers.test.ts`
- `tests/jforex-strategy-signals.test.ts`
- `tests/oanda-signal-report.test.ts`
- `tests/multi-pair.test.ts`

Result: 6 files, 28 tests, all passed. `npx tsc --noEmit` passed.

Replay pairing on the six practice ledgers found 0 future H4 pairs. Each instrument book was evaluated on its own candles and its own decisions.

## What changed

Research only, not imported by production:

- `src/oanda/multiInstrumentResearch.ts`

Tests:

- `tests/oanda-multi-instrument-research.test.ts`

Report:

- `PHASE_21_MULTI_INSTRUMENT_ROBUSTNESS_REPORT.md`

`classifyStrategyDecisions` was not edited. No ledger, halt, flag, provider, cutover, risk limit, or strategy parameter was changed.
