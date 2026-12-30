# PHASE 36 — Trader-Scanner Final Acceptance & Production Readiness Audit

Run window: 2026-12-21 16:20–16:23 UTC.  
Scope: final end-to-end acceptance of the existing Trader-Scanner for read-only US stock research and watchlist scanning.  
This is not authorization for automated trading or stock execution. No stock order was submitted. Forex strategies, OANDA configuration, risk limits, execution, and the emergency halt were not changed. Production detection thresholds were not changed. The experimental flag-continuation filter was not promoted. No paid subscription was purchased. `.env` was not modified or committed. No API key or secret was printed, logged, or written to this report. Fixture candles were not presented as live market data.

## 1. Final acceptance decision

**ACCEPTED_FOR_READ_ONLY_RESEARCH**

The Trader-Scanner is development-complete for read-only US stock research and watchlist scanning on the configured 20-stock starter universe. Live Alpaca IEX daily OHLCV was fetched, the four production strategies ran on completed candles, and the dashboard reported provider status, freshness, rejection reasons, and isolated experimental calibration. Orders, execution, and live trading stayed off.

This decision does not claim profitable trading performance or proven predictive accuracy. A scanner match remains a research watchlist result, not a BUY or SELL recommendation.

## 2. Previous phase verification

Previous reports were rechecked against the current `src/trader-scanner/` implementation and tests. Earlier claims were not accepted without that check.

| Phase | Report claim | Recheck result |
| --- | --- | --- |
| 31 | MVP implemented; live provider unavailable | Module, four detectors, fixture tests, and dashboard section are present. Live unavailability was true at that time. Phase 31 described flag continuation as part of detection; the current production detector still scores continuation without requiring it for a match. |
| 32 | Provider integrated; credentials unset; live fetch not run | Alpaca IEX adapter is GET-only against `https://data.alpaca.markets`. Credential-unset status was true at that time. |
| 33 | Credentials missing; IEX fetch not run | Accurate for that run window. |
| 33B | Live IEX operational; 20/20 scanned; `NO_SETUP_FOUND` | Rechecked live. Still operational. Latest completed candle remains `2026-12-18T05:00:00.000Z` during the open 2026-12-21 session. |
| 34 | Real IEX detection validated; 83 completed bars; `NO_SETUP_FOUND` | Rechecked. 20/20 symbols still return 83 completed bars. Current scan is still `NO_SETUP_FOUND`. |
| 35 | Production rules unchanged; experimental continuation filter isolated | Rechecked. `DEFAULT_TRADER_SCANNER_RULES` and detector hashes match Phase 35. Experimental status remains `isolated_not_promoted`. Dashboard calibration still shows baseline 20 / 35 / 10 / 38 historical detections and experimental 20 / 9 / 2 / 38. |

Implementation inspected:

- `src/trader-scanner/config.ts`
- `src/trader-scanner/strategies/breakout.ts`, `flag.ts`, `oversoldBounce.ts`
- `src/trader-scanner/scan.ts`, `evaluate.ts`, `dashboard.ts`, `experimental.ts`, `calibration.ts`, `replay.ts`
- `src/trader-scanner/provider/alpaca.ts`, `select.ts`, `normalize.ts`, `fixture.ts`, `unavailable.ts`
- `src/stocks/config/alpaca.ts`
- `src/web/api.ts`, `src/web/server.ts`, `src/web/public/app.js`

Production scan results come from `evaluateTraderScannerStrategies`. Experimental evaluation is used only by calibration.

## 3. Live data status

Secret values were not printed. Presence and format were checked only.

| Check | Result |
| --- | --- |
| `ALPACA_API_KEY_ID` present | Yes |
| `ALPACA_API_SECRET_KEY` present | Yes |
| Key and secret pattern valid | Yes |
| `ALPACA_MARKET_DATA_ENABLED` exactly `true` | Yes |
| `readStockMarketDataConfig` | `ok: true`, feed `iex` |
| Authenticated IEX requests | HTTP 200 |
| Feed on recorded requests | `iex` only |
| Historical daily OHLCV | Fetched for all 20 symbols |
| Completed candles only | Yes. Current-session bars were dropped. |
| Latest completed candle | `2026-12-18T05:00:00.000Z` |
| Daily freshness | `fresh` |
| Fixture data labeled live | No. Evaluation source was `alpaca_iex`. |
| Orders / execution / live trading | false / false / false |

The live dashboard scan recorded 1 multi-symbol bars request and 20 quote requests. Calibration reused the same provider cache for that `nowMs`.

Stale quotes were reported, not hidden. On the acceptance fetch, 18 quotes were stale and 2 were fresh versus the 15-second quote window. Later dashboard refreshes reported between 17 and 19 stale quotes. Daily scanning continued. No quote price was invented.

## 4. 20-stock universe scan result

Configured starter universe: 10 NASDAQ names and 10 NYSE names. ETFs remain excluded. Exchange labels are the configured listing, not a live exchange lookup.

| Item | Result |
| --- | --- |
| Universe size | 20 |
| Symbols fetched | 20 |
| Symbols scanned | 20 |
| NASDAQ filter | 10 fetched, 10 scanned, exchange `NASDAQ` only |
| NYSE filter | 10 fetched, 10 scanned, exchange `NYSE` only |
| Completed bars per symbol | 83 |
| All returned candles complete | Yes |
| Source | `alpaca_iex` |
| Valid setups | 0 |
| Scan status | `NO_SETUP_FOUND` |

Current production rejections on the latest completed close:

| Strategy | Scanned | Matched | Rejection reasons |
| --- | ---: | ---: | --- |
| Breakout | 20 | 0 | `no_breakout` 18, `relative_volume_unconfirmed` 2 |
| Bull Flag | 20 | 0 | `impulse_too_weak` 18, `flag_range_invalid` 2 |
| Bear Flag | 20 | 0 | `impulse_too_weak` 16, `flag_range_invalid` 4 |
| Oversold Bounce | 20 | 0 | `rsi_not_oversold` 20 |

`NO_SETUP_FOUND` is a completed live scan with no matching setup. It is not `DATA_UNAVAILABLE`.

## 5. Four strategy acceptance results

Production thresholds remain:

| Rule | Value |
| --- | --- |
| Minimum completed daily bars | 30 |
| Breakout lookback | 20 |
| Breakout relative volume | 1.5 |
| Flag pole bars | 10 |
| Flag bars | 5 |
| Flag minimum impulse | 8% |
| Flag maximum range | 6% |
| Flag maximum retrace | 50% |
| RSI period | 14 |
| RSI oversold | strictly below 30 |
| Stale daily max age | 4 days |
| Stale quote max age | 15,000 ms |

Detector hashes matched Phase 35:

| File | SHA-256 |
| --- | --- |
| `src/trader-scanner/config.ts` | `a9c4926e5e7c2005272dfefa1b4d8ff45d9aa7d4a754773caada3271e6abea84` |
| `src/trader-scanner/strategies/breakout.ts` | `9b1769a09d8d405ac36d38068006fd02862d752b2a14eb10c8b0b086a62fea90` |
| `src/trader-scanner/strategies/flag.ts` | `ac0795c5de815698ced07f80a8853b5f7aec67ebd2805713d763a2db5fd91f80` |
| `src/trader-scanner/strategies/oversoldBounce.ts` | `f436433abfd8df484f29e5bb3e395f49bcdedd29e6d49c14c4f5fb62631a9cff` |

### Breakout

Accepted. Resistance is the highest high of the previous 20 completed candles. A wick above resistance without a strictly higher close is `false_breakout`. A confirmed close still requires relative volume of at least 1.5. Missing volume is rejected. Invalidation is resistance. Live scan: 18 names had no close above resistance; 2 closed above resistance and failed the 1.5 volume gate.

### Bull Flag

Accepted with the documented production limitation. Impulse, consolidation range, retrace, and pullback boundary are enforced. Invalidation is the flag low. Continuation is scored and is not required for a production match. The experimental filter rejects unconfirmed continuation and remains isolated.

### Bear Flag

Accepted with the same continuation limitation, mirrored. Impulse must be at most -8%. Invalidation is the flag high. Downside continuation is scored and is not required for a production match.

### Oversold Bounce

Accepted. RSI(14) uses the existing Wilder calculation. Previous RSI must be strictly below 30. Reversal requires a strictly higher close. Stabilization requires holding the prior low or closing above the open. An RSI-only decline is `falling_without_reversal`. Volume confirmation is optional in production. Live scan: all 20 names failed `rsi_not_oversold`.

Heuristic scores are labeled as not a probability of profit. Experimental results do not enter production `results`. Calibration notes that invalidated-outcome rates are not win rates.

## 6. Dashboard verification

The dashboard was checked in the browser at `http://127.0.0.1:8787` before and after restart.

Trader-Scanner page showed:

- Provider Alpaca, feed `iex`, live data enabled
- Last successful refresh timestamp
- Latest completed candle `2026-12-18T05:00:00.000Z`
- Freshness `fresh` for daily candles
- Symbols fetched 20, scanned 20, valid setups 0, `NO_SETUP_FOUND`
- Strategy-wise counts and rejection reasons
- Rejected-evaluation explanations, including satisfied and missing conditions
- Scan issues listing stale quotes
- Experimental calibration separated from production results, status `isolated_not_promoted`, production promoted false
- Empty results state: `No rows.`
- Orders false, execution false, live false
- Note that heuristic scores are not a probability of profit

`GET /api/trader-scanner` returned 200. `POST /api/trader-scanner` returned 405 and stated that no order was sent.

Forex dashboard pages remained available. Overview loaded as a read-only operational view with orders off. OANDA readiness loaded as `BLOCKED`, with provider `jforex`, cutover `not_approved`, halt `fail_closed`, and practice order network false.

## 7. Reliability and failure-test results

The scanner fails closed and does not invent candles or setups.

| Case | Result |
| --- | --- |
| Missing credentials | `missing_credentials`, `DATA_UNAVAILABLE`, no results |
| Disabled provider / enable flag not exactly `true` | `stock_data_disabled`, no live scan |
| Invalid credentials | `invalid_credentials`, no results |
| Invalid live credentials at HTTP layer | 401 `auth_rejected`; 403 `auth_or_subscription_rejected`; no fixture fallback |
| Rate limit then recovery | 429 retried; pagination completed |
| Rate-limit exhaustion | 3 attempts, then `rate_limited` |
| Provider timeout / transport throw | Retried, then `timeout`; scan issues recorded; no results |
| API 500 | `provider_error`; dashboard `DATA_UNAVAILABLE` |
| Missing volume | `missing_volume`; volume confirmation not assumed |
| Stale quotes | `stale_quote` recorded; daily scan continued |
| Stale daily candles | `stale_data`; symbol not scanned |
| Incomplete candles | Dropped by the adapter; incomplete completion rejected by validation |
| Duplicate candles | `duplicate_candles` |
| Invalid symbols | `invalid_symbol` |
| Insufficient history | `insufficient_history` |
| Partial multi-symbol response | Present symbol scanned; missing symbol `missing_history` |
| Cache reuse | Second read of the same symbol did not issue another bars request |
| Dashboard restart and `.env` reload | After restart, live IEX scan again returned 20/20 and `NO_SETUP_FOUND` |

The Alpaca fetch transport has no explicit timeout. A hung request would rely on the runtime fetch behavior. Transport throws are retried twice and then fail closed.

## 8. Full test and build results

Focused Trader-Scanner tests:

```
npx vitest run tests/trader-scanner.test.ts tests/trader-scanner-provider.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-scanner-detection-validation.test.ts tests/trader-scanner-calibration.test.ts tests/trader-scanner-acceptance.test.ts
```

Result: 6 files, 36 tests, passed.

Phase 36 added `tests/trader-scanner-acceptance.test.ts` for previously uncovered failure cases: invalid credentials, timeout, rate-limit exhaustion, partial multi-symbol responses, cache reuse, and experimental isolation from production dashboard results. Production scanner code was not refactored.

Full project suite:

```
npm test
```

Result: 148 files, 1,195 tests. 1,191 passed. 4 failed.

The 4 failures were 5-second timeouts, not assertion mismatches:

- `tests/jforex-demo-signal-panel.test.ts`: `shows a sell candidate only from the existing evaluator`
- `tests/jforex-demo-signal-panel.test.ts`: `does not turn a standing trend into a candidate`
- `tests/oanda-h1-h4-alignment.test.ts`: `evaluates the report and scanner on the H4 candle closed by the latest H1 close`
- `tests/oanda-h1-h4-alignment.test.ts`: `keeps the H4 candle when its close equals the latest H1 close`

Those two files were rerun in isolation: 2 files, 18 tests, passed. The full-suite timeouts are reported here and were not treated as Trader-Scanner failures.

```
npx tsc --noEmit
```

Exit code 0.

```
npm run build
```

Exit code 0.

Git diff review: Phase 36 added the acceptance test and this report. Production thresholds, detectors, Forex strategies, risk limits, and OANDA execution files were not edited in this phase. The working tree remains dirty from earlier work. `.env` is gitignored and is not tracked.

## 9. Forex/OANDA regression audit

Protected hashes matched the Phase 35 baseline:

| File | SHA-256 |
| --- | --- |
| `src/backtest/strategies.ts` | `54e224089e00a60e93d0ff0bfa1ed13c78af023be063dbf55051761d40f17123` |
| `src/risk/limits.ts` | `bc044d4454bac3c7baa7f1f2657b3ba747b2b3e976fb299f1cb462eb9eee9a62` |
| `src/risk/calculate.ts` | `03def1e19cb0562c6bae9117066f4433ce0d8d84948417d7a3ed426222053d2e` |
| `src/oanda/practiceExecution.ts` | `665d64e5ab481f8939f5c0df4ccc7c26d7b21aa88ef157a7f9ffb54a52509f67` |
| `src/analysis/indicators.ts` | `06d54f7141884ca44ea158827f6cc058f8cbe0bce5be27f45c3531cae6cac4a8` |

| Gate | State |
| --- | --- |
| Max risk | 2% |
| Max lots | 2 |
| Max daily loss | 100 |
| Quote max age | 15,000 ms |
| Emergency halt | `fail_closed` |
| Active Forex provider | `jforex` |
| Cutover | `not_approved` |
| `PRACTICE_ORDER_NETWORK_ENABLED` | false |
| Overview orders | false |
| OANDA orders / live / practice network | false / false / false |

## 10. Security and execution safety audit

| Check | Result |
| --- | --- |
| Trader-Scanner order endpoints | None. GET is read-only. POST returns 405. |
| Stock dashboard routes | GET-only. Non-GET returns 405. |
| `STOCK_PAPER_ORDER_SUBMISSION_ENABLED` | false |
| `STOCK_BROKER_EXECUTION_ENABLED` | false |
| Paper submit path | Returns `SUBMISSION_DISABLED`; network not called |
| Automatic trading | Off |
| Broker execution | Off |
| Paid SIP subscription | Not activated. Feed remains `iex`. |
| `.env` committed | No |
| Credentials in dashboard API, logs, or this report | No |
| Fixture data shown as live | No |

The Trader-Scanner adapter allows only `https://data.alpaca.markets` with `feed=iex`. Trading hosts are rejected.

## 11. Remaining limitations

1. Production Bull Flag and Bear Flag detectors can still match without continuation. The experimental continuation filter is isolated and not promoted.
2. Alpaca IEX is single-venue data, about 2.5% of US volume, and is not consolidated SIP coverage.
3. The universe is a 20-name starter list, not full NASDAQ or NYSE coverage.
4. IEX quotes were stale versus the 15-second window on most symbols during this session. Daily scanning still used completed candles.
5. Dashboard calibration uses the production 120-day lookback, 83 completed bars. The Phase 35 365-day window remains research-only.
6. Continuation-confirmed flag samples remain small. This audit does not establish predictive accuracy.
7. Breakout and bounce invalidation levels sit close to the detection area.
8. The Alpaca fetch transport has no explicit timeout.
9. Exchange labels are configured starter-universe labels, not a live listing lookup.
10. Basic IEX historical access is not a substitute for a paid consolidated feed.
11. The full project suite recorded 4 unrelated timeout failures under load; those files passed when rerun alone.
12. No current production setup matched the latest completed close. That is a market-condition result, not evidence of future performance.

## 12. Exact next recommended action

Keep the Trader-Scanner in read-only research use on the current Alpaca IEX configuration. Do not promote the experimental flag-continuation filter, do not loosen production thresholds, and do not enable stock orders or broker execution.

If a later phase is authorized, the next research question is whether the isolated continuation filter should remain experimental after more completed sessions, still without treating any score as a win probability.

Phase 36 stops here. No later phase was started.
