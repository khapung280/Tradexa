# PHASE 37 — Original Trader-Entry Skill & Python Reference Port

Run window: 2026-12-21 16:30–16:36 UTC.  
Scope: port the original trader-entry skill and Python `entry.py` into Tradexa TypeScript.  
This is not authorization for automated trading or stock execution. No stock order was submitted. Forex, OANDA, risk limits, execution, and the emergency halt were not changed. Trader-Scanner production logic was not changed. No paid subscription was purchased. `.env` was not modified or committed. No API key or secret was printed, logged, or written to this report.

## 1. Original skill behavior preserved

The behavioral source of truth was the supplied trader-entry skill and complete Python `entry.py` reference. Tradexa remains Node.js + TypeScript. The original calculations, statuses, command behavior, timing rules, and JSON contract were ported rather than replaced with a new entry system.

Preserved commands, available as CLI operations and dashboard/API equivalents:

- `check SYMBOL`
- `check SYMBOL --write`
- `check SYMBOL --setup level --level PRICE`
- `check SYMBOL --interval 1m`
- `check SYMBOL --interval 5m`
- `watch SYMBOL`
- `watchlist`

Supported flags and options: `--setup orb|level`, `--or-minutes N` (default 15), `--interval 1m|5m` (default 5m), `--level PRICE`, `--min-volume-x X`, `--now` for historical replay, `--offline` for saved market-data replay, JSON output, and configurable New York entry time limits in `trader/config.json`.

Long-only. One trigger per setup per trading day. Incomplete candles never trigger.

## 2. Python-to-TypeScript port details

Implementation lives under `src/trader-entry/`:

| Area | File |
| --- | --- |
| Types and contract | `types.ts` |
| New York time | `time.ts` |
| Session calendar | `calendar.ts` |
| Config | `config.ts` |
| Candle normalization | `candles.ts` |
| Opening range | `orb.ts` |
| Level breakout | `level.ts` |
| Volume confirmation | `volume.ts` |
| Evaluation | `evaluate.ts` |
| Providers | `provider/alpaca.ts`, `provider/yahoo.ts`, `provider/offline.ts`, `provider/select.ts` |
| Watch lifecycle | `watch.ts` |
| Watchlist | `watchlist.ts` |
| Persistence | `persist.ts` |
| Dashboard/API | `dashboard.ts`, `src/web/api.ts` |

CLI equivalent: `scripts/trader-entry.ts`.

Original Python contract statuses remain lowercase in `trader/entry.json`: `waiting`, `triggered`, `expired`, `no-data`. Dashboard display statuses add `NOT_OPEN_YET`, `RANGE_FORMING`, `WAITING`, `TRIGGERED`, `EXPIRED`, `NO_DATA`, `DATA_UNAVAILABLE`, and `MARKET_CLOSED`.

The port keeps the MIT notice from the original skill pack (Copyright 2026 Jake Schincariol).

Intentional contract-preserving differences:

- Missing volume stays `null`. The original Yahoo parser used `int(volume or 0)`. Phase 37 forbids inventing missing volume, so volume confirmation fails when volume is absent.
- Holiday dates are computed from NYSE rules instead of a 2026–2027 hardcoded list, so the calendar does not silently expire.
- Provider and feed are recorded. Original `source` was Yahoo only.

## 3. Provider and intraday access verification

Authenticated Alpaca IEX historical intraday access succeeded before the live dashboard check.

Probe at 2026-12-21T16:30:17Z, secrets omitted:

| Provider | Symbol | Interval | HTTP | Bars |
| --- | --- | --- | --- | --- |
| Alpaca IEX | TSLA | 5Min | 200 | 24 |
| Alpaca IEX | TSLA | 1Min | 200 | 120 |
| Alpaca IEX | AAPL | 5Min | 200 | 24 |
| Alpaca IEX | JPM | 5Min | 200 | 24 |
| Yahoo chart | TSLA | 5m | 200 | 26 |
| Yahoo chart | TSLA | 1m | 200 | 122 |

Live evaluation at 2026-12-21T16:34:57Z, prices omitted:

| Provider | Symbol | Interval | Status | Bars closed |
| --- | --- | --- | --- | --- |
| alpaca_iex / iex | TSLA | 5m | WAITING | 24 |
| alpaca_iex / iex | TSLA | 1m | WAITING | 124 |
| alpaca_iex / iex | AAPL | 5m | TRIGGERED | 24 |
| yahoo / yahoo, unofficial | TSLA | 5m | WAITING | 24 |

Provider priority: Alpaca IEX when authenticated intraday access succeeds; Yahoo Finance chart endpoint as a separate optional unofficial provider. Bars from different providers are not mixed in one evaluation. Yahoo is labeled unofficial and may lag. Timeouts, HTTP 429 retry, and Alpaca rate-limit retries are implemented. No paid subscription was requested.

## 4. ORB and level-breakout results

Offline replay of the original TSLA 2026-10-19 5-minute fixture matched the Python reference:

- Opening range: first 15 minutes after 09:30 ET, three 5-minute bars.
- Range high 362.18, range low 354.47.
- At 10:12 ET the 10:10 bar was still forming. Status WAITING. Last completed close was $0.50 under the range high.
- At 10:15 ET the first completed close strictly above the range high triggered on the 10:10 bar, bar index 8, close time 10:15 AM.
- A wick above the high is not a trigger. A close equal to the high is not a trigger.

Synthetic 1-minute DEMO fixture:

- Opening range: fifteen 1-minute bars, high 100.50, low 99.00.
- The 09:57 bar closed AT the high and did not trigger.
- First completed close strictly above the range high triggered at 9:59 AM on the 09:58 bar, index 28.

Custom level breakout on the TSLA fixture:

- Level 365.50 triggered at 10:25 AM, bar index 10.
- Level 350.00 used the first eligible close at 9:45 AM because of `no_entries_before`.
- The configured level is not moved after the fact.

## 5. Volume confirmation

Volume confirmation stays off unless `--min-volume-x` is set.

On the TSLA fixture with `min-volume-x 1`:

- Opening-range average volume 1658945.
- The 10:15 close was rejected at 0.60x, under 1.00x, with that reason shown.
- The trigger moved to 10:35 AM, bar index 12, volume ratio 7.98x.

Missing trigger volume does not get replaced with zero or any invented value. If confirmation is enabled and volume is missing, the breakout is rejected and the reason says volume was not assumed.

## 6. Session and timezone handling

- Timezone: America/New_York.
- Regular open: 09:30 ET.
- Default no-entry-before: 09:45 ET.
- Default no-entry-after: 15:30 ET.
- Weekends and NYSE holidays return MARKET_CLOSED / `no-data`.
- Early close at 13:00 ET moves a 15:30 cutoff to 12:30. A cutoff already before the early close stays put.
- `trader/config.json` supplies the configurable limits.

Candle rules preserved: only 1m/5m interval-grid candles; completed candles only; forming candles excluded; off-grid live ticks excluded; start and close timestamps respected; provider publication delay handled with a 60-second settle; duplicate bars last-win and counted; missing bars skipped; first valid trigger only; a late trigger is reported as late and is not treated as a fresh entry.

## 7. Watch and watchlist functionality

`watch SYMBOL` monitors one symbol bar by bar, prints one line per newly closed bar, stops after the first trigger, and stops at the configured cutoff, `--until`, or market close. Simulated clocks replay `--now` / `--offline` without sleeping. Five consecutive provider errors stop the loop. A computer that dozes off catches up on the next poll.

`watchlist` reads `trader/watchlist.json`. If that file is absent, the Trader-Scanner starter universe is used as a read-only fallback. Scanner production code was not modified.

Dashboard monitoring polls while the page is open. Monitoring pauses if the computer or dashboard process stops. Restart recovery reads `trader/entry.json` and does not create a duplicate trigger for the same setup and trading date.

## 8. Persistence contract

`trader/entry.json` is written atomically. Fields:

`created_by`, `symbol`, `setup`, `side`, `date`, `status`, `time`, `bar_start`, `bar_index`, `price`, `level`, `interval`, `opening_range`, `source`, `feed`, `checked_at`, `reason`.

An existing triggered result is never overwritten by a later waiting, expired, or non-triggered result for the same setup and trading date. `trader/entry.json` is gitignored runtime state.

## 9. Dashboard changes

A separate Trader entry dashboard section was added. It shows symbol, setup type, opening range high/low, custom entry level, latest completed candle close, distance from the entry level, volume confirmation, entry status, trigger time and price, provider/feed, data freshness, last monitoring update, and an explanation for the current status.

The user can check one symbol or the watchlist. Provider choice is Alpaca IEX or unofficial Yahoo. Orders, execution, and live trading remain false. POST to `/api/trader-entry` returns 405.

Browser verification on http://127.0.0.1:8787:

- Trader entry page loaded.
- Live TSLA 5-minute Alpaca IEX check returned WAITING, with range, last completed close, dollar and percent distance, provider/feed, and the no-order note.
- Watchlist mode listed TSLA with the same waiting explanation.
- Trader scanner still loaded afterward.

The dashboard process was restarted so the new page could be served. Collector, DemoAdapterMain, Supervisor, and broker processes were not started or stopped.

## 10. Tests and TypeScript results

Focused tests: `npx vitest run tests/trader-entry.test.ts`  
Result: 1 file, 27 tests, 27 passed.

Covered: ORB range calculation, 1m and 5m intervals, custom level breakout, wick-only rejection, equal-to-level rejection, first completed close above level, volume confirmation, missing volume, publication delay, incomplete candle rejection, off-grid tick rejection, duplicate candles, New York timezone, weekends and holidays, early closes, entry cutoff, watch lifecycle, one trigger per day, watchlist integration, persistence and restart recovery, offline historical replay, provider errors and rate limits, no automatic orders.

Related checks: `tests/trader-scanner.test.ts` and `tests/dashboard-localhost-only.test.ts` passed, 10/10.

`npx tsc --noEmit` exited 0.

## 11. Remaining limitations

- Alpaca IEX is a single-venue feed, not consolidated SIP.
- Yahoo remains unofficial and may lag. It is optional and never mixed with Alpaca bars in one evaluation.
- Alpaca historical responses may omit the in-progress bar. Incomplete candles still cannot trigger, because a bar counts only after its close time.
- The NYSE calendar is rule-based. Unscheduled closures are not predicted.
- Dashboard monitoring is page polling, not a background broker process. It pauses if the computer or dashboard stops.
- `trader/watchlist.json` currently lists TSLA. Additional symbols can be added without changing Trader-Scanner.
- This phase does not implement trader-exit, stops, targets, or position sizing.
- No claim is made about profitability or predictive accuracy.

## 12. Confirmation that no orders were placed

No stock order was placed. No automatic trading was enabled. No broker execution path was added. `ordersEnabled`, `executionAvailable`, and `liveTrading` remained false on entry results and the dashboard. Forex and OANDA modules were not changed. Phase 38 was not started.
