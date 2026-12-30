# PHASE 52.3 — Live Stock Monitoring Dashboard

Run window: 2026-12-23.  
Scope: read-only visual monitoring terminal for the existing 20 NASDAQ/NYSE symbols.  
No paper or live order was submitted, prepared for submission, authorized, modified, or cancelled. PaperBroker submission remained disabled. `.env` and credentials were not modified. The approved $10,000 budget, risk limits, and Scanner/Entry/Exit/TimeMachine/Budget/Risk rules were not changed. Forex/OANDA state was not changed. Phase 53 was not started.

`READY_FOR_EXPLICIT_PAPER_AUTHORIZATION` remains informational. It is not authorization and does not submit an order.

## 1. What changed

The Market Session Monitoring page is now a continuously updating stock monitoring terminal.

- Top bar: market session, New York clock, worker status, Alpaca IEX feed, credential source, last successful market-data time, and last UI refresh time
- Main: 20-symbol watchlist, selected-symbol candlestick chart, and volume
- Lower: four scanner strategies with rejection reasons, candidate timeline, persisted stage evidence, and monitoring errors
- Auto-refresh defaults to 8 seconds and can be set to 5, 8, or 10 seconds
- Browser refresh reads cached backend snapshots. It does not start a second worker
- Closing the browser does not stop the backend monitoring worker

No second monitoring worker was created. The existing observation store under `trader/observation/` was reused.

## 2. Actual data sources

Live evaluation used the existing Alpaca IEX path and the existing paper credential-source overlay already used by the monitor.

- Provider: `alpaca_iex`
- Feed: `iex`
- Credential source: `paper`
- Watchlist last price: latest Alpaca IEX minute-bar close when that bar is available
- Watchlist fallback: latest IEX quote midpoint only when both bid and ask are greater than zero
- Previous close: latest completed daily close, or the prior completed daily close when the latest daily bar is dated today in New York
- Charts: Alpaca IEX 1-minute and 5-minute bars only
- Scanner, observation, and pipeline evidence: existing monitor and observation snapshots

Yahoo data was not used. Daily candles were not substituted for intraday chart candles. Simulated prices were not used.

A closed-session IEX quote can be one-sided. Live probe evidence at verification time:

- AAPL quote bid 327.74, ask 0, midpoint 163.87
- AAPL latest IEX minute-bar close 341.62 at 2026-12-22T20:59:00Z
- AAPL previous completed daily close 341.62

The dashboard therefore does not treat a one-sided quote midpoint as a last price. If neither a valid minute bar nor a two-sided quote exists, the watchlist shows `—`.

## 3. Live versus stale versus closed-market behavior

Live verification was overnight. The US cash session was closed. This is not live candidate validation.

Live snapshot at 2026-12-23 01:38:06 ET:

- Status: `MARKET_CLOSED`
- Cash session open: false
- Worker: running, owner `dashboard`, health `ok`
- Data stale: false
- Watchlist: 20/20
- Scanner: `NO_SETUP_FOUND`
- Genuine candidates: 0
- Provider `alpaca_iex`, feed `iex`, credential source `paper`
- AAPL last price 341.62, quote status `MARKET CLOSED`
- Chart 5m: 78 completed bars from session 2026-12-22, last completed candle 2026-12-22T20:55:00Z
- Chart 1m: 390 completed bars, last completed candle 2026-12-22T20:59:00Z
- Forming candles excluded
- Second chart GET returned the cached snapshot

Status labels:

- `LIVE`: cash session open and the latest valid price is within the live age window
- `DELAYED`: cash session open and the price is older than live but still inside the delayed window
- `STALE`: cash session open and the price is older than the delayed window
- `MARKET CLOSED`: cash session is not open; last valid completed price may still be shown
- `DATA UNAVAILABLE`: no valid price; last price displays `—`

Overnight scanner events still record that the latest quote is stale. Completed daily candles were still scanned. That warning was not hidden.

## 4. Health and freshness investigation

The reported combination was real on the previous dashboard process:

- 2026-12-23 01:27:09 ET
- Worker running: true
- Owner: dashboard
- Health: stale
- Data: stale
- Last success: 2026-12-23T06:22:52Z
- Poll interval: 300000 ms
- Lock heartbeat: 2026-12-23T06:22:52Z
- Worker pid 16344 was alive

Cause:

- Closed-session polling waits 300 seconds
- Heartbeat stale threshold was 180 seconds
- The worker wrote the heartbeat only at cycle start, then slept
- After 3 minutes of a 5-minute wait, a healthy worker was labeled stale
- Data stale used the same combined check, so the page also said data stale

This was a poll-interval versus heartbeat-threshold mismatch, plus heartbeat writes only at cycle start. It was not a timezone bug. New York session time remained correct.

Fix:

- Worker writes a heartbeat every 30 seconds while sleeping
- Heartbeat stale threshold is `max(180000, poll_interval_ms + 60000)`
- Worker health is evaluated separately from quote/data freshness
- Genuine stale quotes and stale scanner data are still shown

After the fix, at 2026-12-23 01:37:29 ET, poll age was 288478 ms, heartbeat age was 2478 ms, health was `ok`, and data stale was false. The old 180-second heartbeat rule would have labeled that same healthy worker stale.

## 5. Browser verification

Opened `http://127.0.0.1:8787`, selected Stock monitor, and verified:

- Market closed banner
- New York clock
- Worker running, owner dashboard, health ok
- Feed `alpaca_iex / iex`, credential source paper
- Last successful market data and last UI refresh shown separately
- All 20 watchlist symbols with company names, last prices, change, freshness `MARKET CLOSED`, and scanner `Rejected`
- TSLA 5-minute completed candles and volume
- Switch to AAPL 1-minute completed candles
- Scanner table with Breakout, Bull Flag, Bear Flag, Oversold Bounce and rejection reasons
- Candidate panel: no genuine candidate recorded, no example candidate shown
- Orders false, execution false, live false, order authorized false, submission enabled false, signal eligible false
- Browser reload left the same worker pid 18444 running

The page has no approve, submit, execute, cancel, or modify controls.

## 6. Tests and build

`npx vitest run tests/trader-monitoring-dashboard.test.ts`

Result: 1 file, 15 tests, 15 passed, 0 failed. Exit code 0.

Covered:

- all 20 watchlist symbols
- actual fixture prices and missing prices as unavailable
- LIVE / DELAYED / STALE / MARKET CLOSED labels
- one-sided IEX quotes rejected as last prices
- 1m and 5m completed candles
- forming candles excluded
- Yahoo bars rejected
- daily bars not substituted
- closed-market chart cache
- scanner rejection reasons
- candidate stage evidence
- read-only GET and POST 405
- older snapshots without a watchlist
- missing backend snapshot
- duplicate worker refusal
- health calculations for the 5-minute closed poll
- no order controls in the presentation files

Related regression:

`npx vitest run tests/trader-monitoring-dashboard.test.ts tests/trader-market-monitor.test.ts tests/trader-observation.test.ts tests/trader-paperreadiness.test.ts tests/trader-phase52-paper-readiness.test.ts tests/trader-scanner.test.ts tests/trader-scanner-provider.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-entry.test.ts tests/trader-exit.test.ts tests/trader-timemachine.test.ts tests/trader-budget.test.ts tests/trader-budget-config.test.ts tests/trader-risk.test.ts tests/trader-integration.test.ts tests/trader-papervalidation.test.ts tests/trader-paperbroker.test.ts tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/dashboard-tailscale.test.ts`

Result: 20 files, 316 tests, 316 passed, 0 failed. Exit code 0.

`npx tsc --noEmit`  
Exit code 0.

`npm run build`  
Exit code 0.

## 7. Safety confirmation

- No order was submitted, replaced, cancelled, or modified
- PaperBroker submission methods were not called
- `orderAuthorized=false`
- `ordersEnabled=false`
- `executionAvailable=false`
- `liveTradingEnabled=false`
- `signalEligible=false`
- `PRACTICE_ORDER_NETWORK_ENABLED=false`
- `TRADER_PAPER_ORDER_SUBMISSION_ENABLED=false`
- Dashboard monitor and chart endpoints remain GET-only; POST returns 405
- `.env` was not changed
- Approved $10,000 paper allocation was not changed

## 8. Files

Created:

- `src/trader-market-monitor/health.ts`
- `src/trader-market-monitor/watchlist.ts`
- `src/trader-market-monitor/chart.ts`
- `tests/trader-monitoring-dashboard.test.ts`
- `PHASE_52_3_LIVE_MONITORING_DASHBOARD_REPORT.md`

Modified:

- `src/trader-market-monitor/types.ts`
- `src/trader-market-monitor/cycle.ts`
- `src/trader-market-monitor/dashboard.ts`
- `src/trader-market-monitor/worker.ts`
- `src/trader-observation/types.ts`
- `src/trader-observation/record.ts`
- `src/trader-scanner/provider/alpaca.ts`
- `src/web/api.ts`
- `src/web/public/app.js`
- `src/web/public/styles.css`
- `src/web/public/index.html`

## 9. Remaining limitations

- Live verification occurred while the US cash session was closed. Overnight prices are last completed IEX minute bars, labeled `MARKET CLOSED`.
- IEX is a single-venue feed. It is not consolidated SIP last-sale data.
- Latest IEX quotes can be one-sided after the close. Those midpoints are not displayed as last prices.
- No genuine live candidate occurred, so the candidate click-through path was verified with fixture persistence tests rather than a live candidate.
- Chart snapshots are cached for 10 seconds during the cash session and 60 seconds otherwise.
- The dashboard still depends on the local Tradexa backend. Stopping the backend or the computer stops monitoring.
- Scanner strategy thresholds were not changed. Current live scanner status is `NO_SETUP_FOUND`.
