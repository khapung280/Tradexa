# OANDA Monday Practice market-reopen recovery

Inspection window: 2026-12-20 22:00–22:03 UTC (Sunday 17:00–17:03 America/New_York; Monday 03:45–03:48 NPT).  
Scope: controlled one-time Practice reopen recovery and five-strategy evaluation.  
Credential values are omitted. No order was submitted. `submitPracticeOrder()` was not invoked. No collector or scheduler was started. The emergency halt was not cleared.

## 1. Preflight configuration

Preflight ran locally before any OANDA request, at 2026-12-20 22:00:34 UTC.

| Check | Observed value |
| --- | --- |
| `OANDA_ENVIRONMENT` | `practice` in process and User env |
| `OANDA_MARKET_DATA_ENABLED` | `true` in process and User env |
| `readOandaConfig()` | ok, environment `practice`, credentials present |
| `MARKET_DATA_PROVIDER` | unset |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| OANDA collector role | `configured_not_active` |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `manualDemoExecutionEnabled` | false |
| `liveTradingEnabled` / `liveTrading` | false |
| `signalEligible` | false |
| Emergency halt | `fail_closed` |
| OANDA ledger | readable; last write 2026-12-18 14:05:55 UTC |

No unexpected configuration was detected. Environment was Practice, so the phase continued to the quote check.

## 2. Fresh quote and market status

OANDA forex is scheduled to reopen Sunday 17:00 America/New_York, which is 2026-12-20 22:00 UTC in EST. Two bounded Practice pricing GETs ran after that clock time.

| Attempt | UTC time | Official parser | `tradeable` | Quote timestamp | Age | 15-second freshness |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-20 22:00:47 | `not_tradeable` | false | 2026-12-18 21:59:05 UTC | 172901908 ms | fail |
| 2 | 2026-12-20 22:02:30 | `not_tradeable` | false | 2026-12-18 21:59:05 UTC | 173005536 ms | fail |

Returned book on both attempts, from the pricing payload:

| Field | Value |
| --- | --- |
| Bid | 1.06657 |
| Ask | 1.06675 |
| Mid | 1.06666 |
| Spread | 0.00018 (1.8 pips) |
| Tradeable | false |

`readPracticeEurUsdPrice()` rejected the quote as `not_tradeable` before accepting bid/ask or applying the 15-second gate. The payload timestamp is the Friday session close, not a Sunday reopen tick. Account summary GET succeeded in the same window, so this is a closed or not-yet-tradeable Practice quote, not a credential or host failure.

Phase 2 stop condition was met: market not tradeable and quote stale. Candle recovery did not start.

## 3. Candle recovery results

`collectOandaForwardCandles()` was not called.

| Item | Result |
| --- | --- |
| Recovery pass | not run |
| Reason | quote `not_tradeable` and stale |
| Ledger append | none |
| Historical re-download | none |
| Continuous collector | not started |
| Ledger bytes / mtime after this phase | 464809 / 2026-12-18 14:05:55 UTC, unchanged |

The existing ledger was preserved.

## 4. H1/H4 data integrity

Local validation of the unchanged ledger at 2026-12-20 22:02:45 UTC:

| Series | Accepted bars | Latest completed open | `validateOandaClosedSeries()` | Expected last completed open before the weekend |
| --- | --- | --- | --- | --- |
| H1 | 525 | 2026-12-18 13:00 UTC | ok | 2026-12-18 21:00 UTC |
| H4 | 506 | 2026-12-18 08:00 UTC | ok | 2026-12-18 20:00 UTC |

Integrity of the stored series:

- Duplicate candles: none detected
- Out-of-order timestamps: none detected
- Incomplete candles: none detected; both latest bars are completed relative to inspection time
- Internal missing intervals: none; both series are contiguous
- Trailing freshness hole remains: H1 is missing 2026-12-18 14:00–21:00 UTC; H4 is missing 2026-12-18 12:00, 16:00, and 20:00 UTC

The stored history is internally valid and still behind the Friday close. Dataset readiness is true. `signalEligible` remains false with reason `oanda_signal_not_authorized`.

## 5. Five-strategy evaluation

The existing engine evaluated the unchanged ledger. Strategy parameters were not modified.

Latest evaluated bars: H1 2026-12-18 13:00 UTC, H4 2026-12-18 08:00 UTC.

| Strategy | H1 decision | H1 original | H4 decision | H4 original |
| --- | --- | --- | --- | --- |
| EMA_CROSSOVER (20/50) | HOLD / NO_SIGNAL | hold | HOLD / NO_SIGNAL | hold |
| EMA_TREND (20/50/200) | HOLD / NO_SIGNAL | flat | SELL | sell |
| RSI14 (30/70) | HOLD / NO_SIGNAL | hold | HOLD / NO_SIGNAL | hold |
| MACD (12/26/9) | HOLD / NO_SIGNAL | hold | HOLD / NO_SIGNAL | hold |
| EMA_RSI | HOLD / NO_SIGNAL | hold | HOLD / NO_SIGNAL | hold |

H1 and H4: no opposing BUY versus SELL entries. H1 has no entry. H4 has one EMA_TREND sell. Market intelligence reports a mixed regime: H1 flat, H4 down. Classifier `timeframeAlignment` is `agreement` because only one sell direction is present.

These decisions are from Friday bars that stop before the session close. They are not a post-reopen evaluation.

## 6. Final signal classification

| Field | Value |
| --- | --- |
| Classifier verdict | `NO VALID SIGNAL` |
| Classifier reason | `ema_trend_only` |
| Final status | `NO_CONFIRMED_SIGNAL` |
| Evidence status | `EVIDENCE_VALID` |
| Buy count | 0 |
| Sell count | 1 |
| No-signal count | 9 |

Exact reason: EMA_TREND is the only contributing strategy. H1 is `NO_TREND_SIGNAL` (`flat`). H4 is `CONTINUOUS_TREND_SELL`. One strategy on two timeframes is not two independent confirmations. `classifyStrategyDecisions()` returns `NO VALID SIGNAL` because there is a single entry with hold/flat present, and because every entry is EMA_TREND.

No signal was invented.

## 7. Account and risk assessment

Practice account GET at 2026-12-20 22:02:46 UTC succeeded.

| Field | Value |
| --- | --- |
| Currency | USD |
| NAV | 100000 |
| Balance | 100000 |
| Unrealized P/L | 0 |
| Margin used | 0 |
| Margin available | 100000 |
| Open EUR/USD trades | 0 |
| Daily loss | 0 USD, UTC-day range complete |
| Quote freshness | stale; official quote rejected `not_tradeable` |
| Spread on rejected payload | 1.8 pips |
| Max risk | 2% |
| Max lots | 2 |
| Max daily loss | 100 |
| Margin safety factor | 2.0 |
| Max projected margin utilization | 25% |
| Projected margin | not available; no confirmed candidate, no accepted live quote, no stop/target package |

Daily loss is under the 100-unit cap. Open positions are zero. Those inputs do not authorize a trade.

## 8. Emergency halt status

`readEmergencyHalt()` returned `fail_closed`. `data/tradexa-demo.db` was unchanged (98304 bytes, last write 2026-11-20 12:05:14 UTC). The halt was not cleared or modified.

## 9. Execution safety verification

| Gate | Observation |
| --- | --- |
| Live trading | disabled |
| Practice order submission | not attempted |
| `submitPracticeOrder()` | not invoked, per this phase restriction |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| Source proof | `submitPracticeOrder()` returns `EXECUTION_DISABLED` with `transportCalls: 0` |
| Provider switch | none; active provider remains `jforex` |
| Cutover | `not_approved` |
| Transport methods used | GET only: instruments, pricing, summary, transactions |
| Order POST | none |

## 10. Tests and typecheck results

Focused tests:

```
npx vitest run tests/oanda-market-data.test.ts tests/oanda-practice-read.test.ts tests/oanda-practice-pricing.test.ts tests/oanda-practice-execution.test.ts tests/oanda-forward-collector.test.ts tests/oanda-ledger.test.ts tests/oanda-signal-report.test.ts tests/oanda-decision-aggregate.test.ts
```

Result: 8 files passed, 57 tests passed.

Typecheck: `npx tsc --noEmit` exit code 0.

## 11. Remaining blockers

1. Practice EUR/USD quote is `not_tradeable`. Both post-reopen reads returned the Friday 2026-12-18 21:59:05 UTC book with `tradeable: false`.
2. The quote is stale against the 15-second requirement.
3. Candle recovery was not run, so the OANDA ledger is still behind the Friday close.
4. Five-strategy result remains `NO_CONFIRMED_SIGNAL` (`ema_trend_only`) on pre-close Friday bars.
5. `signalEligible` remains false.
6. Emergency halt remains `fail_closed`.
7. Order execution remains disabled.
8. Active provider remains JForex; cutover remains `not_approved`.

## 12. Final readiness

**BLOCKED**

Fresh tradeable market data was not obtained. Candle recovery was correctly withheld. The five-strategy evaluation on the existing ledger is genuine and remains `NO_CONFIRMED_SIGNAL`. All trading execution controls remain closed.

This phase stops here. No order was submitted.
