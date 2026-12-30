# PHASE 39 — Trader-Entry Signal Quality & Historical Replay Audit

Run window: 2026-12-21 16:43–17:17 UTC.  
Scope: historical measurement of the existing Phase 37 Trader-Entry ORB and custom level-breakout signals on completed Alpaca IEX candles.  
This is a research and measurement phase. It does not prove profitability or predictive accuracy. Production ORB and level-breakout rules were not changed. No stock order was submitted. Forex/OANDA, Trader-Scanner, risk settings, and execution were not changed. No paid data was purchased. `.env` was not modified. No API key or secret was printed, logged, or written to this report.

## 1. Git baseline and changed files

- Branch: `main`
- HEAD: `94afda2 feat(tradexa): add mobile monitoring and secure collector recovery`
- Working tree: already dirty before this phase. Unrelated modified and untracked files were preserved. Nothing was staged, committed, reset, or discarded.

Phase 39 added research-only files. The live Trader-Entry signal engine, dashboard, Trader-Scanner, and Forex/OANDA modules were not changed.

Research and audit files:

- `src/trader-entry/research/history.ts`
- `src/trader-entry/research/sessions.ts`
- `src/trader-entry/research/outcomes.ts`
- `src/trader-entry/research/replay.ts`
- `src/trader-entry/research/summary.ts`
- `tests/trader-entry-replay.test.ts`
- `output/phase39-history-probe.ts`
- `output/phase39-history-probe.json`
- `output/phase39-run-audit.ts`
- `output/phase39-audit.json`
- `output/phase39-cache/` (Alpaca IEX bar cache used for reproducibility)
- `PHASE_39_TRADER_ENTRY_SIGNAL_QUALITY_REPORT.md`

Production fetch remains current-session only in `src/trader-entry/provider/alpaca.ts`. Multi-day history is loaded only by the research helper.

## 2. Historical provider and feed

- Provider: `alpaca_iex`
- Feed: `iex`
- Host: `https://data.alpaca.markets/v2/stocks/bars`
- Adjustment: `raw`
- Yahoo candles were not used.
- Bars from different providers were not mixed.
- Live trading host `https://api.alpaca.markets` remained unused.
- No paid SIP or other subscription was purchased.

Alpaca IEX is a single-venue feed. It is not consolidated SIP.

## 3. Exact dataset date range and symbol coverage

Primary audit interval: **5-minute**.

| Item | Value |
| --- | --- |
| Symbols | TSLA, AAPL, JPM, MSFT |
| Evaluation start | 2024-12-23 |
| Evaluation end | 2026-12-18 |
| Fetch start, including prior session for custom levels | 2024-12-20 09:30 ET |
| Fetch end | 2026-12-18 16:00 ET |
| Excluded incomplete live session | 2026-12-21 |
| Rule-based trading sessions per symbol | 500 |
| Combined 5-minute sessions | 2000 |

The configured account returned 5-minute IEX history across this window. Probe requests earlier in the phase also returned TSLA 5-minute bars from 2024-12-23 through 2026-12-18.

1-minute history was fetched for quality review from 2026-06-22 through 2026-12-18, 127 rule-based sessions per symbol. 1-minute outcome statistics were not included. See section 4.

Coverage of the first and last fetched 5-minute bars:

| Symbol | 5m bars fetched | Pages | First bar UTC | Last bar UTC |
| --- | --- | --- | --- | --- |
| TSLA | 40899 | 20 | 2024-12-20T14:30:00Z | 2026-12-18T20:55:00Z |
| AAPL | 40427 | 20 | 2024-12-20T14:30:00Z | 2026-12-18T21:00:00Z |
| JPM | 38564 | 17 | 2024-12-20T14:30:00Z | 2026-12-18T20:55:00Z |
| MSFT | 39926 | 19 | 2024-12-20T14:30:00Z | 2026-12-18T20:55:00Z |

After-hours bars, including AAPL’s last fetched timestamp at the 16:00 ET close, were excluded from session evaluation. Missing OHLCV was not interpolated.

## 4. Candle and session quality

5-minute regular-session quality, completed candles only:

| Symbol | Complete sessions | Incomplete sessions | Missing bars | Duplicates | Out of order | Off-grid | Missing volume |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TSLA | 497 / 500 | 3 | 223 | 0 | 0 | 0 | 0 |
| AAPL | 497 / 500 | 3 | 223 | 0 | 0 | 0 | 0 |
| JPM | 411 / 500 | 89 | 394 | 0 | 0 | 0 | 0 |
| MSFT | 487 / 500 | 13 | 233 | 0 | 0 | 0 | 0 |

Shared 5-minute gaps:

- `2024-12-23`: 11 of 78 expected bars on all four symbols.
- `2025-01-09`: 0 bars on all four symbols. NYSE was closed for a National Day of Mourning. The rule-based calendar treated the date as open.
- `2025-03-10`: 0 bars on all four symbols. The calendar treated the date as a regular session.

Incomplete sessions were still replayed. They were not dropped because later outcomes were unknown or unfavorable.

Triggers that occurred on incomplete 5-minute sessions:

| Symbol | Incomplete sessions | ORB triggers on incomplete sessions | Level triggers on incomplete sessions |
| --- | --- | --- | --- |
| TSLA | 3 | 0 | 0 |
| AAPL | 3 | 0 | 0 |
| JPM | 89 | 60 | 45 |
| MSFT | 13 | 7 | 5 |

1-minute quality, 2026-06-22 through 2026-12-18:

| Symbol | Bars | Complete sessions | Incomplete sessions | Missing bars | Expected bars | Missing rate |
| --- | --- | --- | --- | --- | --- | --- |
| TSLA | 50109 | 94 / 127 | 33 | 75 | 49350 | 0.152% |
| AAPL | 50764 | 123 / 127 | 4 | 6 | 49350 | 0.012% |
| JPM | 45889 | 2 / 127 | 125 | 3497 | 49350 | 7.086% |
| MSFT | 49926 | 81 / 127 | 46 | 132 | 49350 | 0.267% |

1-minute outcome replay was withheld because JPM missing rate exceeded the 5% quality threshold. The limitation is reported here rather than silently lowering the requirement. 5-minute results are the primary audit.

## 5. Number of valid historical triggers

Replay used the production `evaluateTraderEntry` engine, `trader/config.json` session limits, default 15-minute opening range, and volume confirmation off.

Rules preserved:

- First completed close strictly above the breakout level.
- Wick-only breakouts rejected.
- Equal closes rejected.
- Incomplete/forming candles excluded.
- First trigger only.
- No-entry-before 09:45 ET and no-entry-after 15:30 ET, with early-close cutoff moved to 12:30 ET.
- No future candles used to decide whether a trigger existed.

| Setup | Interval | Sessions evaluated | Sessions skipped | Valid triggers |
| --- | --- | --- | --- | --- |
| ORB | 5m | 2000 | 0 | 1171 |
| Custom level | 5m | 1992 | 8 (`missing_level`) | 887 |

ORB triggers by symbol: TSLA 283, AAPL 283, JPM 308, MSFT 297.  
Custom-level triggers by symbol: TSLA 215, AAPL 228, JPM 235, MSFT 209.

The production watchlist has no historical custom levels. For this audit only, the custom level was the prior completed session high, known before the next open. That definition does not look ahead. Eight sessions were skipped because the prior session had no usable high: 2025-01-10 and 2025-03-11 on each of the four symbols.

## 6. ORB results

Follow-through means the horizon close was still strictly above the original breakout level. Recapture means a later completed candle closed at or below that level. These are measurement counts, not win rates.

Combined 5-minute ORB, 1171 triggers, 2000 sessions:

| Horizon | Complete | Incomplete | Follow-through | Recapture | Median close return | Mean close return | Median MFE | Median MAE |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 bar | 1171 | 0 | 848 / 1171 (72.4%) | 323 / 1171 (27.6%) | -0.0015% | -0.0008% | 0.1090% | -0.1181% |
| 3 bars | 1171 | 0 | 762 / 1171 (65.1%) | 556 / 1171 (47.5%) | -0.0052% | -0.0067% | 0.1817% | -0.1958% |
| 5 bars | 1171 | 0 | 745 / 1171 (63.6%) | 632 / 1171 (54.0%) | 0.0036% | 0.0101% | 0.2317% | -0.2415% |
| 10 bars | 1160 | 11 | 690 / 1160 (59.5%) | 735 / 1160 (63.4%) | -0.0018% | 0.0037% | 0.3169% | -0.3315% |

Per symbol, 10-bar complete ORB outcomes:

| Symbol | Triggers | 10-bar complete | Follow-through | Recapture | Median close return | Median MFE | Median MAE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TSLA | 283 | 278 | 178 / 278 (64.0%) | 164 / 278 (59.0%) | 0.1061% | 0.6673% | -0.5269% |
| AAPL | 283 | 282 | 159 / 282 (56.4%) | 185 / 282 (65.6%) | -0.0305% | 0.3117% | -0.3075% |
| JPM | 308 | 306 | 180 / 306 (58.8%) | 206 / 306 (67.3%) | -0.0225% | 0.2239% | -0.2736% |
| MSFT | 297 | 294 | 173 / 294 (58.8%) | 180 / 294 (61.2%) | -0.0045% | 0.2766% | -0.2658% |

TSLA 5-minute ORB horizon detail:

| Horizon | Complete | Follow-through | Recapture | Median / mean close return | Median MFE / MAE |
| --- | --- | --- | --- | --- | --- |
| 1 | 283 | 205 / 283 | 78 / 283 | 0.0100% / 0.0038% | 0.2175% / -0.2126% |
| 3 | 283 | 185 / 283 | 132 / 283 | 0.0121% / 0.0108% | 0.4002% / -0.3397% |
| 5 | 283 | 177 / 283 | 149 / 283 | 0.0625% / 0.0413% | 0.4996% / -0.3844% |
| 10 | 278 | 178 / 278 | 164 / 278 | 0.1061% / 0.0688% | 0.6673% / -0.5269% |

AAPL 5-minute ORB horizon detail:

| Horizon | Complete | Follow-through | Recapture | Median / mean close return | Median MFE / MAE |
| --- | --- | --- | --- | --- | --- |
| 1 | 283 | 207 / 283 | 76 / 283 | -0.0101% / 0.0120% | 0.1125% / -0.1164% |
| 3 | 283 | 186 / 283 | 136 / 283 | 0.0153% / 0.0107% | 0.1827% / -0.1925% |
| 5 | 283 | 186 / 283 | 154 / 283 | 0.0032% / 0.0407% | 0.2434% / -0.2217% |
| 10 | 282 | 159 / 282 | 185 / 282 | -0.0305% / -0.0040% | 0.3117% / -0.3075% |

JPM 5-minute ORB horizon detail:

| Horizon | Complete | Follow-through | Recapture | Median / mean close return | Median MFE / MAE |
| --- | --- | --- | --- | --- | --- |
| 1 | 308 | 219 / 308 | 89 / 308 | -0.0035% / -0.0083% | 0.0717% / -0.0822% |
| 3 | 308 | 203 / 308 | 151 / 308 | 0.0000% / -0.0205% | 0.1387% / -0.1432% |
| 5 | 308 | 193 / 308 | 178 / 308 | 0.0026% / -0.0008% | 0.1777% / -0.1807% |
| 10 | 306 | 180 / 306 | 206 / 306 | -0.0225% / -0.0220% | 0.2239% / -0.2736% |

MSFT 5-minute ORB horizon detail:

| Horizon | Complete | Follow-through | Recapture | Median / mean close return | Median MFE / MAE |
| --- | --- | --- | --- | --- | --- |
| 1 | 297 | 217 / 297 | 80 / 297 | 0.0021% / -0.0095% | 0.0884% / -0.0975% |
| 3 | 297 | 188 / 297 | 137 / 297 | -0.0313% / -0.0258% | 0.1489% / -0.1628% |
| 5 | 297 | 189 / 297 | 151 / 297 | -0.0092% / -0.0376% | 0.1862% / -0.2020% |
| 10 | 294 | 173 / 294 | 180 / 294 | -0.0045% / -0.0237% | 0.2766% / -0.2658% |

## 7. Custom level results

Custom-level samples were sufficient for a separate summary. These results are not combined with ORB.

Combined 5-minute prior-session-high level, 887 triggers, 1992 evaluated sessions:

| Horizon | Complete | Incomplete | Follow-through | Recapture | Median close return | Mean close return | Median MFE | Median MAE |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 bar | 887 | 0 | 720 / 887 (81.2%) | 167 / 887 (18.8%) | 0.0000% | 0.0053% | 0.1365% | -0.1238% |
| 3 bars | 887 | 0 | 661 / 887 (74.5%) | 301 / 887 (33.9%) | -0.0050% | -0.0022% | 0.2175% | -0.2214% |
| 5 bars | 887 | 0 | 636 / 887 (71.7%) | 369 / 887 (41.6%) | -0.0079% | 0.0263% | 0.2777% | -0.2815% |
| 10 bars | 880 | 7 | 611 / 880 (69.4%) | 446 / 880 (50.7%) | 0.0114% | 0.0414% | 0.3568% | -0.3569% |

Per symbol, 10-bar complete custom-level outcomes:

| Symbol | Triggers | 10-bar complete | Follow-through | Recapture | Median close return | Median MFE | Median MAE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| TSLA | 215 | 212 | 160 / 212 (75.5%) | 94 / 212 (44.3%) | 0.0585% | 0.7407% | -0.5770% |
| AAPL | 228 | 226 | 153 / 226 (67.7%) | 125 / 226 (55.3%) | 0.0250% | 0.3282% | -0.3054% |
| JPM | 235 | 234 | 160 / 234 (68.4%) | 121 / 234 (51.7%) | -0.0091% | 0.2553% | -0.3314% |
| MSFT | 209 | 208 | 138 / 208 (66.3%) | 106 / 208 (51.0%) | -0.0018% | 0.2988% | -0.3121% |

## 8. Follow-through results at 1/3/5/10 bars

Follow-through is a completed-close outcome. Intrabar highs and lows are reported separately as MFE and MAE.

On the combined 5-minute ORB sample, follow-through declined from 848 / 1171 at 1 bar to 690 / 1160 at 10 bars. Recapture rose from 323 / 1171 to 735 / 1160 over the same horizons. A trigger can recapture the breakout level and still finish the horizon with a close back above that level, so follow-through and recapture are not complements.

On the combined custom-level sample, follow-through declined from 720 / 887 at 1 bar to 611 / 880 at 10 bars. Recapture rose from 167 / 887 to 446 / 880.

Median 5-minute ORB forward close returns stayed near zero at every combined horizon. That is a description of historical closes after the trigger, not a profitability result.

## 9. MFE, MAE and breakout-level recapture statistics

Reference price: trigger candle close.

- MFE: highest subsequent high versus trigger close.
- MAE: lowest subsequent low versus trigger close.
- Recapture: a subsequent completed candle closed at or below the original breakout level.

Combined 5-minute ORB medians:

| Horizon | Median MFE | Mean MFE | Median MAE | Mean MAE | Recapture |
| --- | --- | --- | --- | --- | --- |
| 1 | 0.1090% | 0.1616% | -0.1181% | -0.1654% | 323 / 1171 |
| 3 | 0.1817% | 0.2865% | -0.1958% | -0.2880% | 556 / 1171 |
| 5 | 0.2317% | 0.3760% | -0.2415% | -0.3569% | 632 / 1171 |
| 10 | 0.3169% | 0.4997% | -0.3315% | -0.4762% | 735 / 1160 |

Combined 5-minute custom-level medians:

| Horizon | Median MFE | Mean MFE | Median MAE | Mean MAE | Recapture |
| --- | --- | --- | --- | --- | --- |
| 1 | 0.1365% | 0.2011% | -0.1238% | -0.1860% | 167 / 887 |
| 3 | 0.2175% | 0.3245% | -0.2214% | -0.3215% | 301 / 887 |
| 5 | 0.2777% | 0.4193% | -0.2815% | -0.3968% | 369 / 887 |
| 10 | 0.3568% | 0.5510% | -0.3569% | -0.5165% | 446 / 880 |

No stop-loss, take-profit, or risk/reward assumption was applied.

## 10. Missing and incomplete outcome counts

Unavailable outcomes were kept separate from negative outcomes. Incomplete horizons were excluded from return, MFE, MAE, follow-through, and recapture percentages, and counted here.

| Setup | 1-bar incomplete | 3-bar incomplete | 5-bar incomplete | 10-bar incomplete |
| --- | --- | --- | --- | --- |
| ORB 5m | 0 / 1171 | 0 / 1171 | 0 / 1171 | 11 / 1171 |
| Custom level 5m | 0 / 887 | 0 / 887 | 0 / 887 | 7 / 887 |

10-bar incomplete ORB counts by symbol: TSLA 5, AAPL 1, JPM 2, MSFT 3.  
10-bar incomplete custom-level counts by symbol: TSLA 3, AAPL 2, JPM 1, MSFT 1.

These incomplete 10-bar outcomes came from missing later candles or session end. They were not filled.

## 11. Bias controls and limitations

Bias controls:

- Chronological replay of completed candles only.
- Trigger existence used only bars closed at or before the evaluation clock.
- First valid trigger only; later closes were not counted as new entries.
- Original production thresholds and `trader/config.json` limits were preserved.
- Incomplete sessions were evaluated and documented rather than discarded.
- Symbols and dates were fixed in advance: TSLA, AAPL, JPM, MSFT, 2024-12-23 through 2026-12-18.
- Replay is deterministic. Repeated fixture replays matched in tests.

Limitations:

- Alpaca IEX is a single-venue feed.
- 1-minute outcome statistics were not produced because JPM 1-minute missing rate was 7.086%.
- The rule-based calendar does not include unscheduled closures such as 2025-01-09.
- 2024-12-23 and 2025-03-10 had shared IEX gaps.
- JPM 5-minute history had 89 incomplete sessions.
- Production opening-range calculation uses the range bars that are present. Missing range bars were not interpolated, and a partial range can still produce a level when at least one range bar exists.
- Custom historical levels were not available from the live watchlist. Prior-session high was a research definition only.
- Recapture used the rounded contract level stored on the production result.
- Follow-through frequency is not a win rate and is not evidence of a profitable edge.
- No claim is made about predictive accuracy or guaranteed performance.

## 12. Test, TypeScript and build results

```
npx vitest run tests/trader-entry.test.ts tests/trader-entry-replay.test.ts
```

Result: 2 files, 37 tests, 37 passed.

Replay tests covered chronological ORB replay, wick-only rejection, equal-close rejection, first-trigger-only behavior, no look-ahead, MFE/MAE, breakout-level recapture, missing follow-up candles, session boundary handling, duplicate and out-of-order candles, reproducibility, and custom-level replay.

```
npx tsc --noEmit
```

Exit code 0.

```
npm run build
```

Exit code 0.

No test, TypeScript, or build failures were observed in this focused run. The full repository suite was not rerun in this phase.

## 13. Final status

**ACCEPTED_WITH_LIMITATIONS**

Historical 5-minute Alpaca IEX replay completed for TSLA, AAPL, JPM, and MSFT from 2024-12-23 through 2026-12-18 using the unchanged production entry rules. ORB and custom-level outcomes were measured separately at 1, 3, 5, and 10 bars, with sample counts, incomplete outcomes, and data-quality gaps reported.

The limitations in section 11 remain. This audit does not establish a profitable edge. Phase 40 was not started.
