# PHASE 6 — Stock Risk Manager

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`
Previous phases: `PHASE_1_STOCK_DATA_FOUNDATION_REPORT.md`, `PHASE_2_STOCK_SCANNER_NEWS_REPORT.md`, `PHASE_3_STOCK_ANALYST_ENTRY_REPORT.md`, `PHASE_4_STOCK_EXIT_BUDGET_REPORT.md`, `PHASE_5_STOCK_TIMEMACHINE_REPORT.md`

Phase 6 adds an independent US-equity risk manager under `src/stocks/risk/`. It evaluates Phase 4 trade plans and position-size proposals before any future broker execution can be considered. `APPROVED` means only that the proposal passed the stock risk checks. It does not authorize or submit an order.

## Database preflight

Phase 5 reported that `data/tradexa-stocks.db` was missing. Phase 1 documented that path as the intended stock database file. Those two statements can both be true.

Finding: this is expected lazy initialization, not a persistence defect.

Evidence:

- `StockMarketStore` creates the SQLite file only when the store is constructed. The constructor calls `mkdirSync` and `DatabaseSync`, then applies the schema.
- `DEFAULT_STOCK_DATABASE_PATH` is `resolve("data/tradexa-stocks.db")`. From the repository root that resolves to `E:\Tradexa-main\data\tradexa-stocks.db`. The same cwd-relative pattern is used by the Forex stores.
- Phase 1 tests opened temporary databases under the OS temp directory. They did not open the default repository path.
- Phases 2 through 4 also persisted only to temporary test databases.
- No production ingest, scanner, or Time Machine run opened the default stock database.
- Phase 5 `inspectStoredTslaHistory()` checks `existsSync` first and returns `INSUFFICIENT_DATA` when the file is absent. It does not create an empty database.
- `.gitignore` contains `data/`. Even if the file had been created locally, Git would not track it.
- After this preflight, `E:\Tradexa-main\data\tradexa-stocks.db` is still absent. `data/` still contains `tradexa.db`, `tradexa-demo.db`, and `jforex-live`.

No initialization defect was proven. The store was not changed to create the default database eagerly. No historical candles were downloaded. Forex databases and ledgers were not modified.

The remaining operational fact is unchanged: there is still no stored TSLA history, because nothing has written to the default stock database.

## Files created

- `src/stocks/risk/types.ts`
- `src/stocks/risk/config.ts`
- `src/stocks/risk/manager.ts`
- `src/stocks/risk/persist.ts`
- `tests/stock-risk-manager.test.ts`
- `PHASE_6_STOCK_RISK_MANAGER_REPORT.md`

## Files modified

- `src/stocks/storage/store.ts` — added `stock_risk_decisions` and duplicate-decision protection on the existing stock store.
- `.env.example` — appended commented stock risk-manager placeholders. No limits or credentials were written.

Forex source files were not edited in this phase. Forex pip, lot-size, margin, and risk calculators were not reused.

## Implemented risk checks

`StockRiskManager.evaluate()` runs independent checks for:

- Maximum risk per trade, including estimated fees and slippage
- Maximum position value
- Maximum total portfolio exposure, before and after the proposal
- Maximum number of simultaneous stock positions
- Daily realized loss limit
- Daily total loss limit, including unrealized P/L when the account snapshot provides it
- Buying-power availability after the configured safety buffer
- Estimated fees and slippage
- Duplicate TSLA BUY intents
- Conflicting TSLA SELL intents
- Existing TSLA position concentration
- Missing or stale quote
- Missing, stale, or unreliable account snapshot
- Invalid entry, stop-loss, target, or quantity
- Market-session eligibility and configured New York cutoff
- Emergency halt
- Risk-manager disabled state

The manager recomputes position value and maximum loss from the plan, proposal, and stock risk configuration. It does not trust a proposal blindly, and it does not substitute Forex account data.

If unrealized P/L is unavailable, daily total-loss evaluation fails closed with `BLOCKED_ACCOUNT`. Missing positions or missing order-intent lists also fail closed. Risk checks are not skipped.

## Decision output

Every evaluation returns one of:

- `APPROVED`
- `REJECTED`
- `BLOCKED_CONFIGURATION`
- `BLOCKED_DATA`
- `BLOCKED_ACCOUNT`
- `BLOCKED_MARKET_SESSION`
- `BLOCKED_EMERGENCY_HALT`

The result includes reason codes, configured limits, proposed shares, estimated position value, estimated maximum loss, fees, slippage, portfolio exposure before and after, quote and account timestamps, and an audit record.

Every result keeps:

- `orderAuthorized: false`
- `executableOrder: false`
- `stockExecutionEnabled: false`

## Configuration requirements

`readStockRiskConfig()` returns `BLOCKED_CONFIGURATION` unless every value is supplied. The manager does not invent user limits and does not copy Forex limits such as `RISK_MAX_PERCENT`, `RISK_MAX_LOTS`, or `RISK_MAX_DAILY_LOSS`.

Required stock risk settings:

- Risk manager enabled flag
- Stock account equity
- Maximum risk per trade
- Maximum position value
- Maximum portfolio exposure
- Maximum simultaneous stock positions
- Maximum daily realized loss
- Maximum daily total loss
- Buying-power safety buffer percent
- Maximum instrument concentration percent
- Fee per share
- Slippage per share
- Fractional-share permission
- Trading session cutoff, New York `HH:MM`
- Account snapshot maximum age in milliseconds

Contradictory configuration also fails closed:

- Daily realized loss greater than daily total loss
- Maximum position value greater than maximum portfolio exposure
- Maximum risk per trade greater than daily total loss
- Buying-power buffer of 100% or more
- Instrument concentration above 100%

Quote freshness reuses the existing stock rule of 15 seconds. That is a stock data-validation constant, not a Forex limit.

Stock emergency-halt state is an explicit input: `cleared`, `halted`, or missing. Missing or halted fails closed. The manager does not read or clear the Forex emergency halt.

## Fail-closed behavior

- Stock execution remains disabled.
- No broker order endpoint was created or enabled.
- Alpaca trading endpoints were not contacted.
- No paper or live order was submitted.
- Automatic trading was not enabled.
- No background trading process was started.
- Missing configuration, quote, account, positions, intents, or halt state cannot produce `APPROVED`.

## Test results

Commands:

```
npx tsc --noEmit
npx vitest run tests/stock-data-foundation.test.ts tests/stock-scanner-news.test.ts tests/stock-analyst-entry.test.ts tests/stock-exit-budget.test.ts tests/stock-timemachine.test.ts tests/stock-risk-manager.test.ts
npm test
```

Results:

- Typecheck passed
- Stock-specific tests: 6 files, 68 tests passed
- Full suite: 130 files, 1070 tests passed

Phase 5 ended at 129 files and 1061 tests. The added file and 9 tests are the Phase 6 fixture suite.

The Phase 6 tests cover each individual risk limit, missing and invalid configuration, stale quotes and account snapshots, insufficient buying power, fees and slippage, portfolio exposure, duplicate and conflicting intents, existing positions, emergency halt, invalid stop-loss and quantity, fail-closed behavior, and Forex isolation.

Fixture numbers are deterministic test values. They are not real TSLA performance and they are not user-selected financial limits.

A passing fixture example used 26 shares at 102.4, stop 100.5, estimated maximum loss 49.4, and position value 2662.4. That example is a fixture, not a live TSLA proposal.

## Remaining blockers

- `data/tradexa-stocks.db` still does not exist, because no runtime path has opened the default stock store.
- No stored TSLA history exists, so Phase 5 real-data evidence remains `INSUFFICIENT_DATA`.
- No live stock account snapshot, buying power, or position feed is connected.
- User stock risk limits are unset in the environment.
- Stock execution remains disabled. A later execution phase would still need a separate authorization path.
- `APPROVED` is not order authorization.

Phase 7 was not started.

## Safety confirmations

- Forex behavior and Forex source files remain unchanged by this phase.
- All Forex execution flags remain false, including `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled`.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Stock execution remains disabled.
- Live trading remains disabled.
- No broker order endpoint was called.
- No order was submitted.
- No historical market data was downloaded.
- No existing Forex ledger was modified.
- The Forex emergency halt was not cleared.
