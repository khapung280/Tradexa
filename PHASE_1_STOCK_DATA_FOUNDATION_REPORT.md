# PHASE 1 — Stock Market Data Foundation

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`
HEAD at start of verification: `94afda2`

Phase 1 adds a separate stock market-data foundation for TSLA. It retrieves, normalizes, validates, and stores stock data. It does not scan, signal, size, or trade.

## Repository protection

The working tree was already dirty before this phase. Those Forex, dashboard, mobile, and documentation changes were left in place. This phase did not stage, commit, push, reset, stash, or clean.

Safe integration points used:

- New module tree under `src/stocks/`
- New SQLite file `data/tradexa-stocks.db`
- Commented environment placeholders in `.env.example`
- Offline Vitest file `tests/stock-data-foundation.test.ts`

Existing Forex strategies, classifier, OANDA and JForex integrations, Forex candle ledgers, Forex risk modules, Forex backtest engine, execution settings, and emergency halt were not edited.

## Files created

- `src/stocks/types/market.ts`
- `src/stocks/instruments/catalog.ts`
- `src/stocks/config/alpaca.ts`
- `src/stocks/data/time.ts`
- `src/stocks/data/session.ts`
- `src/stocks/data/ingest.ts`
- `src/stocks/validation/records.ts`
- `src/stocks/providers/contract.ts`
- `src/stocks/providers/fixture.ts`
- `src/stocks/providers/alpacaParse.ts`
- `src/stocks/providers/alpaca.ts`
- `src/stocks/storage/store.ts`
- `tests/stock-data-foundation.test.ts`
- `PHASE_1_STOCK_DATA_FOUNDATION_REPORT.md`

## Files modified

- `.env.example` — appended commented Alpaca stock-data placeholders. No keys, secrets, account identifiers, or tokens were written. Earlier uncommitted `.env.example` comments were preserved.

No package was installed.

## New module architecture

```
src/stocks/
  types/market.ts
  instruments/catalog.ts
  config/alpaca.ts
  data/time.ts
  data/session.ts
  data/ingest.ts
  validation/records.ts
  providers/contract.ts
  providers/fixture.ts
  providers/alpacaParse.ts
  providers/alpaca.ts
  storage/store.ts
```

Stock instruments stay separate from Forex pairs. TSLA is represented as:

- Symbol: `TSLA`
- Name: `Tesla, Inc.`
- Asset class: US Equity
- Exchange: `NASDAQ` as the local catalog listing
- Currency: `USD`
- Session calendar: `us_equity_regular`

The catalog does not assume that every future stock shares TSLA hours or contract details. Session lookup is per instrument record.

## Provider interface

`StockMarketDataProvider` requires:

- `getInstrument`
- `getLatestQuote`
- `getHistoricalCandles`
- `getMarketSession`
- `getFeedId`
- `describeStream`

Supported timeframes: `1m`, `5m`, `1d`.

Each candle stores symbol, UTC timestamp, open, high, low, close, volume, timeframe, provider, feed, completion, retrieval timestamp, timeliness, and volume scope.

Each quote stores symbol, bid, ask, last trade price when available, provider timestamp, received timestamp, feed, provider, freshness, and timeliness.

Missing bid, ask, last trade, or candle fields stay missing. The parsers do not invent prices or volumes.

## Alpaca data adapter

Market-data origin: `https://data.alpaca.markets`

The adapter can request:

- Historical TSLA bars: `GET /v2/stocks/TSLA/bars`
- Latest TSLA quote: `GET /v2/stocks/TSLA/quotes/latest`
- Latest TSLA trade: `GET /v2/stocks/TSLA/trades/latest`

Every allowed URL must use `feed=iex`. SIP URLs, live trading URLs, and paper trading URLs are rejected by the allowlist.

Paper trading origin reserved for a later phase: `https://paper-api.alpaca.markets`

Live trading origin rejected: `https://api.alpaca.markets`

Credentials are read only from `ALPACA_API_KEY_ID` and `ALPACA_API_SECRET_KEY` when `ALPACA_MARKET_DATA_ENABLED=true`. Startup checks reject `STOCK_LIVE_TRADING=true`, `ALPACA_LIVE_TRADING=true`, and the live trading host.

HTTP 429 is reported as `rate_limited` and is not retried. HTTP 401/403 are reported as `auth_rejected`. Other non-success statuses are reported as `provider_error`.

The WebSocket URL `wss://stream.data.alpaca.markets/v2/iex` is described only. Phase 1 does not open a stream.

Historical bars are labeled `historical`. Latest IEX quotes are labeled `real_time`. Delayed SIP data is not requested.

Instrument metadata comes from the local TSLA catalog. Session state comes from the local US equity clock and the verified 2026 NYSE holiday list. The adapter does not call broker trading or clock endpoints.

No live Alpaca request was made during this phase. Adapter tests used an injected fake transport.

## Feed limitations

- Paper and free market-data access is IEX only.
- IEX volume is labeled `iex_only`. It is not treated as consolidated US market volume.
- Phase 1 rejects any feed other than `iex`. SIP is not selected and is not used as a fallback.
- IEX and SIP records are never mixed in one stored series. The candle primary key includes provider and feed.
- Real-time SIP would require a different subscription and is out of scope.

## Database tables

Database path: `data/tradexa-stocks.db`

The stock store refuses `data/tradexa.db`.

### `stock_instruments`

Primary key: `symbol`

Stores name, asset class, exchange, currency, session calendar, provider, source timestamp, and update timestamp.

### `stock_quotes`

Stores symbol, nullable bid/ask/last trade, provider timestamp, received timestamp, provider, feed, freshness, and timeliness.

Index: `(symbol, received_at_utc)`

### `stock_market_candles`

Primary key: `(symbol, timeframe, timestamp_utc, provider, feed)`

Stores OHLCV, completion, retrieval timestamp, timeliness, and volume scope.

A matching candle is treated as a duplicate. A stored candle with different values is reported as a conflict and is left unchanged.

### `stock_data_sync_state`

Primary key: `(symbol, provider, feed, timeframe)`

Stores last bar timestamp, last sync timestamp, status, and detail.

All stored timestamps are UTC ISO strings. Incomplete candles are not stored.

## Data validation

Implemented checks:

- Positive finite open, high, low, and close
- High at least open, close, and low
- Low at most open, close, and high
- Non-negative finite volume
- Valid UTC timestamps
- Duplicate candles
- Missing regular-session intervals, reported and left unfilled
- Stale quotes older than 15 seconds
- Incomplete candles
- Provider and feed consistency
- IEX volume labeled `iex_only` for Alpaca candles

Validation results from the offline suite:

- Invalid high and negative volume are rejected
- A 5-minute bar that has not closed is incomplete
- A quote older than 15 seconds is stale
- A missing 5-minute interval is reported
- A SIP candle in an IEX batch is rejected
- An incomplete fixture candle is not stored
- A second identical ingest is counted as duplicates
- A conflicting stored candle is not overwritten

## Tests executed and results

Commands:

```
npx tsc --noEmit --pretty false
npx vitest run tests/stock-data-foundation.test.ts
npm test
```

Results:

- Typecheck: passed
- Stock foundation tests: 15 passed, 0 failed
- Full suite, second run: 125 files passed, 1017 tests passed

The first full-suite run had one timeout in `tests/startup-pipe.test.ts` while 125 files ran in parallel. That test passed when run alone, and the later full suite passed. No Forex test file was edited.

Stock tests cover quote parsing, candle parsing, timeframe normalization, timestamp conversion, feed identification, freshness, candle completion, duplicate prevention, database persistence, provider errors, rate limits, missing data, incomplete-candle rejection, live-host rejection, SIP rejection, and IEX URL allowlisting.

The stock tests do not use Alpaca credentials, internet access, a broker account, or order permissions.

## Safety confirmations

- Existing Forex behavior is unchanged by this phase. Forex source files were not edited.
- Forex execution flags remain false, including `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled`.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Live trading remains disabled.
- No broker order endpoint was called.
- No order was submitted.
- No existing Forex ledger was modified.
- No Forex collector was started.
- No Alpaca trading endpoint was called.
- No package was installed.

## Remaining limitations

- Phase 1 requests TSLA only.
- Live Alpaca credentials were not used, so no real TSLA bars or quotes were downloaded.
- The NYSE holiday calendar is verified for 2026 only.
- Missing-interval detection compares consecutive returned bars on the same New York date during regular hours. It does not invent a full expected grid for a sparse response.
- Instrument exchange is the local catalog value `NASDAQ`. It is not refreshed from a broker asset endpoint.
- Session state uses the local clock and calendar. It does not call Alpaca `/v2/clock`.
- The IEX WebSocket interface is present and disabled.
- Paper account, order, scanner, strategy, signal, risk, alert, and dashboard work remain for later phases.

Phase 2 was not started.
