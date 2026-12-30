# OANDA bounded pricing retry and candle recovery

Run window: 2026-12-20 22:14:56–22:15:02 UTC.  
Scope: obtain one fresh Practice EUR/USD quote, then one bounded H1/H4 forward recovery.  
No order was submitted. Execution stayed disabled. Provider, cutover, halt, risk limits, and strategy parameters were not changed. Credential values are omitted.

## 1. Preflight

| Check | Observed value |
| --- | --- |
| `OANDA_ENVIRONMENT` | `practice` |
| `OANDA_MARKET_DATA_ENABLED` | `true` |
| `readOandaConfig()` | ok, environment `practice`, credentials present |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| Emergency halt | `fail_closed` |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| `ordersEnabled` | false |
| `liveTradingEnabled` | false |

Preflight passed. No unexpected configuration was detected.

## 2. Pricing retry attempts

`readPracticeEurUsdPrice()` was used. Maximum attempts allowed: 5. Wait between attempts: about 2 seconds. Freshness rule: existing `parsePracticeEurUsdPrice()` with `QUOTE_MAX_AGE_MS = 15000`. `nowMs` was local UTC at request start.

| Attempt | Request start UTC | Quote timestamp | Bid | Ask | Spread | Tradeable | Age | Official result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-20 22:14:56.753 | 2026-12-20 22:14:55.256578897 UTC | 1.06691 | 1.06739 | 4.8 pips | true | 1497 ms | accepted |

Attempt 1 returned a tradeable quote with age 1497 ms, which is within 15 seconds. The retry loop stopped immediately. Attempts 2–5 were not needed. The accepted snapshot was not an old cached quote.

## 3. Accepted quote and spread validation

| Field | Value |
| --- | --- |
| Bid | 1.06691 |
| Ask | 1.06739 |
| OANDA timestamp | 2026-12-20 22:14:55.256578897 UTC |
| Age | 1497 ms |
| Tradeable | true |
| Spread | 0.00048 (4.8 pips) |

Existing `validatePracticeBidAsk()` passed: bid and ask are positive, `ask >= bid`, and both prices sit on display precision 5. No maximum spread cap is configured, and none was added. The observed 4.8 pip spread is reported for review only.

## 4. Candle recovery details

Because the fresh tradeable quote passed existing checks, exactly one `collectOandaForwardCandles()` pass ran at 2026-12-20 22:14:57.162 UTC. The transport issued GET candle requests only. No scheduler was started.

| Series | Status | Appended | Duplicates | Request window | Latest completed open after recovery |
| --- | --- | --- | --- | --- | --- |
| H1 | `APPENDED` | 8 | 0 | from 2026-12-18 14:00 UTC to 2026-12-20 22:00 UTC exclusive | 2026-12-18 21:00 UTC |
| H4 | `APPENDED` | 3 | 0 | from 2026-12-18 12:00 UTC to 2026-12-20 20:00 UTC exclusive | 2026-12-18 20:00 UTC |

H1 filled the missing Friday opens 14:00 through 21:00 UTC. H4 filled the missing Friday opens 12:00, 16:00, and 20:00 UTC. Weekend opens were skipped by the existing session rule. The Sunday 22:00 UTC H1 candle was still forming at recovery time and was not appended.

Candle GET count: 11. All used method GET.

## 5. Data validation

| Check | Result |
| --- | --- |
| Existing ledger prefix preserved | yes |
| Records before / after | 1031 / 1042 |
| Bytes before / after | 464809 / 469736 |
| H1 accepted bars | 533 |
| H4 accepted bars | 509 |
| `validateOandaClosedSeries()` H1 | ok, 533 |
| `validateOandaClosedSeries()` H4 | ok, 509 |
| Duplicates appended | 0 |
| Gaps | none; both series valid |
| Incomplete candles | none; latest bars completed before recovery clock |
| Timestamp ordering | contiguous through the Friday close |
| JForex ledger | unchanged |
| Demo database | unchanged |

Latest completed timestamps now match the expected Friday session close: H1 2026-12-18 21:00 UTC, H4 2026-12-18 20:00 UTC.

## 6. Five-strategy evaluation

The existing engine evaluated the recovered ledger. Strategy parameters were not modified.

Latest bars: H1 2026-12-18 21:00 UTC, H4 2026-12-18 20:00 UTC.

| Strategy | H1 | H4 |
| --- | --- | --- |
| EMA_CROSSOVER | HOLD / NO_SIGNAL (`hold`) | HOLD / NO_SIGNAL (`hold`) |
| EMA_TREND | SELL (`sell`) | SELL (`sell`) |
| RSI14 | HOLD / NO_SIGNAL (`hold`) | HOLD / NO_SIGNAL (`hold`) |
| MACD | HOLD / NO_SIGNAL (`hold`) | HOLD / NO_SIGNAL (`hold`) |
| EMA_RSI | HOLD / NO_SIGNAL (`hold`) | HOLD / NO_SIGNAL (`hold`) |

H1 and H4 EMA_TREND both sell. There is no BUY versus SELL disagreement. EMA_CROSSOVER, RSI14, MACD, and EMA_RSI remain HOLD on both timeframes. Intelligence reports a trending regime with H1/H4 agreement.

## 7. Final signal classification

| Field | Value |
| --- | --- |
| Classifier verdict | `NO VALID SIGNAL` |
| Classifier reason | `ema_trend_only` |
| Final status | `NO_CONFIRMED_SIGNAL` |
| Evidence status | `EVIDENCE_VALID` |
| Buy count | 0 |
| Sell count | 2 |
| No-signal count | 8 |

Exact reason: EMA_TREND is the only contributing strategy. H1 is `CONTINUOUS_TREND_SELL` and H4 is `CONTINUOUS_TREND_SELL`. One strategy on two timeframes is not two independent confirmations. No signal was invented.

## 8. Remaining safety blockers

1. Final signal remains `NO_CONFIRMED_SIGNAL` (`ema_trend_only`).
2. `signalEligible` remains false, reason `oanda_signal_not_authorized`.
3. Emergency halt remains `fail_closed`.
4. `PRACTICE_ORDER_NETWORK_ENABLED` remains `false`.
5. `ordersEnabled`, `orderAuthorized`, `executionAvailable`, and live trading remain false.
6. Active provider remains `jforex`. Cutover remains `not_approved`.
7. Observed spread is 4.8 pips and is recorded for review; no spread cap was applied.

Quote freshness and Friday-close candle recovery succeeded. Trading readiness remains blocked by the unconfirmed signal and the closed safety gates.

## 9. Safety verification

| Gate | After this phase |
| --- | --- |
| Order submitted | no |
| Execution enabled | no |
| Provider | `jforex` |
| Cutover | `not_approved` |
| Emergency halt | `fail_closed` |
| Risk limits | unchanged |
| Strategy parameters | unchanged |
| Live trading | disabled |
| Continuous collector | not started |

This phase stops after the report.
