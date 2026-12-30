# PHASE 46 — Trader-PaperSim

Run window: 2026-12-23.  
Scope: add an internal, deterministic, restart-safe paper simulation engine that consumes proposed orders after a current Trader-Risk PASS.  
This phase is simulation only. No broker order was submitted, modified, or cancelled. Forex, OANDA, risk limits, execution flags, and `.env` were not changed. Existing Trader modules were not rewritten. No API key or secret was printed, logged, or written to this report.

The example PaperSim `initial_cash` of 10000 is a fixture value. It was not copied from a real account, and `trader/config.json` was not modified.

Simulated results do not prove profitability or readiness for automated trading.

## 1. Architecture

Tradexa remains Node.js + TypeScript. PaperSim is a separate module under `src/trader-papersim/`. It does not place orders and does not call Alpaca trading endpoints.

```text
orders.json + risk.json + plan.json + PaperSim config + completed 5-minute bars
        → validate PASS, fingerprint, date, prices, freshness
        → simulate entry / stop / target / flat
        → persist trader/papersim/state.json
        → performance report
```

PaperSim never creates a simulated trade from a scanner signal alone. The existing pipeline must already have produced a proposed order and a Risk assessment.

A Risk PASS is not execution authorization. `orderAuthorized` remains false.

## 2. Input and output schemas

Inputs, using the existing production schemas:

- `trader/orders.json` — Trader-Budget proposed brackets
- `trader/state/risk.json` — Trader-Risk assessment
- `trader/plan.json` — Trader-Exit plan
- completed 5-minute bars from the existing Trader-Entry chart provider interface
- `trader/papersim/config.json` — dedicated simulation config

An order is simulated only when:

- the Risk verdict is `PASS`
- the Risk fingerprint matches the current proposed order
- the Risk date matches the current New York trading date
- symbol, side, quantity, entry, stop, and target are valid
- `plan.json` still matches the order prices when the plan symbol is the same
- required market data is present and sufficiently fresh

BLOCK, missing risk files, malformed JSON, stale verdicts, and fingerprint mismatches are not treated as PASS.

PaperSim config requires an explicit `initial_cash`. Conservative defaults exist for commission, fees, slippage, fill model, position caps, freshness, mode, and seed. Initial cash is never invented and is never taken from a real account or `trader/config.json`.

Outputs:

- `trader/papersim/state.json` — simulated portfolio, ledger, fills, equity curve, checksum
- CLI performance report

Each simulated trade records a `sim-` trade ID, symbol, side, order fingerprint, Risk fingerprint, planned entry/stop/target, simulated fill prices, filled quantity, timestamps, slippage, fees, gross and net P&L, exit reason, and status. `broker_order_id` is always `null`.

Supported states: `PENDING`, `OPEN`, `PARTIALLY_FILLED`, `CLOSED`, `REJECTED`, `EXPIRED`.

## 3. Fill-model assumptions

Default fill model: `next_bar_open`.

- Only completed 5-minute bars are used. Forming or unsettled bars are ignored.
- An order is not filled before its eligible timestamp, taken from the plan entry time on the New York trading date.
- Future candles are not used. A bar must have closed by the simulation clock.
- Market entries fill at the open of the first eligible completed bar, plus configured buy slippage.
- Limit entries do not fill merely because the limit was touched. The bar low must trade through the limit. No price improvement above the conservative limit fill is assumed beyond a gap through the limit.
- `touch_through` applies the same trade-through rule to the planned entry.
- `volume_partial` is the only model that can partial-fill. Quantity per bar is `floor(volume * volume_participation)`. Missing volume fills nothing on that bar.
- Stop-loss fills when a completed bar trades at or through the stop. An opening gap through the stop fills at the bar open, then sell slippage is applied.
- Take-profit is treated as a limit: the bar high must trade through the target. A gap above the target still fills at the planned target, not at the better open.
- If one candle touches both stop and target and the intrabar sequence is unknown, the stop is filled first.
- `flat_by` closes any remaining open quantity at that bar's close, with sell slippage.
- Unfilled day orders expire at `flat_by`.
- Planned entry, stop, and target are preserved. The strategy plan is not rewritten to obtain a fill.
- Simulated fill prices are stored separately from the market prices used to derive them.
- Providers and feeds are recorded on first use and must stay the same for later bars of that simulation.

## 4. Persistence and restart behavior

State lives in `trader/papersim/`, separate from broker state and `trader/portfolio.json`.

Atomic writes use the existing `atomicWriteJson` helper. The state file stores initial and available cash, buying power, open positions, closed trades, pending/open trades, the ledger, realized and unrealized P&L, equity, last processed bar timestamps, processed order fingerprints, processed candle keys, provider/feed, and a checksum.

Restart rules:

- A closed, rejected, or expired fingerprint is not simulated again.
- An open or pending trade continues from later completed bars.
- The same candle is not marked twice.
- If `initial_cash` in config no longer matches the persisted portfolio, PaperSim fails closed.
- Corrupt JSON, an unrecognized schema, or a checksum mismatch fails closed. The portfolio is not silently reset.

## 5. Performance calculations

The report includes total trades, wins, losses, win rate, gross profit, gross loss, net P&L, profit factor, average win, average loss, expectancy, maximum drawdown, total fees, total slippage, open positions, and the equity curve.

Zero trades return `null` for win rate, profit factor, average win, average loss, and expectancy. Zero gross loss returns `null` for profit factor. Drawdown is the largest peak-to-trough decline on the simulated equity curve, starting from initial cash.

All figures are labeled simulated.

## 6. Test scenarios and results

`npx vitest run tests/trader-papersim.test.ts`  
Result: 1 file, 29 tests, 29 passed, 0 failed. Exit code 0.

| # | Scenario | Result |
| --- | --- | --- |
| 1 | Valid Risk PASS order | OPEN simulated trade, fingerprint matched |
| 2 | Risk BLOCK order | rejected, not simulated |
| 3 | Missing risk file | failed closed |
| 4 | Stale Risk verdict | failed closed |
| 5 | Changed order fingerprint | failed closed |
| 6 | Changed plan | failed closed |
| 7 | Missing configuration | failed closed |
| 8 | Missing market data | failed closed |
| 9 | Stale market data | failed closed |
| 10 | Incomplete candle | remained PENDING, no fill |
| 11 | Entry fill | filled at next completed open plus slippage |
| 12 | Stop-loss fill | CLOSED, negative net P&L |
| 13 | Take-profit fill | CLOSED at planned target after trade-through |
| 14 | Stop and target in the same candle | stop first |
| 15 | Opening gap through stop | filled at the gap open |
| 16 | Insufficient cash | REJECTED |
| 17 | Fees and slippage | both recorded and deducted |
| 18 | Duplicate order processing | one trade after rerun |
| 19 | Duplicate candle processing | same fills and candle keys |
| 20 | Restart and recovery | open trade later closed once |
| 21 | Corrupted persistence | failed closed, no reset |
| 22 | Multiple positions | two open simulated positions |
| 23 | Partial fills | `volume_partial` filled across bars |
| 24 | Rejected order | max position size REJECTED |
| 25 | Closed-trade P&L | gross and net matched fills and fees |
| 26 | Drawdown | positive after a losing close |
| 27 | Zero-trade performance | no division errors |
| 28 | Provider consistency | mixed provider rejected |
| 29 | Dashboard GET/POST | read-only page, POST 405 |

Related Trader tests, including integration:

`npx vitest run tests/trader-papersim.test.ts tests/trader-integration.test.ts tests/trader-scanner.test.ts tests/trader-scanner-acceptance.test.ts tests/trader-scanner-calibration.test.ts tests/trader-scanner-detection-validation.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-scanner-provider.test.ts tests/trader-entry.test.ts tests/trader-entry-replay.test.ts tests/trader-entry-walk-forward.test.ts tests/trader-exit.test.ts tests/trader-timemachine.test.ts tests/trader-budget.test.ts tests/trader-risk.test.ts`  
Result: 15 files, 205 tests, 205 passed, 0 failed. Exit code 0.

Dashboard regression:

`npx vitest run tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/dashboard-tailscale.test.ts tests/operations.test.ts`  
Result: 4 files, 19 tests, 19 passed, 0 failed. Exit code 0.

- `npx tsc --noEmit` exited 0
- `npm run build` exited 0

Fixture CLI against an isolated directory, offline TSLA 5-minute bars, and `--now "2026-10-19 10:50"` exited 0. It opened one simulated TSLA position and left `orderAuthorized` false.

## 7. Dashboard details

The Trader PaperSim page is read-only. It shows simulated cash, equity, open positions, closed trades, pending/open simulated orders, simulated fills, net P&L, win rate, profit factor, drawdown, fees, slippage, and last update time.

The page states that the figures are not brokerage cash, positions, or fills. It has no approve, submit, execute, or broker controls. `GET /api/trader-papersim` returns 200. `POST /api/trader-papersim` returns 405.

Browser verification: the page rendered the isolated fixture simulation, including simulated cash, the open TSLA position, the simulated entry fill, and the note that results are simulated. The Trader integration page still loaded. The copied `trader/papersim/` directory used for that view was removed afterwards.

## 8. Safety confirmation

- No Alpaca trading endpoint was called.
- No broker order was submitted, modified, or cancelled.
- No automated Alpaca Paper Trading was used.
- No live trading was enabled.
- Real account balances were not used as simulated starting cash.
- No real budget configuration was written.
- Execution flags were not changed.
- `orderAuthorized` remains false.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Forex/OANDA code and state were not changed.
- `.env` and API credentials were not modified.
- A Risk PASS was not converted into actual order authorization.

## 9. CLI usage examples

Create `trader/papersim/config.json` with an explicit `initial_cash`. Do not put that value in `trader/config.json`.

Offline replay:

```text
npx tsx scripts/trader-papersim.ts --now "2026-10-19 10:50" --offline tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json
```

Isolated work directory:

```text
npx tsx scripts/trader-papersim.ts --workdir <dir> --now "2026-10-19 10:50" --offline <chart.json>
```

Alpaca IEX read-only bars, only when market-data credentials and the existing data gate allow it:

```text
npx tsx scripts/trader-papersim.ts --network --now "2026-10-19 10:50"
```

JSON output:

```text
npx tsx scripts/trader-papersim.ts --json --offline <chart.json>
```

Without `--offline` or `--network`, the CLI fails closed and invents no candles.

## 10. Known limitations

- PaperSim simulates long bracket orders only.
- Live `trader/config.json` still has no trading budget. PaperSim does not read or write that file for cash.
- The default dashboard reads `trader/papersim/state.json` and does not run a simulation.
- Freshness is measured from the last completed 5-minute bar to the simulation clock.
- Intrabar order is unknown, so a candle that touches both stop and target is filled as a stop.
- Limit targets require a trade-through, not a mere touch.
- `volume_partial` needs bar volume. Missing volume does not invent liquidity.
- Yahoo or other unofficial feeds are not selected by the CLI. Tests may inject fixture providers.
- Open simulated trades are listed with pending items until they close.
- Fixture cash, bars, and P&L are simulation data. They are not live market results.
- This phase does not implement trader-broker or any later phase.

## 11. Files

Created:

- `src/trader-papersim/errors.ts`
- `src/trader-papersim/types.ts`
- `src/trader-papersim/paths.ts`
- `src/trader-papersim/config.ts`
- `src/trader-papersim/persist.ts`
- `src/trader-papersim/validate.ts`
- `src/trader-papersim/market.ts`
- `src/trader-papersim/money.ts`
- `src/trader-papersim/engine.ts`
- `src/trader-papersim/performance.ts`
- `src/trader-papersim/run.ts`
- `src/trader-papersim/report.ts`
- `src/trader-papersim/cli.ts`
- `src/trader-papersim/dashboard.ts`
- `src/trader-papersim/index.ts`
- `scripts/trader-papersim.ts`
- `tests/trader-papersim.test.ts`
- `tests/fixtures/trader-papersim/config.example.json`
- `PHASE_46_TRADER_PAPERSIM_REPORT.md`

Modified:

- `src/web/api.ts`
- `src/web/public/index.html`
- `src/web/public/app.js`
- `.gitignore`

Phase 47 was not started.
