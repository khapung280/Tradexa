# PHASE 49 — Trader-Paper Trading Readiness Gate

Run window: 2026-12-23.  
Scope: read-only readiness and validation of whether Tradexa can produce a genuine, fully validated Alpaca Paper trade candidate.  
No paper order was submitted, modified, or cancelled. No live order was submitted. PaperBroker submission remained disabled. No actual order approval was created.

`READY_FOR_EXPLICIT_PAPER_AUTHORIZATION` means readiness checks passed only. It is not authorization and does not enable submission.

Existing Trader pipeline modules were not rewritten. PaperValidation, PaperBroker GET, Scanner, Entry, Exit, TimeMachine, Budget, Risk, and Integration were reused. Forex, OANDA, risk limits, execution flags, `.env`, and `trader/config.json` were not changed. No API key, secret, account ID, or raw candle price was printed, logged, or written to this report.

## 1. Architecture

Tradexa remains Node.js + TypeScript. PaperReadiness is a separate module under `src/trader-paperreadiness/`.

```text
Alpaca IEX market-data credentials
        → historical candle retrieval and data-quality checks
fresh GET https://paper-api.alpaca.markets
        → PaperValidation account, reconciliation, buying power, bracket
Scanner → Entry → Exit → TimeMachine → Budget → Risk → Integration
        → PaperBroker prepare-only → PaperValidation
        → BLOCK | NO_CANDIDATE | READY_FOR_EXPLICIT_PAPER_AUTHORIZATION
```

Each pipeline stage receives the actual output of the previous stage. Fixture evaluation is kept separate from live evaluation. Live evaluation refuses fixture paths. Yahoo is not used as a fallback. Paper keys are not reused as market-data keys.

PaperReadiness does not submit orders and does not create approvals. Broker interaction is GET only.

## 2. Historical candle diagnosis

Phase 48 live `--network` at `2026-12-23T05:18:55Z` stopped at Scanner with the generic message “Historical candles were unavailable. No candle was invented.” The saved scanner issues recorded the underlying code `auth_rejected` for every universe symbol. Provider selection itself succeeded: `ALPACA_MARKET_DATA_ENABLED` was `true`, feed `iex`, and market-data credential names were present.

Inspected request path:

- Endpoint: `GET https://data.alpaca.markets/v2/stocks/bars`
- Parameters: `symbols`, `timeframe=1Day`, `start`/`end` 120-day lookback, `feed=iex`, `adjustment=raw`, `limit=10000`, `sort=asc`, pagination via `page_token`
- Credentials: `ALPACA_API_KEY_ID` / `ALPACA_API_SECRET_KEY`
- Paper account endpoint remains `https://paper-api.alpaca.markets` with `ALPACA_PAPER_API_KEY_ID` / `ALPACA_PAPER_SECRET_KEY`
- HTTP 401 is mapped to `auth_rejected`. HTTP 403 is mapped to `auth_or_subscription_rejected`.
- Completed daily bars are filtered after America/New_York session-date handling.

Live read-only probe, without printing secrets:

| Request | Credential pair | Result |
| --- | --- | --- |
| IEX daily bars and latest quote on `data.alpaca.markets` | market-data keys | HTTP 401, nginx `Authorization Required` |
| IEX daily bars on `data.alpaca.markets` | paper keys | HTTP 200 JSON bars |
| Paper account GET on `paper-api.alpaca.markets` | paper keys | HTTP 200, ALPACA PAPER, ACTIVE |

Root cause: the configured Alpaca IEX market-data credentials are rejected by `https://data.alpaca.markets`. This is an authentication failure, not a symbol, timeframe, timezone, pagination, completed-candle, or parser defect. The IEX feed and data host are reachable. The paper trading host is reachable.

This was not treated as a safe code fix. `.env` was not modified. The scanner was not switched to paper keys or Yahoo. No candle was invented.

A small diagnostic change was made in `src/trader-scanner/scan.ts` so the scanner issue detail now includes the actual error code, for example `auth_rejected`. Retrieval behavior is unchanged.

## 3. Genuine market-data validation

PaperReadiness checks:

- historical retrieval success or failure
- provider/feed consistency (`alpaca_iex` / `iex` for live evaluation)
- valid OHLCV
- chronological order and duplicate timestamps
- incomplete-candle exclusion
- America/New_York session-date correctness
- missing US equity sessions, excluding weekends and the verified 2026 NYSE holidays
- coverage against the scanner minimum of 30 completed daily bars
- freshness against the existing 4-day daily stale window

If retrieval fails, later quality checks are recorded as not evaluated. No candle, volume, price, setup, or candidate is manufactured.

Live result at `2026-12-23T05:26:35Z`:

- Provider: `alpaca_iex`
- Feed: `iex`
- Retrieval: failed (`auth_rejected`)
- Symbols with candles: 0/20
- Completed candles: 0
- Latest completed candle: n/a
- Freshness: unknown
- Scanner: `DATA_UNAVAILABLE`

## 4. End-to-end readiness evaluation

Live command:

```text
npx tsx scripts/trader-paperreadiness.ts --network
```

Exit code 1 because the verdict was BLOCK.

Fresh paper snapshot at `2026-12-23T05:26:35Z`:

| Field | Value |
| --- | --- |
| Environment | ALPACA PAPER |
| Paper verified | true |
| Account status | ACTIVE |
| Cash | 100000.00 USD |
| Equity | 100000.00 USD |
| Buying power | 200000.00 USD |
| Positions | 0 |
| Open orders | 0 |
| Existing exposure | 0 |
| Reconciliation | MATCHED |

Pipeline:

- Market data: blocked — `auth_rejected`
- Account: passed
- Reconciliation: passed
- Scanner: blocked — historical candles unavailable (`auth_rejected`)
- Entry through Risk: not run because scanner did not pass
- Integration: blocked
- Buying power / bracket / PaperBroker prepare: skipped because no Risk PASS order existed
- PaperValidation: BLOCK
- Final readiness: **BLOCK**

No live candidate was manufactured. The New York clock at assessment time was `2026-12-23 00:26`, outside the cash session. `trader/config.json` still has no trading budget; none was created.

The fixture pipeline in tests produced `READY_FOR_EXPLICIT_PAPER_AUTHORIZATION` for the deterministic TSLA bracket and left `orderAuthorized` false. That fixture result is not a live candidate.

If genuine scanner data is available and no setup exists, PaperReadiness returns `NO_CANDIDATE`.

## 5. Paper account safety

- Actual Alpaca requests were GET only.
- No paper order was submitted.
- No live trading endpoint was used.
- No order was modified or cancelled.
- `orderAuthorized` remains false.
- `TRADER_PAPER_ORDER_SUBMISSION_ENABLED` remains false.
- PaperBroker `submission_enabled` remains false.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Live evaluation injects an Alpaca-only entry provider so Yahoo is not selected as a fallback.

## 6. Test results

`npx vitest run tests/trader-paperreadiness.test.ts`  
Result: 1 file, 26 tests, 26 passed, 0 failed. Exit code 0.

Covered scenarios include historical retrieval success and failure, invalid/stale/incomplete/duplicate candles, missing sessions, timezone/session errors, provider/feed mismatch, genuine fixture candidate, no candidate, blocked pipeline stages, stale fingerprints and changed plans, insufficient buying power, existing positions/open orders, invalid quantity, full readiness pass, missing credentials, broker API failure, restart persistence, no broker submission, and execution flags remaining false.

Related Trader, integration, PaperSim, PaperBroker, PaperValidation, scanner, and dashboard tests:

`npx vitest run tests/trader-paperreadiness.test.ts tests/trader-papervalidation.test.ts tests/trader-paperbroker.test.ts tests/trader-papersim.test.ts tests/trader-integration.test.ts tests/trader-risk.test.ts tests/trader-budget.test.ts tests/trader-timemachine.test.ts tests/trader-exit.test.ts tests/trader-entry.test.ts tests/trader-entry-replay.test.ts tests/trader-entry-walk-forward.test.ts tests/trader-scanner.test.ts tests/trader-scanner-provider.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-scanner-acceptance.test.ts tests/trader-scanner-calibration.test.ts tests/trader-scanner-detection-validation.test.ts tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/dashboard-tailscale.test.ts tests/operations.test.ts`  
Result: 22 files, 319 tests, 319 passed, 0 failed. Exit code 0.

- `npx tsc --noEmit` exited 0
- `npm run build` exited 0

## 7. Dashboard behavior

The Trader PaperReadiness page is read-only. It shows provider and feed, historical coverage and freshness, data-quality checks, scanner result, each pipeline stage, paper snapshot timestamp, buying power, exposure, final readiness status, and exact blockers.

The page has no approve, submit, execute, cancel, or modify controls. `GET /api/trader-paperreadiness` returns 200. `POST /api/trader-paperreadiness` returns 405.

Browser verification: the page rendered the live BLOCK result, Alpaca IEX provider/feed, `auth_rejected` retrieval failure, fresh paper snapshot, buying power 200000, exposure 0, and the blocked pipeline stages. The PaperValidation page still loaded.

## 8. Remaining blockers

- Configured market-data credentials are rejected by Alpaca IEX with HTTP 401 `auth_rejected`.
- Live historical candles were therefore unavailable. No genuine live scanner setup could be evaluated.
- Live `trader/config.json` still has no trading budget.
- Assessment time was outside the US cash session.
- PaperBroker submission remains disabled, as required.
- This phase does not start Phase 50 and does not authorize the first paper trade.

## 9. Files

Created:

- `src/trader-paperreadiness/errors.ts`
- `src/trader-paperreadiness/types.ts`
- `src/trader-paperreadiness/paths.ts`
- `src/trader-paperreadiness/persist.ts`
- `src/trader-paperreadiness/marketData.ts`
- `src/trader-paperreadiness/run.ts`
- `src/trader-paperreadiness/report.ts`
- `src/trader-paperreadiness/cli.ts`
- `src/trader-paperreadiness/dashboard.ts`
- `src/trader-paperreadiness/index.ts`
- `scripts/trader-paperreadiness.ts`
- `tests/trader-paperreadiness.test.ts`
- `PHASE_49_TRADER_PAPERREADINESS_REPORT.md`

Modified:

- `src/trader-scanner/scan.ts`
- `src/web/api.ts`
- `src/web/public/index.html`
- `src/web/public/app.js`
- `.gitignore`
