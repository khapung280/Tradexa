# OANDA Practice fresh quote retry

Check time: 2026-12-20 22:11:10 UTC.  
Scope: one read-only Practice EUR/USD pricing GET.  
Candles were not collected. Ledger, database, provider, cutover, halt, and execution flags were not changed. No order was submitted. Credential values are omitted.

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
| Bid | 1.06697 |
| Ask | 1.06749 |
| OANDA timestamp | 2026-12-20 22:10:50.336803315 UTC |
| Spread | 0.00052 (5.2 pips) |
| Tradeable | true |

## Freshness

Application clock: `nowMs = 1797804670921` (2026-12-20 22:11:10.921 UTC).

Timestamp validation used the existing `quoteTimeMs` rule: OANDA nanoseconds are truncated to milliseconds, then compared with the application clock. Parsed observation time: `1797804650336`.

| Field | Value |
| --- | --- |
| Quote age | 20585 ms |
| Maximum age | `QUOTE_MAX_AGE_MS = 15000` |
| Fresh | false |

`readPracticeEurUsdPrice()` and `parsePracticeEurUsdPrice()` both returned `stale_quote`. The 15-second threshold was not relaxed.

## Spread validation

Existing Practice quote validation is `validatePracticeBidAsk()`: bid and ask must be positive, `ask >= bid`, and both prices must sit on the instrument display-precision grid. Display precision used: 5.

No configured maximum spread-pip cap exists in the Practice quote or risk modules. None was invented.

| Check | Result |
| --- | --- |
| Bid/ask grid and order | pass |
| Configured max spread | none |
| Spread validation | pass |

Spread passage does not override the freshness failure.

## Safety

OANDA ledger unchanged: 464809 bytes, last write 2026-12-18 14:05:55 UTC. Demo database unchanged. Provider remains `jforex`. Cutover remains `not_approved`. Halt remains `fail_closed`.

## Verdict

**BLOCKED**

Exact reason: `stale_quote`

The quote is tradeable and passes existing bid/ask validation. It is older than 15 seconds, so bounded candle recovery is not ready.
