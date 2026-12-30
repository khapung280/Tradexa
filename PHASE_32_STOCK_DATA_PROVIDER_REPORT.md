# PHASE 32 — US Stock Market Data Provider Integration

Run window: 2026-12-21 15:32 UTC.  
Scope: connect the existing Trader-Scanner to a verified read-only US stock market-data provider.  
No stock order was submitted. Forex strategies, OANDA configuration, risk limits, execution, and the emergency halt were not changed. No paid subscription was purchased. No API credentials were written to the repository. No fixture price was displayed as a live price.

## Verdict

**PROVIDER_INTEGRATION_IMPLEMENTED / CREDENTIALS_UNCONFIGURED / LIVE_FETCH_NOT_RUN**

The reusable Alpaca IEX adapter, scanner wiring, dashboard status fields, and tests are in place. Real NASDAQ or NYSE candles were not fetched because Alpaca market data is not enabled in the local environment. The dashboard reports `stock_data_disabled` and shows no invented prices.

| Checkpoint | Result |
| --- | --- |
| Provider integration implemented | Yes |
| Credentials configured | No |
| Real market data successfully fetched | No |
| Scanner successfully detecting setups on real data | No |

## 1. Provider selected and justification

**Selected provider: Alpaca Market Data, IEX feed.**

Alpaca was evaluated first, as required. Official documentation shows that the same Market Data API can return historical daily OHLCV for multiple US symbols, including NASDAQ and NYSE listings, without a paid subscription when `feed=iex`.

The existing Phase 1 Alpaca adapter is TSLA-only because of local Phase 1 scope, not because Alpaca cannot serve other symbols:

- `src/stocks/instruments/catalog.ts` catalogs TSLA only.
- `alpacaDataUrlAllowed()` allows only `/v2/stocks/TSLA/...`.
- `getInstrument`, quote, and bars reject any symbol other than TSLA.

That Phase 1 adapter was left unchanged. Multi-symbol support was added in the Trader-Scanner adapter, which is GET-only against `https://data.alpaca.markets` and rejects trading hosts.

Alpaca IEX is suitable for this read-only daily scanner with documented limits. It is not consolidated SIP coverage. SIP real-time or recent SIP data requires Algo Trader Plus at $99/month. That subscription was not purchased, and the provider was not switched.

If Alpaca later proves unusable on this account, the minimum alternative would be another authenticated US equity provider that can return completed daily OHLCV for listed NASDAQ and NYSE symbols, with pagination, rate-limit handling, and no fabricated bars. No alternative was integrated.

## 2. Official documentation reviewed

- https://docs.alpaca.markets/docs/historical-stock-data-1
- https://docs.alpaca.markets/reference/stockbars
- https://docs.alpaca.markets/us/reference/stockbarsingle-1
- https://docs.alpaca.markets/us/reference/stocklatestbars-1
- https://docs.alpaca.markets/docs/about-market-data-api
- https://docs.alpaca.markets/us/docs/market-data-faq

Documented facts used for the adapter:

| Topic | Official finding |
| --- | --- |
| Historical multi-symbol bars | `GET https://data.alpaca.markets/v2/stocks/bars?symbols=...` |
| Historical single-symbol bars | `GET https://data.alpaca.markets/v2/stocks/{symbol}/bars` |
| Latest bars | `GET https://data.alpaca.markets/v2/stocks/bars/latest?symbols=...` returns the latest **minute** bar, not a completed daily bar |
| Timeframes | `1Min` through `1Day`, `1Week`, and selected month aggregations |
| Auth | Headers `APCA-API-KEY-ID` and `APCA-API-SECRET-KEY` |
| Pagination | `limit` 1–10000 applies to total points, not per symbol; continue with `next_page_token` |
| Errors | 401 missing/invalid auth; 403 forbidden or subscription; 429 rate limit |
| IEX | Only feed usable without a subscription; about 2.5% of US volume |
| SIP | Consolidated CTA/UTP coverage of NYSE and NASDAQ; 100% volume |
| Basic plan | Free; US stocks and ETFs; historical since 2016; latest 15 minutes restricted; 200 historical calls/min |
| Algo Trader Plus | $99/month; all US exchanges; 10,000 calls/min |
| Daily bar stamp example | `2023-09-29T04:00:00Z` for the 2023-09-29 session |

The scanner uses completed **daily** bars. Latest minute bars are never treated as completed daily candles. Latest completed daily bars are taken from historical `1Day` bars after incomplete session bars are dropped.

## 3. Actual data-feed availability

Local environment audit, without printing secret values:

| Setting | Status |
| --- | --- |
| `.env` present | Yes |
| `ALPACA_MARKET_DATA_ENABLED` | unset |
| `ALPACA_API_KEY_ID` | unset |
| `ALPACA_API_SECRET_KEY` | unset |
| `ALPACA_DATA_FEED` | unset |
| `ALPACA_DATA_BASE_URL` | unset |
| Paid SIP / Algo Trader Plus | not activated |

Credentials existing would still not prove market-data access. The reader requires `ALPACA_MARKET_DATA_ENABLED=true`, valid keys, `feed=iex`, and `https://data.alpaca.markets`. Live trading hosts and live-trading flags are rejected.

Because the enable flag and keys are unset, no live Alpaca request was made. Account-level IEX entitlement could not be probed. The provider stayed disabled.

## 4. Supported exchanges and symbols

Market: US.  
Exchanges: NASDAQ and NYSE, using the starter listing labels.  
Coverage: configurable starter list, not full-market coverage.

Default NASDAQ: AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA, AVGO, COST, NFLX.  
Default NYSE: JPM, V, JNJ, XOM, UNH, WMT, PG, HD, BAC, DIS.

`TRADER_SCANNER_UNIVERSE` can narrow that list. Unknown symbols and ETFs such as SPY are ignored or rejected. TSLA remains in the starter universe.

IEX can return bars for these listed symbols. IEX volume is single-venue volume. Relative-volume checks therefore use IEX volume, not consolidated SIP volume.

## 5. Configuration required

Leave these unset to keep `stock_data_disabled`.

To enable later, set only in the local environment, never in source or chat:

```
ALPACA_DATA_BASE_URL=https://data.alpaca.markets
ALPACA_DATA_FEED=iex
ALPACA_API_KEY_ID=
ALPACA_API_SECRET_KEY=
ALPACA_MARKET_DATA_ENABLED=true
```

Optional:

```
TRADER_SCANNER_UNIVERSE=AAPL,MSFT,JPM,TSLA
```

Do not set `ALPACA_DATA_FEED=sip`. Do not enable Algo Trader Plus without explicit approval. Do not point the data origin at a trading host.

`.env.example` documents these placeholders and contains no secrets.

## 6. Files changed

Added:

- `src/trader-scanner/provider/normalize.ts`
- `tests/trader-scanner-provider.test.ts`
- `PHASE_32_STOCK_DATA_PROVIDER_REPORT.md`

Updated:

- `src/trader-scanner/provider/alpaca.ts`
- `src/trader-scanner/provider/contract.ts`
- `src/trader-scanner/universe.ts`
- `src/trader-scanner/types.ts`
- `src/trader-scanner/candles.ts`
- `src/trader-scanner/scan.ts`
- `src/web/public/app.js`
- `.env.example`
- `tests/trader-scanner.test.ts`

Unchanged:

- Phase 1 TSLA-only Alpaca adapter
- Breakout, Bull Flag, Bear Flag, and Oversold Bounce thresholds
- Forex strategies, OANDA modules, risk limits, emergency halt

Adapter behavior:

- Multi-symbol historical `1Day` IEX bars
- Pagination, bounded retries for 429/5xx, auth mapping for 401/403
- OHLCV normalization with preserved timestamps
- Incomplete daily bars dropped; never marked complete
- Duplicate timestamps rejected
- Missing volume preserved as null
- Latest completed daily bar derived from completed historical daily bars
- Latest minute bars available only as a separate read, never scanned as daily candles

Scanner behavior:

- Existing detectors and scores unchanged
- Normalized provider candles feed the same four setups
- Stale daily candles still reject the symbol
- Stale quotes are recorded; completed daily candles can still be scanned
- Missing volume is recorded; volume confirmation is not assumed

## 7. Tests and TypeScript results

```
npx vitest run tests/trader-scanner.test.ts tests/trader-scanner-provider.test.ts tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/stock-dashboard-telegram.test.ts tests/oanda-practice-readiness-dashboard.test.ts
```

Result: 6 files, 45 tests, passed.

`tests/trader-scanner-provider.test.ts`: 7 tests, passed.

| Case | Result |
| --- | --- |
| Multiple-symbol fetching | AAPL, JPM, and TSLA loaded from one multi-symbol request |
| NASDAQ and NYSE symbols | AAPL NASDAQ, JPM NYSE |
| OHLCV normalization | timestamps and OHLC preserved |
| Pagination | `next_page_token` followed |
| Rate-limit handling | HTTP 429 retried, then bars accepted |
| API authentication errors | HTTP 401 mapped to `auth_rejected` |
| Missing volume | volume null preserved; scanner recorded `missing_volume` |
| Stale data | old completed daily bars rejected |
| Incomplete candles | current-session daily bar dropped |
| Duplicate candles | rejected |
| Provider unavailable | `stock_data_disabled`; no invented candles |
| TSLA compatibility | TSLA daily bars accepted by the scanner adapter |
| Scanner integration | normalized AAPL bars produced a breakout watchlist match |

```
npx tsc --noEmit
```

Exit code 0.

## 8. Dashboard status

`GET /api/trader-scanner` remains read-only. POST returns 405.

Live dashboard after restart, with market data disabled:

- Provider `unavailable`
- Feed none
- Reason `stock_data_disabled`
- Last refresh none
- Latest completed candle none
- Freshness `unavailable`
- Symbols scanned 0
- Valid setups 0
- Universe 20 with filters cleared; NYSE filter narrowed the universe to 10
- Results: none
- Orders false, execution false, live false

The page states that no live price is shown. Fixture prices were not displayed.

OANDA readiness remained available. Halt stayed `fail_closed`. Provider stayed `jforex`. Cutover stayed `not_approved`. The existing Stocks page still reported `stock_data_disabled`.

## 9. Remaining blockers

1. `ALPACA_MARKET_DATA_ENABLED` is unset, so the live provider stays disabled.
2. Alpaca API keys are unset, so account market-data access could not be verified.
3. No live NASDAQ or NYSE candle was fetched.
4. The scanner has not been run on real provider data.
5. IEX is not consolidated SIP coverage. SIP would require a paid subscription that was not purchased.
6. The universe is a starter list, not full NASDAQ or NYSE coverage.
7. Basic-plan historical data excludes the latest 15 minutes.
8. IEX volume is not consolidated volume.

## 10. Whether real stock data was successfully fetched

No.

Provider integration is implemented. Credentials are not configured. Real market data was not fetched. The scanner did not detect setups on real data.

Phase 32 stops here. Phase 33 was not started.
