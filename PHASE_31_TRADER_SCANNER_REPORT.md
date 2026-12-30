# PHASE 31 — Tradexa Trader-Scanner MVP

Run window: 2026-12-21 15:25 UTC.  
Scope: add an independent US stock research scanner for NASDAQ and NYSE.  
No order was submitted. Forex strategies, OANDA configuration, risk limits, execution, and the emergency halt were not changed. No paid subscription was purchased. No API credentials were written to the repository. No live market price was invented.

## Verdict

**TRADER_SCANNER_MVP / LIVE_PROVIDER_UNAVAILABLE**

The scanner module, strategy rules, fixture tests, and dashboard section are in place. Live scanning is blocked because no suitable US stock market-data provider is configured. The dashboard reports that state and shows no invented prices.

## 1. Implemented features

New module: `src/trader-scanner/`

- Common result contract with symbol, exchange, setup type, direction, latest completed candle, detection price, heuristic score, satisfied and missing conditions, invalidation, data source, freshness, and confidence limitations.
- Configurable starter universe of liquid NASDAQ and NYSE equities.
- ETF exclusion, delisted exclusion, invalid-symbol rejection, incomplete-candle rejection, stale-data rejection, and insufficient-history rejection.
- Breakout detection from completed-candle resistance, close above resistance, relative-volume confirmation, strength, and resistance invalidation.
- Bull Flag and Bear Flag detection from impulse, consolidation range, retrace, continuation break, and invalidation.
- Oversold Bounce detection from RSI(14), reversal, stabilization, and volume when available. An RSI threshold cross alone is not a match.
- Transparent heuristic score. The score is not described as a probability of profit.
- Provider interface separate from pattern detection.
- Fixture provider for deterministic tests.
- Read-only Alpaca IEX adapter, unused while credentials are unset.
- Dashboard section with market selector, exchange filter, setup-type filter, symbol search, results table, score, latest candle time, and freshness.

A scanner match is a research watchlist result. It is not a BUY or SELL recommendation.

## 2. Actual provider availability

Inspected dependencies and configured sources:

| Source | Status |
| --- | --- |
| Existing Alpaca IEX stock adapter | Present, but Phase 1 allows TSLA only |
| `ALPACA_MARKET_DATA_ENABLED` | unset |
| Alpaca credentials | unset |
| Polygon / Finnhub / IEX keys | unset |
| Yahoo or other unpaid scrape | not used |

No live US stock request was made. The existing Alpaca adapter is not suitable for this universe even if later enabled, because it is TSLA-only and IEX-only. The trader-scanner adapter can read starter-universe IEX daily bars if Alpaca market data is later configured. IEX is not consolidated SIP coverage.

## 3. Supported stock universe

Market: US.  
Exchanges: NASDAQ and NYSE.  
Coverage: starter liquid list of 20 names, not the full market.

NASDAQ: AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA, AVGO, COST, NFLX.  
NYSE: JPM, V, JNJ, XOM, UNH, WMT, PG, HD, BAC, DIS.

ETFs are excluded unless configuration later enables them. Known ETF symbols such as SPY are rejected by the Alpaca URL allowlist.

## 4. Scanner test results

```
npx vitest run tests/trader-scanner.test.ts tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/stock-dashboard-telegram.test.ts tests/oanda-practice-readiness-dashboard.test.ts
```

Result: 5 files, 38 tests, passed.

`tests/trader-scanner.test.ts`: 7 tests, passed.

| Case | Result |
| --- | --- |
| Breakout detection | matched, invalidation at resistance |
| False breakout | rejected |
| Bull Flag | matched bullish |
| Bear Flag | matched bearish |
| Oversold Bounce | matched after reversal |
| RSI without reversal | rejected `falling_without_reversal` |
| Incomplete candle | rejected |
| Stale candle | rejected |
| Stale quote | rejected |
| Missing volume | recorded, breakout not confirmed |
| Insufficient history | rejected |
| Invalid symbol | rejected |
| Duplicate keys | unique |
| Score consistency | identical inputs produced the same score |
| Unconfigured provider | no live results, no invented prices |
| Dashboard route | read-only, execution closed |

```
npx tsc --noEmit
```

Exit code 0.

## 5. Dashboard integration

`GET /api/trader-scanner` is read-only. POST returns 405.

Live dashboard after restart:

- Provider `unavailable`
- Reason `stock_data_disabled`
- Results: none
- Freshness: unavailable
- Filters for NASDAQ, breakout, and symbol AAPL persisted and narrowed the universe to 1
- Orders false, execution false

OANDA readiness remained available. Halt stayed `fail_closed`. Provider stayed `jforex`. Cutover stayed `not_approved`.

## 6. Remaining limitations

1. No live US stock provider is configured, so the dashboard cannot scan real NASDAQ or NYSE prices.
2. The universe is a starter list of 20 liquid names, not full-market coverage.
3. Alpaca IEX, if later enabled, is a single-venue feed and is not SIP consolidated volume.
4. Detection uses completed daily candles only.
5. Heuristic scores are rule counts, not profit probabilities.
6. Existing TSLA stock scanner and paper-broker pages were left unchanged.
7. No automatic scan loop was started.

## 7. Safety

| Gate | State |
| --- | --- |
| Forex strategies hash | unchanged |
| Risk limits hash | unchanged |
| OANDA execution hash | unchanged |
| Emergency halt | `fail_closed` |
| Active Forex provider | `jforex` |
| Trader-scanner orders | false |
| Trader-scanner execution | false |
| Credentials committed | none |

Phase 31 stops here. Phase 32 was not started.
