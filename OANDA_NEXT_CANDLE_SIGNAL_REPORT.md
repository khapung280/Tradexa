# OANDA next completed H1/H4 signal re-evaluation

Run window: 2026-12-20 22:16:39–22:16:45 UTC.  
Scope: fresh Practice quote, then append only newly completed H1/H4 candles if any exist.  
No order was submitted. Execution stayed disabled. The ledger was not changed. Credential values are omitted.

## 1. Preflight status

| Check | Observed value |
| --- | --- |
| `OANDA_ENVIRONMENT` | `practice` |
| `OANDA_MARKET_DATA_ENABLED` | `true` |
| `readOandaConfig()` | ok, environment `practice`, credentials present |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| Emergency halt | `fail_closed` |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| `ordersEnabled` / `liveTradingEnabled` | false / false |

No unexpected configuration change was detected.

## 2. Accepted quote details

Bounded retry used `readPracticeEurUsdPrice()` with a maximum of 5 attempts and about 2 seconds between attempts. Freshness used the existing parser and `QUOTE_MAX_AGE_MS = 15000`.

| Attempt | Request start UTC | Quote timestamp | Bid | Ask | Spread | Tradeable | Age | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-20 22:16:39.256 | 2026-12-20 22:16:39.438200263 UTC | 1.06702 | 1.06750 | 4.8 pips | true | -182 ms | `stale_quote` because quote time was after request-start `nowMs` |
| 2 | 2026-12-20 22:16:42.276 | 2026-12-20 22:16:40.601006003 UTC | 1.06703 | 1.06751 | 4.8 pips | true | 1675 ms | accepted |

Accepted quote:

| Field | Value |
| --- | --- |
| Bid | 1.06703 |
| Ask | 1.06751 |
| Timestamp | 2026-12-20 22:16:40.601006003 UTC |
| Age | 1675 ms |
| Tradeable | true |
| Spread | 4.8 pips |

`validatePracticeBidAsk()` passed. No spread cap was invented. Attempt 1 was not treated as fresh.

## 3. Newly appended candle counts

Inspection at 2026-12-20 22:16:42.565 UTC:

| Series | Latest stored completed open | Next completed open that would be eligible | Newly completed opens available |
| --- | --- | --- | --- |
| H1 | 2026-12-18 21:00 UTC | Sunday 2026-12-20 22:00 UTC, which completes at 23:00 UTC | none |
| H4 | 2026-12-18 20:00 UTC | Monday 2026-12-21 00:00 UTC, which completes at 04:00 UTC | none |

The Sunday 22:00 UTC H1 candle was still forming. Weekend H4 opens after Friday 20:00 UTC remain inside the OANDA New York close until Monday 00:00 UTC.

`collectOandaForwardCandles()` was not called. Newly appended H1 count: 0. Newly appended H4 count: 0. Ledger bytes and mtime were unchanged: 469736 bytes, last write 2026-12-20 22:15:02 UTC.

Status: **WAITING_FOR_NEXT_COMPLETED_CANDLE**

## 4. H1/H4 timestamps and data integrity

| Series | Accepted bars | Latest completed open | `validateOandaClosedSeries()` |
| --- | --- | --- | --- |
| H1 | 533 | 2026-12-18 21:00 UTC | ok |
| H4 | 509 | 2026-12-18 20:00 UTC | ok |

| Check | Result |
| --- | --- |
| Duplicate candles | none |
| Missing intervals | none in the stored series |
| Incomplete candles | none stored; the current Sunday H1 is forming and was not appended |
| Timestamp ordering | contiguous through the Friday close |
| Existing records preserved | yes; ledger prefix and file were unchanged |

## 5. Five-strategy decisions

Evaluation used the latest validated stored candles. Strategy parameters were not changed.

### H1 — 2026-12-18 21:00 UTC

| Strategy | Decision | Reasoning |
| --- | --- | --- |
| EMA_CROSSOVER (20/50) | HOLD | No EMA20/EMA50 cross. Previous and current EMA20−EMA50 differences are both negative. |
| EMA_TREND (20/50/200) | SELL | Continuous bearish stack: EMA20 < EMA50 < EMA200 and close < EMA20. |
| RSI14 (30/70) | HOLD | RSI14 did not cross up through 30 or down through 70. |
| MACD (12/26/9) | HOLD | MACD did not cross its signal line. |
| EMA_RSI | HOLD | EMA/RSI entry conditions were not met. |

### H4 — 2026-12-18 20:00 UTC

| Strategy | Decision | Reasoning |
| --- | --- | --- |
| EMA_CROSSOVER (20/50) | HOLD | No EMA20/EMA50 cross. Previous and current EMA20−EMA50 differences are both negative. |
| EMA_TREND (20/50/200) | SELL | Continuous bearish stack: EMA20 < EMA50 < EMA200 and close < EMA20. |
| RSI14 (30/70) | HOLD | RSI14 did not cross up through 30 or down through 70. |
| MACD (12/26/9) | HOLD | MACD did not cross its signal line. |
| EMA_RSI | HOLD | EMA/RSI entry conditions were not met. |

H1 and H4 EMA_TREND both sell. There is no BUY versus SELL disagreement. These decisions are unchanged from the Friday-close recovery because no newer completed candle exists yet.

## 6. Final signal classification

| Field | Value |
| --- | --- |
| Classifier verdict | `NO VALID SIGNAL` |
| Classifier reason | `ema_trend_only` |
| Final status | `NO_CONFIRMED_SIGNAL` |
| Evidence status | `EVIDENCE_VALID` |
| Buy count | 0 |
| Sell count | 2 |
| No-signal count | 8 |

EMA_TREND is the only contributing strategy. One strategy on two timeframes is not two independent confirmations.

## 7. Final safety check

| Field | Value |
| --- | --- |
| Account NAV | 100000 USD |
| Daily loss | 0 USD, UTC-day range complete |
| Open trades | 0 |
| Quote freshness | accepted age 1675 ms, within 15 seconds |
| Signal classification | `NO_CONFIRMED_SIGNAL` |
| Emergency halt | `fail_closed` |
| Execution authorization | `orderAuthorized: false`, `executionAvailable: false`, `PRACTICE_ORDER_NETWORK_ENABLED: false` |
| `signalEligible` | false, `oanda_signal_not_authorized` |
| Provider / cutover | `jforex` / `not_approved` |

The halt was not cleared. Execution was not enabled. No order was submitted.

## 8. Remaining safety blockers

1. No newly completed H1/H4 candle is available yet. Next H1 completion is 2026-12-20 23:00 UTC.
2. Final signal remains `NO_CONFIRMED_SIGNAL` (`ema_trend_only`).
3. `signalEligible` remains false.
4. Emergency halt remains `fail_closed`.
5. Order execution remains disabled.
6. Active provider remains JForex; cutover remains `not_approved`.

## Verdict

**WAITING_FOR_NEXT_COMPLETED_CANDLE**

A fresh tradeable quote was obtained. The ledger was left unchanged because no new completed H1 or H4 candle exists. This phase stops after the report.
