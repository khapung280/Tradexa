# PHASE 25 — MONDAY MARKET REOPEN CANDLE RECOVERY

Run window: 2026-12-21 12:02:07–12:04:26 UTC.  
Scope: confirm Monday H1/H4 completion from OANDA timestamps, recover only missing completed EUR/USD Practice candles, then re-evaluate the production signal.  
No order was submitted. Execution stayed disabled. The emergency halt was not cleared. Provider, cutover, strategies, risk limits, and environment variables were not changed. Credential values and account identifiers are omitted.

## Verdict

**RECOVERED_COMPLETED_CANDLES / NO_CONFIRMED_SIGNAL**

Monday reopen candles were complete on OANDA. One bounded `collectOandaForwardCandles()` call appended 14 H1 candles and 3 H4 candles. The production classifier returned `NO VALID SIGNAL` / `no_entries`. `signalEligible` remains false. Overall readiness remains `BLOCKED`.

## 1. Before/after candle timestamps

Preflight clock: `2026-12-21T12:02:39.786Z`.  
Recovery clock: `2026-12-21T12:02:54.826Z`.  
Signal evaluation clock: `2026-12-21T12:03:03.387Z`.

OANDA completion probes used Practice candle timestamps, not local wall time alone:

| Probe | Open | Close | Result |
| --- | --- | --- | --- |
| Latest expected H1 | `2026-12-21T11:00:00.000Z` | `2026-12-21T12:00:00.000Z` | `complete: true` |
| Latest expected H4 | `2026-12-21T08:00:00.000Z` | `2026-12-21T12:00:00.000Z` | `complete: true` |
| Forming H4 | `2026-12-21T12:00:00.000Z` | `2026-12-21T16:00:00.000Z` | HTTP 400, not stored |

| Series | Before | After |
| --- | --- | --- |
| Latest stored H1 open | `2026-12-18T21:00:00.000Z` | `2026-12-21T11:00:00.000Z` |
| Latest stored H4 open | `2026-12-18T20:00:00.000Z` | `2026-12-21T08:00:00.000Z` |
| Aligned H4 used for evaluation | `2026-12-18T16:00:00.000Z` | `2026-12-21T08:00:00.000Z` |

The latest H1 close is `2026-12-21T12:00:00.000Z`. The stored H4 `08:00Z` bar also closes at `12:00Z`, so alignment kept that H4 bar. The forming `12:00Z` H1 and H4 bars were not fetched into the ledger.

## 2. Recovery results and candle counts

`missingCompletedOpens()` listed 14 H1 opens from `2026-12-20T22:00:00.000Z` through `2026-12-21T11:00:00.000Z`, and 3 H4 opens at `00:00Z`, `04:00Z`, and `08:00Z`. One `collectOandaForwardCandles()` call recovered those completed bars. Repeated polling was not used. No bulk download and no continuous collector were started.

| Series | Status | Appended | Duplicates | Candle GETs |
| --- | --- | --- | --- | --- |
| H1 | `APPENDED` | 14 | 0 | included in 17 total |
| H4 | `APPENDED` | 3 | 0 | included in 17 total |

Appended H1 opens: `2026-12-20T22:00Z` through `2026-12-21T11:00Z`.  
Appended H4 opens: `2026-12-21T00:00Z`, `04:00Z`, `08:00Z`.

H1 accepted bars: 533 → 547. H4 accepted bars: 509 → 512. Closed-series checks passed after recovery. Transport used 17 Practice candle GETs only. No order path was requested.

## 3. Five-strategy H1/H4 results

Evaluation used `readOandaSignalReport()` on the recovered ledger. H4 was aligned to the latest H1 close. Incomplete candles were not used. Strategy parameters and the classifier were not changed.

| Strategy | H1 `2026-12-21T11:00Z` | Aligned H4 `2026-12-21T08:00Z` |
| --- | --- | --- |
| EMA_CROSSOVER | NO_SIGNAL | NO_SIGNAL |
| EMA_TREND | NO_SIGNAL | NO_SIGNAL |
| RSI | NO_SIGNAL | NO_SIGNAL |
| MACD | NO_SIGNAL | NO_SIGNAL |
| EMA_RSI | NO_SIGNAL | NO_SIGNAL |

Buy / sell / no-signal counts: 0 / 0 / 10.  
Unique buy strategies: none.  
Unique sell strategies: none.  
Confirmed independent entries: none.  
Strategy disagreement: none.  
Timeframe alignment: agreement.

## 4. Final signal verdict and rejection reason

| Field | Value |
| --- | --- |
| Classifier verdict | `NO VALID SIGNAL` |
| Rejection reason | `no_entries` |
| Final status | `NO_CONFIRMED_SIGNAL` |
| Evidence | `EVIDENCE_VALID` |
| Dataset ready | true |
| `signalEligible` | false |
| Eligibility reason | `oanda_signal_not_authorized` |

The production classifier was not changed. Zero entries cannot confirm a signal.

## 5. Quote freshness

One Practice instrument GET and pricing reads were used. Quote age was measured with the post-read clock. Maximum age remains 15 seconds.

| Field | Value |
| --- | --- |
| Bid | 1.07041 |
| Ask | 1.07055 |
| Tradeable | true |
| Bid/ask grid | valid |
| Quote timestamp | `2026-12-21T12:03:26.529Z` |
| Post-read clock | `2026-12-21T12:03:27.380Z` |
| Post-read age | 851 ms |
| Official parser | accepted |
| Freshness | fresh |

A stale quote would still fail closed. This observation was inside 15 seconds.

## 6. Readiness endpoint result

The dashboard was not listening at the start of this phase. It was started only to refresh readiness. `GET /api/oanda-readiness` returned HTTP 200.

| Field | Value |
| --- | --- |
| Generated | `2026-12-21T12:03:27.690Z` |
| Overall readiness | `BLOCKED` |
| Trade ready | false |
| Diagnostic status | `NO_CONFIRMED_SIGNAL` |
| Account | USD NAV 100000 |
| Latest H1 / aligned H4 | `2026-12-21T11:00:00.000Z` / `2026-12-21T08:00:00.000Z` |
| Quote | bid 1.07046, ask 1.0706, age 662 ms, `quoteFresh` true |
| Endpoint `quoteQuality` | `stale` |
| Classifier | `NO VALID SIGNAL` / `no_entries` |
| Halt | `fail_closed` |
| Market-data component | PASS |
| Signal eligibility, risk, provider/cutover, halt, execution | BLOCKED |

Remaining blockers:

- `no_entries`
- `emergency_halt`
- `missing_stop_loss`
- `missing_take_profit`
- `missing_risk_percent`
- `execution_disabled`
- `oanda_signal_not_authorized`
- `cutover_not_approved`
- `practice_order_network_disabled`

The dedicated post-read quote was fresh. The endpoint also reported `quoteFresh=true` and market-data `PASS`. `quoteQuality=stale` is the request-start observation label: the official parser maps a quote timestamp later than that start clock to `stale_quote`. The post-read snapshot did not add `stale_quote` to the remaining blockers. Successful account and quote reads did not mark the system trade-ready.

## 7. Tests and typecheck

```
npx vitest run tests/oanda-forward-collector.test.ts tests/oanda-h1-h4-alignment.test.ts tests/oanda-signal-report.test.ts tests/oanda-practice-readiness-dashboard.test.ts tests/oanda-practice-pricing.test.ts tests/oanda-practice-readiness-report.test.ts
```

Result: 6 files, 49 tests, passed.

```
npx tsc --noEmit
```

Result: passed.

## 8. Ledger integrity

OANDA Practice ledger `output/oanda-practice-candles/eurusd-bid.jsonl`:

| Check | Before | After |
| --- | --- | --- |
| Bytes | 469736 | 477351 |
| SHA-256 | `e122403758d792c7ebbffe1def7ffb668ce60c15f3589efb9fce74389931e554` | `0c76258f56816011ee758f0842c197eb6bb2143b707e33aec0848519fd30f388` |
| Records | 1042 | 1059 |
| H1 / H4 | 533 / 509 | 547 / 512 |

The original 469736-byte prefix is unchanged. After-recovery recheck at `2026-12-21T12:04:26.319Z` confirmed the same after hash and size, zero duplicate opens, zero incomplete candles, and closed-series success. Historical records remain byte-for-byte preserved.

JForex DEMO ledger SHA-256 remained `f0b22be44a51799623590eccdb341d299b71566c3ef4ef502ee9fdd9fdf690b2`.

## 9. Safety-state verification

| Gate | State |
| --- | --- |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `manualDemoExecutionEnabled` | false |
| `liveTradingEnabled` | false |
| `PRACTICE_ORDER_NETWORK_ENABLED` | false |
| Emergency halt | `fail_closed` |
| `signalEligible` | false |
| `signalAuthorized` | false |
| Active provider | `jforex` |
| Cutover | `not_approved` |

Recovery transport was Practice candle GET only. Quote and readiness transport was Practice GET instruments, pricing, account, and transactions only. No order path was requested. Collectors were not started. Environment variables were not changed: `OANDA_ENVIRONMENT=practice`, `OANDA_MARKET_DATA_ENABLED=true`.

## 10. Exact next blocker

The immediate signal blocker is **`no_entries`**. All ten production decisions on the recovered Monday snapshot are `NO_SIGNAL`, so the classifier cannot confirm a BUY or SELL.

The next completed H1 bar is the forming `2026-12-21T12:00Z` candle, which closes at `2026-12-21T13:00Z`. The next completed H4 bar is the forming `2026-12-21T12:00Z` candle, which closes at `2026-12-21T16:00Z`. This phase did not poll for those closes.

Software gates also remain closed: `signalEligible=false`, halt `fail_closed`, execution disabled, cutover `not_approved`, Practice order network disabled.

This phase stopped after one bounded recovery and evaluation. It did not submit a Practice trade, enable execution, or clear the emergency halt.
