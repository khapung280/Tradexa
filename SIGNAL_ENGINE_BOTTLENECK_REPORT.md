# Signal Engine Bottleneck Investigation

Diagnostic only. No strategy, threshold, classifier, ledger, halt, provider, cutover, or execution flag was changed. No candle was collected. No order was submitted.

The five-strategy engine returns `NO_CONFIRMED_SIGNAL` on the latest stored EUR/USD bar because `EMA_TREND` is the only strategy with a buy or sell, and the classifier rejects a trend-only set. The other four strategies are `hold` on that bar because each one fires only on a new cross, and none of those crosses is present. Historical replay of the same functions confirms earlier bars, so the latest rejection is the current market state plus those rules.

Evaluation time: 2026-12-20 22:22 UTC.  
EUR/USD ledger: `output/oanda-practice-candles/eurusd-bid.jsonl`, 469736 bytes, last write 2026-12-20 22:15:02 UTC.  
Latest stored EUR/USD candles: H1 open 2026-12-18 21:00 UTC, H4 open 2026-12-18 20:00 UTC.  
Official report path: `readOandaSignalReport()` → `NO VALID SIGNAL` / `ema_trend_only` / `NO_CONFIRMED_SIGNAL`, evidence `EVIDENCE_VALID`.

## 1. How a closed bar becomes a classification

`listStrategies()` in `src/backtest/strategies.ts` builds five strategies. Defaults are RSI 30/70 and `EMA_TREND` in `continuous` mode. The live and OANDA paths call `onBar(bar, "flat")`.

```4:16:src/backtest/strategies.ts
export function listStrategies(
  rsiOversold = 30,
  rsiOverbought = 70,
  trendEntry: TrendEntry = "continuous",
): readonly Strategy[] {
  return [
    emaCrossoverStrategy(),
    emaTrendStrategy(trendEntry),
    rsiStrategy(rsiOversold, rsiOverbought),
    macdStrategy(),
    emaRsiStrategy(rsiOversold, rsiOverbought),
  ];
}
```

Indicators are computed from the full closed series, then only the latest index is passed to each strategy:

| Step | File | Function |
| --- | --- | --- |
| EMA 20/50/200, RSI 14, MACD 12/26/9 | `src/analysis/indicators.ts` | `ema`, `rsi`, `macd` |
| Cross test | `src/analysis/indicators.ts` | `crossoverFromDiffs` |
| Latest-bar OANDA decisions | `src/oanda/readSignalReport.ts` | `oandaStrategyDecisions` |
| Latest-bar JForex decisions | `src/jforex/liveCandles.ts` | `decisionsFor` |
| Ten-decision verdict | `src/jforex/liveCandles.ts` | `classifyStrategyDecisions` |
| OANDA reason label | `src/oanda/decisionAggregate.ts` | `reasonFor` |
| Evidence replay | `src/oanda/candidateEvidence.ts` | `validateOandaCandidateEvidence` |
| Report mapping of hold/flat | `src/oanda/signalReport.ts` | `buildOandaSignalReport` |

`readOandaSignalReport` takes the latest H1 series bar and the latest H4 series bar independently. It does not search for the latest H4 whose close is at or before the H1 close.

```28:31:src/oanda/readSignalReport.ts
  const decisions = [
    ...oandaStrategyDecisions("H1", mapped.h1),
    ...oandaStrategyDecisions("H4", mapped.h4),
  ];
```

The same latest-of-each pairing is used by `scanPracticeDirectory` in `src/oanda/multiPairScan.ts` and by `snapshotFor` in `src/oanda/signalMonitor.ts`.

Warm-up, from the indicator formulas:

| Indicator | First non-null index | First usable previous value |
| --- | ---: | ---: |
| EMA 20 | 19 | 20 |
| EMA 50 | 49 | 50 |
| EMA 200 | 199 | 200 |
| RSI 14 | 14 | 15 |
| MACD line | 25 | 26 |
| MACD signal | 33 | 34 |

`MINIMUM_BARS = 200` in `src/jforex/liveCandles.ts`. `validateOandaClosedSeries` in `src/oanda/seriesCheck.ts` requires 200 completed, aligned candles. On the current EUR/USD ledger, EMA 200 first appears at index 199 on both H1 and H4, RSI at index 14, and the MACD signal at index 33. That matches the formulas.

A cross requires the previous difference on one side of zero and the current difference strictly on the other side. Equal values do not cross.

```150:160:src/analysis/indicators.ts
export function crossoverFromDiffs(previous: number, current: number): Crossover {
  if (!Number.isFinite(previous) || !Number.isFinite(current)) {
    throw new Error("Crossover inputs must be finite.");
  }
  if (previous <= 0 && current > 0) {
    return "bullish";
  }
  if (previous >= 0 && current < 0) {
    return "bearish";
  }
  return "none";
}
```

## 2. Strategy-by-strategy decision flow

### EMA_CROSSOVER

File: `src/backtest/strategies.ts`, `emaCrossoverStrategy`, lines 51–77.

1. If previous or current EMA 20 or EMA 50 is null, return `hold`.
2. Bullish EMA 20/50 cross → `buy`.
3. Bearish EMA 20/50 cross → `sell`.
4. Otherwise `hold`.

The strategy stays `hold` for the whole stretch between crosses, even while EMA 20 remains above or below EMA 50.

### EMA_TREND

File: `src/backtest/strategies.ts`, `emaTrendStrategy`, lines 80–128. Default `continuous`.

1. If EMA 20, 50, or 200 is null, return `hold`.
2. EMA 20 > EMA 50 > EMA 200 and close > EMA 20 → `buy` on every such bar.
3. EMA 20 < EMA 50 < EMA 200 and close < EMA 20 → `sell` on every such bar.
4. Otherwise `flat`.

This is a state. It is the only strategy that can remain directional after the entry bar. The unused `transition` mode would fire only on the bar where the stack becomes true, then `hold` while the stack remains.

### RSI

File: `src/backtest/strategies.ts`, `rsiStrategy` and `crossRsi`, lines 131–137 and 198–209. The strategy id is `RSI`.

1. If previous or current RSI 14 is null, return `hold`.
2. Previous RSI ≤ 30 and current RSI > 30 → `buy`.
3. Previous RSI ≥ 70 and current RSI < 70 → `sell`.
4. Otherwise `hold`.

A reading of 31 after a previous 30.13 is `hold`. The rule is the cross through 30 or 70, not the current level.

### MACD

File: `src/backtest/strategies.ts`, `macdStrategy`, lines 140–165.

1. If previous or current MACD or signal is null, return `hold`.
2. MACD crosses above signal → `buy`.
3. MACD crosses below signal → `sell`.
4. Otherwise `hold`.

MACD remaining above or below its signal is `hold`.

### EMA_RSI

File: `src/backtest/strategies.ts`, `emaRsiStrategy`, lines 169–195.

1. If EMA 20 or EMA 50 is null, return `hold`.
2. With position `flat`, the exit-to-flat branch does not run.
3. RSI buy cross and EMA 20 > EMA 50 → `buy`.
4. RSI sell cross and EMA 20 < EMA 50 → `sell`.
5. Otherwise `hold`.

An RSI cross against the EMA 20/50 side is `hold`. An aligned EMA stack without an RSI cross is also `hold`.

## 3. Every condition that converts a directional reading into no confirmation

`classifyStrategyDecisions` sees ten decisions: five strategies on H1 and five on H4. `hold` and `flat` are not entries.

```226:248:src/jforex/liveCandles.ts
export function classifyStrategyDecisions(
  hourlyStatus: CandleSeriesStatus,
  fourHourStatus: CandleSeriesStatus,
  decisions: readonly { id: string; decision: string }[],
): StrategyVerdict {
  if (hourlyStatus !== "valid" || fourHourStatus !== "valid") {
    return "INSUFFICIENT DATA";
  }
  const entries = decisions.filter((item) => item.decision === "buy" || item.decision === "sell");
  const directions = new Set(entries.map((item) => item.decision));
  if (directions.size > 1) {
    return "STRATEGY DISAGREEMENT";
  }
  if (entries.length === 0) {
    return "NO VALID SIGNAL";
  }
  if (entries.length === 1 && decisions.some((item) => item.decision === "hold" || item.decision === "flat")) {
    return "NO VALID SIGNAL";
  }
  if (entries.every((item) => item.id === "EMA_TREND")) {
    return "NO VALID SIGNAL";
  }
  return directions.has("buy") ? "BUY CANDIDATE" : "SELL CANDIDATE";
}
```

Rejection and conversion points, in the order they actually fire:

| Condition | Where | Effect |
| --- | --- | --- |
| Indicator still warming up | strategy `onBar` | that strategy returns `hold` |
| No new cross | EMA_CROSSOVER, RSI, MACD, EMA_RSI | `hold` |
| Trend stack broken | EMA_TREND continuous | `flat` |
| RSI cross against EMA 20/50 | EMA_RSI | `hold` |
| Series status not `valid` | `classifyStrategyDecisions` | `INSUFFICIENT DATA` |
| Any buy and any sell among the ten | `classifyStrategyDecisions` | `STRATEGY DISAGREEMENT` |
| Zero entries | `classifyStrategyDecisions` | `NO VALID SIGNAL` |
| Exactly one entry, others hold/flat | `classifyStrategyDecisions` | `NO VALID SIGNAL` |
| Every entry is `EMA_TREND` | `classifyStrategyDecisions` | `NO VALID SIGNAL` |
| Incomplete ten-decision set or bad provenance | `aggregateOandaStrategyDecisions` | `NOT_EVALUATED` |
| Evidence replay mismatch | `validateOandaCandidateEvidence` | `NOT_EVALUATED` |

There is no separate H4 veto function. H1 and H4 `EMA_TREND` values are ordinary entries in the same ten-decision list. An opposing H4 trend is a buy or sell in the other direction, so the disagreement rule rejects the bar.

`reasonFor` labels an all-`EMA_TREND` set `ema_trend_only` before it tests `single_entry`. One H4 `EMA_TREND` sell is therefore labeled `ema_trend_only`. The verdict stays `NO VALID SIGNAL`.

A confirmation needs at least two same-direction entries, and those entries cannot all be `EMA_TREND`. In the stored EUR/USD history, the second entry is usually `EMA_TREND` beside a MACD or EMA cross.

The early-signal layer in `src/oanda/earlySignal.ts` is advisory. `confirmedSignal` stays false. It does not feed `classifyStrategyDecisions`.

Authorization is a later gate. `signalEligible` stays false with `oanda_signal_not_authorized`. That gate does not create the `NO_CONFIRMED_SIGNAL` label.

## 4. Why EMA_CROSSOVER, RSI, MACD, and EMA_RSI are frequently HOLD

They are event rules. After the cross bar they return `hold` until the next opposite or new cross. Continuous `EMA_TREND` keeps returning `sell` or `buy` while the stack holds. The latest EUR/USD report therefore shows one directional strategy and eight holds.

Latest EUR/USD bar, production decisions matching this replay:

| Timeframe | Open UTC | EMA_CROSSOVER | EMA_TREND | RSI | MACD | EMA_RSI |
| --- | --- | --- | --- | --- | --- | --- |
| H1 | 2026-12-18 21:00 | hold | sell | hold | hold | hold |
| H4 | 2026-12-18 20:00 | hold | sell | hold | hold | hold |

Why each latest hold is a hold:

| Strategy | H1 | H4 |
| --- | --- | --- |
| EMA_CROSSOVER | EMA 20 remains below EMA 50; previous and current differences have the same sign | same |
| RSI | RSI 31.72 after 30.13; both values are already above 30, so there is no new cross up through 30 | RSI 34.01 after 37.97; both inside 30–70 |
| MACD | MACD remains below signal; no new cross | MACD remains above signal; no new cross |
| EMA_RSI | no RSI cross on this bar | no RSI cross on this bar |
| EMA_TREND | bearish stack and close below EMA 20 → sell | same |

Last warmed directional events on EUR/USD, counted back from the latest stored bar:

| Strategy | H1 last event | H1 bars ago | H4 last event | H4 bars ago |
| --- | --- | ---: | --- | ---: |
| EMA_CROSSOVER | 2026-12-18 14:00 sell | 7 | 2026-11-10 16:00 sell | 174 |
| EMA_TREND | 2026-12-18 21:00 sell | 0 | 2026-12-18 20:00 sell | 0 |
| RSI | 2026-12-18 15:00 buy | 6 | 2026-12-17 00:00 buy | 11 |
| MACD | 2026-12-18 08:00 sell | 13 | 2026-12-17 12:00 buy | 8 |
| EMA_RSI | none in the warmed window | — | none in the warmed window | — |

The H1 RSI buy at 15:00 UTC disagreed with the sell trend, so that bar was `strategy_disagreement`. The H1 EMA cross sell at 14:00 UTC agreed with both trends and was `CONFIRMED_SELL`. The live scanner classifies only the latest bar, so that confirmation is no longer the current result.

`EMA_RSI` did fire once on EUR/USD H1, at 2026-11-24 15:00 UTC, during EMA 200 warm-up. Warmed H1 and H4 windows contain zero `EMA_RSI` entries. All 14 warmed H1 RSI crosses and all 14 warmed H4 RSI crosses occurred while EMA 20/50 pointed the other way.

## 5. H1/H4 trend handling and disagreement

Aligned historical classification uses each warmed H1 close and the latest H4 whose close is at or before that H1 close. That is the pairing used by Phase 13 and Phase 19. The live OANDA path uses latest H1 plus latest H4.

EUR/USD warmed aligned H1 closes: 334.

| Classifier reason | Bars | Share |
| --- | ---: | ---: |
| `ema_trend_only` | 185 | 55.4% |
| `no_entries` | 66 | 19.8% |
| `strategy_disagreement` | 46 | 13.8% |
| `confirmed` | 23 | 6.9% |
| `single_entry` | 14 | 4.2% |

Of the 185 trend-only bars, 138 have both H1 and H4 `EMA_TREND` on, and 47 have only H4 `EMA_TREND` on.

Of the 46 disagreements:

| Pattern | Bars |
| --- | ---: |
| Two crosses in opposite directions | 1 |
| Cross against `EMA_TREND` | 45 |
| H4 trend only opposing the cross | 15 |
| H1 trend only opposing the cross | 0 |
| Both trends opposing the cross | 30 |

The 14 single entries are a lone RSI, MACD, or EMA cross while both trends are `flat`.

H4 `EMA_TREND` is also the usual second vote on confirmed bars. Example: 2026-12-18 08:00 UTC confirmed sell from H1 MACD sell plus H4 `EMA_TREND` sell. The same continuous trend that floods `ema_trend_only` bars is the partner that lets a one-bar cross confirm.

Six-pair warmed aligned H1 closes on the current practice ledgers: 1,841.

| Pair | Bars | Confirmed | Trend only | Disagreement | No entries | Single entry | Latest reason |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| EUR/USD | 334 | 23 | 185 | 46 | 66 | 14 | `ema_trend_only` |
| GBP/USD | 301 | 17 | 183 | 37 | 56 | 8 | `ema_trend_only` |
| USD/JPY | 302 | 21 | 186 | 44 | 48 | 3 | `no_entries` |
| AUD/USD | 301 | 25 | 173 | 46 | 48 | 9 | `no_entries` |
| USD/CHF | 302 | 21 | 200 | 52 | 25 | 4 | `no_entries` |
| USD/CAD | 301 | 22 | 134 | 38 | 85 | 22 | `ema_trend_only` |
| All six | 1,841 | 129 | 1,061 | 263 | 328 | 60 | — |

Confirmed share is 7.0%. Trend-only share is 57.6%. The latest EUR/USD pattern is the common historical pattern.

GBP/USD, AUD/USD, and USD/CAD still end at the 18 December 12:00 UTC H1 open. USD/JPY and USD/CHF end at 13:00 UTC. EUR/USD alone includes the Friday 21:00 UTC H1 and 20:00 UTC H4 closes. That is a stored-data difference. This investigation did not collect the missing candles.

## 6. Warm-up, indexing, timestamps, and boundaries

Checked on the current EUR/USD ledger and the five split-pair ledgers:

| Check | Result |
| --- | --- |
| `validateOandaClosedSeries` H1/H4 | ok on all six pairs |
| EMA 200 first index | 199 |
| RSI first index | 14 |
| MACD signal first index | 33 |
| Production latest decisions vs full-series replay | match on all six pairs |
| Evidence replay on latest EUR/USD bar | `EVIDENCE_VALID` |
| Forming candle stored as complete | not observed |
| Duplicate or out-of-order timestamps | not observed |
| Cross equality boundary | equals do not cross; implemented in `crossoverFromDiffs` and `crossRsi` |
| Candle index passed to `onBar` | latest index is `length - 1`; previous values come from `index - 1` |

EUR/USD H1 starts 2026-11-18 17:00 UTC. EUR/USD H4 starts 2026-08-26 20:00 UTC. H4 therefore has a longer warm-up history. The last H4 EMA 20/50 cross, 2026-11-10 16:00 UTC, is before the H1 series starts, so the aligned H1 window contains no H4 EMA crossover.

`oandaStrategyDecisions` builds indicators from the whole series, then reads the last index. Previous EMA, RSI, and MACD values are the prior closed bar of that same timeframe. No off-by-one was found between that function and a bar-by-bar rebuild.

One pairing difference is real. On the latest EUR/USD snapshot, H1 21:00 UTC closes at 22:00 UTC, and H4 20:00 UTC closes at 00:00 UTC on 19 December. Live evaluation uses H4 20:00. Close-aligned pairing uses H4 16:00. Both H4 bars are `EMA_TREND` sell and the other four strategies `hold`, so the latest verdict stays `ema_trend_only`. The same Friday-close shape appears on 4 December and 11 December. In those three windows the independent and aligned reasons also matched.

Phase 19 described the scanner as pairing the latest H4 whose close is at or before the H1 close. The current OANDA functions pair latest with latest. That is an implementation inconsistency with the earlier diagnostic description. It did not cause the current `NO_CONFIRMED_SIGNAL`.

## 7. Thresholds and rule strictness

RSI 30/70, EMA 20/50/200, and MACD 12/26/9 are the coded defaults. The stored frequencies match ordinary cross rates for those settings. They are restrictive because a cross is a one-bar event, and because confirmation needs a second agreeing entry.

EUR/USD warmed entry counts:

| Strategy | H1 buy/sell | H1 share of 334 | H4 buy/sell | H4 share of 310 |
| --- | --- | ---: | --- | ---: |
| EMA_CROSSOVER | 2/2 | 1.2% | 3/3 | 1.9% |
| EMA_TREND | 0/187 | 56.0% | 0/187 | 60.3% |
| RSI | 12/2 | 4.2% | 14/0 | 4.5% |
| MACD | 13/14 | 8.1% | 11/11 | 7.1% |
| EMA_RSI | 0/0 | 0% | 0/0 | 0% |

Six-pair H1 warmed bars, 1,841:

| Strategy | Buy or sell | Share |
| --- | ---: | ---: |
| EMA_CROSSOVER | 22 | 1.2% |
| EMA_TREND | 1,058 | 57.5% |
| RSI | 55 | 3.0% |
| MACD | 155 | 8.4% |
| EMA_RSI | 0 | 0% |

H4 `EMA_RSI` fired once on USD/JPY and once on USD/CAD. The function is reachable. On EUR/USD it is silent because RSI 30/70 crosses and EMA 20/50 alignment did not coincide after warm-up.

These rates match Phase 13 and Phase 19. The thresholds are implemented as written. They are not producing NaN, skipped bars, or a stuck `hold` while a coded cross is present.

## 8. Comparison with earlier evaluation evidence

Phase 13, EUR/USD H1 525 / H4 506, 326 aligned warmed bars: 22 confirmed, 179 `ema_trend_only`, 45 disagreement, 66 `no_entries`, 14 `single_entry`.

This investigation, EUR/USD H1 533 / H4 509, 334 aligned warmed bars: 23 confirmed, 185 `ema_trend_only`, 46 disagreement, 66 `no_entries`, 14 `single_entry`.

The eight extra H1 bars are the Friday-close recovery. One of them, 2026-12-18 14:00 UTC, confirmed sell. The later Friday bars returned to disagreement and then `ema_trend_only`.

Phase 19 six-pair sample: 1,833 bars, 128 confirmed, 1,055 `ema_trend_only`. Current six-pair sample: 1,841 bars, 129 confirmed, 1,061 `ema_trend_only`. The other five pairs are unchanged from the Phase 19 ledger ends. The extra eight EUR/USD bars account for the difference.

`OANDA_NEXT_CANDLE_SIGNAL_REPORT.md` recorded the same latest EUR/USD decisions: both timeframes `EMA_TREND` sell, other strategies hold, reason `ema_trend_only`. This replay matches that report.

The older files `output/oanda-historical-staging/eurusd-bid.jsonl` and `output/demo-signal-candles/eurusd-bid.jsonl` are earlier snapshots. The live classification uses the current practice ledgers.

## 9. Root causes ranked by evidence and impact

1. **Event strategies are quiet on most bars.** Highest impact on availability. On 251 of 334 EUR/USD aligned bars, none of the four cross strategies is on. MACD is the least rare cross, at 8.1% of warmed H1 bars. EMA crossover is 1.2%. EMA_RSI is 0% after warm-up. Evidence: frequency tables, last-event ages, and the latest hold reasons. This is the coded rule, and the latest bar is a true non-cross.

2. **The classifier rejects `EMA_TREND` when it is the only entry.** Highest impact on the current label. 185 of 334 EUR/USD bars, and 1,061 of 1,841 six-pair bars, are trend-only. The latest EUR/USD bar is one of them: two `EMA_TREND` sells, eight holds. Evidence: `classifyStrategyDecisions` lines 245–247, `tests/oanda-decision-aggregate.test.ts`, and the official report. This is an intentional confirmation rule.

3. **A lone cross is rejected, and an opposing trend vetoes a cross.** 14 EUR/USD single-entry bars and 46 disagreement bars. On 18 December, the 15:00 UTC RSI buy was rejected because both trends were still sell. Evidence: disagreement split and the recent aligned rows. This is intentional.

4. **The live path classifies only the latest stored bar.** Availability impact for anyone reading the current report. EUR/USD confirmed 23 aligned bars in 16 runs. The last confirmation was 2026-12-18 14:00 UTC. By 21:00 UTC the scanner correctly reports the new bar, which is trend-only. Evidence: confirmed-bar list and `oandaStrategyDecisions` using `length - 1`. This is scanner design.

5. **`EMA_RSI` almost never adds a second vote.** All 14 warmed EUR/USD H1 RSI crosses were against EMA 20/50. The strategy restates an RSI cross plus an EMA state. Evidence: coincidence counts. This is design, and the function did fire during warm-up.

6. **Live H1/H4 pairing uses latest H4 even when that H4 closed after the latest H1.** Genuine implementation inconsistency with the Phase 19 aligned rule. Impact on the current verdict: none. Impact on the three Friday-close windows: none. Evidence: latest H4 close 2026-12-19 00:00 UTC versus latest H1 close 2026-12-18 22:00 UTC.

7. **`ema_trend_only` label on a one-entry trend bar.** Reporting quirk in `reasonFor`. Same verdict either way. Low impact.

No calculation defect was found that turns a qualifying cross into `hold`, skips a warmed bar, or mis-indexes the previous candle. Warm-up, timestamp order, and evidence replay all match the code.

## 10. Genuine defects versus intentional filters

| Item | Class |
| --- | --- |
| EMA/RSI/MACD formulas, seed, first index | Correct |
| Cross boundary, equals do not cross | Correct, intentional |
| Four strategies hold between events | Intentional |
| Continuous EMA_TREND repeats while the stack holds | Intentional default |
| Trend-only rejection | Intentional, tested |
| Single-entry rejection | Intentional |
| Opposite entry veto, including opposing H4 trend | Intentional |
| EMA_RSI requiring RSI cross and EMA 20/50 side | Intentional |
| Live latest-bar-only classification | Intentional scanner design |
| Early signal not confirming | Intentional advisory layer |
| `signalEligible` false | Authorization gate, separate from classification |
| Latest H1 paired with latest H4 after a later H4 close | Implementation inconsistency; current verdict unchanged |
| `ema_trend_only` used for a single trend entry | Labeling quirk |
| Other pairs missing later 18 December candles | Stored-data gap; not collected in this phase |

## 11. Proposed improvements

These are proposals only. None were implemented.

1. **Show last confirmed bar and bars since last cross.** Keep `classifyStrategyDecisions` unchanged. Add the last aligned `BUY CANDIDATE` / `SELL CANDIDATE` timestamp, and the last buy/sell time of each event strategy, to the read-only report. Benefit: the current `ema_trend_only` bar is explained, and the 14:00 UTC confirmation remains visible as history. Risk: a reader could treat the historical confirmation as a current entry. The report must keep the current verdict separate.

2. **Pair H4 by close time on the OANDA live path.** Use the latest H4 whose close is at or before the latest H1 close, matching the historical audits. Benefit: H1 and H4 decisions describe the same completed clock time. Risk: after a Friday H4 close, the weekend snapshot of H1 21:00 would keep H4 16:00 until a later H1 close. Tests must freeze that case. Do not change the classifier while doing this.

3. **Keep RSI 30/70, MACD periods, and EMA lengths.** Lowering them would raise event counts by changing the strategy definition. That is outside this investigation’s allowed changes.

4. **Leave trend-only rejection and disagreement rejection in place.** Admitting two `EMA_TREND` sells, or ignoring an opposing H4 trend, would confirm bars the current tests require to stay unconfirmed.

5. **Treat `EMA_TREND` `transition` mode as a later product decision.** It would cut repeated trend entries and `ema_trend_only` labels. It would not create the missing crosses. It needs an explicit decision and the strategy tests run before and after.

6. **Do not persist a cross across later bars.** Holding a MACD or RSI event for several hours would raise confirmation frequency by changing the event definition.

## 12. Tests required before accepting any modification

No modification is accepted in this phase. If a later phase implements item 1 or 2:

- Replay the current EUR/USD ledger and expect latest `ema_trend_only` unless a new closed bar is separately stored.
- Keep `tests/oanda-decision-aggregate.test.ts`: two `EMA_TREND` sells stay `NO_CONFIRMED_SIGNAL` / `ema_trend_only`; a same-direction cross pair can confirm; disagreement stays rejected.
- Keep `tests/jforex-strategy-signals.test.ts`: standing EMA stack is `hold` for crossover and `sell`/`buy` for continuous trend.
- Add a fixture where H1 close is 22:00 and H4 close is 00:00, and assert the chosen H4 open.
- Add a fixture where the last confirmed bar is older than the latest bar, and assert the current verdict stays `NO_CONFIRMED_SIGNAL`.
- Recompute warmed aligned counts and require the same 23 EUR/USD confirmations on this ledger if pairing stays close-aligned.
- Confirm `ordersEnabled`, `signalEligible`, provider `jforex`, cutover `not_approved`, and halt `fail_closed` stay unchanged.
- Confirm ledgers are read-only during the report path.

## 13. Prioritized implementation plan

Smallest changes that can improve signal quality and availability, in order:

1. **Read-only explanation fields.** Last confirmed timestamp, last event time per strategy, and the H1/H4 opens actually classified. No threshold, classifier, or authorization change. This is the smallest change that improves availability of the already computed history.

2. **Close-time H4 pairing on the OANDA report, scanner, and monitor.** One pairing rule, with the Friday-close fixture above. This improves timestamp quality. On the current ledger it does not change the latest verdict.

3. **Leave strategy thresholds, continuous `EMA_TREND`, and classifier confirmation rules unchanged** until a separate product decision. The bottleneck is event scarcity plus trend-only rejection. Those are implemented as coded.

4. **Do not collect candles, change provider, clear halt, or enable execution** as part of a signal-engine change.

This investigation stops here. No speculative change was implemented.

## 14. What was not modified

No source file, test, strategy parameter, candle ledger, or database was modified. No package was installed. No collector was started. No OANDA or other network call was made. No order was submitted. Execution flags, halt state, provider, and cutover were left as they were. Quantification used a temporary script outside the repository. Practice ledger hashes were unchanged after the read.
