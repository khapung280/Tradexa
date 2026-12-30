# PHASE 33B — Alpaca Credential & IEX Access Retest

Run window: 2026-12-21 15:55 UTC.  
Scope: retest local Alpaca credentials and authenticated IEX daily OHLCV access for the existing Trader-Scanner.  
No stock order was submitted. Forex strategies, OANDA configuration, risk limits, execution, and the emergency halt were not changed. No paid subscription was purchased. `.env` was not modified or committed. No API key or secret was printed, logged, or written to this report. No fixture data was presented as live market data.

## Verdict

**LIVE_IEX_SCANNING_OPERATIONAL / NO_SETUP_FOUND**

Local credentials and the enable flag are configured correctly. Authenticated Alpaca IEX historical daily bars were fetched for AAPL, JPM, and TSLA, then for the 20-stock starter universe. The existing detectors ran on completed daily IEX candles. No setup matched. That result is `NO_SETUP_FOUND`, not `DATA_UNAVAILABLE`.

| Checkpoint | Result |
| --- | --- |
| Credentials configured | Yes |
| Enable flag exactly `true` | Yes |
| IEX access test | Success, HTTP 200 |
| Probe symbols fetched | AAPL, JPM, TSLA |
| Universe scan | 20 fetched, 20 scanned, 0 setups |
| Live scanning operational | Yes |

## 1. Credential configuration status

Secret values were not printed.

| Variable | Status |
| --- | --- |
| `ALPACA_API_KEY_ID` | present, trimmed, pattern valid |
| `ALPACA_API_SECRET_KEY` | present, trimmed, pattern valid |
| `ALPACA_MARKET_DATA_ENABLED` | exactly `true` |
| `ALPACA_DATA_FEED` | unset; default `iex` accepted |
| `ALPACA_DATA_BASE_URL` | unset; default `https://data.alpaca.markets` accepted |
| Live trading flags | unset |

`readStockMarketDataConfig` returned `ok: true` with feed `iex`. The dashboard process was restarted so it reloaded the local `.env`.

## 2. IEX access test result

The existing Trader-Scanner Alpaca adapter made an authenticated GET to `https://data.alpaca.markets/v2/stocks/bars` with `feed=iex` and symbols `AAPL,JPM,TSLA`.

| Symbol | Catalog exchange | Completed daily bars | First timestamp | Latest completed timestamp | OHLCV consistent | Source |
| --- | --- | --- | --- | --- | --- | --- |
| AAPL | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | Yes | alpaca_iex |
| JPM | NYSE | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | Yes | alpaca_iex |
| TSLA | NASDAQ | 83 | 2026-08-24T04:00:00.000Z | 2026-12-18T05:00:00.000Z | Yes | alpaca_iex |

Returned bars used the IEX feed. Timestamps were preserved. Daylight-time bars used `04:00Z`; standard-time bars used `05:00Z`. All returned scanner candles were completed. The current Monday session bar was not treated as completed. Latest volume was present on the probe symbols. Raw prices are omitted from this report.

## 3. HTTP status and sanitized errors

| Request | HTTP status | Feed | Sanitized error |
| --- | --- | --- | --- |
| Probe historical bars | 200 | iex | none |
| Universe scan | successful live fetch | iex | none |

No 401, 403, or 429 was returned on the successful retest.

## 4. Symbols successfully fetched

Probe: AAPL, JPM, TSLA.  
Universe: all 20 starter symbols were fetched.

NASDAQ: AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA, AVGO, COST, NFLX.  
NYSE: JPM, V, JNJ, XOM, UNH, WMT, PG, HD, BAC, DIS.

This remains a starter universe, not full NASDAQ or NYSE coverage.

## 5. Actual data-feed confirmation

Confirmed live feed: Alpaca IEX.  
Data origin: `https://data.alpaca.markets`.  
SIP was not requested. No paid subscription was activated.

IEX remains a single-venue feed covering about 2.5% of US volume. It is not consolidated SIP coverage.

## 6. Scanner results from real data

The existing breakout, bull flag, bear flag, and oversold bounce detectors ran on completed daily IEX candles. Thresholds were not changed.

| Metric | Result |
| --- | --- |
| Symbols fetched | 20 |
| Symbols scanned | 20 |
| Valid setups | 0 |
| Scan status | `NO_SETUP_FOUND` |
| Latest completed candle | 2026-12-18T05:00:00.000Z |
| Freshness | fresh |
| Orders | false |
| Execution | false |

No setup was fabricated. `NO_SETUP_FOUND` means real completed candles were scanned and none of the four detectors matched.

Several symbols recorded `stale_quote` because the latest IEX quote was older than 15 seconds. Completed daily candles were still scanned. Quote staleness did not invent prices or block the daily scan.

## 7. Dashboard status

After restart, the live dashboard showed:

- Provider: Alpaca
- Feed: iex
- Live data: enabled
- Available: true
- Last refresh: 2026-12-21T15:55:12.759Z
- Latest completed candle: 2026-12-18T05:00:00.000Z
- Freshness: fresh
- Symbols fetched: 20
- Symbols scanned: 20
- Valid setups: 0
- Scan status: `NO_SETUP_FOUND`
- Results: none
- Orders false, execution false, live false

AAPL filter fetched and scanned 1 symbol with the same live IEX status. Fixture data was not labeled as live market data.

`GET /api/trader-scanner` remains read-only. POST returns 405. OANDA readiness and Stocks status remained available.

## 8. Tests and TypeScript results

```
npx vitest run tests/trader-scanner.test.ts tests/trader-scanner-provider.test.ts tests/trader-scanner-iex-activation.test.ts tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/stock-dashboard-telegram.test.ts tests/oanda-practice-readiness-dashboard.test.ts
```

Result: 7 files, 53 tests, passed.

```
npx tsc --noEmit
```

Exit code 0.

## 9. Remaining blockers

1. IEX is not consolidated SIP coverage.
2. The universe is a starter list of 20 names.
3. Latest IEX quotes were stale versus the 15-second quote window on most symbols.
4. Basic-plan historical data still excludes the latest 15 minutes.
5. No scanner setup matched the current completed daily IEX candles.

None of these blockers prevented authenticated IEX daily-bar access or the live universe scan.

## 10. Whether live scanning is operational

Yes.

Authenticated Alpaca IEX daily OHLCV access succeeded. The 20-stock starter universe was scanned on real completed candles. No setup was found. No order was sent.

Phase 33B stops here.
