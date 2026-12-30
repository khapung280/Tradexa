# PHASE 40 — Trader-Entry Out-of-Sample & Walk-Forward Validation

Run window: 2026-12-22 04:47–05:05 UTC.  
Scope: chronological out-of-sample and walk-forward measurement of the existing Trader-Entry ORB and custom level-breakout signals.  
This is a research-only phase. Production entry rules were not changed. No stock order was submitted. Forex/OANDA, Trader-Scanner, risk settings, and execution were not changed. No paid data was purchased. `.env` was not modified. No API key or secret was printed, logged, or written to this report.

## 1. Git baseline and changed files

- Branch: `main`
- HEAD: `94afda2 feat(tradexa): add mobile monitoring and secure collector recovery`
- Working tree: already dirty before this phase. Unrelated modified and untracked files were preserved. Nothing was staged, committed, reset, or discarded.

Phase 40 added research-only files. The live Trader-Entry signal engine, production calendar, dashboard, Trader-Scanner, and Forex/OANDA modules were not changed.

Research and audit files:

- `src/trader-entry/research/nyseCalendar.ts`
- `src/trader-entry/research/split.ts`
- `src/trader-entry/research/walkForward.ts`
- `src/trader-entry/research/sessions.ts` (research quality helpers only)
- `tests/trader-entry-walk-forward.test.ts`
- `output/phase40-run-walk-forward.ts`
- `output/phase40-walk-forward.json`
- `PHASE_40_TRADER_ENTRY_WALK_FORWARD_REPORT.md`

The Phase 39 Alpaca IEX cache in `output/phase39-cache/` was reused.

## 2. Historical provider and feed

- Provider: `alpaca_iex`
- Feed: `iex`
- Interval: 5-minute completed candles
- Yahoo candles were not used
- Bars from different providers were not mixed
- No paid SIP subscription was purchased

Alpaca IEX is a single-venue feed. It is not consolidated SIP.

1-minute outcome evaluation was not run. Phase 39 found JPM 1-minute missing rate 7.086%, above the quality threshold used for 1-minute inclusion.

## 3. Exact date coverage

| Item | Value |
| --- | --- |
| Symbols | TSLA, AAPL, JPM, MSFT |
| Evaluation start | 2024-12-23 |
| Evaluation end | 2026-12-18 |
| Cache start, including prior session for custom levels | 2024-12-20 |
| Excluded incomplete live session | 2026-12-21 |
| Official NYSE sessions in range | 499 |
| First official session | 2024-12-23 |
| Last official session | 2026-12-18 |

Fetched 5-minute cache coverage:

| Symbol | Bars | First bar UTC | Last bar UTC |
| --- | --- | --- | --- |
| TSLA | 40899 | 2024-12-20T14:30:00Z | 2026-12-18T20:55:00Z |
| AAPL | 40427 | 2024-12-20T14:30:00Z | 2026-12-18T21:00:00Z |
| JPM | 38564 | 2024-12-20T14:30:00Z | 2026-12-18T20:55:00Z |
| MSFT | 39926 | 2024-12-20T14:30:00Z | 2026-12-18T20:55:00Z |

Missing OHLCV was not interpolated.

## 4. Calendar and session-quality improvements

Research session validation now uses an official NYSE cash-equity calendar for 2024–2026, not the production rule-based calendar.

Sources:

- NYSE Holidays & Trading Hours
- ICE/NYSE holiday and early-close announcements for 2024, 2025, and 2026
- ICE/NYSE announcement that NYSE closed on 2025-01-09 for the National Day of Mourning for President Jimmy Carter

Handled:

- Weekends
- Official holidays, including 2026-07-03 Independence Day observed
- Official 13:00 ET early closes: 2024-12-24, 2025-07-03, 2025-11-28, 2025-12-24, 2026-11-27
- Verified unscheduled closure: 2025-01-09

A weekday is not treated as a valid session unless the official calendar marks it open. Years outside 2024–2026 are flagged uncertain. No uncertain dates occurred inside the evaluation window.

Production calendar mismatch documented and left unchanged:

- `2025-01-09`: research calendar closed; production calendar still treats the date as open

`2025-03-10` was an official open session. NYSE traded that day. The four-symbol IEX cache contained no regular-session bars, so the date was excluded as an incomplete data session, not as a market holiday.

5-minute quality on official sessions:

| Symbol | Complete sessions | Incomplete sessions | Missing bars | Duplicates | Out of order | Off-grid | Missing volume |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TSLA | 497 / 499 | 2 | 145 | 0 | 0 | 0 | 0 |
| AAPL | 497 / 499 | 2 | 145 | 0 | 0 | 0 | 0 |
| JPM | 411 / 499 | 88 | 316 | 0 | 0 | 0 | 0 |
| MSFT | 487 / 499 | 12 | 155 | 0 | 0 | 0 | 0 |

## 5. Excluded dates and incomplete sessions

Primary results exclude incomplete sessions. Negative or later outcomes were not selectively removed.

Shared incomplete official sessions:

- `2024-12-23`
- `2025-03-10`

TSLA incomplete: `2024-12-23`, `2025-03-10`  
AAPL incomplete: `2024-12-23`, `2025-03-10`

MSFT incomplete: `2024-12-23`, `2024-12-24`, `2025-03-10`, `2025-04-28`, `2025-05-20`, `2025-06-04`, `2025-06-06`, `2025-06-18`, `2025-07-08`, `2025-07-11`, `2025-07-14`, `2025-12-26`

JPM incomplete: `2024-12-23`, `2024-12-26`, `2024-12-27`, `2024-12-31`, `2025-01-31`, `2025-02-04`, `2025-02-07`, `2025-02-10`, `2025-02-13`, `2025-02-18`, `2025-02-26`, `2025-03-10`, `2025-04-22`, `2025-04-28`, `2025-04-30`, `2025-05-02`, `2025-05-06`, `2025-05-08`, `2025-05-09`, `2025-05-20`, `2025-05-21`, `2025-05-23`, `2025-06-03`, `2025-06-04`, `2025-06-10`, `2025-06-11`, `2025-06-12`, `2025-06-13`, `2025-06-16`, `2025-06-17`, `2025-06-18`, `2025-06-20`, `2025-06-23`, `2025-06-26`, `2025-06-30`, `2025-07-02`, `2025-07-03`, `2025-07-15`, `2025-07-16`, `2025-07-18`, `2025-07-21`, `2025-07-22`, `2025-07-23`, `2025-07-24`, `2025-07-25`, `2025-07-29`, `2025-07-30`, `2025-07-31`, `2025-08-04`, `2025-08-05`, `2025-08-07`, `2025-08-11`, `2025-08-12`, `2025-08-14`, `2025-08-18`, `2025-08-19`, `2025-08-21`, `2025-08-22`, `2025-08-25`, `2025-08-27`, `2025-08-28`, `2025-08-29`, `2025-09-02`, `2025-09-03`, `2025-09-05`, `2025-09-09`, `2025-09-10`, `2025-09-11`, `2025-09-12`, `2025-09-15`, `2025-09-23`, `2025-09-25`, `2025-09-26`, `2025-09-29`, `2025-10-01`, `2025-10-06`, `2025-10-07`, `2025-10-08`, `2025-10-09`, `2025-10-20`, `2025-10-27`, `2025-10-31`, `2025-12-18`, `2025-12-29`, `2026-08-25`, `2026-08-27`, `2026-10-06`, `2026-10-26`

Closed dates, including `2025-01-09`, were not evaluated as sessions.

Custom-level primary results also skipped a complete session when the prior official session was incomplete, because the prior-session-high proxy would otherwise use a partial session:

- TSLA: `2024-12-24`, `2025-03-11`
- AAPL: `2024-12-24`, `2025-03-11`
- MSFT: `2024-12-26`, `2025-03-11`, `2025-04-29`, `2025-05-21`, `2025-06-05`, `2025-06-09`, `2025-06-20`, `2025-07-09`, `2025-07-15`, `2025-12-29`
- JPM: 48 dates, all `incomplete_prior_session`

## 6. Training/validation/out-of-sample boundaries

Split method: chronological by official trading date, identical for every symbol.

- Training: earliest `floor(n * 0.6)` dates
- Validation: next dates through `floor(n * 0.8)`
- Out-of-sample: latest remainder

| Split | Start | End | Official sessions |
| --- | --- | --- | --- |
| Training | 2024-12-23 | 2026-03-05 | 299 |
| Validation | 2026-03-06 | 2026-07-29 | 100 |
| Out-of-sample | 2026-07-30 | 2026-12-18 | 100 |

No random candle split was used. Out-of-sample results were not used to change thresholds, symbols, or production rules.

## 7. Sample counts per symbol and setup

Primary complete-session counts and triggers:

| Symbol | ORB sessions | ORB triggers | Level sessions | Level triggers |
| --- | --- | --- | --- | --- |
| TSLA | 497 | 283 | 495 | 214 |
| AAPL | 497 | 283 | 495 | 227 |
| JPM | 411 | 248 | 363 | 164 |
| MSFT | 487 | 290 | 477 | 197 |
| Combined, same setup only | 1892 | 1104 | 1830 | 802 |

Split sample counts, combined symbols, same setup only:

| Split | ORB sessions | ORB triggers | Level sessions | Level triggers |
| --- | --- | --- | --- | --- |
| Training | 1096 | 664 | 1038 | 449 |
| Validation | 400 | 225 | 400 | 189 |
| Out-of-sample | 396 | 215 | 392 | 164 |

JPM contributes fewer primary sessions because of incomplete IEX history. Combined figures stay within one setup and one interval.

## 8. ORB results for all three splits

Follow-through means the horizon close remained strictly above the original breakout level. Recapture means a later completed close was at or below that level. These are research measurements, not win rates.

Combined 5-minute ORB:

| Split | Horizon | Follow-through | Recapture | Incomplete | Median close return | Median MFE | Median MAE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Training | 1 | 491 / 664 | 173 / 664 | 0 | 0.0000% | 0.1054% | -0.1161% |
| Training | 3 | 418 / 664 | 324 / 664 | 0 | -0.0069% | 0.1822% | -0.1945% |
| Training | 5 | 417 / 664 | 359 / 664 | 0 | -0.0023% | 0.2302% | -0.2431% |
| Training | 10 | 387 / 657 | 418 / 657 | 7 | -0.0024% | 0.3124% | -0.3297% |
| Validation | 1 | 150 / 225 | 75 / 225 | 0 | -0.0089% | 0.1292% | -0.1444% |
| Validation | 3 | 151 / 225 | 110 / 225 | 0 | 0.0053% | 0.2063% | -0.2272% |
| Validation | 5 | 143 / 225 | 129 / 225 | 0 | 0.0311% | 0.2676% | -0.2735% |
| Validation | 10 | 137 / 224 | 145 / 224 | 1 | 0.0290% | 0.4119% | -0.3676% |
| Out-of-sample | 1 | 153 / 215 | 62 / 215 | 0 | -0.0026% | 0.1207% | -0.1210% |
| Out-of-sample | 3 | 143 / 215 | 98 / 215 | 0 | -0.0112% | 0.2121% | -0.2063% |
| Out-of-sample | 5 | 139 / 215 | 115 / 215 | 0 | 0.0032% | 0.2731% | -0.2359% |
| Out-of-sample | 10 | 116 / 212 | 137 / 212 | 3 | -0.0365% | 0.3561% | -0.3546% |

ORB 10-bar follow-through by symbol:

| Symbol | Training | Validation | Out-of-sample |
| --- | --- | --- | --- |
| TSLA | 106 / 163 | 34 / 55 | 38 / 60 |
| AAPL | 90 / 176 | 42 / 61 | 27 / 45 |
| JPM | 80 / 141 | 31 / 53 | 24 / 52 |
| MSFT | 111 / 177 | 30 / 55 | 27 / 55 |

## 9. Custom-level results for all three splits

The custom level is the Phase 39 prior completed official session high. This proxy is not equivalent to actual historical user-configured levels. These results are not combined with ORB.

Combined 5-minute custom-level:

| Split | Horizon | Follow-through | Recapture | Incomplete | Median close return | Median MFE | Median MAE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Training | 1 | 360 / 449 | 89 / 449 | 0 | 0.0035% | 0.1485% | -0.1229% |
| Training | 3 | 322 / 449 | 162 / 449 | 0 | -0.0204% | 0.2248% | -0.2207% |
| Training | 5 | 316 / 449 | 199 / 449 | 0 | 0.0000% | 0.2845% | -0.2920% |
| Training | 10 | 308 / 446 | 236 / 446 | 3 | 0.0210% | 0.3648% | -0.3594% |
| Validation | 1 | 154 / 189 | 35 / 189 | 0 | -0.0147% | 0.1352% | -0.1310% |
| Validation | 3 | 149 / 189 | 59 / 189 | 0 | 0.0352% | 0.2165% | -0.2377% |
| Validation | 5 | 146 / 189 | 69 / 189 | 0 | 0.0413% | 0.2959% | -0.2780% |
| Validation | 10 | 131 / 187 | 90 / 187 | 2 | -0.0133% | 0.3866% | -0.3784% |
| Out-of-sample | 1 | 134 / 164 | 30 / 164 | 0 | -0.0014% | 0.1608% | -0.1612% |
| Out-of-sample | 3 | 126 / 164 | 51 / 164 | 0 | -0.0173% | 0.2637% | -0.2767% |
| Out-of-sample | 5 | 116 / 164 | 65 / 164 | 0 | -0.0701% | 0.2924% | -0.3562% |
| Out-of-sample | 10 | 115 / 163 | 77 / 163 | 1 | 0.0009% | 0.3718% | -0.4049% |

Custom-level 10-bar follow-through by symbol:

| Symbol | Training | Validation | Out-of-sample |
| --- | --- | --- | --- |
| TSLA | 92 / 126 | 32 / 39 | 35 / 46 |
| AAPL | 82 / 123 | 40 / 56 | 30 / 46 |
| JPM | 64 / 82 | 29 / 51 | 20 / 31 |
| MSFT | 70 / 115 | 30 / 41 | 30 / 40 |

JPM out-of-sample custom-level sample is 31 triggers. That is a smaller sample than the other symbol-split cells.

## 10. Walk-forward window results

Walk-forward used successive non-overlapping 20-session windows on the shared official date list. The last window is 19 sessions. Signals were generated only from completed candles available at each close. Setup types stayed separate.

Combined 10-bar results by window:

| Window | Dates | ORB triggers | ORB 10-bar follow-through | ORB median 10-bar return | Level triggers | Level 10-bar follow-through | Level median 10-bar return |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 2024-12-23 to 2025-01-23 | 35 | 21 / 35 | 0.0238% | 24 | 19 / 24 | 0.0864% |
| 1 | 2025-01-24 to 2025-02-21 | 46 | 29 / 45 | 0.0893% | 29 | 17 / 28 | 0.0566% |
| 2 | 2025-02-24 to 2025-03-21 | 44 | 21 / 43 | -0.2138% | 25 | 15 / 25 | -0.1641% |
| 3 | 2025-03-24 to 2025-04-21 | 51 | 28 / 50 | -0.0993% | 31 | 24 / 31 | 0.1449% |
| 4 | 2025-04-22 to 2025-05-19 | 56 | 39 / 56 | 0.0593% | 38 | 25 / 38 | 0.0658% |
| 5 | 2025-05-20 to 2025-06-17 | 42 | 23 / 41 | 0.0511% | 25 | 14 / 25 | -0.1334% |
| 6 | 2025-06-18 to 2025-07-17 | 43 | 26 / 43 | -0.0231% | 31 | 19 / 31 | -0.0231% |
| 7 | 2025-07-18 to 2025-08-14 | 40 | 23 / 40 | 0.0577% | 27 | 16 / 27 | -0.0588% |
| 8 | 2025-08-15 to 2025-09-12 | 38 | 19 / 37 | 0.0219% | 26 | 15 / 25 | 0.0355% |
| 9 | 2025-09-15 to 2025-10-10 | 37 | 23 / 35 | -0.0291% | 31 | 24 / 31 | 0.0048% |
| 10 | 2025-10-13 to 2025-11-07 | 52 | 30 / 52 | -0.0655% | 32 | 24 / 32 | 0.0423% |
| 11 | 2025-11-10 to 2025-12-08 | 53 | 34 / 53 | 0.0249% | 41 | 31 / 41 | 0.0246% |
| 12 | 2025-12-09 to 2026-01-07 | 35 | 21 / 35 | 0.0315% | 26 | 19 / 26 | 0.0023% |
| 13 | 2026-01-08 to 2026-02-05 | 44 | 22 / 44 | -0.0892% | 30 | 20 / 29 | 0.0136% |
| 14 | 2026-02-06 to 2026-03-06 | 50 | 30 / 50 | -0.0131% | 34 | 27 / 34 | 0.1689% |
| 15 | 2026-03-09 to 2026-04-06 | 44 | 18 / 43 | -0.1995% | 32 | 19 / 31 | -0.1011% |
| 16 | 2026-04-07 to 2026-05-04 | 48 | 27 / 48 | -0.1281% | 45 | 34 / 44 | 0.1154% |
| 17 | 2026-05-05 to 2026-06-02 | 51 | 37 / 51 | 0.0326% | 42 | 31 / 42 | -0.0473% |
| 18 | 2026-06-03 to 2026-07-01 | 44 | 26 / 44 | 0.1145% | 34 | 21 / 34 | 0.1138% |
| 19 | 2026-07-02 to 2026-07-30 | 39 | 27 / 39 | 0.1812% | 37 | 26 / 37 | -0.0064% |
| 20 | 2026-07-31 to 2026-08-27 | 52 | 26 / 51 | -0.0671% | 37 | 25 / 37 | 0.0729% |
| 21 | 2026-08-28 to 2026-09-25 | 40 | 22 / 40 | -0.0505% | 34 | 26 / 34 | -0.0657% |
| 22 | 2026-09-28 to 2026-10-23 | 40 | 24 / 39 | -0.0056% | 32 | 24 / 32 | 0.0136% |
| 23 | 2026-10-26 to 2026-11-20 | 42 | 22 / 41 | -0.0186% | 30 | 20 / 29 | 0.0830% |
| 24 | 2026-11-23 to 2026-12-18 | 38 | 22 / 38 | -0.0342% | 29 | 19 / 29 | -0.0724% |

Window samples are modest. No window was dropped because its follow-through was low.

## 11. Follow-through and recapture measurements

Primary complete-session 5-minute results:

| Setup | 1-bar follow-through | 10-bar follow-through | 10-bar recapture | 10-bar incomplete |
| --- | --- | --- | --- | --- |
| ORB | 794 / 1104 | 640 / 1093 | 700 / 1093 | 11 / 1104 |
| Custom level | 648 / 802 | 554 / 796 | 403 / 796 | 6 / 802 |

A trigger can recapture the breakout level and later finish the horizon with a close back above that level. Follow-through and recapture are therefore not complements.

Out-of-sample ORB 10-bar follow-through was 116 / 212, compared with 387 / 657 in training. Out-of-sample custom-level 10-bar follow-through was 115 / 163, compared with 308 / 446 in training.

## 12. Forward returns, MFE and MAE

Reference price is the trigger close. MFE and MAE use subsequent highs and lows. Follow-through uses completed closes.

Primary 10-bar medians:

| Setup | Median close return | Median MFE | Median MAE |
| --- | --- | --- | --- |
| ORB | -0.0041% | 0.3291% | -0.3419% |
| Custom level | 0.0078% | 0.3716% | -0.3768% |

Out-of-sample 10-bar medians:

| Setup | Median close return | Median MFE | Median MAE |
| --- | --- | --- | --- |
| ORB | -0.0365% | 0.3561% | -0.3546% |
| Custom level | 0.0009% | 0.3718% | -0.4049% |

No stop-loss, take-profit, or risk/reward assumption was applied.

## 13. Consistency and deterioration analysis

No statistical significance test was run. Differences below are descriptive only.

Training versus out-of-sample, combined 10-bar follow-through:

- ORB: 387 / 657 training versus 116 / 212 out-of-sample
- Custom level: 308 / 446 training versus 115 / 163 out-of-sample

These combined follow-through rates stayed in a similar range. Out-of-sample ORB median 10-bar close return moved from -0.0024% in training to -0.0365%. That is a change in typical close outcome, not a profitability finding.

Symbols with less consistent outcomes:

- AAPL ORB 10-bar follow-through: 90 / 176 training, 42 / 61 validation, 27 / 45 out-of-sample
- JPM ORB out-of-sample median 10-bar return: -0.1091%
- MSFT ORB out-of-sample median 10-bar return: -0.1580%
- JPM custom-level median 10-bar return: 0.0545% training, -0.1602% validation, -0.1646% out-of-sample

Periods where combined ORB 10-bar follow-through was weaker:

- Window 2, 2025-02-24 to 2025-03-21: 21 / 43, median return -0.2138%
- Window 15, 2026-03-09 to 2026-04-06: 18 / 43, median return -0.1995%

Insufficient or thinner samples:

- JPM primary history is reduced by 88 incomplete sessions
- JPM custom-level out-of-sample triggers: 31
- Walk-forward windows typically contain 35 to 56 combined ORB triggers

Data-quality limitations remain, especially JPM IEX gaps and the shared `2025-03-10` IEX outage.

## 14. Bias controls

- Production thresholds and `trader/config.json` limits were preserved
- Replay used completed candles only and did not use future candles to decide a trigger
- Split was chronological by official trading date
- Date boundaries were identical across symbols
- First valid trigger only
- Incomplete sessions were excluded from primary results and listed
- Uncertain calendar dates would have been excluded; none occurred in range
- Missing follow-up outcomes stayed incomplete and were not treated as negative
- Intrabar MFE/MAE stayed separate from close-based follow-through
- Replay is deterministic
- Out-of-sample results were not used to select symbols or thresholds

## 15. Limitations

- Alpaca IEX is a single-venue feed
- 1-minute evaluation was not included
- Production calendar still treats 2025-01-09 as open; research excluded that verified closure without changing live behavior
- JPM 5-minute IEX history had 88 incomplete official sessions
- `2025-03-10` had no IEX bars despite being an official open session
- Custom historical levels were not available; prior-session high is a research proxy only
- Walk-forward windows have modest sample sizes
- No statistical significance test was performed
- Follow-through is not a win rate and is not evidence of a profitable edge
- No claim is made about predictive accuracy or guaranteed performance

## 16. Tests, TypeScript and build results

```
npx vitest run tests/trader-entry.test.ts tests/trader-entry-replay.test.ts tests/trader-entry-walk-forward.test.ts
```

Result: 3 files, 47 tests, 47 passed.

Walk-forward tests covered chronological splitting, identical date boundaries, no future-data leakage, incomplete-session exclusion, holiday and early-close handling, verified unscheduled closure and uncertain years, walk-forward window boundaries, strict breakout trigger behavior, first-trigger-only behavior, reproducibility, and missing follow-up data.

```
npx tsc --noEmit
```

Exit code 0.

```
npm run build
```

Exit code 0.

No test, TypeScript, or build failures were observed in this focused run. The full repository suite was not rerun in this phase.

## 17. Final status

**ACCEPTED_WITH_LIMITATIONS**

Chronological 60/20/20 and walk-forward measurement completed on official NYSE sessions using unchanged production entry rules and completed Alpaca IEX 5-minute candles. Incomplete sessions were excluded from primary results and documented. ORB and custom-level results were kept separate.

The limitations in section 15 remain. This validation does not establish a profitable edge. Phase 41 was not started.
