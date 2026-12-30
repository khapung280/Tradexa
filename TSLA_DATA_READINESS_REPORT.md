# TSLA Data Readiness and Initial Data Collection

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`

This task initialized the real stock database and attempted the minimum genuine TSLA IEX collection needed by the existing stock system. Phase 9 and Phase 10 were not started.

Forex strategies, ledgers, risk, and execution were not changed. Forex database hashes before and after this task were unchanged:

- `data/tradexa.db`: `C15C9EB02842ADF54BFFC632108B69BF4D60A47121BE4C5DADB43AEC201214D4`
- `data/tradexa-demo.db`: `64D3811F882D777B4FA0E0C09BBEB0008DB81A2299BE8CD3081A02C21DF2EB62`

## 1. Database initialization

`StockMarketStore` was opened at its intended path, `data/tradexa-stocks.db`.

| Check | Result |
| --- | --- |
| File created | Yes, on the first open |
| Schema initialized | Yes, by the existing store constructor |
| Instrument write | `TSLA` catalog record stored |
| Reopen | File already existed. `TSLA` record was still present. Candle counts remained 0 |
| Existing records | None existed before this task. The second open preserved the instrument row |
| Forex databases | Not opened or modified |

No fixture candles were written into the real stock database.

## 2. Provider and feed

The existing Alpaca market-data adapter was used. It requests `https://data.alpaca.markets` with `feed=iex` only.

The local environment does not enable that adapter:

- `ALPACA_MARKET_DATA_ENABLED` is unset
- `ALPACA_API_KEY_ID` is unset
- `ALPACA_API_SECRET_KEY` is unset
- `ALPACA_DATA_FEED` is unset
- `ALPACA_DATA_BASE_URL` is unset

`readStockMarketDataConfig()` returned `stock_data_disabled`. No SIP, Yahoo Finance, or other feed was substituted.

Existing adapter limits, inspected from code:

- Historical bars are GET-only and paginated with `next_page_token`
- Page size is 10,000 bars
- The adapter stops after 20 pages and reports `page_limit`
- HTTP 429 is reported as `rate_limited` and is not retried
- SIP feed configuration is rejected
- Live trading host `https://api.alpaca.markets` is rejected
- Order URLs are not allowlisted

Account data entitlement could not be checked because market-data credentials are absent.

## 3. Historical data downloaded

No genuine TSLA history was downloaded. The collection call returned `attempted: false` and `reason: stock_data_disabled`.

The bounded windows that would have been requested, if IEX credentials were enabled, are:

- Daily candles: the last 120 calendar days
- 5-minute candles: the last 45 calendar days
- 1-minute candles: the last 10 calendar days

Those windows cover the existing scanner and Time Machine minimums without downloading an unbounded history. Collection resumes from the last stored bar for each timeframe.

## 4. Coverage by timeframe

| Timeframe | Stored candles | Completed | Earliest | Latest |
| --- | --- | --- | --- | --- |
| 1-minute | 0 | 0 | none | none |
| 5-minute | 0 | 0 | none | none |
| Daily | 0 | 0 | none | none |

Completed regular-session days represented by stored 5-minute candles: 0.

## 5. Data-quality findings

No candles were stored, so there were no duplicates, invalid OHLC values, incomplete stored candles, or non-UTC timestamps.

The existing candle schema stores the UTC open timestamp, OHLCV, provider, feed, retrieval timestamp, completion, and volume scope. A separate close-timestamp column is not part of the existing schema. Close timestamps are derived from the stored open plus the existing 1-minute or 5-minute duration, or from the New York regular-session close for a daily bar.

`findMissingIntervals()` evaluates 1-minute and 5-minute regular-session gaps. Daily duration is undefined in that helper, so daily gap detection remains a documented limitation. No missing candles were manufactured.

IEX volume, when stored, is labeled `iex_only` and is not treated as consolidated US market volume.

## 6. Five-setup readiness

Existing scanner requirements:

- Opening-range breakout uses completed regular-session 5-minute candles, including the 09:30, 09:35, and 09:40 range bars.
- Daily setups require 30 completed daily candles before a scan runs.
- Within that daily minimum, the 20-day breakout needs 21 bars, the bull flag needs 16, MA20 reclaim needs 21, and RSI14 bounce needs 16.

| Setup | Ready | Available |
| --- | --- | --- |
| Opening-range breakout | No | 0 completed 5-minute candles across 0 regular sessions |
| 20-day breakout | No | 0 completed daily candles |
| Bull flag | No | 0 completed daily candles |
| MA20 reclaim | No | 0 completed daily candles |
| RSI oversold bounce | No | 0 completed daily candles |

## 7. Real-data Time Machine result

Existing Phase 5 thresholds were used and were not changed:

- Minimum eligible sessions: 20
- Minimum filled trades: 20
- Daily history used by the inventory gate: 30 completed daily candles
- Chronological in-sample fraction: 0.70
- Out-of-sample: the later remainder
- Default Monte Carlo: seed 19, 10,000 session-block replays
- Modeled spread default: 0.02 per share
- Higher-slippage scenario: 0.05 per share

`inspectStoredTslaHistory()` returned `INSUFFICIENT_DATA`. The stored-data Time Machine run returned `INSUFFICIENT_DATA`, 0 trades, `fixtureLabeled: false`, and `orderAuthorized: false`.

The strategy is not profitable and is not validated. No parameters were optimized.

Phase 4 trade-plan configuration and Phase 6 stock risk limits remain user-supplied and unset. Even after history is collected, a real replay still requires that existing configuration. This task did not invent those limits.

## 8. News and quotes

News is `UNAVAILABLE`. No news items were stored or fabricated.

No TSLA quote was retrieved. Freshness is `unknown`. There is no current executable quote.

## 9. Remaining blockers

- Alpaca IEX market-data credentials and `ALPACA_MARKET_DATA_ENABLED=true` are required before any genuine TSLA candles can be stored.
- Account IEX entitlement, pagination behavior against the live API, and rate-limit headroom are still unverified.
- Zero 1-minute, 5-minute, and daily candles are stored.
- All five setups are not ready.
- Time Machine remains `INSUFFICIENT_DATA`.
- Stock trade-plan and risk configuration remain unset.
- News remains unavailable.
- No fresh IEX quote is stored.
- Order submission remains disabled.

## 10. Test results

- `npx tsc --noEmit` passed
- Stock tests: 9 files, 94 tests passed
- Full suite: 133 files, 1096 tests passed

New coverage in `tests/stock-data-readiness.test.ts`:

- Database initialization and persistence
- IEX pagination
- IEX feed enforcement and SIP rejection
- Duplicate detection
- Incomplete-candle rejection
- UTC timestamps and derived close timestamps
- Insufficient-data handling
- Stale quote not treated as executable
- Missing credentials do not start a download

## Safety confirmation

- No Alpaca order-submission endpoint was called.
- No paper order was submitted.
- No live order was submitted.
- `STOCK_PAPER_ORDER_SUBMISSION_ENABLED` remains false.
- `STOCK_BROKER_EXECUTION_ENABLED` remains false.
- Forex execution flags remain false, including `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `signalEligible`, and `signalAuthorized`.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- No automatic trading process, background collector, or scheduled task was started.
- No live trading account was accessed.
- No stock risk limits were changed.
- No Forex file, ledger, or database was modified.

Phase 9 was not started.
