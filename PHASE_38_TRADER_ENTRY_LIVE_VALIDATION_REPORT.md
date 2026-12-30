# PHASE 38 — Trader-Entry Live Validation

Run window: 2026-12-21 16:40–16:41 UTC (11:40–11:41 ET).  
Scope: live validation of the existing Phase 37 Trader-Entry implementation on Alpaca IEX.  
This was a validation phase. ORB and level-breakout rules were not changed. No stock order was submitted. Forex/OANDA, Trader-Scanner behavior, risk settings, and execution were not changed. No paid data was purchased. `.env` was not modified. No API key or secret was printed, logged, or written to this report.

## 1. Git baseline and changed files

- Branch: `main`
- HEAD: `94afda2 feat(tradexa): add mobile monitoring and secure collector recovery`
- Working tree: already dirty before this phase. Unrelated modified and untracked files were preserved. Nothing was staged, committed, reset, or discarded.

Phase 38 did not change `src/trader-entry/`, Trader-Scanner, Forex, or OANDA source. Files produced by this validation:

- `PHASE_38_TRADER_ENTRY_LIVE_VALIDATION_REPORT.md`
- `output/phase38-live-validation.ts`
- `output/phase38-live-validation.json`
- `output/phase38-followup.ts`
- `output/phase38-followup.json`

Runtime `trader/entry.json` may have been updated by the live dashboard check. That file is gitignored.

## 2. Phase 37 behavior inspected

Inspected `PHASE_37_TRADER_ENTRY_REPORT.md`, `src/trader-entry/`, `tests/trader-entry.test.ts`, dashboard/API wiring, `trader/config.json`, and `trader/watchlist.json`.

Confirmed existing rules:

- Default ORB: first 15 minutes after 09:30 ET; three 5-minute bars or fifteen 1-minute bars.
- Trigger: first eligible completed candle whose close is strictly above the level.
- Wick above the level is not a trigger. Close equal to the level is not a trigger.
- Custom level uses the same completed-close rule and is not moved after the fact.
- Volume confirmation stays off unless `--min-volume-x` is set.
- Missing volume is kept as `null` and is not invented.
- New York session, holidays, early closes, `no_entries_before` 09:45, `no_entries_after` 15:30.
- One persisted trigger per symbol, setup, and trading date.
- Long-only. Orders remain disabled.

## 3. Alpaca IEX live access results

Authenticated Alpaca market-data configuration was present and accepted. Provider selected: `alpaca_iex`, feed `iex`. Yahoo was not used in these evaluations.

Live host `https://api.alpaca.markets` remained rejected by the trader-entry URL allow-list. Data requests used `https://data.alpaca.markets/v2/stocks/bars` with `feed=iex`.

All eight live requests returned completed candles with open, high, low, close, and volume present. No mixed-provider chart was evaluated.

## 4. Symbols and candle intervals checked

| Symbol | Interval | Bars returned | First NY timestamp | Last NY timestamp | Missing volume | Off-grid | Incomplete in payload |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TSLA | 5m | 26 | 2026-12-21 09:30 | 2026-12-21 11:35 | 0 | 0 | 0 |
| TSLA | 1m | 130 | 2026-12-21 09:30 | 2026-12-21 11:39 | 0 | 0 | 0 |
| AAPL | 5m | 26 | 2026-12-21 09:30 | 2026-12-21 11:35 | 0 | 0 | 0 |
| AAPL | 1m | 130 | 2026-12-21 09:30 | 2026-12-21 11:39 | 0 | 0 | 0 |
| JPM | 5m | 26 | 2026-12-21 09:30 | 2026-12-21 11:35 | 0 | 0 | 0 |
| JPM | 1m | 124 | 2026-12-21 09:30 | 2026-12-21 11:39 | 0 | 0 | 0 |
| MSFT | 5m | 26 | 2026-12-21 09:30 | 2026-12-21 11:35 | 0 | 0 | 0 |
| MSFT | 1m | 130 | 2026-12-21 09:30 | 2026-12-21 11:39 | 0 | 0 | 0 |

JPM 1-minute IEX data was missing six session slots: 17, 26, 31, 39, 55, 86. Those gaps were skipped. No candle was invented.

At 11:40:27 ET, last completed 5-minute bars had closed 27 seconds earlier. Last completed 1-minute bars had closed 27 seconds earlier. Freshness was current for a regular session.

## 5. Live-session status and timestamps

- Clock: Monday 2026-12-21 11:40:27 ET
- Market: open, regular session, close 16:00 ET, no early close
- Incomplete/forming bars were excluded from trigger evaluation
- Alpaca payloads at 11:40:27 ET contained only completed bars
- Later dashboard check at 11:41:05 ET showed the 11:40 AAPL 5-minute bar as forming; it was not used as the trigger

## 6. ORB and level-breakout validation results

Independent recomputation from the live completed candles matched the engine on every checked symbol and interval: range high, range low, and first trigger slot.

| Symbol | Interval | OR bars | Status | Trigger close time ET | Trigger bar start | Late |
| --- | --- | --- | --- | --- | --- | --- |
| TSLA | 5m | 3 | WAITING | none | none | n/a |
| TSLA | 1m | 15 | WAITING | none | none | n/a |
| AAPL | 5m | 3 | TRIGGERED | 11:00 AM | 10:55 | yes, 40 minutes |
| AAPL | 1m | 15 | TRIGGERED | 10:56 AM | 10:55 | yes, 44 minutes |
| JPM | 5m | 3 | TRIGGERED | 10:45 AM | 10:40 | yes, 55 minutes |
| JPM | 1m | 15 | TRIGGERED | 10:45 AM | 10:44 | yes, 55 minutes |
| MSFT | 5m | 3 | TRIGGERED | 10:20 AM | 10:15 | yes, 80 minutes |
| MSFT | 1m | 15 | TRIGGERED | 10:18 AM | 10:17 | yes, 82 minutes |

Custom level-breakout cross-check: using each symbol’s live OR high as the explicit level produced the same trigger slot as ORB.

TSLA had no completed close above the OR high, so status stayed WAITING with last-close distance explained.

No live wick-only or equal-close case occurred after the range on these symbols. Fixture replay still held: TSLA 2026-10-19 ORB trigger 10:15 AM; DEMO 1-minute close AT the range high remained WAITING.

Volume confirmation remained disabled on live checks. A live TSLA chart with the last bar volume set to `null` did not invent volume.

Late live triggers were marked late. Rechecking AAPL 30 minutes later kept the same first trigger and `late=true`. That is a recorded historical trigger, not a fresh entry.

Using Friday’s clock against Monday’s bars returned NO_DATA and no trigger.

## 7. Watchlist and restart-recovery results

- Single-symbol live check: TSLA 5m, `alpaca_iex` / `iex`, WAITING, orders false.
- Watchlist live check: `trader/watchlist.json` source, TSLA WAITING, provider and feed labeled, monitoring-pause note present.
- Watch replay on the original TSLA fixture stopped on the first trigger.
- Restart recovery: a persisted trigger was read back after rewrite attempts; a later waiting result did not overwrite it; a second watch run reported the trigger already recorded and did not create a duplicate.
- No long-duration live monitor was run.

## 8. Dashboard verification

The existing dashboard process on http://127.0.0.1:8787 was left running. It was not restarted for this phase.

API:

- `GET /api/trader-entry?symbol=TSLA&write=0` HTTP 200, WAITING, `alpaca_iex` / `iex`, last completed bar 11:35, orders false
- `GET /api/trader-entry?symbol=AAPL&write=0` HTTP 200, TRIGGERED, trigger time 11:00 AM, late true
- `GET /api/trader-entry/watchlist` HTTP 200, pause note present
- `POST /api/trader-entry` HTTP 405

Browser:

- Watchlist page showed live TSLA WAITING, OR high/low, entry level, last completed close and timestamp, provider/feed, freshness, and the waiting explanation
- Symbol check for AAPL showed TRIGGERED, trigger time 11:00 AM, late true, forming 11:40 bar excluded from the trigger, and “Nothing was placed.”
- Values were live Alpaca IEX results, not fixture data
- Page text states that monitoring pauses if the computer or dashboard process stops

## 9. Failure-handling results

All checked failures failed closed. None produced a trigger.

| Case | Result |
| --- | --- |
| Missing credentials | DATA_UNAVAILABLE, orders false |
| Invalid credentials | DATA_UNAVAILABLE, `invalid_credentials` |
| Timeout | DATA_UNAVAILABLE, no trigger |
| HTTP 429 | DATA_UNAVAILABLE after 3 attempts, no trigger |
| Empty candle response | NO_DATA, no trigger |
| Partial candle missing close | DATA_UNAVAILABLE, no trigger |
| Missing volume with confirmation enabled | WAITING, volume not invented |
| Duplicate candle | counted, evaluation continued on last slot value |
| Out-of-order candles | same status and trigger slot as ordered input |
| Incomplete/forming candle | not used as last close or trigger |
| Weekend clock | MARKET_CLOSED, no trigger |
| Other-day clock vs live bars | NO_DATA, no trigger |

Stale-data note: Alpaca `dataTime` is the request clock, not a separate last-trade timestamp. Freshness was judged from last completed candle time. A later clock on the same session kept the original trigger and marked it late.

## 10. Tests, TypeScript and build results

```
npx vitest run tests/trader-entry.test.ts tests/dashboard-localhost-only.test.ts tests/trader-scanner.test.ts
```

Result: 3 files, 37 tests, 37 passed.

```
npx tsc --noEmit
```

Exit code 0.

```
npm run build
```

Exit code 0.

No test failures were observed in this focused run. The full repository suite was not rerun in this phase.

## 11. Remaining limitations and unverified items

- Alpaca IEX is a single-venue feed. JPM 1-minute data had six missing session minutes.
- Live wick-only and equal-close cases did not occur on the checked symbols today; those rules were confirmed on fixtures and unit tests.
- Volume confirmation was not enabled on the live dashboard checks.
- Early-close and holiday behavior were not live-tested today; 2026-12-21 was a regular Monday session. Those rules remain covered by Phase 37 tests.
- Dashboard monitoring is page polling. It does not continue in the background after the process stops.
- A late TRIGGERED status is a recorded first close above the level. It is not a fresh entry instruction.
- No claim is made about profitability or guaranteed entry accuracy.
- Yahoo was not used in this live validation pass.

## 12. Final decision

**ACCEPTED_WITH_LIMITATIONS**

Live Alpaca IEX 1-minute and 5-minute access succeeded during the regular session. Completed-candle ORB and level-breakout results matched independent recomputation. Dashboard results matched the engine. Failures failed closed. Persistence did not duplicate or overwrite a trigger. No orders were placed.

The limitations above remain. Phase 39 was not started.
