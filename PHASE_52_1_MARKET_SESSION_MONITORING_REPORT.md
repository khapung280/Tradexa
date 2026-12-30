# PHASE 52.1 — Trader Market Session Monitoring

Run window: 2026-12-23.  
Scope: read-only US cash-session monitoring for the existing 20-symbol Trader watchlist.  
No paper or live order was submitted, modified, or cancelled. PaperBroker submission remained disabled. `.env` and credentials were not modified. The approved $10,000 budget, risk limits, and Scanner strategy thresholds were not changed. Forex/OANDA state was not changed.

`READY_FOR_EXPLICIT_PAPER_AUTHORIZATION` means every monitored stage passed. It is not authorization and does not submit an order.

## 1. Market calendar

Session status uses `America/New_York` and the existing NYSE cash-equity calendar.

- Regular cash session: 09:30 to 16:00 ET, or 13:00 ET on an official early close
- Pre-market: 04:00 to 09:30 ET
- Post-market: cash close to 20:00 ET
- Closed: weekends, official holidays, and hours outside 04:00–20:00 ET
- Verified 2024–2026 holidays and early closes are cross-checked against the production calendar. A mismatch fails closed.

Nepal local time is not used to decide whether the US cash market is open. At 2026-12-23 11:49 NPT the New York clock was 01:04 ET and the session was closed.

Only completed candles are evaluated. A forming daily candle is rejected and is not treated as a completed signal.

## 2. Polling behavior

The dashboard backend starts one monitor worker. The CLI can also run one cycle, start the worker, print status, or request a clean stop.

- Cash session interval: 60 seconds, minimum 30 seconds
- Closed / pre-market / post-market interval: 300 seconds
- Rate-limit backoff: at least 120 seconds
- Alpaca IEX GET uses explicitly selected paper credentials. There is no silent fallback.
- Existing Scanner pagination and retry behavior is reused
- A lock file prevents a second worker. A live `--start` while the dashboard worker was running was refused.
- State is written once per cycle with an atomic checksummed file
- Restart recovers persisted candidate history. A dead lock PID can be replaced. An old completed-candle fingerprint is not treated as a new signal.

Monitoring does not depend on the browser tab. It stops when the local Tradexa backend or computer is stopped.

## 3. Scanner and candidate pipeline

Each cycle reuses Trader-Scanner without changing strategy rules.

Live cycle at 2026-12-23 01:07 ET:

- Status: `MARKET_CLOSED`
- New York time: 2026-12-23 01:07:39
- Watchlist: 20/20
- Freshness: fresh
- Latest completed daily candle: 2026-12-22T05:00:00.000Z
- Scanner: `NO_SETUP_FOUND`
- Provider `alpaca_iex`, feed `iex`, credential source `paper`
- Paper cash 100000, equity 100000, buying power 200000, exposure 0, positions 0, open orders 0
- Candidates: none
- Overnight latest quotes were stale. Completed daily candles were still scanned. No price, candle, or candidate was invented.

When a genuine bullish setup appears during the cash session, the monitor hands it to the existing PaperReadiness chain:

Scanner → Entry → Exit → TimeMachine → Budget → Risk → Integration → PaperValidation

A failed stage is not skipped. A late or invalid entry is not promoted. Bearish setups stop because later stages are long-only.

Fixture tests covered no candidate, genuine candidate detection, duplicate signals, blocked Entry, blocked Exit, missing budget, full fixture readiness, stale data, account GET failure, and rate limits. Live evaluation refuses fixture candidates.

## 4. Dashboard

Read-only page: Market session monitoring.  
API: `GET /api/trader-market-monitor`. `POST` returns 405.

The page shows New York session status, worker health, last and next poll times, watchlist coverage, freshness, scanner results and rejection reasons, candidates, stage verdicts, candidate history, paper account snapshot, and errors. It states when the worker is stopped or data is stale.

Browser verification showed worker running, owner `dashboard`, health `ok`, status `MARKET_CLOSED`, 20/20 coverage, `NO_SETUP_FOUND`, paper credential source, and closed execution flags. The page has no approve, submit, execute, cancel, or modify controls.

## 5. Tests

`npx vitest run tests/trader-market-monitor.test.ts`

Result: 1 file, 16 tests, 16 passed, 0 failed. Exit code 0.

Related regression:

`npx vitest run tests/trader-market-monitor.test.ts tests/trader-paperreadiness.test.ts tests/trader-phase52-paper-readiness.test.ts tests/trader-scanner.test.ts tests/trader-scanner-provider.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-entry.test.ts tests/trader-exit.test.ts tests/trader-timemachine.test.ts tests/trader-budget.test.ts tests/trader-budget-config.test.ts tests/trader-risk.test.ts tests/trader-integration.test.ts tests/trader-papervalidation.test.ts tests/trader-paperbroker.test.ts tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/dashboard-tailscale.test.ts`

Result: 18 files, 286 tests, 286 passed, 0 failed. Exit code 0.

- `npx tsc --noEmit` exited 0
- `npm run build` exited 0

Covered:

- market open, closed, holidays, and early closes
- Nepal / New York timezone conversion
- completed versus forming candles
- all 20 watchlist symbols
- no candidate
- genuine candidate detection
- duplicate signals
- blocked Entry and Exit stages
- missing budget
- full fixture candidate readiness
- stale market data and failed paper-account GET
- API rate limits
- process restart and duplicate worker prevention
- no broker submission calls
- execution flags remain disabled

Fixtures are separate from live market evaluation.

## 6. Safety confirmation

- Actual Alpaca requests were GET only
- No paper or live order was submitted
- PaperBroker submission was not enabled
- `orderAuthorized` remained false
- Live trading remained disabled
- The approved $10,000 budget and risk limits were not changed
- Scanner strategy thresholds were not changed
- `.env` and credentials were not modified
- Forex/OANDA state was not changed
- Phase 53 was not started

## 7. Remaining limitations

- The live cash session was closed, so no live candidate pipeline ran. The live result is `MARKET_CLOSED` with `NO_SETUP_FOUND`.
- Overnight latest quotes are stale. Daily completed-candle scanning still ran.
- Live Entry still requests the current New York session window. Before the open, that window is empty or rejected. The monitor does not invent intraday candles.
- IEX remains a single-venue feed.
- Monitoring stops if the dashboard backend or computer stops.
- A candidate that later passes every stage is only ready for a separate explicit authorization.

## 8. Files

Created:

- `src/trader-market-monitor/errors.ts`
- `src/trader-market-monitor/types.ts`
- `src/trader-market-monitor/paths.ts`
- `src/trader-market-monitor/calendar.ts`
- `src/trader-market-monitor/persist.ts`
- `src/trader-market-monitor/cycle.ts`
- `src/trader-market-monitor/worker.ts`
- `src/trader-market-monitor/dashboard.ts`
- `src/trader-market-monitor/report.ts`
- `src/trader-market-monitor/cli.ts`
- `src/trader-market-monitor/index.ts`
- `scripts/trader-market-monitor.ts`
- `tests/trader-market-monitor.test.ts`
- `PHASE_52_1_MARKET_SESSION_MONITORING_REPORT.md`

Modified:

- `src/web/api.ts`
- `src/web/server.ts`
- `src/web/public/index.html`
- `src/web/public/app.js`
- `.gitignore`
