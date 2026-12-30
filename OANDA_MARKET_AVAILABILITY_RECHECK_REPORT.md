# OANDA Practice market availability recheck

Check time: 2026-12-20 22:09:46 UTC.  
Scope: one read-only Practice EUR/USD pricing GET.  
`collectOandaForwardCandles()` was not called. No ledger, database, provider, cutover, halt, or execution flag was changed. No order was submitted. Credential values are omitted.

## Configuration

| Check | Observed value |
| --- | --- |
| `OANDA_ENVIRONMENT` | `practice` |
| `OANDA_MARKET_DATA_ENABLED` | `true` |
| `readOandaConfig()` | ok, environment `practice`, credentials present |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| Emergency halt | `fail_closed` |

## Pricing GET

One GET `/v3/accounts/{id}/pricing?instruments=EUR_USD` ran on the Practice host. Attempts: 1.

| Field | Returned value |
| --- | --- |
| Bid | 1.06693 |
| Ask | 1.06752 |
| Timestamp | 2026-12-20 22:09:29.458252336 UTC |
| Spread | 0.00059 (5.9 pips) |
| Tradeable | true |

## Freshness

| Field | Value |
| --- | --- |
| Check clock | 2026-12-20 22:09:46.266 UTC |
| Quote age | 16808 ms |
| Requirement | `QUOTE_MAX_AGE_MS = 15000` |
| Fresh | false |

`readPracticeEurUsdPrice()` accepted `tradeable: true` and then rejected the quote. Exact returned reason: `stale_quote`.

## Safety

OANDA ledger `output/oanda-practice-candles/eurusd-bid.jsonl` was unchanged (464809 bytes, last write 2026-12-18 14:05:55 UTC). Demo database was unchanged. Provider remains `jforex`. Cutover remains `not_approved`. Halt remains `fail_closed`.

## Verdict

**BLOCKED**

Exact returned reason: `stale_quote`

The market is tradeable, and the quote is older than 15 seconds. Bounded candle recovery was not started.
