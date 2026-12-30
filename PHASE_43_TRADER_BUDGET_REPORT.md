# PHASE 43 — Trader-Budget

Run window: 2026-12-22.  
Scope: port the supplied trader-budget skill, Python `size.py`, `config.example.json`, and `targets.example.json` into Tradexa TypeScript.  
This is not authorization for automated trading or stock execution. No stock order was submitted. Forex, OANDA, risk limits, execution, and the emergency halt were not changed. Trader-Scanner, Trader-Entry, Trader-Exit, and Trader-TimeMachine production behavior were not changed. `.env` was not modified or committed. No API key or secret was printed, logged, or written to this report.

The $5,000 budget and $50 maximum loss in `config.example.json` are example values. They were not copied into `trader/config.json` and were not treated as the user's approved trading budget.

## 1. Architecture and files changed

Tradexa remains Node.js + TypeScript. The budget manager is a separate module. It was not migrated to Python. Phase 4 `src/stocks/` exit-budget code is a different stock workflow and was not reused.

Implementation lives under `src/trader-budget/`:

| Area | File |
| --- | --- |
| Types and contract | `types.ts` |
| Cent rounding and whole-share math | `money.ts` |
| Config schema and explicit budget/max-loss checks | `config.ts` |
| Fresh price handling | `prices.ts` |
| Single-trade sizing and bracket proposal | `sizeTrade.ts` |
| Weights allocation | `weights.ts` |
| Text reports | `report.ts` |
| Atomic proposed-order writes | `persist.ts` |
| CLI | `cli.ts` |

CLI equivalent: `scripts/trader-budget.ts`.

The port keeps the MIT notice from the original skill pack (Copyright 2026 Jake Schincariol).

New:

- `src/trader-budget/` (module files listed above)
- `scripts/trader-budget.ts`
- `tests/trader-budget.test.ts`
- `tests/fixtures/trader-budget/config.example.json`
- `tests/fixtures/trader-budget/targets.example.json`
- `tests/fixtures/trader-budget/plan-tsla.json`
- `tests/fixtures/trader-budget/berkshire-q2-2026-top5.json`
- `tests/fixtures/trader-risk/orders-tsla.json`
- `PHASE_43_TRADER_BUDGET_REPORT.md`

Updated:

- `.gitignore` — `trader/orders.json`, `trader/prices.json`, `trader/portfolio.json`

`src/trader-exit/`, `src/trader-entry/`, `src/trader-scanner/`, and `src/trader-timemachine/` were not edited. `trader/config.json` was not given a budget.

The CLI reads `trader/plan.json` from Trader-Exit. `--write` saves proposed orders to `trader/orders.json`. Weights mode is a separate workflow and is refused when mixed with `--limit`.

## 2. Single-trade calculations

Whole shares only. The size is the floor of the smallest of four limits:

| Limit | Shares |
| --- | --- |
| Max loss | `max_loss_per_trade_usd` / risk a share |
| Position cap | budget × `max_position_pct` / entry |
| Max order | `max_order_usd` / entry |
| Cash | (budget minus the cash buffer) / entry, and no more than portfolio cash after the same buffer when `trader/portfolio.json` has cash |

Share counts use integer cents: `floor(round(usd × 100) / round(price × 100))`. Prices round half up to the cent. Cost and max loss use Python half-even rounding to the cent, matching `size.py`.

The sizing price is:

- the limit price for a limit order
- otherwise the plan entry, unless `trader/prices.json` has a fresh price under 15 minutes old that is higher than the plan entry

A lower fresh price does not shrink the risk. A stale, undated, or missing price is ignored and the plan entry is used. A missing prices file is not invented.

The stop is never moved to fit the budget. If one share already risks more than the max loss, the result is zero shares and no order file is written.

Refusals, with no order written: zero shares, order under `min_order_usd`, reward:risk under `min_reward_risk`, stop not below entry, target not above entry, plan date not today in New York, blocked ticker, short/sell plan, missing budget, missing max loss.

### TSLA example

Using the supplied example config only as a test fixture: budget $5,000, 10% cash buffer, $50 max loss, TSLA entry 364.18, stop 358.32, target 370.04, risk 5.86.

| Limit | Math | Shares |
| --- | --- | --- |
| Max loss | $50 / 5.86 | **8 (binds)** |
| Position cap | 75% of $5,000 = $3,750 / 364.18 | 10 |
| Max order | $4,000 / 364.18 | 10 |
| Cash | $5,000 − $500 = $4,500 / 364.18 | 12 |

8 shares = $2,913.44. Max loss at the stop: 8 × 5.86 = $46.88.

A fresh quote of 366.475 sizes at 366.48, risk 8.16, 6 shares, reward:risk 0.44, and is refused under the example `min_reward_risk` of 1.0.

## 3. Proposed bracket order

A successful single-trade size produces one Alpaca-shaped proposal:

- `side`: `buy`
- `qty`: whole shares as a string
- `type`: `market` or `limit`
- `time_in_force`: `day`
- `order_class`: `bracket`
- `take_profit_limit_price`
- `stop_loss_stop_price`
- optional `limit_price`
- internal `why` and `plan` notes, never sent to a broker

`trader/orders.json` is written atomically with `status: "proposed"` and `paper: true` unless a config explicitly sets paper false. Tradexa still keeps `ordersEnabled`, `executionAvailable`, and `liveTrading` false. Nothing is submitted to Alpaca.

## 4. Weights mode

`--weights` and `--targets` split a budget after the cash buffer:

1. Drop blocked and non-positive weights. `--top N` keeps the N largest.
2. Renormalise remaining weights to 100.
3. Pin any name over `max_position_pct` at the cap and redistribute the excess until nobody is over.
4. Drop slices under `min_order_usd` and share that weight out.
5. Round to whole dollars by default, or cents with `--cents`. The leftover unit goes to the largest uncapped name.
6. `--whole-shares` or `"fractional": false` buys whole shares and needs prices.

Idle capital is reported. Weights-mode orders are plain buys (`qty` or `notional`) with no bracket, stop, or take-profit. They are not mixed with the single-trade bracket workflow.

The v1 reel with a 25% cap and fractional dollars gives AAPL $1,250 capped, AXP $1,119, GOOGL $823, KO $708, BAC $600.

## 5. Configuration

The supplied schema is implemented. Example defaults from `config.example.json` remain examples.

Tradexa safety constraints on top of the Python loader:

- `budget` is required from `--budget` or the config file. The example $5,000 is not applied silently.
- `max_loss_per_trade_usd` is required for single-trade sizing. The example $50 is not applied silently.
- The current `trader/config.json` has no budget and no max loss, so the default CLI refuses: `no budget: pass --budget or set "budget" in trader/config.json`.
- `paper` stays true by default.
- Options, margin, and short selling stay disabled even if a config tries to turn them on.
- Cash buffer and the other risk limits remain configurable.
- No broker connectivity or execution was added.

Python `size.py` fills missing keys from defaults that include `max_loss_per_trade_usd: 50` and `budget: None`. Tradexa keeps the Python budget refusal and also refuses a missing max loss, because the user instruction says those example values are not approved settings.

## 6. CLI

Supported:

```text
npx tsx scripts/trader-budget.ts
npx tsx scripts/trader-budget.ts --write
npx tsx scripts/trader-budget.ts --limit --write
npx tsx scripts/trader-budget.ts --limit 364.00 --json
npx tsx scripts/trader-budget.ts --weights AAPL=40,KO=60 --config split.json
```

Also: `--plan`, `--config`, `--budget`, `--prices`, `--portfolio`, `--now`, `--write`, `--json`, `--targets`, `--top`, `--whole-shares`, `--cents`.

`--now "2026-10-19 10:15"` pins the New York clock. A plan for another day is refused.

## 7. Tests, typecheck, and build

Original Python reference: `python -m unittest test_budget`  
Result: 31 tests, 31 passed.

New tests: `npx vitest run tests/trader-budget.test.ts`  
Result: 1 file, 11 tests, 11 passed.

Covered: TSLA 8 shares / $2,913.44 / $46.88, each of the four limits binding, zero-share and excessive-stop refusal with no order file, fresh/stale/missing/higher/lower prices, limit-order sizing, invalid dates, blocked symbols, short plans, invalid stop/target, reward:risk and minimum-order rejection, portfolio cash, atomic writes, Alpaca proposal schema, missing explicit budget and max loss, weights normalisation/caps/redistribution/minimum orders/whole shares, mixed-mode refusal, and no broker network calls.

Related regression: `npx vitest run tests/trader-budget.test.ts tests/trader-exit.test.ts tests/trader-entry.test.ts tests/trader-timemachine.test.ts tests/trader-scanner.test.ts`  
Result: 5 files, 75 tests, 75 passed.

`npx tsc --noEmit` exited 0.  
`npm run build` exited 0.

CLI smoke with the example fixture config and TSLA plan printed 8 shares, $2,913.44, $46.88, and `Nothing was placed.`  
Default CLI against the current `trader/config.json` refused because no budget is configured.

## 8. Limitations and specification ambiguities

- Example budget and max loss are not user settings. Sizing stays blocked until those values are explicitly configured.
- Python defaults a missing max loss to $50. Tradexa does not, and documents that as a safety constraint rather than inventing a loss limit.
- The current live `trader/plan.json` is dated 2026-12-18. Even after a budget is configured, a plan for another New York day is refused.
- Fresh prices are optional. This phase does not fetch quotes and does not invent a price or cash balance.
- Portfolio cash is used only when the portfolio file exists and contains cash.
- Weights mode with the example config uses whole shares because `"fractional": false`, so prices are required.
- `why` and `plan` are internal notes. trader-risk and trader-broker are not implemented in this phase.
- A stop is an order, not a promise. A fast market can fill below the stop.
- No dashboard page was added; the requested interface is the CLI.
- No claim is made about profitability or readiness for automated trading.

## 9. Safety confirmation

No stock order was placed, approved, or submitted. No broker network call was added. The stop is never reduced to fit a budget. Existing execution safety flags were not changed. Paused OANDA Forex code was not modified. Phase 44 was not started.
