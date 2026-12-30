# PHASE 44 — Trader-Risk

Run window: 2026-12-22.  
Scope: port the supplied trader-risk skill and Python `check.py` into Tradexa TypeScript as a pre-trade risk gate.  
This is not authorization for automated trading or stock execution. No stock order was submitted. Forex, OANDA, risk limits, execution, and the emergency halt were not changed. Trader-Budget, Trader-Exit, Trader-Entry, Trader-Scanner, and Trader-TimeMachine production behavior were not rewritten. `.env` was not modified or committed. No API key or secret was printed, logged, or written to this report.

The $5,000 budget and $50 maximum loss in the example config remain example values. They were not copied into `trader/config.json`.

## 1. Implemented behavior

Tradexa remains Node.js + TypeScript. Trader-Risk is a separate module under `src/trader-risk/`. Python is not a runtime dependency.

The checker reads:

- `trader/orders.json`
- `trader/config.json`
- `trader/portfolio.json`
- `trader/prices.json`
- `trader/state/broker.json`

and writes verdicts atomically to `trader/state/risk.json`.

Each order is PASS or BLOCK, with index, symbol, side, entry/exit classification, quantity or notional, estimated value, entry reference and source, stop, target, risk per share, maximum loss, reward:risk, daily limit usage, every BLOCK reason, non-blocking warnings, and a 16-character fingerprint of the exact Alpaca fields.

Orders are checked in file order. A passing order is simulated against cash and holdings before the next order is judged. Proposed orders are not treated as already executed broker activity.

### Entry versus exit

An entry opens or adds to a position. An exit only reduces an existing holding.

- A sell is an exit only when shares are held and the quantity does not exceed the holding.
- A sell with no holding, or a sell larger than the holding, is an entry and is blocked when short selling is off.
- A buy that covers a short holding is an exit.
- Exits always enforce format, asset, and short-sale safety.
- Entry-only rules become `exit, not blocked: ...` warnings. A genuine holding-reducing exit can pass after the 15:30 cutoff and on a weekend.

### Checks

Format, US stock/ETF asset rules, options and crypto rejection by default, blocked tickers, minimum and maximum order value, position cap, cash buffer, margin, required stop and stop side, maximum loss per trade, minimum reward:risk, daily cumulative risk from today's logged entry max losses, trades per day, orders per day, duplicate symbol/side in the batch and broker log, New York entry window, weekends, NYSE holidays, early-close sessions, and the optional PDT guard.

Price and risk rules:

- A limit order uses its limit price.
- A market order uses the higher of the plan entry and a fresh price under 15 minutes old.
- A stale or future price is ignored, with a warning.
- A lower live price does not shrink measured risk.
- Daily loss counts the full max loss of each entry placed today, win or lose.
- Missing max loss on a logged entry is warned and not counted as zero without saying so.

### Fail-closed inputs

Missing or invalid required files fail closed. Missing broker activity is not treated as zero risk. Missing `max_loss_per_trade_usd` is refused rather than defaulted to the Python example $50. An empty broker log `{"orders":[]}` is accepted because it is an explicit record of no placed orders.

A changed order produces a different fingerprint. A verdict is dated to the New York trading day of the check. `trader/orders.json` is never edited to make an order pass, and configured limits are never loosened.

## 2. Files created and modified

New:

- `src/trader-risk/` (`errors.ts`, `types.ts`, `money.ts`, `fingerprint.ts`, `config.ts`, `calendar.ts`, `prices.ts`, `account.ts`, `broker.ts`, `check.ts`, `report.ts`, `persist.ts`, `run.ts`, `cli.ts`, `dashboard.ts`, `index.ts`)
- `scripts/trader-risk.ts`
- `tests/trader-risk.test.ts`
- `tests/fixtures/trader-risk/orders-reel.json`
- `tests/fixtures/trader-risk/config.example.json`
- `PHASE_44_TRADER_RISK_REPORT.md`

Updated:

- `src/web/api.ts` — read-only `GET /api/trader-risk`, `POST` returns 405
- `src/web/public/index.html` — Trader risk navigation
- `src/web/public/app.js` — read-only Trader-Risk view
- `.gitignore` — `trader/state/`

`src/trader-budget/`, `src/trader-exit/`, `src/trader-entry/`, `src/trader-scanner/`, and `src/trader-timemachine/` were not rewritten. `trader/config.json` was not given a budget or max loss.

The port keeps the MIT notice from the original skill pack (Copyright 2026 Jake Schincariol).

CLI:

```text
npx tsx scripts/trader-risk.ts
npx tsx scripts/trader-risk.ts --json
npx tsx scripts/trader-risk.ts --no-write
npx tsx scripts/trader-risk.ts --now "2026-10-19 10:15"
```

Also: `--orders`, `--config`, `--portfolio`, `--prices`, `--state`, `--today`, `--out`. Exit code 0 when every order passes, 1 when any order is blocked or an input error occurs.

## 3. Test results

Original Python reference, from the skill pack `tests/` folder: `python -m unittest test_risk -q`  
Result: 43 tests, 43 passed.

New tests: `npx vitest run tests/trader-risk.test.ts`  
Result: 1 file, 34 tests, 34 passed.

Covered: valid TSLA bracket PASS; one extra share over max loss; fresh price increasing measured risk; stale price ignored with warning; missing stop; wrong-side stop; missing or wrong-side target; reward:risk below minimum; daily cumulative risk; trade count; daily order limit; duplicate in batch; duplicate already placed today; blocked ticker; position cap; cash buffer; margin; short sale; holding-reducing exit after the entry cutoff; exit entry-only violations as warnings; malformed bracket; fractional bracket quantity; options and crypto by default; weekend and NYSE holiday; early-close window; New York DST boundaries; PDT guard on and off; batch orders collectively exceeding limits; missing or invalid required inputs; fingerprint changes when an order changes; CLI write/`--json`/`--no-write`; read-only dashboard GET and POST 405.

Related Trader modules: `npx vitest run tests/trader-risk.test.ts tests/trader-budget.test.ts tests/trader-exit.test.ts tests/trader-entry.test.ts tests/trader-entry-replay.test.ts tests/trader-entry-walk-forward.test.ts tests/trader-timemachine.test.ts tests/trader-scanner.test.ts tests/trader-scanner-acceptance.test.ts tests/trader-scanner-calibration.test.ts tests/trader-scanner-detection-validation.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-scanner-provider.test.ts`  
Result: 13 files, 158 tests, 158 passed.

Dashboard regression: `npx vitest run tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts`  
Result: 2 files, 8 tests, 8 passed.

## 4. Typecheck and build

`npx tsc --noEmit` exited 0.  
`npm run build` exited 0.

## 5. Example PASS and BLOCK outputs

PASS, example fixture config, TSLA 8-share bracket, `--now "2026-10-19 10:15"`:

```text
PASS  #1 buy TSLA 8 shares, entry
          entry 364.18 (the plan's entry), stop 358.32, target 370.04: risk 5.86 a share
          max loss $46.88 (limit $50), reward:risk 1.00 (min 1)
          today before this: 0 of 3 trades, $0 of $150 daily loss

1 passed, 0 blocked at 2026-10-19 10:15 New York. Cash after the passed orders: $2,086.56 (paper account).
Every order passed. A PASS is a rules check, not a recommendation or authorization.
Education and tooling, not financial advice.
Nothing was placed. Execution remains disabled.
```

Fingerprint: `c38dc9bf3e621b26`.

BLOCK, same order with 9 shares:

```text
BLOCK #1 buy TSLA 9 shares, entry
          entry 364.18 (the plan's entry), stop 358.32, target 370.04: risk 5.86 a share
          max loss $52.74 (limit $50), reward:risk 1.00 (min 1)
          today before this: 0 of 3 trades, $0 of $150 daily loss
        - loss: 9 shares x 5.86 risk a share = $52.74 at the stop, over your $50 max loss per trade

0 passed, 1 blocked at 2026-10-19 10:15 New York. Cash after the passed orders: $5,000 (paper account).
Blocked orders do not go to the broker. Fix the order or your rules, then check again.
Education and tooling, not financial advice.
Nothing was placed. Execution remains disabled.
```

Default CLI against the current workspace refused: `no orders file (run trader-budget first) at trader/orders.json`.

Dashboard verification: the Trader risk page is read-only, shows PASS/BLOCK totals, verdicts, max loss, reward:risk, daily usage, block reasons, and the assessment timestamp. It has no approve, submit, or execute controls. `POST /api/trader-risk` returns 405. With temporary fixture files and the live clock at 00:49 New York, the page showed `BLOCK` because the market was closed. Those temporary files were removed afterwards. `trader/config.json` was restored to its previous contents.

## 6. Known limitations

- Example budget and max loss are not user settings. The live `trader/config.json` still has no `budget` and no `max_loss_per_trade_usd`, so a live check fails closed until those values are configured.
- Python `check.py` defaults a missing max loss to $50 and treats a missing broker log as empty. Tradexa requires an explicit max loss and an explicit broker state file.
- Python treats a missing portfolio as a fresh account funded with the budget. The CLI requires `trader/portfolio.json`. The pure checker can still fund from an explicit budget when a portfolio object is omitted, matching the skill table.
- Python's holiday list covers 2026–2027. Tradexa uses the existing rule-based NYSE calendar, including July 3 early close when that date is a trading day.
- `checked_at` uses the assessment clock, including `--now`, so a pinned check is reproducible. Python recorded wall-clock UTC.
- The dashboard GET recomputes the current assessment and does not write `trader/state/risk.json`. The CLI writes unless `--no-write` is set.
- This phase does not fetch quotes, place orders, or implement trader-broker.
- A stop is an order, not a promise. A fast market can fill through the stop.
- No claim is made about profitability or readiness for automated trading.

## 7. Safety confirmation

No broker orders were submitted, modified, cancelled, or replaced. No Alpaca trading endpoint was called. Execution remains disabled. Paper trading remains the default. Margin, short selling, options, and crypto remain off by default. A PASS is a rules check, not a recommendation or user authorization. Existing safety flags were not changed. Forex/OANDA code and state were not modified. Phase 45 was not started.
