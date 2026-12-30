# PHASE 51 — Trader-Budget Configuration & Paper Capital Setup

Run window: 2026-12-23.  
Scope: prepare the existing Trader-Budget module for controlled Alpaca Paper Trading by requiring an explicit, user-supplied paper budget.  
No paper or live order was submitted, modified, or cancelled. PaperBroker submission remained disabled. `.env` and credentials were not modified. `trader/config.json` was not given invented budget values.

A valid paper budget is not order authorization.

## 1. Existing budget behavior

The Phase 43 sizing engine was kept. Whole-share sizing still uses the floor of max loss, position cap, max order, and cash after the buffer. The stop is never moved to fit the budget.

`trader/config.json` still contains only:

- `no_entries_before`
- `no_entries_after`
- `flat_by`
- `min_reward_risk`

`CONFIG_DEFAULTS` and `RISK_DEFAULTS` still exist for the original skill-port tests. Paper trading no longer treats those defaults as the user's allocation. Missing paper fields fail closed.

The $5,000 / $50 values in `tests/fixtures/trader-budget/config.example.json` remain example values. They were not copied into `trader/config.json`.

## 2. Explicit paper budget configuration

Paper trading now requires every field below in `trader/config.json`:

| Field | Meaning |
| --- | --- |
| `budget` | Paper trading allocation in USD |
| `max_loss_per_trade_usd` | Maximum loss per trade |
| `max_position_pct` | Maximum position allocation as a percent of `budget` |
| `max_order_usd` | Maximum order value |
| `cash_buffer_pct` | Cash buffer percent |
| `min_reward_risk` | Minimum reward:risk |
| `max_daily_loss_usd` | Maximum daily loss |
| `max_trades_per_day` | Maximum trades per day |
| `max_concurrent_positions` | Maximum concurrent positions |
| `allowed_symbols` | Allowed symbols from the existing scanner universe |

Validation rejects missing, non-positive, inconsistent, fractional, margin, short, or out-of-universe values. `max_order_usd`, `max_loss_per_trade_usd`, and `max_daily_loss_usd` cannot exceed the configured allocation. `max_loss_per_trade_usd` cannot exceed `max_daily_loss_usd`.

The CLI `npx tsx scripts/trader-budget-config.ts` inspects and reconciles. `--write` is refused. This phase did not invent or save a trading budget.

Documentation: `src/trader-budget/PAPER_BUDGET_CONFIG.md`.

## 3. Paper account reconciliation

A fresh Alpaca Paper GET is required before allocation can be reconciled. Configured allocation cannot exceed paper cash or equity. `max_order_usd` cannot exceed buying power. Existing exposure cannot exceed the configured allocation. Open positions cannot exceed `max_concurrent_positions`.

The full $100,000 paper balance is never assumed or allocated automatically. Buying power remains an independent limit.

Live inspect at 2026-12-23:

- Paper cash: 100000
- Paper equity: 100000
- Paper buying power: 200000
- Existing exposure: 0
- Configured allocation: unset
- Remaining allocation: n/a
- Status: `MISSING`

No account identifier, API key, or secret was printed.

## 4. Readiness integration

Validated paper budget is now required by:

- Trader-Budget on the live `trader/config.json` path
- Trader-Risk on the live path and in Integration
- Integration budget sizing
- PaperValidation buying-power checks
- PaperReadiness

Results:

- Missing budget returns `BLOCK`
- Invalid budget returns `BLOCK`
- A proposed order exceeding any configured limit returns `BLOCK`
- Passing budget checks does not set `orderAuthorized`
- PaperBroker submission remains disabled

PaperReadiness also accepts `--credential-source paper` so IEX GET can use the paper credential pair without changing `.env`. Default remains `market_data`. There is no silent fallback.

## 5. Dashboard

Read-only page: Trader PaperBudget.  
API: `GET /api/trader-paperbudget`. `POST` returns 405.

The page shows configuration status, configured allocation, remaining allocation, maximum loss per trade, cash buffer, buying power, position and daily-loss limits, missing fields, and exact blockers. It has no order-submission controls.

Live dashboard verification showed status `MISSING`, allocation unset, buying power 200000, and the missing-field blockers. Orders, execution, live trading, order authorization, and submission remained false.

## 6. Tests

`npx vitest run tests/trader-budget-config.test.ts tests/trader-budget.test.ts tests/trader-risk.test.ts tests/trader-integration.test.ts tests/trader-papervalidation.test.ts tests/trader-paperreadiness.test.ts tests/trader-alpaca-auth.test.ts`  
Result: 7 files, 153 tests, 153 passed, 0 failed. Exit code 0.

Covered:

- missing configuration
- valid configuration
- invalid limits
- insufficient cash
- excess allocation
- whole-share sizing
- risk-limit failures
- restart persistence
- no execution calls
- paper credential source for IEX GET when selected
- read-only dashboard and POST 405

Related:

`npx vitest run tests/trader-paperbroker.test.ts tests/dashboard-localhost-only.test.ts`  
Result: 2 files, 38 tests, 38 passed, 0 failed. Exit code 0.

- `npx tsc --noEmit` exited 0
- `npm run build` exited 0

## 7. Safety confirmation

- Actual Alpaca requests were GET only
- No paper or live order was submitted
- `orderAuthorized=false`
- PaperBroker submission remains disabled
- `.env` and credentials were not modified
- Forex/OANDA code and state were not changed
- The user's trading budget was not invented or silently chosen
- `trader/config.json` was not rewritten
- Phase 52 was not started

## 8. Configuration fields that still require the user's values

`min_reward_risk` is already present in `trader/config.json` as `1.0`.

These required paper-budget fields are still missing and must be supplied by the user:

- `budget`
- `max_loss_per_trade_usd`
- `max_position_pct`
- `max_order_usd`
- `cash_buffer_pct`
- `max_daily_loss_usd`
- `max_trades_per_day`
- `max_concurrent_positions`
- `allowed_symbols`

Until those values are supplied, paper budget status remains `MISSING` and readiness stays `BLOCK`.

## 9. Remaining blockers

- Paper budget fields listed above are unset
- Default market-data keys are still rejected unless the credential source is explicitly set to `paper`
- `.env` still selects the default `market_data` source
- PaperBroker submission remains disabled, as required
- This phase does not authorize a paper trade

## 10. Files

Created:

- `src/trader-budget/paperConfig.ts`
- `src/trader-budget/paperApply.ts`
- `src/trader-budget/paperReconcile.ts`
- `src/trader-budget/paperPersist.ts`
- `src/trader-budget/paperTypes.ts`
- `src/trader-budget/paperRun.ts`
- `src/trader-budget/paperDashboard.ts`
- `src/trader-budget/paperCli.ts`
- `src/trader-budget/PAPER_BUDGET_CONFIG.md`
- `scripts/trader-budget-config.ts`
- `tests/trader-budget-config.test.ts`
- `tests/fixtures/trader-budget/paper-config.test.json`
- `PHASE_51_TRADER_BUDGET_CONFIGURATION_REPORT.md`

Modified:

- `src/trader-budget/index.ts`
- `src/trader-budget/cli.ts`
- `src/trader-risk/run.ts`
- `src/trader-risk/cli.ts`
- `src/trader-integration/run.ts`
- `src/trader-papervalidation/buyingPower.ts`
- `src/trader-paperreadiness/run.ts`
- `src/trader-paperreadiness/cli.ts`
- `src/web/api.ts`
- `src/web/public/index.html`
- `src/web/public/app.js`
- `.gitignore`
- `tests/trader-integration.test.ts`
- `tests/trader-papervalidation.test.ts`
- `tests/trader-paperreadiness.test.ts`
