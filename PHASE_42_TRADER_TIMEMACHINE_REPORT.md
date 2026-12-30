# PHASE 42 — Trader-TimeMachine

Run window: 2026-12-22.  
Scope: port the supplied trader-timemachine skill and Python `timemachine.py` into Tradexa TypeScript.  
This is not authorization for automated trading or stock execution. No stock order was submitted. Forex, OANDA, risk limits, execution, and the emergency halt were not changed. Trader-Scanner, Trader-Entry, and Trader-Exit production behavior were not changed. `.env` was not modified or committed. No API key or secret was printed, logged, or written to this report.

Phase 41 Trader-Exit remains the plan source. This phase consumes `trader/plan.json`. It does not rebuild or alter Phase 41 stop, target, rounding, or persistence rules.

## 1. Architecture and files changed

Tradexa remains Node.js + TypeScript. The time machine is a separate module. It was not migrated to Python. Phase 5 `src/stocks/timemachine/` is a different TSLA stock Time Machine and was not reused.

Implementation lives under `src/trader-timemachine/`:

| Area | File |
| --- | --- |
| Types and contract | `types.ts` |
| CPython `random.Random` MT19937 | `rng.ts` |
| Python half-even rounding and stop cents | `round.ts` |
| Clock, session constants, `--until` | `clock.ts` |
| Strict 5-minute parse, full sessions, pool | `bars.ts` |
| Plan load and checks | `plan.ts` |
| 10,000 replays and 2,000 fan-chart paths | `simulate.ts` |
| Historical opening-range replay | `history.ts` |
| Verdict and notes | `verdict.ts` |
| Text report and ASCII fan chart | `report.ts` |
| Offline / Alpaca IEX / Yahoo fetch | `fetch.ts` |
| Run orchestration | `run.ts` |
| Persistence | `persist.ts` |
| CLI | `cli.ts` |
| Dashboard/API | `dashboard.ts`, `src/web/api.ts` |

CLI equivalent: `scripts/trader-timemachine.ts`.

The port keeps the MIT notice from the original skill pack (Copyright 2026 Jake Schincariol).

New:

- `src/trader-timemachine/` (module files listed above)
- `scripts/trader-timemachine.ts`
- `tests/trader-timemachine.test.ts`
- `tests/fixtures/trader-timemachine/TSLA-60d5m.json.gz`
- `PHASE_42_TRADER_TIMEMACHINE_REPORT.md`

Updated:

- `src/web/api.ts` — GET `/api/trader-timemachine`, POST 405
- `src/web/public/index.html` — Trader time machine navigation
- `src/web/public/app.js` — read-only Trader time machine page
- `.gitignore` — `trader/timemachine.json`

`src/trader-exit/`, `src/trader-entry/`, and `src/trader-scanner/` were not edited in this phase.

Commands: `run` and `chart`. Defaults: 10,000 replays, seed 19, window 2. `--until` defaults to 16:00, or 13:00 on an NYSE early close from the Tradexa calendar. The plan is read from `trader/plan.json` or from `--symbol --date --entry --stop --target --entry-time`. `--write` saves `trader/timemachine.json`. `--offline FILE` reads a saved Yahoo chart JSON/gz or an Alpaca IEX cache. `--now` pins the clock. `--replays`, `--seed`, `--json`.

CLI requires an explicit data source: `--offline FILE` or `--provider alpaca|yahoo`. `--offline` and `--provider` together are refused. The dashboard defaults to Alpaca IEX when no offline file is named.

The time machine does not auto-apply `plan.flat_by`. The skill says to pass `--until 15:55` when the plan has a flat-by time. That was done for the live handoff run.

Sell plans from flags are simulated as the reference specifies. Phase 41 plans remain buy. No order is placed. The report prints Average R, not P&L.

## 2. Exact simulation methodology

The behavioral source of truth is the supplied skill and `timemachine.py`.

1. **Pool.** Keep only FULL sessions before the plan date: all 78 five-minute bars, 9:30 to 16:00 New York. Half days, gaps, and the plan date itself are left out. At least 20 full sessions are required. Each bar after the open is stored as ratios to the previous bar's close: `(open, high, low, close) / prev close`. Slot 0 is unused in the pool.
2. **One replay.** Start at the entry price. For each remaining bar `i`, pick slot `j = i + randint(-window, window)`, clamped to 1..77, then `random.choice` from `pool[j]`, and scale the drawn bar to the current price. The stop is checked before the target. A bar that touches both counts as the stop. Outcomes: target, stop, or neither/close at `--until`.
3. **10,000 replays** produce target first, stop first, neither, and green. Green means target first, or above the entry at `--until` for a buy (below for a sell). R is the target R at the target, -1 at the stop, otherwise `(price at --until − entry) / risk`. A gap through the stop still counts as -1R. A real fill can be worse.
4. **Price at `--until`:** median and the 5th to 95th percentile, `pct(a, q) = sorted a at index int(q * n)`. The fan chart is a second run of 2,000 paths with the same seed. 160 sample paths are kept. The histogram has 24 bins between the 1st and 99th percentile.
5. **History.** The same opening-range rule is re-run on every past full session. The first close beyond the range is the entry. Stop is checked before target. Non-ORB setups skip history. History is a historical observation of completed sessions. The 10,000 replays are a simulation. Neither is a prediction.
6. **Verdict.** Among replays that hit a side, the target share is compared with break-even `1 / (1 + R)`. Less than 5 points: "Close to a coin flip" at 1R, or "Close to break-even" at any other R. 5 to 15 points: leans. 15 or more: strongly. A note is added when neither exceeds 40 %, and when average R disagrees in sign with the lean.
7. **Determinism.** Draws use a TypeScript port of CPython `random.Random(seed)`, MT19937 seed version 2. Same plan, same data, same seed: same numbers. Seed 19 first draws match Python: `randint(-2, 2)` = `[-2, 2, -2, 2, -1, 1, 0, 2]`; `choice(range(59))` = 18.

Incomplete or in-progress bars are dropped, never filled. Missing OHLC is dropped. Off-grid bars are dropped. Yahoo parse does not use the Trader-Entry parser that fills missing high/low with close. Alpaca and Yahoo candles are never mixed in one simulation. If a plan records `atr_source`, a different live simulation source is refused.

Early close uses the Tradexa rule-based NYSE calendar (`sessionTimes().earlyClose`) rather than the reference's hardcoded 2026-11-27 / 2026-12-24 list, so the calendar does not silently expire.

## 3. Historical data coverage and limitations

Alpaca IEX 5-minute availability was inspected before any live simulation.

Live TSLA IEX fetch on 2026-12-22, about 70 calendar days:

- Source `alpaca_iex`, feed `iex`, 2 pages, 4,088 raw bars.
- After dropping 298 bars outside 9:30–16:00: 3,790 regular-session bars.
- No missing prices, no off-grid bars, no incomplete bars in that overnight fetch.
- No missing NYSE trading days in the lookback.
- 2026-11-27 was short: 46 IEX bars. A regular early close would be 42 bars to 13:00. The session was left out because it is not a full 78-bar day. Missing candles were not fabricated.

Coverage used for the live plan date 2026-12-18, inspected with the overnight clock:

- Plan day 2026-12-18 had all 78 bars, including the opening range and the entry bar.
- 46 full sessions before 2026-12-18, 2026-10-13 to 2026-12-17.
- Enough for the 20-session minimum.

The CLI live run pinned `--now "2026-12-18 16:05"`. Alpaca lookback is 70 calendar days from that clock, so the pool was 47 full sessions, 2026-10-12 to 2026-12-17. The dashboard run used the real clock on 2026-12-22 and therefore a later 70-day window: 46 full sessions, 2026-10-13 to 2026-12-17. Same plan and seed, different data window, different numbers. That is a lookback limitation, not a change in simulation rules.

Yahoo reel fixture, used only offline:

- 59 full sessions before 2026-10-19, 2026-07-27 to 2026-10-16.
- Dropped: off-grid 1, not complete 1.
- No short sessions in that fixture.

Limitations:

- Alpaca IEX is a single-venue feed, not consolidated SIP. IEX 5-minute bars can differ from Yahoo and from the consolidated tape.
- Yahoo remains unofficial and may lag. It is optional, CLI-explicit, and never mixed with Alpaca bars.
- The live Alpaca window is 70 calendar days from the run clock. It is not the Yahoo `range=60d` window. A plan date near the start of that window can fall below 20 full sessions and is refused.
- Incomplete, short, or gapped sessions are left out. If fewer than 20 full sessions remain, the run is refused.
- Unscheduled closures are not predicted.
- IEX 2026-11-27 had extra bars versus a 42-bar early close and was still excluded as not full.
- `trader/plan.json` did not exist at the start of this phase. The live handoff wrote a new plan with the unchanged Phase 41 CLI after a real Alpaca IEX trigger. That runtime file is gitignored.

## 4. Results and interpretation

These numbers are not a claim that the strategy is profitable or ready for automated trading. Simulated odds are not historical observations. Historical observations are not a forecast.

### Offline reel fixture (Yahoo chart, methodology check)

Plan: TSLA buy, 2026-10-19, entry 364.18 at 10:15 AM bar 8, stop 358.32, target 370.04, `--now "2026-10-19 10:50"`, seed 19, 10,000 replays.

- Pool: 59 full sessions, 2026-07-27 to 2026-10-16. Bars left: 69. Until: 16:00.
- Simulated: target first 29.4 %, stop first 25.5 %, neither 45.1 %, green 51.7 %.
- Simulated price at 16:00: median 364.36, 90 % of replays between 355.54 and 373.54. Average R +0.034. R at target 1.0.
- Historical observation: the same rule fired 33 times: 13 target, 15 stop, 5 neither. Average R −0.062. First trade 2026-07-28, entry 307.97, stop 304.89, target 311.05, outcome target.
- Verdict: `Close to a coin flip: target first 29.4 % vs stop first 25.5 %.`
- Note: `45.1 % of the replays hit neither by 4:00 PM; the price at 4:00 PM decides those.`
- Histogram, fan-chart bands, and sample-path count matched the Python reference fingerprints used by the original tests.

A 2R target 375.90 on the same reel plan: target first 4.0 %, stop first 25.6 %, neither 70.5 %, Average R +0.042, `Strongly toward the stop`.

The simulated Average R and the historical Average R disagree in sign on this reel. That disagreement is reported. It is not resolved by treating either number as expected future performance.

### Live Alpaca IEX handoff

No saved plan existed. Trader-Entry on Alpaca IEX for TSLA 2026-12-21 expired with no close above the opening range. The latest earlier trigger in the inspected window was 2026-12-18: opening-range breakout at 9:50 AM, bar 3. Phase 41 then wrote `trader/plan.json` with `or-mid` and `1R`: entry 391.27, stop 380.91, target 401.63, risk 10.36, flat by 15:55. Phase 41 behavior was not changed.

CLI: `--provider alpaca --now "2026-12-18 16:05" --until 15:55`, seed 19, 10,000 replays. Completeness was checked first. Source `alpaca_iex`, feed `iex`. Last complete bar 2026-12-18 15:55 ET. Short session left out: 2026-11-27, 46 bars.

Simulated, `--until 15:55`:

- Pool: 47 full sessions, 2026-10-12 to 2026-12-17. Bars left: 73.
- Target first 16.1 %, stop first 16.5 %, neither 67.4 %, green 48.3 %.
- Price at 15:55: median 390.92, 90 % of replays between 378.77 and 403.17.
- Average R −0.023. R at target 1.0.
- Verdict: `Close to a coin flip: target first 16.1 % vs stop first 16.5 %.`
- Note: `67.4 % of the replays hit neither by 3:55 PM; the price at 3:55 PM decides those.`

Historical observation on those 47 real sessions, same rule, `--until 15:55`:

- Fired 27 times: 13 target, 8 stop, 6 neither. Average R +0.173.

The live simulation is close to a coin flip, with most replays still open at 15:55. The historical Average R is positive on 27 fires. That historical record is not a prediction, and the simulation Average R is slightly negative. Neither number authorizes a trade.

Dashboard default `--until` empty uses 16:00. On 2026-12-22 that run used 46 sessions and printed target first 16.4 %, stop first 16.8 %, neither 66.8 %, Average R −0.031, history Average R +0.197. Re-running with Until 15:55 printed 73 bars and Average R −0.023, still a coin flip. The dashboard lookback starts from the current clock, so its pool is one session shorter than the pinned CLI run.

## 5. Test, typecheck, and build results

Focused tests: `npx vitest run tests/trader-timemachine.test.ts`  
Result: 1 file, 14 tests, 14 passed.

Covered: Python RNG draws, stop rounding away from the entry, reel odds/history/verdict/histogram/bands, deterministic replay, another seed, missing entry bar, invalid plans, 1-minute refusal, fewer than 20 sessions, short sessions left out, today kept out of the pool, missing price leaving a session out, same-bar stop and target counted as the stop in both history and Monte Carlo, 2R reel lean, `--until 15:55`, Phase 41 plan handoff, mixed `--offline`/`--provider` refusal, missing explicit CLI source, Yahoo ATR plan refused against Alpaca candles, and dashboard GET/POST.

Related regression: `npx vitest run tests/trader-timemachine.test.ts tests/trader-exit.test.ts`  
Result: 2 files, 30 tests, 30 passed. Phase 41 tests still passed. Phase 41 source was not edited.

`npx tsc --noEmit` exited 0.  
`npm run build` exited 0.

CLI smoke:

- Offline reel run printed the reference 29.4 % / 25.5 % / 45.1 % odds, the coin-flip verdict, and `Nothing was placed.`
- Live Alpaca run after the completeness check consumed `trader/plan.json` written by `scripts/trader-exit.ts`.

Dashboard verification on http://127.0.0.1:8787 after restarting the localhost dashboard:

- Trader time machine page loaded, stated that simulated odds are not historical observations, and ran the saved 2026-12-18 plan on Alpaca IEX.
- Until 15:55 re-ran the same plan and ended the replay at 3:55 PM.
- Orders, execution, and live trading remained false.
- POST `/api/trader-timemachine` returned 405.
- Trader exit still loaded the same 391.27 / 380.91 / 401.63 plan.

Collector, DemoAdapterMain, Supervisor, and broker processes were not started or stopped.

## 6. Blockers and unsupported behavior

- No live `trader/plan.json` existed at the start of the phase. The live result used a newly written Phase 41 plan from a real 2026-12-18 Alpaca IEX trigger. That is a handoff check, not evidence of an edge.
- TSLA 2026-12-21 did not trigger. That session was not simulated as a trade.
- The time machine does not size a position. `/trader-budget` is not implemented here.
- `flat_by` is carried on the plan and is not applied unless `--until` is passed.
- Yahoo live fetch uses the existing Trader-Entry Yahoo transport, not the original Python User-Agent. Offline reel numbers still matched the reference.
- Alpaca lookback depends on the run clock. Identical plans can see different pools if `--now` changes.
- IEX is not SIP. Results from IEX bars are not interchangeable with Yahoo fixture results.
- Early-close detection uses the Tradexa calendar.
- Sell simulation exists because the reference supports it. Phase 41 remains long-only.
- trader-news, trader-budget, trader-alerts, and trader-risk are not part of this phase.
- No claim is made about profitability, predictive accuracy, or readiness for automated trading.

## Safety confirmation

No stock order was placed. No automatic trading was enabled. No broker execution path was added. The Trader-TimeMachine module does not call order submission. `ordersEnabled`, `executionAvailable`, and `liveTrading` remain false. Forex and OANDA modules were not changed. Paused OANDA Forex code was not modified. Phase 43 was not started.
