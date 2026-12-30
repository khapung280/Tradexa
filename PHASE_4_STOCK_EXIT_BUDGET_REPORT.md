# PHASE 4 — Stock Exit Planner and Position Sizing

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`
Previous phases: `PHASE_1_STOCK_DATA_FOUNDATION_REPORT.md`, `PHASE_2_STOCK_SCANNER_NEWS_REPORT.md`, `PHASE_3_STOCK_ANALYST_ENTRY_REPORT.md`

Phase 4 adds two independent stock modules: `tradexa-stock-exit` and `tradexa-stock-budget`. They consume Phase 3 `CONFIRMED_BUY` signals and produce explainable trade plans and position-size proposals for TSLA only. A plan is not an order. A calculated share quantity is not authorization. No broker order was created or submitted.

## Files created

- `src/stocks/config/tradePlan.ts`
- `src/stocks/exit/types.ts`
- `src/stocks/exit/plan.ts`
- `src/stocks/exit/persist.ts`
- `src/stocks/budget/types.ts`
- `src/stocks/budget/size.ts`
- `src/stocks/budget/persist.ts`
- `tests/stock-exit-budget.test.ts`
- `PHASE_4_STOCK_EXIT_BUDGET_REPORT.md`

## Files modified

- `src/stocks/storage/store.ts` — added Phase 4 tables and read/write methods on the existing stock database.
- `.env.example` — appended commented stock trade-plan placeholders. No financial limits or credentials were written.

Phase 1 providers, TSLA catalog, quote validation, Phase 2 SMA20, and Phase 3 confirmed signals were reused. Forex lot and pip calculations were not reused. No package was installed. Time Machine and Risk Manager were not started.

## Required user configuration

`readStockTradePlanConfig()` returns `CONFIGURATION_REQUIRED` unless every value is supplied. The planner and sizer do not invent account equity, loss limits, buying power, fees, or stop buffers. They do not read the OANDA Forex account balance. They do not assume an Alpaca paper account exists.

Required settings:

- Stock account equity
- Maximum loss per trade
- Maximum daily loss
- Maximum position exposure percent
- Maximum order value
- Minimum reward-to-risk
- Cash / buying-power buffer percent
- Available buying power
- Fractional-share permission
- Trading session cutoff, New York `HH:MM`
- Target R multiple
- Fee per share
- Slippage per share
- Breakout lookback
- Breakout stop buffer
- Bull-flag stop buffer
- MA20 stop buffer
- RSI stop buffer

Maximum daily loss is stored with the configuration snapshot. Phase 4 does not enforce a daily-loss halt. That belongs to a later risk phase.

## Exit methodology for each setup

Phase 3 signal records keep trigger text, not structured stop levels. The planner rebuilds each stop from completed candles and the confirmed signal. It does not modify the original signal. Missing levels return `PLAN_BLOCKED_DATA`. Missing buffers or lookback return `PLAN_BLOCKED_CONFIGURATION`. A stop is never fabricated.

A long stop is rounded down to the cent, away from the entry. The target is rounded half-up to the cent.

```
Risk per share = Entry - Stop Loss
Target = Entry + (Risk per share × configured R multiple)
```

1R is the initial reference-compatible example. It is not a claim that 1R is optimal or profitable.

The planner also requires:

- Validated TSLA instrument identity
- IEX feed attribution
- A fresh, validated, non-historical quote
- A completed trigger candle whose close matches the trigger price
- Consistent UTC timestamps

A historical quote is never used as a current executable price. The feed is never switched from IEX to SIP.

### A. Opening Range Breakout

- Rebuild the opening range from the completed 5-minute candles at 09:30, 09:35, and 09:40 New York time.
- Stop reference = `(range high + range low) / 2`.
- The stop must be below the proposed BUY entry.
- Holding rule: same session only, flatten by the configured session cutoff.

### B. 20-Day Breakout

- Lookback and buffer are user-configured.
- Structural invalidation = lowest completed daily low of the configured lookback sessions before the trigger candle.
- Stop = structural low - configured buffer.
- If fewer completed daily candles exist than the lookback, the plan is blocked.

### C. Bull Flag

- The confirmed flag structure is the five completed daily candles immediately before the breakout candle.
- Structural stop reference = lowest low of those five candles.
- Stop = flag low - configured buffer.

### D. MA20 Reclaim

- SMA20 is the Phase 2 simple moving average of completed daily closes, not an EMA.
- Structural invalidation = SMA20 at the reclaim trigger candle.
- Stop = SMA20 - configured buffer.

### E. RSI Oversold Bounce

- Structural invalidation = the lower of the previous completed daily low and the bounce candle low.
- Stop = that structure low - configured buffer.

## Take-profit validation

A created plan requires:

- Stop Loss below entry
- Take Profit above entry
- Positive risk per share
- Reward-to-risk at least the configured minimum
- A valid trigger price and timestamp

## Position-sizing formulas

Sizing uses the plan entry, or the fresh ask if the ask is higher. A higher ask increases risk at the same stop, so the quantity cannot understate loss.

Whole shares:

```
effective risk per share = risk per share + (2 × fee per share) + slippage per share
risk-based quantity = floor(maximum loss per trade / effective risk per share)
```

If fractional shares are permitted, quantity is floored to `0.001` share.

Final quantity is the minimum of:

- Risk-based quantity
- Maximum position exposure: `floor(equity × exposure percent / entry)`
- Maximum order value: `floor(maximum order value / entry)`
- Available buying power: usable cash after the configured buffer, divided by entry plus one-way fee and slippage

```
estimated fees = quantity × fee per share × 2
estimated slippage = quantity × slippage per share
estimated maximum loss = quantity × risk per share + estimated fees + estimated slippage
```

The proposal records which constraint determined the final quantity. Estimated maximum loss must not exceed the configured maximum loss per trade under these assumptions. A stop fill can still be worse than the stop price in a fast market.

## Trade plan lifecycle

- `PLAN_CREATED`
- `PLAN_BLOCKED_DATA`
- `PLAN_BLOCKED_CONFIGURATION`
- `PLAN_INVALID`
- `PLAN_EXPIRED`

Opening-range plans expire after the configured session cutoff or on a later session date. Daily plans expire when a later New York session date is current. No executable broker order payload is created. `orderAuthorized` and `executableOrder` remain false.

## Storage

Database: `data/tradexa-stocks.db`

### `stock_risk_configuration`

Stores configuration snapshots, timestamps, and methodology version.

### `stock_trade_plans`

Primary key: `plan_id`
Unique: `signal_id`

A repeated plan for the same signal is a duplicate.

### `stock_position_size_proposals`

Primary key: `proposal_id`
Unique: `plan_id`

A repeated proposal for the same plan is a duplicate.

Forex storage was not modified. The store still rejects `tradexa.db`.

## Tests executed

```
npx tsc --noEmit --pretty false
npx vitest run tests/stock-exit-budget.test.ts tests/stock-analyst-entry.test.ts tests/stock-scanner-news.test.ts tests/stock-data-foundation.test.ts
npm test
```

Results:

- Typecheck: passed
- Stock foundation tests: 15 passed
- Stock scanner and news tests: 13 passed
- Stock analyst and entry tests: 11 passed
- Stock exit and budget tests: 9 passed
- Full suite: 128 files passed, 1050 tests passed

Covered: each setup-specific stop method, take-profit and reward-to-risk calculation, whole-share rounding, exposure cap, maximum order value, buying-power limit, missing configuration, missing structural levels, invalid stop direction, invalid target direction, zero risk distance, stale quotes, historical quotes, duplicate signal plans, fees and slippage, and fractional-share configuration.

Tests used fixtures only. No live API credentials, internet access, broker account, or order permission was used.

## Calculation examples

These examples use deterministic fixtures and an explicit test configuration. They are not live TSLA prices and they are not user-selected financial limits.

Test configuration used for the examples: equity 5000, max loss 50, exposure 75%, max order 4000, buying power 5000, buffer 10%, target 1R, fees 0, slippage 0, whole shares, cutoff 15:55, breakout lookback 10, breakout buffer 0.5, other buffers 0.25.

| Setup | Entry | Stop | Risk/share | 1R target |
| --- | --- | --- | --- | --- |
| Opening Range Breakout | 102.4 | 100.5 midpoint of 102 and 99 | 1.9 | 104.3 |
| 20-day breakout | 105 | 98.5 = lookback low 99 - 0.5 | 6.5 | 111.5 |
| Bull flag | 112 | 108.75 = flag low 109 - 0.25 | 3.25 | 115.25 |
| MA20 reclaim | 110 | 99.75 = SMA20 100 - 0.25 | 10.25 | 120.25 |
| RSI bounce | 73 | 70.75 = structure low 71 - 0.25 | 2.25 | 75.25 |

Opening-range size example:

- Risk-based quantity = `floor(50 / 1.9) = 26`
- Exposure quantity = `floor(3750 / 102.4) = 36`
- Max-order quantity = `floor(4000 / 102.4) = 39`
- Buying-power quantity = `floor(4500 / 102.4) = 43`
- Final quantity = 26, bound by risk
- Order value = 2662.4
- Estimated maximum loss = 49.4, which is within 50

## Missing information and limitations

- No live TSLA quote or candle was downloaded for this phase.
- No user financial limits were loaded from the environment. Tests supplied explicit fixture values.
- Maximum daily loss is stored and not yet enforced.
- Phase 3 signals do not store structured stop levels, so the planner rebuilds them from completed candles.
- IEX remains the only accepted feed. IEX quotes are not a complete consolidated tape.
- A stop is a plan, not a guarantee.
- Fractional sizing uses a 0.001 share increment. No broker fractional-share permission was queried.
- Time Machine, stock Risk Manager, paper orders, live orders, alerts, and dashboard work remain for later phases.

## Safety confirmations

- Existing Forex behavior is unchanged by this phase. Forex source files were not edited.
- Forex execution flags remain false, including `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled`.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Live trading remains disabled.
- No broker trading endpoint was contacted.
- No paper order was created or submitted.
- No live order was created or submitted.
- No executable broker order payload was created.
- No stock broker credentials were added.
- No automatic approval was added.
- The emergency halt was not changed.
- No background collector or scanner was started.
- A plan is not an order. A share quantity is not authorization.

Phase 5 was not started.
