# PHASE 26 — LATEST OANDA SIGNAL RE-EVALUATION

Run window: 2026-12-21 12:06:13–12:07:29 UTC.  
Scope: inspect the EUR/USD Practice ledger, recover only newly completed H1/H4 candles if any exist, then re-evaluate the production signal.  
No order was submitted. Execution stayed disabled. The emergency halt was not cleared. Provider, cutover, strategies, risk limits, and environment variables were not changed. Credential values and account identifiers are omitted.

## Verdict

**WAITING_FOR_NEXT_COMPLETED_CANDLE / NO_CONFIRMED_SIGNAL**

No newly completed H1 or H4 candle existed at inspection time. One `collectOandaForwardCandles()` call returned `NO_NEW_COMPLETED_CANDLES` and made no candle GET. The ledger was not written. The production signal remains the Phase 25 Monday snapshot: `NO VALID SIGNAL` / `no_entries`. `signalEligible` remains false. Overall readiness remains `BLOCKED`.

## 1. Preflight

UTC clock at inspection start: `2026-12-21T12:06:13.465Z`.  
Preflight evaluation clock: `2026-12-21T12:06:43.869Z`.

Practice read-only config was valid: `OANDA_ENVIRONMENT=practice`, `OANDA_MARKET_DATA_ENABLED=true`. Halt was `fail_closed`. Provider stayed `jforex`. Cutover stayed `not_approved`. `PRACTICE_ORDER_NETWORK_ENABLED` stayed false.

Ledger before recovery:

| Check | Value |
| --- | --- |
| Path | `output/oanda-practice-candles/eurusd-bid.jsonl` |
| Bytes | 477351 |
| SHA-256 | `0c76258f56816011ee758f0842c197eb6bb2143b707e33aec0848519fd30f388` |
| Records | 1059 |
| H1 / H4 accepted bars | 547 / 512 |
| Latest stored H1 open | `2026-12-21T11:00:00.000Z` |
| Latest stored H4 open | `2026-12-21T08:00:00.000Z` |
| Aligned H4 | `2026-12-21T08:00:00.000Z` |

OANDA completion probes used Practice candle timestamps:

| Probe | Open | Close | Result |
| --- | --- | --- | --- |
| Latest stored / expected H1 | `2026-12-21T11:00:00.000Z` | `2026-12-21T12:00:00.000Z` | `complete: true` |
| Latest stored / expected H4 | `2026-12-21T08:00:00.000Z` | `2026-12-21T12:00:00.000Z` | `complete: true` |
| Forming H1 | `2026-12-21T12:00:00.000Z` | `2026-12-21T13:00:00.000Z` | HTTP 400, not stored |
| Forming H4 | `2026-12-21T12:00:00.000Z` | `2026-12-21T16:00:00.000Z` | HTTP 400, not stored |

`missingCompletedOpens()` returned no eligible H1 or H4 opens.

## 2. Candle recovery

Recovery clock: `2026-12-21T12:06:59.705Z`.

One bounded `collectOandaForwardCandles()` call was made. Both timeframes returned `NO_NEW_COMPLETED_CANDLES`. No historical download, bulk fetch, or repeated poll was used.

| Series | Status | Appended | Duplicates | Candle GETs |
| --- | --- | --- | --- | --- |
| H1 | `NO_NEW_COMPLETED_CANDLES` | 0 | 0 | 0 |
| H4 | `NO_NEW_COMPLETED_CANDLES` | 0 | 0 | 0 |

Recovery transport calls: 0. Order transport: none.

| Series | Before | After |
| --- | --- | --- |
| Latest stored H1 open | `2026-12-21T11:00:00.000Z` | `2026-12-21T11:00:00.000Z` |
| Latest stored H4 open | `2026-12-21T08:00:00.000Z` | `2026-12-21T08:00:00.000Z` |
| Aligned H4 used for evaluation | `2026-12-21T08:00:00.000Z` | `2026-12-21T08:00:00.000Z` |

The forming `2026-12-21T12:00Z` H1 bar completes at `13:00Z`. The forming `12:00Z` H4 bar completes at `16:00Z`. Those incomplete bars were not fetched into the ledger.

## 3. Signal evaluation

Evaluation clock: `2026-12-21T12:06:59.999Z`.  
`readOandaSignalReport()` used the unchanged ledger. H4 was aligned to the latest H1 close. Production strategy logic and thresholds were not changed. The production RSI strategy id is `RSI` and uses RSI14.

| Strategy | H1 `2026-12-21T11:00Z` | Aligned H4 `2026-12-21T08:00Z` |
| --- | --- | --- |
| EMA_CROSSOVER | NO_SIGNAL | NO_SIGNAL |
| EMA_TREND | NO_SIGNAL | NO_SIGNAL |
| RSI14 (`RSI`) | NO_SIGNAL | NO_SIGNAL |
| MACD | NO_SIGNAL | NO_SIGNAL |
| EMA_RSI | NO_SIGNAL | NO_SIGNAL |

Buy / sell / no-signal counts: 0 / 0 / 10.  
Unique buy strategies: none.  
Unique sell strategies: none.  
Strategy agreement: all ten decisions `NO_SIGNAL`.  
Timeframe alignment: agreement.  
Latest H1 close `12:00Z` equals aligned H4 close `12:00Z`.

## 4. Final classifier verdict

| Field | Value |
| --- | --- |
| Classifier verdict | `NO VALID SIGNAL` |
| Rejection reason | `no_entries` |
| Final status | `NO_CONFIRMED_SIGNAL` |
| Evidence | `EVIDENCE_VALID` |
| Dataset ready | true |
| `signalEligible` | false |
| Eligibility reason | `oanda_signal_not_authorized` |

Zero entries cannot confirm a signal.

## 5. Quote freshness

One Practice instrument GET and pricing reads were used. The 15-second freshness limit was preserved. Quote age for the observation was measured with the post-read clock.

| Field | Value |
| --- | --- |
| Bid | 1.07050 |
| Ask | 1.07065 |
| Tradeable | true |
| Bid/ask grid | valid |
| Quote timestamp | `2026-12-21T12:07:09.395Z` |
| Post-read clock | `2026-12-21T12:07:10.879Z` |
| Post-read age | 1484 ms |
| Observation validity | valid |
| Freshness | fresh |

A second official parser call used a clock captured before that pricing GET returned. That later quote timestamp was treated as `stale_quote` by the request-start comparison. The observation itself remained inside 15 seconds. A genuinely stale quote would still fail closed.

## 6. Readiness endpoint

`GET /api/oanda-readiness` on the running dashboard returned HTTP 200.

| Field | Value |
| --- | --- |
| Generated | `2026-12-21T12:07:11.249Z` |
| Overall readiness | `BLOCKED` |
| Trade ready | false |
| Diagnostic status | `NO_CONFIRMED_SIGNAL` |
| Account | USD NAV 100000 |
| Latest H1 / aligned H4 | `2026-12-21T11:00:00.000Z` / `2026-12-21T08:00:00.000Z` |
| Quote | bid 1.0705, ask 1.07064, age 169 ms, `quoteFresh` true |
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

Stop-loss, take-profit, and risk-percent inputs remain missing. The endpoint `quoteQuality=stale` is the request-start observation label. The post-read snapshot reported `quoteFresh=true` and did not add `stale_quote` to the remaining blockers. Successful account and quote reads did not mark the system trade-ready.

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
| Bytes | 477351 | 477351 |
| SHA-256 | `0c76258f56816011ee758f0842c197eb6bb2143b707e33aec0848519fd30f388` | same |
| Records | 1059 | 1059 |
| H1 / H4 | 547 / 512 | 547 / 512 |

After-recovery recheck at `2026-12-21T12:07:29.585Z` confirmed the same hash and size, byte-for-byte unchanged file, historical prefix preserved, zero duplicate opens, zero incomplete candles, and closed-series success.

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

Recovery made zero transport calls. Preflight completion probes were Practice candle GETs only. Quote and readiness transport was Practice GET instruments, pricing, account, and transactions only. Order transport calls: 0. Collectors were not started. Environment variables were not changed.

## 10. Exact next blocker

The immediate candle blocker is **no newly completed candle**. The forming `2026-12-21T12:00Z` H1 bar completes at `2026-12-21T13:00Z`. Until that bar is complete, the Monday `11:00Z` / `08:00Z` signal snapshot cannot be refreshed.

The current signal blocker remains **`no_entries`**. Software gates also remain closed: missing stop/target/risk inputs, `signalEligible=false`, halt `fail_closed`, execution disabled, cutover `not_approved`, Practice order network disabled.

This phase stopped after one bounded recovery attempt and evaluation. It did not poll for the 13:00Z close, submit a Practice trade, enable execution, or clear the emergency halt.
