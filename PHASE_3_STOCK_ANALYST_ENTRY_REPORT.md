# PHASE 3 — Stock Market Analyst and Entry Trigger Engine

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`
Previous phases: `PHASE_1_STOCK_DATA_FOUNDATION_REPORT.md`, `PHASE_2_STOCK_SCANNER_NEWS_REPORT.md`

Phase 3 converts valid TSLA setup observations into explainable, timestamped, testable signal records. A scanner match is not a BUY signal. A `CONFIRMED_BUY` record requires a valid completed-candle entry trigger. No confirmed trigger means NO TRADE. `CONFIRMED_BUY` does not authorize an order.

## Files created

- `src/stocks/analyst/types.ts`
- `src/stocks/analyst/analyze.ts`
- `src/stocks/entry/types.ts`
- `src/stocks/entry/engine.ts`
- `src/stocks/entry/persist.ts`
- `tests/stock-analyst-entry.test.ts`
- `PHASE_3_STOCK_ANALYST_ENTRY_REPORT.md`

## Files modified

- `src/stocks/storage/store.ts` — added Phase 3 tables and read/write methods on the existing stock database.

Phase 1 providers, TSLA catalog, candle validation, session clock, Phase 2 scanner formulas, and Phase 2 news records were reused. Phase 1 and Phase 2 modules were not rewritten. No second stock database was created. No package was installed. No background scanner was started.

## Analyst calculations and formulas

`analyzeTsla()` uses only completed TSLA candles from the requested provider and feed. Daily and 5-minute indicator snapshots are calculated separately. Daily VWAP is not calculated. Session VWAP uses completed regular-session 5-minute candles only.

### Trend

- Short-term trend: latest completed 5-minute close versus 5-minute EMA 20.
- Long-term trend: latest completed daily close versus daily EMA 50, and versus EMA 200 when 200 completed daily candles exist.
- Swing structure uses 1-bar wings on completed daily highs and lows.
- Higher-high / higher-low: last swing high > previous swing high and last swing low > previous swing low.
- Lower-high / lower-low: last swing high < previous swing high and last swing low < previous swing low.
- Moving-average alignment reports EMA 20 / EMA 50 / EMA 200 order when those values exist.

### Technical indicators

Reused from `src/analysis/indicators.ts`:

- EMA: seed is the SMA of the first `period` closes. `k = 2 / (period + 1)`. `EMA_i = price_i * k + EMA_(i-1) * (1 - k)`. Periods 20, 50, and 200.
- RSI 14: Wilder smoothing. First averages are arithmetic means of the first 14 close-to-close changes. Later averages use `(previous * 13 + current) / 14`.
- MACD 12/26/9: fast EMA minus slow EMA. Signal is an EMA of the MACD line. Histogram = MACD - signal. Histogram values with absolute size at or below `1e-12` are treated as neither positive nor negative so floating-point dust is not reported as evidence.
- ATR 14: first true range is high-low. Later true range is `max(high-low, abs(high-previousClose), abs(low-previousClose))`. First ATR is the SMA of the first 14 true ranges, then Wilder smoothing.

Session VWAP:

- Typical price = `(high + low + close) / 3`.
- VWAP = `sum(typical * volume) / sum(volume)` over completed regular-session 5-minute candles with positive volume.
- If that volume is missing or zero, VWAP is unavailable.

Each snapshot records the timeframe and the timestamp of the last completed candle used.

### Price structure

- Support: latest daily swing low, otherwise previous completed daily low.
- Resistance: latest daily swing high, otherwise previous completed daily high.
- Previous session high/low: previous completed daily high and low.
- Opening range high/low: highest high and lowest low of the completed 5-minute candles starting at 09:30, 09:35, and 09:40 America/New_York. If any of those three candles is missing, both values are null.
- Recent swing points: timestamped daily swing highs and lows.
- Breakout levels: previous 20-day closing high when 20 prior completed daily closes exist, opening-range high when the range is complete, and latest completed daily close.

### Volume

Latest completed daily volume is compared with the average of the previous 20 completed daily volumes.

- `above_average` when latest volume is strictly greater than that average.
- `below_average` otherwise.
- IEX volume is labeled `iex_only` and is not treated as consolidated US market volume.
- Fixture volume is labeled `fixture`.
- Missing or insufficient volume is `unavailable` and is not used as confirmation.

### News context

Phase 2 news records are copied into the analysis with headline, source, category, classification, publication timestamp, retrieval timestamp, and URL.

- Earnings-related events: category `earnings` or `earnings_calendar`.
- SEC filings: category `sec_filing`.
- If news is null, undefined, or empty, status is `unavailable`. Missing news is not treated as neutral.

### Market bias

Allowed states: `BULLISH`, `BEARISH`, `NEUTRAL`, `UNCONFIRMED`.

- `UNCONFIRMED` when the feed is not IEX, fewer than 30 completed daily candles exist, EMA 20 or EMA 50 is missing, or a supplied quote is not fresh.
- `BULLISH` when daily close > EMA 20 > EMA 50 and swing structure is higher-high / higher-low.
- `BEARISH` when daily close < EMA 20 < EMA 50 and swing structure is lower-high / lower-low.
- Otherwise `NEUTRAL`.

Market bias is contextual information. It is not an entry signal and it does not veto a confirmed trigger. No score or percentage confidence is calculated.

Every analysis records symbol, analysis timestamp, data source, feed, freshness, market session, trend, indicators, price structure, volume, news, bullish evidence, bearish evidence, conflicting evidence, missing information, and market bias.

## Five entry-trigger rules

The entry engine re-evaluates the five Phase 2 setup definitions from completed candles. It does not promote a scanner observation directly to `CONFIRMED_BUY`. Each setup is evaluated independently. The five setups are not combined into a voting formula.

Incomplete candles are dropped before evaluation. Future unfinished bars cannot trigger. IEX is recorded explicitly. SIP is rejected. The engine does not switch feeds.

### A. Opening Range Breakout

- Uses the first 15 minutes of the regular US session.
- Opening range is built from the three completed 5-minute candles at 09:30, 09:35, and 09:40 New York time.
- Range high = highest high of those three candles.
- The first subsequent completed 5-minute candle must close strictly above the range high.
- A wick above the range, or a close equal to the range high, is not a trigger.
- The trigger candle timestamp and close are recorded.
- The same breakout event is not triggered again on later candles. The first qualifying close is the trigger candle.
- If a later completed 5-minute close returns to or below the range high, the signal is `INVALIDATED`.
- The setup expires at the regular session close.

### B. 20-Day Closing-High Breakout

- Uses completed daily candles only.
- Reference high = maximum of the previous 20 completed daily closes.
- Trigger when the latest completed daily close is strictly above that reference high.
- An equal close is not a breakout.
- The previous 20-day high, breakout close, and candle timestamp are recorded.
- Incomplete daily candles are ignored.

### C. Bull Flag

Phase 2 definition is unchanged:

- 10-session move = `c[-6] / c[-16] - 1`, match only when strictly greater than 10%.
- Last-5 range = `(max(c[-5:]) - min(c[-5:])) / c[-1]`, match only when strictly less than 5%.

A detected bull flag initially enters `WATCHING`.

- Consolidation upper close boundary = maximum of the five completed daily closes used by the detector.
- Confirmation requires a subsequent completed daily candle to close strictly above that upper close boundary.
- A close equal to the boundary remains `WATCHING`.
- If no breakout occurs, the setup remains `WATCHING`.
- Initial pattern detection is not a BUY signal.
- A later close below the consolidation low is `INVALIDATED`.

### D. MA20 Reclaim

Phase 2 SMA20 formula is unchanged. SMA20 is a simple moving average, not an EMA.

Confirm only when:

- The previous completed daily close was strictly below its applicable SMA20.
- The latest completed daily close is strictly above its applicable SMA20.

Both candle timestamps and both SMA values are recorded.

### E. RSI Oversold Bounce

Phase 2 Wilder RSI 14 formula is unchanged.

Confirm only when:

- Previous completed daily RSI was strictly below 30.
- Latest completed daily close is strictly higher than the previous close.

Both RSI values, both closing prices, and both timestamps are recorded.

## Signal lifecycle

Allowed states:

- `NO_SETUP`
- `WATCHING`
- `TRIGGERED`
- `CONFIRMED_BUY`
- `EXPIRED`
- `INVALIDATED`
- `BLOCKED_BY_DATA`

A detected trigger is first `TRIGGERED`. It becomes `CONFIRMED_BUY` only when all of the following are true:

1. A valid setup exists.
2. A valid completed-candle trigger exists.
3. Instrument identity is TSLA.
4. Data is valid, IEX, and sufficiently fresh.
5. The trigger is not a duplicate.
6. The setup is not invalidated.
7. Critical data is not missing.

A supplied stale or unknown quote blocks confirmation. Missing 5-minute intervals block confirmation. Mixed or non-IEX feeds block confirmation. Missing news is reported as missing information. It is not treated as a confirmation veto.

Each signal record includes unique signal ID, symbol, direction, setup type, status, trigger price, trigger candle timestamp, data source, feed, provider timestamp, retrieval timestamp, market session, market-analysis reference, setup conditions, trigger conditions, contradictory evidence, invalidation condition, expiration condition, and an explanation of confirmation or rejection.

Deterministic IDs:

- Analysis: `TSLA|analysis|${analyzedAtUtc}|${provider}|${feed}`
- Trigger: `TSLA|${setup}|trigger|${candleTimestamp}|${provider}|${feed}`
- Signal: `TSLA|${setup}|${candleTimestamp}|${provider}|${feed}`

The same completed candle cannot create multiple independent signals after repeated scans. A repeated identical write is a duplicate. A lifecycle change updates the same signal ID.

`orderAuthorized` is always `false`.

## Storage

Database: `data/tradexa-stocks.db`

The existing store now also creates:

### `stock_market_analyses`

Primary key: `analysis_id`

Stores symbol, analysis timestamp, provider, feed, freshness, session, market bias, and the full analysis payload.

### `stock_entry_triggers`

Primary key: `trigger_id`

Stores setup type, trigger price, trigger candle timestamp, provider, feed, provider timestamp, retrieval timestamp, and trigger conditions.

### `stock_signals`

Primary key: `signal_id`

Stores direction, setup type, status, trigger price, trigger candle timestamp, provider, feed, timestamps, session, analysis reference, and the full signal payload.

Forex tables and existing stock records were not rewritten. The store still rejects `tradexa.db`.

## Tests executed

```
npx tsc --noEmit --pretty false
npx vitest run tests/stock-analyst-entry.test.ts tests/stock-scanner-news.test.ts tests/stock-data-foundation.test.ts
npm test
```

Results:

- Typecheck: passed
- Stock foundation tests: 15 passed
- Stock scanner and news tests: 13 passed
- Stock analyst and entry tests: 11 passed
- Full suite: 127 files passed, 1041 tests passed

Covered: all five entry-trigger definitions, candle completion, incomplete-candle rejection, strict breakout boundaries, bull-flag confirmation versus initial setup detection, SMA20 reclaim, RSI oversold bounce, duplicate trigger prevention, lifecycle invalidation and expiration, missing data, stale quotes, IEX feed attribution, timestamp correctness, contradictory market evidence, missing news, and earnings/SEC news timestamps.

Tests used fixtures only. No live API credentials, internet access, broker account, or order permission was used. No look-ahead candle was accepted. No passing live TSLA signal was fabricated.

## Fixture-based TSLA findings

These results come from deterministic fixtures, not live TSLA prices.

Analyst fixture at `2026-12-18T15:00:00.000Z`, feed `iex`, session `regular`:

- Daily EMA 20: `109.70000000000003`
- Daily EMA 50: `106.70000000000003`
- Daily RSI 14: `100`
- Daily ATR 14: `2`
- Daily VWAP: unavailable
- Session 5-minute VWAP: `101.18333333333334`
- Opening range high/low: `102` / `99`
- News: `unavailable`
- Market bias: `NEUTRAL`
- Missing information included EMA 200 and unavailable news

| Setup | Fixture result |
| --- | --- |
| Opening Range Breakout | Range high 102. A completed 09:45 New York candle closing at 102.4 became `CONFIRMED_BUY` at `2026-12-18T14:45:00.000Z`. A wick to 103 with close 102 stayed `WATCHING`. An incomplete 09:45 candle did not trigger. A later close back to 101.5 became `INVALIDATED`. After 16:00 New York time the same-day trigger became `EXPIRED`. |
| 20-day closing-high breakout | Latest completed close 105 against previous closes of 100 became `CONFIRMED_BUY` at `2026-12-18T05:00:00.000Z`. Close equal to 100 stayed `NO_SETUP`. An incomplete daily breakout candle did not confirm. |
| Bull flag | Pole from 100 to 111 with last five closes 110 / 110.5 / 111 / 110.2 / 110.8 stayed `WATCHING`. A later completed close of 112 became `CONFIRMED_BUY`. A later close of 111 remained `WATCHING`. |
| MA20 reclaim | Previous close 90 below SMA20, latest close 110 above SMA20, became `CONFIRMED_BUY`. The recorded formula is SMA. |
| RSI oversold bounce | A declining close series produced previous RSI below 30, then a higher close of 73, and became `CONFIRMED_BUY`. |

On the reclaim fixture, the same latest close also independently satisfied the 20-day breakout and RSI bounce rules. Those records stayed separate. They were not voted into one signal.

Every fixture `CONFIRMED_BUY` record kept `orderAuthorized: false`.

## Whether any actual confirmed trigger was observed

No live TSLA candles or quotes were downloaded in this phase. No actual market confirmed trigger was observed.

The `CONFIRMED_BUY` results above are fixture results only. They are not live TSLA signals and they are not trade recommendations.

## Data source limitations

- Phase 1 supports 1-minute, 5-minute, and daily candles. No H1 dataset was invented or used.
- The feed remains IEX. IEX volume is not consolidated US market volume.
- SIP was not substituted for IEX.
- VWAP is calculated only from completed regular-session 5-minute candles.
- Daily and intraday indicator values are not mixed.
- The NYSE holiday calendar remains verified for 2026 only.
- News collection was not run against live feeds. Missing news is reported as unavailable.
- Quote freshness uses the Phase 1 15-second rule when a quote is supplied.
- No candle or price was fabricated.

## Safety confirmations

- Existing Forex behavior is unchanged by this phase. Forex source files were not edited.
- Forex execution flags remain false, including `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled`.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Live trading remains disabled.
- No broker order endpoint was called.
- No paper order was submitted.
- No live order was submitted.
- No order quantity was calculated.
- No broker trading credentials were requested.
- No existing Forex ledger was modified.
- No Forex collector was started.
- No automatic background stock scanner was started.
- No Telegram approval action was added.
- The emergency halt was not changed.
- `CONFIRMED_BUY` does not authorize an order.

## Remaining blockers before Time Machine and risk integration

- Time Machine replay of these signal records has not been built.
- Stock risk validation has not been built.
- Position sizing has not been built.
- Historical simulation of confirmed triggers has not been built.
- Human approval remains a later phase.
- Paper-order and live-order paths remain closed and unimplemented for stocks.
- Live TSLA data was not used to observe an actual confirmed trigger.
- Earnings-calendar coverage remains classification of available announcements, not a licensed vendor calendar.

Phase 4 was not started.
