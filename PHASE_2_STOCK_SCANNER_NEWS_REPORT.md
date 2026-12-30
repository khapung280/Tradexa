# PHASE 2 — Stock Scanner and News Monitor

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`
Previous phase: `PHASE_1_STOCK_DATA_FOUNDATION_REPORT.md`

Phase 2 adds a TSLA scanner and news monitor on the Phase 1 stock foundation. A scanner match is a rules result. It is not a BUY or SELL signal and not a trade recommendation.

## Files created

- `src/stocks/scanner/types.ts`
- `src/stocks/scanner/indicators.ts`
- `src/stocks/scanner/candles.ts`
- `src/stocks/scanner/orb.ts`
- `src/stocks/scanner/daily.ts`
- `src/stocks/scanner/scan.ts`
- `src/stocks/scanner/persist.ts`
- `src/stocks/news/types.ts`
- `src/stocks/news/classify.ts`
- `src/stocks/news/parse.ts`
- `src/stocks/news/monitor.ts`
- `src/stocks/news/fixture.ts`
- `tests/stock-scanner-news.test.ts`
- `PHASE_2_STOCK_SCANNER_NEWS_REPORT.md`

## Files modified

- `src/stocks/storage/store.ts` — added Phase 2 tables and read/write methods on the existing stock database.
- `.env.example` — appended commented `SEC_USER_AGENT` guidance. No credentials were written.

Phase 1 providers, TSLA catalog, candle types, and `data/tradexa-stocks.db` were reused. No second stock database was created. No package was installed. No background scanner was started.

## Scanner rules and exact calculations

The scanner accepts TSLA only, IEX only, and completed candles only. Incomplete candles are reported and skipped. Missing candles are reported. No candle is invented.

Lifecycle values: `DETECTED`, `WATCHING`, `EXPIRED`, `INVALIDATED`.

### Opening Range Breakout

- Session clock: America/New_York.
- Opening range: the completed 5-minute candles that start at 09:30, 09:35, and 09:40.
- Range high = highest high of those three candles.
- Range low = lowest low of those three candles.
- Trigger = the first later completed 5-minute candle whose close is strictly above the range high.
- A wick above the range high with a close at or below the range high is not a trigger.
- Weekends and NYSE 2026 holidays do not produce a range.
- After the regular close, a same-day match is `EXPIRED`.
- If a later completed 5-minute close returns to or below the range high, the match is `INVALIDATED`.
- If the range is complete and no close has broken it, the observation is `WATCHING`.

### 20-Day Closing-High Breakout

- Uses completed daily closes only.
- Reference high = maximum close of the previous 20 completed daily sessions.
- Match when the latest completed daily close is strictly above that reference high.
- An equal close is not a breakout.

### Bull Flag

Reference close rule, reproduced exactly:

- Let `c` be completed daily closes, oldest first.
- 10-session move = `c[-6] / c[-16] - 1`.
- Match only when that move is strictly greater than 10%.
- Last-5 range = `(max(c[-5:]) - min(c[-5:])) / c[-1]`.
- Match only when that range is strictly less than 5%.

The pole is the 10 sessions before the last 5 sessions. The last 5 closes are the flag.

### MA20 Reclaim

- MA20 is a simple moving average of completed daily closes.
- It is not an EMA.
- Previous SMA = average of the 20 closes ending at the previous completed session.
- Latest SMA = average of the 20 closes ending at the latest completed session.
- Match when the previous close is strictly below the previous SMA and the latest close is strictly above the latest SMA.

### RSI Oversold Bounce

- RSI 14 uses Wilder smoothing.
- The first average gain and loss are the arithmetic means of the first 14 close-to-close changes.
- Later averages use `(previous * 13 + current) / 14`.
- Match when the previous completed daily RSI is strictly below 30 and the latest completed daily close is strictly higher than the previous completed daily close.
- Both RSI readings and both candle timestamps are recorded.

Daily scan requires 30 completed daily candles, matching the reference minimum.

## TSLA fixture detector results

These results come from deterministic fixtures, not live TSLA prices.

| Setup | Fixture result |
| --- | --- |
| Opening Range Breakout | Range high 102, range low 99. A 09:45 New York candle that closed at 102.4 was `DETECTED`. A wick to 103 with close 101.9 stayed `WATCHING`. A later close back to 101.5 became `INVALIDATED`. After 16:00 New York time the same-day match became `EXPIRED`. |
| 20-day closing-high breakout | Latest close 105 against reference high 100 was `DETECTED`. Close equal to 100 did not match. |
| Bull flag | Pole from 100 to 111, last five closes inside a range below 5%, was `DETECTED`. A 9% pole did not match. |
| MA20 reclaim | Previous close 90 below the previous SMA, latest close 110 above the latest SMA, was `DETECTED`. The recorded formula is SMA. |
| RSI oversold bounce | A declining close series produced previous RSI below 30, then a higher close. Both RSI readings were recorded. |

IEX attribution was preserved on every stored observation. A SIP feed request was rejected.

## News source coverage and limitations

Implemented collectors, all optional and off unless called:

- Tesla investor-relations RSS: `https://ir.tesla.com/rss/news-releases.xml`
- Tesla company-authorized Business Wire RSS
- SEC EDGAR Tesla 8-K Atom feed, CIK `0001318605`, only when `SEC_USER_AGENT` contains a declared contact
- Alpaca historical news on `https://data.alpaca.markets/v1beta1/news?symbols=TSLA&limit=20`, only when Phase 1 market-data credentials are enabled

Each stored news record keeps headline, source, publication timestamp when the source provided one, retrieval timestamp, original URL, symbol `TSLA`, event category, classification, and classification reason.

Classification values: `BULLISH`, `BEARISH`, `NEUTRAL`, `UNCLEAR`. Mixed wording stays `UNCLEAR`. Classification is not a trading signal.

Limitations:

- No live news request was made in this phase. Tests used fixture XML/JSON and an injected transport.
- Tesla's IR RSS has been unreliable historically. A failed IR fetch is reported. No headline is invented.
- SEC collection stays skipped until `SEC_USER_AGENT` is set locally.
- Yahoo Finance RSS and chart scraping from the reference skill were not added.
- No dedicated licensed earnings-calendar vendor is configured. Earnings announcements are taken from IR headlines and SEC 8-K item 2.02. Calendar-style headlines are categorized as `earnings_calendar` when the wording supports that.
- Publication time is stored as null when the source omitted it.

## Data freshness handling

- Scanner candles must already be complete under the Phase 1 completion rules.
- Observation timeliness comes from the candle: `historical`, `delayed`, or `real_time`.
- If no quote is supplied, historical candles are marked freshness `historical`.
- If a quote is supplied, freshness uses the Phase 1 15-second quote age rule: `fresh`, `stale`, or `unknown`.
- IEX volume remains labeled by the candle `volumeScope`. Fixture volume is `fixture`. Alpaca IEX volume remains `iex_only` and is not treated as consolidated US volume.
- UTC timestamps are preserved. Session logic converts those timestamps to America/New_York.

## Database migrations

Database: `data/tradexa-stocks.db`

The existing store now also creates:

### `stock_scan_runs`

Stores symbol, start and finish UTC, provider, feed, status, and detail.

### `stock_setup_observations`

Primary key: `(symbol, setup_type, candle_timestamp_utc, provider, feed)`

Stores lifecycle, detection timestamp, freshness, timeliness, volume scope, price levels, conditions met, conditions failed, and note.

A repeated identical observation is a duplicate. A lifecycle change updates the same observation.

### `stock_news_items`

Primary key: `(source, source_item_id)`
Unique index: `url`

A repeated article is a duplicate.

Forex databases and ledgers were not opened or changed.

## Tests executed

```
npx tsc --noEmit --pretty false
npx vitest run tests/stock-scanner-news.test.ts tests/stock-data-foundation.test.ts
npm test
```

Results:

- Typecheck: passed
- Stock foundation tests: 15 passed
- Stock scanner and news tests: 13 passed
- Full suite: 126 files passed, 1030 tests passed

Covered: all five scanner rules, boundary conditions, incomplete-candle rejection, missing-candle handling, duplicate setup prevention, New York session slots, holiday closure, SMA and Wilder RSI, news parsing, news classification, news deduplication, IEX attribution, and database persistence.

Tests did not use live API credentials, internet access, a broker account, or order permissions.

## Safety confirmations

- Existing Forex behavior is unchanged by this phase. Forex source files were not edited.
- Forex execution flags remain false, including `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled`.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Live trading remains disabled.
- No broker order endpoint was called.
- No order was submitted.
- No Forex ledger was modified.
- No Forex collector was started.
- No confirmed BUY/SELL signal path was added.
- No background stock scanner was started.
- No package was installed.

## Remaining limitations

- The scanner runs only when called. It is not scheduled.
- Live TSLA candles were not downloaded for this report. Detector results above are fixture results.
- The NYSE holiday calendar remains verified for 2026 only.
- News collection is on-demand and was not run against live feeds.
- Earnings-calendar coverage is classification of available announcements, not a full vendor calendar.
- Yahoo unofficial endpoints from the reference skill were not used.
- Confirmed signals, entries, stops, targets, sizing, Time Machine, stock risk checks, paper orders, alerts, and dashboard work remain for later phases.

Phase 3 was not started.
