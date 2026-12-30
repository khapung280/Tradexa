# PHASE 48 — Trader-PaperValidation

Run window: 2026-12-23.  
Scope: read-only and dry-run validation of the Tradexa US stock pipeline against the connected Alpaca Paper account.  
No paper order was submitted, modified, or cancelled. No live order was submitted. PaperBroker submission remained disabled. No actual order approval was created.

Existing Trader modules were not rewritten. PaperBroker GET, parse, prepare, and credential checks were reused. Forex, OANDA, risk limits, execution flags, `.env`, and `trader/config.json` were not changed. No API key or secret was printed, logged, or written to this report.

A `DRY_RUN_PASS` is not an order approval or authorization. `orderAuthorized` remains false.

## 1. Architecture

Tradexa remains Node.js + TypeScript. PaperValidation is a separate module under `src/trader-papervalidation/`.

```text
fresh GET https://paper-api.alpaca.markets
        → verify PAPER identity, status, cash, equity, buying power, positions, orders
        → reconcile against local PaperBroker records
Scanner → Entry → Exit → TimeMachine → Budget → Risk → Integration
        → buying-power and bracket dry-run checks
        → DRY_RUN_PASS or BLOCK
```

PaperValidation does not submit orders and does not create approvals. Actual Alpaca requests are GET only. Order-submission scenarios are covered with mocked HTTP in tests.

An old account snapshot is never reused as a fresh one. Missing cash, equity, or buying power is not treated as zero.

## 2. Account connectivity result

Dedicated paper credentials were present. Market-data keys were not reused.

Live read-only sync at `2026-12-23T05:18:55Z`:

- Endpoint: `https://paper-api.alpaca.markets`
- Environment: ALPACA PAPER
- Paper verified: true
- Account status: ACTIVE
- Account blocked: false
- Trading blocked: false
- Fresh snapshot: true

The previously observed Phase 47 values were not reused as the assessment snapshot. Fresh GET values were retrieved again for this phase.

## 3. Fresh account snapshot

Retrieved at `2026-12-23T05:18:55Z`:

| Field | Value |
| --- | --- |
| Cash | 100000.00 USD |
| Equity | 100000.00 USD |
| Buying power | 200000.00 USD |
| Open positions | 0 |
| Open orders | 0 |
| Recent orders | 0 |

These are the values returned by the fresh GET. They are not a promise of future buying power.

## 4. Reconciliation findings

Local PaperBroker state was compared with the fresh paper account.

- Reconciliation status: MATCHED
- Discrepancies: none
- Unknown broker orders: none
- Missing broker orders: none
- Position mismatches: none
- Duplicate client order IDs: none
- Unknown submission outcomes: none

No broker order was modified or cancelled. Local account state was not auto-repaired.

## 5. Pipeline dry-run results

Live command:

```text
npx tsx scripts/trader-papervalidation.ts --network
```

Exit code 1 because the verdict was BLOCK.

- Account: passed
- Reconciliation: passed
- Scanner: blocked — Historical candles were unavailable. No candle was invented.
- Entry through Risk: skipped because scanner did not pass
- Buying power: skipped — no proposed order notional
- Bracket: skipped — no bracket was prepared
- Verdict: BLOCK

No live candidate was manufactured. The New York clock at assessment time was `2026-12-23 00:18`, outside the cash session. `trader/config.json` still has no trading budget; none was created.

The fixture pipeline in tests produced `DRY_RUN_PASS` for the deterministic TSLA bracket and left `orderAuthorized` false.

## 6. Buying power validation

Fresh buying power was 200000.00. PaperValidation does not spend the account's full buying power automatically.

When a proposed order exists, the check compares:

- fresh buying power
- proposed notional
- existing positions and open orders
- existing `max_order_usd` and concentration limits from the current config

Live run: no proposed order, so the buying-power stage was skipped. Fixture run: 8 TSLA shares at 364.18 passed against the fixture budget and the fresh mocked buying power.

Risk limits were not changed. No real trading budget was written.

## 7. Bracket validation

Bracket checks use prepared payloads and mocked broker responses. No bracket order was submitted.

Validated cases:

- valid prepared bracket
- missing take-profit or stop-loss leg
- invalid stop/target relationship
- quantity mismatch between legs
- broker rejection, partial fill, full fill
- protection is confirmed only when broker child orders are active

A filled parent without confirming child orders is not treated as protected.

## 8. Test results

`npx vitest run tests/trader-papervalidation.test.ts`  
Result: 1 file, 34 tests, 34 passed, 0 failed. Exit code 0.

| # | Scenario | Result |
| --- | --- | --- |
| 1 | Valid paper account | fresh GET verified |
| 2 | Live endpoint rejected | BLOCK |
| 3 | Missing credentials | BLOCK; market-data keys unused |
| 4 | Account identity mismatch | discrepancy, BLOCK |
| 5 | Account blocked | BLOCK |
| 6 | Missing account snapshot | not treated as zero |
| 7 | Stale account snapshot | old snapshot refused |
| 8 | Broker API unavailable | BLOCK |
| 9 | Missing local broker state | MISSING_LOCAL |
| 10 | Unknown broker order | classified |
| 11 | Missing broker order | classified |
| 12 | Duplicate client order ID | classified |
| 13 | Position mismatch | classified |
| 14 | Quantity mismatch | classified |
| 15 | Fill price mismatch | classified |
| 16 | Insufficient buying power | BLOCK |
| 17 | Risk BLOCK | BLOCK |
| 18 | Stale Risk PASS | BLOCK |
| 19 | Changed order fingerprint | BLOCK |
| 20 | Changed plan | BLOCK |
| 21 | Missing scanner setup | BLOCK |
| 22 | Missing entry trigger | BLOCK |
| 23 | Invalid exit plan | BLOCK |
| 24 | TimeMachine insufficient history | BLOCK |
| 25 | Budget refusal | BLOCK |
| 26 | Invalid bracket | BLOCK |
| 27 | Partial fill reconciliation | protection unconfirmed |
| 28 | Full fill reconciliation | protection only after legs |
| 29 | Restart recovery | recovered, no submit |
| 30 | Corrupted local state | failed closed |
| 31 | No candidate available | BLOCK |
| 32 | Successful dry-run fixture | DRY_RUN_PASS, not authorized |
| 33 | No broker submission during tests | GET only |
| 34 | Dashboard GET/POST | read-only, POST 405 |

Related Trader, integration, PaperSim, and PaperBroker tests:

`npx vitest run tests/trader-papervalidation.test.ts tests/trader-paperbroker.test.ts tests/trader-papersim.test.ts tests/trader-integration.test.ts tests/trader-scanner.test.ts tests/trader-scanner-acceptance.test.ts tests/trader-scanner-calibration.test.ts tests/trader-scanner-detection-validation.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-scanner-provider.test.ts tests/trader-entry.test.ts tests/trader-entry-replay.test.ts tests/trader-entry-walk-forward.test.ts tests/trader-exit.test.ts tests/trader-timemachine.test.ts tests/trader-budget.test.ts tests/trader-risk.test.ts`  
Result: 17 files, 274 tests, 274 passed, 0 failed. Exit code 0.

Dashboard regression:

`npx vitest run tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/dashboard-tailscale.test.ts tests/operations.test.ts`  
Result: 4 files, 19 tests, 19 passed, 0 failed. Exit code 0.

- `npx tsc --noEmit` exited 0
- `npm run build` exited 0

## 9. Dashboard behavior

The Trader PaperValidation page is read-only. It shows paper-account verification, the latest snapshot, cash, equity, buying power, open positions, open orders, reconciliation status, pipeline stages, DRY_RUN_PASS/BLOCK, discrepancies, and last synchronization.

The page has no approve, submit, execute, cancel, or modify controls. `GET /api/trader-papervalidation` returns 200. `POST /api/trader-papervalidation` returns 405.

Browser verification: the page rendered the live BLOCK result, fresh paper snapshot, MATCHED reconciliation, and the scanner candle-unavailable reason. The PaperBroker page still loaded.

## 10. Known limitations

- Live market data was unavailable at assessment time, so the live pipeline verdict is BLOCK.
- Live `trader/config.json` still has no trading budget.
- Dashboard GET reads saved validation state and does not itself call Alpaca.
- `reusePipelineFiles` is a test-only path for fingerprint and plan mutation checks.
- Fixture `DRY_RUN_PASS` does not authorize trading.
- This phase does not start Phase 49.

## 11. Safety confirmation

- Actual Alpaca requests were GET only.
- No paper order was submitted.
- No live trading endpoint was used.
- No order was modified or cancelled.
- No automatic approval was created.
- No background submission was added.
- `orderAuthorized` remains false.
- PaperBroker submission remains disabled.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Forex/OANDA state was not modified.
- `.env` and credentials were not modified.
- No real budget configuration was written.
- Existing risk limits were not changed.
- A successful validation was not treated as authorization to trade.

## 12. Files

Created:

- `src/trader-papervalidation/errors.ts`
- `src/trader-papervalidation/types.ts`
- `src/trader-papervalidation/paths.ts`
- `src/trader-papervalidation/persist.ts`
- `src/trader-papervalidation/account.ts`
- `src/trader-papervalidation/reconcile.ts`
- `src/trader-papervalidation/buyingPower.ts`
- `src/trader-papervalidation/bracket.ts`
- `src/trader-papervalidation/run.ts`
- `src/trader-papervalidation/report.ts`
- `src/trader-papervalidation/cli.ts`
- `src/trader-papervalidation/dashboard.ts`
- `src/trader-papervalidation/index.ts`
- `scripts/trader-papervalidation.ts`
- `tests/trader-papervalidation.test.ts`
- `PHASE_48_TRADER_PAPERVALIDATION_REPORT.md`

Modified:

- `src/web/api.ts`
- `src/web/public/index.html`
- `src/web/public/app.js`
- `.gitignore`
