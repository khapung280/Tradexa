# PHASE 41 — Trader-Exit Implementation

Run window: 2026-12-22.  
Scope: port the supplied trader-exit skill and Python `exit.py` into Tradexa TypeScript.  
This is not authorization for automated trading or stock execution. No stock order was submitted. Forex, OANDA, risk limits, execution, and the emergency halt were not changed. Trader-Scanner production logic was not changed. Trader-Entry production rules were not changed. `.env` was not modified or committed. No API key or secret was printed, logged, or written to this report.

## 1. Original skill behavior preserved

The behavioral source of truth was the supplied trader-exit skill and complete Python `exit.py` reference. Tradexa remains Node.js + TypeScript. The original stop methods, target methods, rounding, risk/reward math, refusal conditions, flat-by rules, and `trader/plan.json` contract were ported rather than replaced with a new exit system.

Preserved commands, available as CLI operations and dashboard/API equivalents:

- `plan`
- `plan --write`
- `show`

Supported flags and options: `--from`, `--symbol`, `--entry`, `--or-high`, `--or-low`, `--or-minutes`, `--setup orb|level`, `--date`, `--time`, `--entry-bar`, `--interval 1m|5m`, `--side`, `--stop`, `--target`, `--flat-by`, `--config`, `--offline`, `--now`, `--write`, `--json`, and `--provider alpaca|yahoo` for an explicit ATR data source.

Long-only. A stop is a plan, not a guaranteed execution price. A gap or a fast market can fill past it.

## 2. Python-to-TypeScript port details

Implementation lives under `src/trader-exit/`:

| Area | File |
| --- | --- |
| Types and contract | `types.ts` |
| Decimal money math | `money.ts` |
| Stop and target parsing | `parse.ts` |
| Stop, target, risk, reward | `compute.ts` |
| ATR session bars | `atr.ts` |
| Config | `config.ts` |
| Flat-by and early close | `flatBy.ts` |
| Entry gathering | `gather.ts` |
| Plan builder | `plan.ts` |
| Persistence | `persist.ts` |
| Describe | `describe.ts` |
| ATR provider selection | `provider.ts` |
| CLI | `cli.ts` |
| Dashboard/API | `dashboard.ts`, `src/web/api.ts` |

CLI equivalent: `scripts/trader-exit.ts`.

The port keeps the MIT notice from the original skill pack (Copyright 2026 Jake Schincariol).

Reel example preserved: TSLA 2026-10-19, entry 364.18 at 10:15 AM bar 8, opening range 362.18 / 354.47. `or-mid` + `1R` gives stop 358.32, target 370.04, risk 5.86, reward:risk 1.0. Default `2R` target is 375.90. `or-low` stop 354.47, risk 9.71, `2R` target 383.60. Offline ATR `atr:1.5` on the TSLA fixture gives stop 359.35, risk 4.83, target 373.84, `atr_bars` 9.

Intentional contract-preserving differences:

- Holiday dates reuse the Tradexa rule-based NYSE calendar instead of the reference's hardcoded 2026–2027 lists, so the calendar does not silently expire. Early-close flat-by still moves 15:55 to 12:55.
- ATR data-source handling is explicit. `--offline FILE` or `--provider alpaca|yahoo` is required. If `trader/entry.json` names a source, ATR must use that same source. Alpaca and Yahoo candles are never mixed.
- Plan writes are atomic: a temp file is written, then renamed onto `trader/plan.json`.
- If a saved plan for the same symbol and date already has a higher long stop, a later plan that would lower that stop is refused.
- ATR plans also record `atr_source` and `atr_feed`.

## 3. Supported commands and examples

```text
npx tsx scripts/trader-exit.ts plan
npx tsx scripts/trader-exit.ts plan --stop or-mid --target 1R --write
npx tsx scripts/trader-exit.ts plan --symbol TSLA --entry 364.18 --or-high 362.18 --or-low 354.47 --date 2026-10-19 --time "10:15 AM" --entry-bar 8
npx tsx scripts/trader-exit.ts plan --stop atr:1.5 --offline tests/fixtures/trader-entry/TSLA-2026-10-19-5m.json
npx tsx scripts/trader-exit.ts plan --symbol NVDA --entry 190.25 --setup level --stop pct:1
npx tsx scripts/trader-exit.ts show
```

Stops: `or-mid` (ORB default), `or-low`, `price:X`, `pct:X`, `atr:K`. A level setup has no opening-range default and must name a stop.

Targets: `2R` (default), `1R`, `1.5R`, `price:X`.

Rounding: a long stop rounds down to the cent, away from the entry. Entry and opening-range prices round half up to the cent. Risk = entry − stop. Target = entry + R × risk, half up to the cent. Reward:risk = (target − entry) / risk, half up to 0.01.

## 4. Files changed

New:

- `src/trader-exit/` (module files listed above)
- `scripts/trader-exit.ts`
- `tests/trader-exit.test.ts`
- `PHASE_41_TRADER_EXIT_REPORT.md`

Updated:

- `src/web/api.ts` — GET `/api/trader-exit`, POST 405
- `src/web/public/index.html` — Trader exit navigation
- `src/web/public/app.js` — read-only Trader exit page
- `.gitignore` — `trader/plan.json`
- `trader/config.json` — added `flat_by` 15:55 and `min_reward_risk` 1.0; entry time limits unchanged

`src/trader-entry/` production evaluation, watch, and persistence rules were not edited. `readTraderEntryConfig` still reads only `no_entries_before` and `no_entries_after`.

## 5. Safety

- Long-only, matching the reference.
- No order placement path was added.
- Position size and P&L are not calculated or printed.
- A saved long stop is not moved further from the entry.
- A stop is described as a plan, not a guaranteed execution price.
- Dashboard GET is planning/read-only. POST `/api/trader-exit` returns 405. `ordersEnabled`, `executionAvailable`, and `liveTrading` remain false.

## 6. Dashboard verification

The dashboard process was started so the new page could be served. Collector, DemoAdapterMain, Supervisor, and broker processes were not started or stopped.

Browser verification on http://127.0.0.1:8787:

- Trader exit page loaded and stated that a stop is a plan, not a guaranteed execution price.
- Planning from the existing `trader/entry.json` produced an AAPL opening-range plan and warned that the plan date 2026-12-21 was not today (2026-12-22).
- Explicit TSLA flags with entry 364.18, range 362.18 / 354.47, `or-mid`, and `1R` produced stop 358.32, target 370.04, risk 5.86, reward:risk 1.0.
- `price:364.18` was refused because the stop was at the entry.
- Show mode reported that no `trader/plan.json` existed yet. The dashboard plan path does not write unless `write=1`.
- Trader entry still loaded. Overnight it returned DATA_UNAVAILABLE / `provider_error` with no invented candle, which is the existing closed-session behavior.
- Trader scanner still loaded afterward.

GET `/api/trader-exit` with the reel flags returned the same 358.32 / 370.04 plan. POST returned 405.

## 7. Tests and TypeScript results

Focused tests: `npx vitest run tests/trader-exit.test.ts`  
Result: 1 file, 16 tests, 16 passed.

Covered: every stop method, every target method, reel rounding and reward:risk, refusal conditions, ATR on the TSLA fixture without look-ahead past the entry bar, market close and early-close flat-by, stale plan dates, min reward:risk warning, atomic persistence, widened-stop refusal, mixed ATR provider refusal, CLI plan/show/JSON, and dashboard GET/POST.

Related regression: `npx vitest run tests/trader-exit.test.ts tests/trader-entry.test.ts`  
Result: 2 files, 43 tests, 43 passed.

`npx tsc --noEmit` exited 0.  
`npm run build` exited 0.

CLI smoke: `npx tsx scripts/trader-exit.ts plan --symbol TSLA --entry 364.18 --or-high 362.18 --or-low 354.47 --time 10:15 --entry-bar 8 --date 2026-10-19 --stop or-mid --target 1R --now "2026-10-19 10:16"` printed the reel plan and `Nothing was placed.`

## 8. Known limitations

- Alpaca IEX is a single-venue feed, not consolidated SIP.
- Yahoo remains unofficial and may lag. It is optional and never mixed with Alpaca bars in one ATR calculation.
- Live ATR needs an explicit provider or an offline chart. Historical Alpaca ATR uses that session's bars from the named provider only.
- `min_reward_risk` only warns here. The reference leaves enforcement to trader-risk, which this phase does not implement.
- The NYSE calendar is rule-based. Unscheduled closures are not predicted.
- Dashboard planning does not write `trader/plan.json` unless `write=1`. CLI `--write` does.
- This phase does not implement trader-timemachine, trader-budget, trader-alerts, or trader-risk.
- No claim is made about profitability or predictive accuracy.

## 9. Confirmation that no order execution was introduced

No stock order was placed. No automatic trading was enabled. No broker execution path was added. The Trader-Exit module does not call order submission, does not size a position, and does not print P&L. Forex and OANDA modules were not changed. Trader-Scanner production code was not changed. Trader-Entry production rules were not changed. Phase 42 was not started.
