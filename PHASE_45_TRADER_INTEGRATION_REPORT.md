# PHASE 45 — Trader-Integration

Run window: 2026-12-23.  
Scope: integrate and validate the existing Trader-Scanner, Trader-Entry, Trader-Exit, Trader-TimeMachine, Trader-Budget, and Trader-Risk modules through explicit handoffs.  
This is an integration and validation phase. It is not an execution phase. No stock order was submitted. Forex, OANDA, risk limits, execution flags, and `.env` were not changed. The six existing modules were not rewritten. No API key or secret was printed, logged, or written to this report.

The $5,000 budget and $50 maximum loss used in fixture runs remain example values. They were not copied into `trader/config.json`.

A successful fixture pipeline does not prove trading profitability or readiness for automated trading.

## 1. Architecture and module handoffs

Tradexa remains Node.js + TypeScript. Phase 45 adds a separate orchestrator under `src/trader-integration/`. It calls the existing module functions and keeps their production file formats.

Workflow:

```text
Scanner → Entry → Exit → TimeMachine → Budget → Risk
```

| Stage | Existing module | Input | Output | Stop condition |
| --- | --- | --- | --- | --- |
| Scanner | `runTraderScanner` | daily candles from an explicit fixture or network provider | `scanner.json` research record | no provider, stale/incomplete data, no setup, or no bullish setup |
| Entry | `checkTraderEntry` | scanner symbol plus 5-minute chart | `entry.json` | status is not `triggered` |
| Exit | `buildTraderExitPlan` | triggered `entry.json` | `plan.json` | plan missing, wrong symbol/date, or stop/entry/target invalid |
| TimeMachine | `loadPlan` + `runTimemachine` | the Exit plan, unchanged | `timemachine.json` | insufficient history, plan mismatch, or verdict toward the stop |
| Budget | `sizeTrade` + `bracketOrder` | the same plan plus explicit config limits | `orders.json` | missing budget/max loss, wrong date, or zero shares |
| Risk | `assessFromFiles` | the Budget order plus portfolio, prices, and broker state | `state/risk.json` | missing files, fingerprint mismatch, or BLOCK |

Handoff rules:

- Scanner must identify an eligible bullish setup before Entry is considered.
- Entry must produce a completed trigger before Exit planning.
- Exit must produce a valid long plan with stop < entry < target.
- TimeMachine loads that plan from `plan.json` and must keep the same entry, stop, and target.
- Budget sizes that same plan. A later plan edit stops Budget.
- Risk checks the exact Budget order fingerprint. A later order edit stops Risk.
- A failed or blocked stage skips every later stage for that candidate.
- Incomplete progress written during a run is never treated as success.

### Explicit adapter

Scanner setup types (`breakout`, `bull_flag`, `bear_flag`, `oversold_bounce`) are daily research labels. Trader-Entry accepts `orb` or `level`. The adapter in `src/trader-integration/scannerAdapter.ts` hands a bullish scanner match to Entry as setup `orb`. Bearish matches stop because later stages are long-only. No scanner detection price is copied into the entry trigger, stop, or target.

### Fingerprints

- Plan fingerprint: SHA-256 of symbol, side, date, entry, stop, target, entry time, entry bar, and setup, first 16 hex characters.
- Order fingerprint: the existing Trader-Risk fingerprint of the Alpaca order fields.
- TimeMachine and Risk verdicts are bound to those fingerprints plus symbol and New York trading date.
- A changed plan invalidates the previous TimeMachine result.
- A changed order invalidates the previous Risk PASS.
- An old PASS cannot be reused for a modified order.

## 2. Files created and modified

Created:

- `src/trader-integration/errors.ts`
- `src/trader-integration/types.ts`
- `src/trader-integration/paths.ts`
- `src/trader-integration/fingerprint.ts`
- `src/trader-integration/persist.ts`
- `src/trader-integration/scannerAdapter.ts`
- `src/trader-integration/verify.ts`
- `src/trader-integration/run.ts`
- `src/trader-integration/cli.ts`
- `src/trader-integration/dashboard.ts`
- `src/trader-integration/index.ts`
- `scripts/trader-integration.ts`
- `tests/trader-integration.test.ts`
- `tests/fixtures/trader-integration/scanner-tsla-breakout.json`
- `PHASE_45_TRADER_INTEGRATION_REPORT.md`

Modified:

- `src/web/api.ts` — read-only `GET /api/trader-integration`; other methods return 405
- `src/web/public/index.html` — Trader integration nav button
- `src/web/public/app.js` — read-only Trader integration page
- `.gitignore` — ignore `trader/scanner.json` and `trader/integration.json`

Not modified:

- `src/trader-scanner/`, `src/trader-entry/`, `src/trader-exit/`, `src/trader-timemachine/`, `src/trader-budget/`, `src/trader-risk/`
- `trader/config.json`
- `.env`
- Forex/OANDA code and state
- existing risk limits and execution safety flags

## 3. Actual pipeline workflow

The orchestrator writes into an isolated work directory. Tests and the fixture CLI used a temporary directory. Production defaults remain:

- `trader/config.json`
- `trader/entry.json`
- `trader/plan.json`
- `trader/timemachine.json`
- `trader/orders.json`
- `trader/portfolio.json`
- `trader/prices.json`
- `trader/state/broker.json`
- `trader/state/risk.json`
- `trader/integration.json`

For every stage the saved assessment records input file and source module, output file and destination module, symbol, New York date, data timestamp, freshness, fingerprint where applicable, stage status, and failure or rejection reason.

The successful fixture used:

- New York time `2026-10-19 10:50`
- TSLA scanner breakout fixture
- offline entry chart `tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json`
- offline TimeMachine chart `tests/fixtures/trader-timemachine/TSLA-60d5m.json.gz`
- Exit stop `or-mid` and target `1R`
- example budget/max-loss config in the temporary directory only
- simulated portfolio cash `$5000`, a fresh TSLA price, and an empty broker log

Observed successful handoff:

- Scanner: TSLA breakout, bullish, fresh daily data
- Entry: triggered on the 10:10 bar, price 364.18
- Exit: entry 364.18, stop 358.32, target 370.04
- TimeMachine: same prices; verdict `Close to a coin flip: target first 29.2 % vs stop first 24.2 %.` with `--until` equal to the plan flat-by `15:55`
- Budget: 8 shares, fingerprint `c38dc9bf3e621b26`
- Risk: PASS, bound to that fingerprint and date `2026-10-19`
- `orderAuthorized` remained false

A TimeMachine coin-flip verdict is allowed to continue with a recorded warning. It is not a recommendation. A verdict that leans or moves strongly toward the stop blocks Budget and Risk.

The CLI fails closed unless the operator supplies `--scanner-fixture`, `--offline-entry`, and `--offline-tm`, or explicitly passes `--network`. No sample or fabricated live data is substituted.

## 4. Test scenarios and results

`npx vitest run tests/trader-integration.test.ts`  
Result: 1 file, 18 tests, 18 passed. Exit code 0.

| Scenario | Result |
| --- | --- |
| Complete successful fixture pipeline | passed; Risk PASS is not authorization |
| Deterministic rerun of the same fixtures | same plan and order fingerprints |
| Scanner rejection | stopped at scanner; Entry not started |
| Entry with no trigger | stopped at entry; Exit skipped |
| Invalid exit plan (`price:400`) | stopped at exit; TimeMachine skipped |
| TimeMachine rejection (`2R`) | blocked; Budget skipped |
| Insufficient TimeMachine history | failed; Budget skipped |
| Budget refusal with missing limits | failed; Risk skipped |
| Risk BLOCK after three placed entries | blocked |
| Stale price | recorded as stale; plan entry unchanged |
| Missing broker state | failed closed at Risk |
| Modified plan fingerprint | previous TimeMachine result invalid |
| Modified order fingerprint | previous Risk PASS invalid |
| Duplicate TSLA order already placed today | Risk BLOCK |
| Restart from an incomplete assessment | incomplete is not success; resume completed |
| Failed stage cannot proceed | no later outputs written |
| Missing files, invalid JSON, stale scanner data, missing CLI sources | failed closed |
| Read-only dashboard GET and POST 405 | passed |

Related Trader tests:

`npx vitest run tests/trader-integration.test.ts tests/trader-scanner.test.ts tests/trader-scanner-acceptance.test.ts tests/trader-scanner-calibration.test.ts tests/trader-scanner-detection-validation.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-scanner-provider.test.ts tests/trader-entry.test.ts tests/trader-entry-replay.test.ts tests/trader-entry-walk-forward.test.ts tests/trader-exit.test.ts tests/trader-timemachine.test.ts tests/trader-budget.test.ts tests/trader-risk.test.ts`  
Result: 14 files, 176 tests, 176 passed. Exit code 0.

Dashboard regression:

`npx vitest run tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/dashboard-tailscale.test.ts tests/operations.test.ts`  
Result: 4 files, 19 tests, 19 passed. Exit code 0.

Typecheck and build:

- `npx tsc --noEmit` exited 0
- `npm run build` exited 0

Fixture CLI:

```text
npx tsx scripts/trader-integration.ts --dir <temp> --now "2026-10-19 10:50" --symbol TSLA --scanner-fixture tests/fixtures/trader-integration/scanner-tsla-breakout.json --offline-entry tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json --offline-tm tests/fixtures/trader-timemachine/TSLA-60d5m.json.gz --stop or-mid --target 1R
```

Exit code 0. Status `passed`. Orders false. Execution false. Live false. Order authorized false.

The full fixture pipeline passed.

## 5. Integration limitations

- Live `trader/config.json` still has no `budget` and no `max_loss_per_trade_usd`. A live Budget or Risk stage fails closed until those values are configured by the user. This phase did not create that configuration.
- Scanner research matches are not Entry triggers. The orb adapter only selects the Entry setup; Entry still has to trigger on completed 5-minute bars.
- Downstream stages remain long-only. A bearish scanner match stops the candidate.
- TimeMachine needs at least 20 full prior 5-minute sessions. Missing history stops the candidate.
- TimeMachine uses the Exit plan's `flat_by` as `--until`. The 1R fixture verdict is therefore the 15:55 replay, not the default 16:00 replay.
- A stale quote is ignored by Budget and Risk and recorded as stale. No replacement price is invented.
- The dashboard reads the last saved `trader/integration.json`. It does not run the live pipeline and does not write files.
- Resume re-runs the pipeline from the current files. Incomplete status is never treated as success. Saved PASS verdicts are rejected when the plan or order fingerprint no longer matches.
- Fixture candles and the example account are test data. They are not live market prices or a real trading budget.
- This phase does not fetch broker account state, place orders, or implement trader-broker.

## 6. Dashboard behavior

The Trader integration page is read-only. It shows:

- pipeline stages and each stage status
- symbol and New York trading date
- data freshness and timestamps
- input/output handoff files and modules
- rejection or block reason
- last assessment time
- whether saved TimeMachine and Risk verdicts still match the current plan and order

It has no approve, submit, execute, or broker-order controls. `POST /api/trader-integration` returns 405. Orders, execution, live trading, and order authorization remain false.

Browser verification: the page rendered the fixture assessment for TSLA on 2026-10-19, including all six passed stages, fingerprints, freshness, and the note that a Risk PASS is not authorization. The Trader risk page still loaded. The copied `trader/integration.json` used for that view was removed afterwards.

## 7. Safety confirmation

- No Alpaca trading endpoint was called.
- No broker order was submitted, modified, or cancelled.
- No automated paper order was placed.
- No live trading was enabled.
- Existing execution safety flags were not changed.
- Forex/OANDA code and state were not changed.
- Existing risk limits were not changed.
- No real budget configuration was written.
- `.env` and API credentials were not modified.
- A Risk PASS was not converted into order authorization.
- Trader-Risk PASS means only that the proposed order passed its configured checks.

## 8. Exact commands

Fixture pipeline, isolated directory with example config, portfolio, prices, and broker state:

```text
npx tsx scripts/trader-integration.ts --dir <workdir> --now "2026-10-19 10:50" --symbol TSLA --scanner-fixture tests/fixtures/trader-integration/scanner-tsla-breakout.json --offline-entry tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json --offline-tm tests/fixtures/trader-timemachine/TSLA-60d5m.json.gz --stop or-mid --target 1R
```

Resume an incomplete run:

```text
npx tsx scripts/trader-integration.ts --dir <workdir> --now "2026-10-19 10:50" --symbol TSLA --scanner-fixture tests/fixtures/trader-integration/scanner-tsla-breakout.json --offline-entry tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json --offline-tm tests/fixtures/trader-timemachine/TSLA-60d5m.json.gz --resume
```

Validation:

```text
npx vitest run tests/trader-integration.test.ts
npx vitest run tests/trader-integration.test.ts tests/trader-scanner.test.ts tests/trader-scanner-acceptance.test.ts tests/trader-scanner-calibration.test.ts tests/trader-scanner-detection-validation.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-scanner-provider.test.ts tests/trader-entry.test.ts tests/trader-entry-replay.test.ts tests/trader-entry-walk-forward.test.ts tests/trader-exit.test.ts tests/trader-timemachine.test.ts tests/trader-budget.test.ts tests/trader-risk.test.ts
npx vitest run tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/dashboard-tailscale.test.ts tests/operations.test.ts
npx tsc --noEmit
npm run build
```

## 9. Acceptance

The six modules work together through explicit, validated handoffs. Every tested failure stopped the affected candidate. Stale TimeMachine and Risk verdicts were not reused after a plan or order change. No broker execution capability was introduced.

The full fixture pipeline passed. Phase 46 was not started.
