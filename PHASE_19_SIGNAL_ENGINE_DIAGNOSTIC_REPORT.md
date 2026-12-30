# PHASE 19 Signal Engine Diagnostic

Same-direction confirmations are rare because the four cross strategies almost never fire, and the classifier will not accept `EMA_TREND` by itself. When a cross does fire, the held H4 trend is usually pointing the other way, so the bar becomes a disagreement instead of a confirmation. Timeframe alignment explains that second step. It does not explain the empty bars.

No rule was changed. No order is authorized.

The strategy the code calls `RSI` is the RSI 14 reversal. There is no separate `RSI14` id.

## How a bar becomes a signal

`listStrategies` builds the five strategies in this order: `EMA_CROSSOVER`, `EMA_TREND`, `RSI`, `MACD`, `EMA_RSI`. The defaults are RSI 30 and 70, and `EMA_TREND` in continuous mode. The live path calls `onBar(bar, "flat")`, so `EMA_RSI` never sees an open position and its flat-exit branch does not run. Its buy still requires EMA 20 above EMA 50 and an RSI cross up through 30. Its sell requires the opposite stack and a cross down through 70.

Each strategy is one bar wide, except the continuous trend:

| Strategy | Output that counts as an entry | What it does on the other bars |
| --- | --- | --- |
| `EMA_CROSSOVER` | EMA 20 crosses EMA 50 on this close | `hold` |
| `EMA_TREND` | EMA 20, 50, and 200 are stacked and the close is beyond EMA 20 | `buy` or `sell` on every later bar that keeps the stack, otherwise `flat` |
| `RSI` | RSI 14 crosses up through 30 or down through 70 | `hold` |
| `MACD` | MACD line crosses its signal line | `hold` |
| `EMA_RSI` | The RSI cross, and only if EMA 20 and 50 already agree | `hold` |

The scanner evaluates the latest closed H1 bar and the latest H4 bar whose close is at or before that H1 close. That is ten decisions. `classifyStrategyDecisions` then does this, in order:

1. Either series is not valid: `INSUFFICIENT DATA`.
2. The buy/sell decisions contain both directions: `STRATEGY DISAGREEMENT`.
3. No buy or sell: `NO VALID SIGNAL`.
4. Exactly one buy or sell, and any other decision is `hold` or `flat`: `NO VALID SIGNAL`.
5. Every buy or sell is `EMA_TREND`: `NO VALID SIGNAL`.
6. Otherwise `BUY CANDIDATE` or `SELL CANDIDATE`.

`reasonFor` names those outcomes `insufficient_data`, `strategy_disagreement`, `no_entries`, `single_entry`, `ema_trend_only`, and `confirmed`. A lone `EMA_TREND` is labeled `ema_trend_only` because that check comes before the single-entry check. A confirmation therefore needs at least one cross in a direction, no cross or trend in the other direction, and a second agreeing entry when the rest of the list is hold or flat. In practice that second entry is `EMA_TREND`.

The live scanner classifies only the latest bar of each stored series. The counts below come from `PHASE_15A_PER_BAR_SIGNALS.csv`, which applies the same functions to every stored bar. The population is the 1,833 warmed aligned H1 rows, where both the H1 bar and its paired H4 bar already have EMA 200. The other 1,194 aligned H1 rows are warm-up and are not in the rejection table. H4 trigger counts use the 1,892 warmed closed H4 candles, counted once each, so a reused H4 value is not treated as four new triggers.

## Trigger counts

H1, 1,833 warmed bars:

| Strategy | Buy | Sell | Buy or sell | Share of bars |
| --- | ---: | ---: | ---: | ---: |
| `EMA_CROSSOVER` | 10 | 11 | 21 | 1.1% |
| `EMA_TREND` | 498 | 552 | 1,050 | 57.3% |
| `RSI` | 31 | 23 | 54 | 2.9% |
| `MACD` | 77 | 78 | 155 | 8.5% |
| `EMA_RSI` | 0 | 0 | 0 | 0% |

H4, 1,892 warmed candles:

| Strategy | Buy | Sell | Buy or sell | Share of candles |
| --- | ---: | ---: | ---: | ---: |
| `EMA_CROSSOVER` | 17 | 17 | 34 | 1.8% |
| `EMA_TREND` | 476 | 560 | 1,036 | 54.8% |
| `RSI` | 48 | 32 | 80 | 4.2% |
| `MACD` | 73 | 72 | 145 | 7.7% |
| `EMA_RSI` | 2 | 0 | 2 | 0.1% |

Buy and sell are close for the crosses and for the trend. RSI produces more buys than sells on both timeframes. `EMA_RSI` almost never fires: the RSI cross and the EMA 20/50 stack rarely happen on the same bar, and on H1 they do not happen at all in this window.

Per pair, H1 crosses stay in the same range. Crossover is 2 to 5 bars, RSI is 7 to 13, MACD is 22 to 30, and `EMA_RSI` is 0. H4 `EMA_RSI` fires once on USD/JPY and once on USD/CAD. No pair has a hidden stream of crosses.

## Overlaps and timing

On the 1,833 warmed H1 rows:

| Pattern | Bars |
| --- | ---: |
| No cross on H1 or on the paired H4 candle | 1,383 |
| Two or more crosses in one direction, and none opposed | 26 |
| At least one buy cross and one sell cross | 9 |
| An H1 cross on this bar | 224 |
| Two or more H1 crosses in the same direction | 6 |
| Two H1 crosses opposed to each other | 0 |
| The same strategy crossing on this H1 bar and on the paired H4 candle, same direction | 1 |
| The same strategy crossing on both, opposite directions | 3 |

An H1 cross meets the H1 trend like this: 13 on the same bar the trend turns, 46 while that trend is already on, 76 while the trend is flat, and 89 while the trend points the other way. The crosses are not synchronized with each other, and they are not synchronized with the H4 cross of the same strategy.

An H4 cross is one candle, then the next several H1 rows still read it. There are 60 distinct pair-and-candle event sets, and 240 warmed H1 rows see one of them. The extra 180 rows are the same H4 event still in force. That is about four H1 hours per H4 event, which is the H4 bar length. Those repeated rows are not new crosses.

## Why the classifier rejects

| Reason | Bars | Share |
| --- | ---: | ---: |
| `ema_trend_only` | 1,055 | 57.6% |
| `no_entries` | 328 | 17.9% |
| `strategy_disagreement` | 262 | 14.3% |
| `confirmed` | 128 | 7.0% |
| `single_entry` | 60 | 3.3% |

`insufficient_data` does not appear in the warmed rows. The 1,055 trend-only bars and the 328 empty bars are the 1,383 bars with no cross. The classifier is applying the trend-only rule to a bar the crosses left blank.

The 262 disagreements split into 9 bars where two crosses oppose each other, and 253 bars where the crosses agree with each other but `EMA_TREND` does not. On those 253, the H4 trend is the opposition on 248: 132 with both trends opposed and 116 with only the H4 trend opposed. The H1 trend is the only opposition on 5. RSI is one of the opposing crosses on 144 of the 253. The other disagreements are a MACD or EMA cross against the trend state.

The 60 single entries are a cross while `EMA_TREND` is flat on the sides that would have agreed. One cross surrounded by holds is rejected by rule 4 above.

Pair rejection counts, warmed H1 bars:

| Pair | Bars | Trend only | No entries | Disagreement | Single entry | Confirmed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| EUR/USD | 326 | 179 | 66 | 45 | 14 | 22 |
| GBP/USD | 301 | 183 | 56 | 37 | 8 | 17 |
| USD/JPY | 302 | 186 | 48 | 44 | 3 | 21 |
| AUD/USD | 301 | 173 | 48 | 46 | 9 | 25 |
| USD/CHF | 302 | 200 | 25 | 52 | 4 | 21 |
| USD/CAD | 301 | 134 | 85 | 38 | 22 | 22 |

USD/CHF spends the most bars in a lone trend. USD/CAD spends the most bars with nothing on, and it has the most lone crosses. Every pair confirms on roughly 6% to 8% of its warmed bars. The scarcity is not one pair's feed.

## Which cause dominates

The causes sit in this order.

Timing comes first. On 75.5% of warmed bars, none of the four crosses is on. `EMA_TREND` is on for 57.3% of H1 bars, but it is a state, not a new entry, and the classifier rejects it when it is the only entry. `MACD` is the least rare cross, at 8.5% of H1 bars. `EMA_CROSSOVER` is 1.1%. `EMA_RSI` is 0% on H1. Two H1 crosses land on the same bar in the same direction 6 times in the whole window.

The classifier is the second cause, and it is doing what those rules say. It removes the 1,055 trend-only bars, the 60 lone crosses, and the 262 mixed bars. Of the bars that do contain a cross, 128 confirm and 322 do not. The rejects are mostly the H4 trend still pointing the other way.

Timeframe alignment is the third cause. The same strategy almost never crosses on the H1 bar and the paired H4 candle together: 1 agreement and 3 conflicts. What the H4 side contributes instead is a trend state that stays on, plus a cross that remains visible for about four H1 hours. That held H4 trend turns 248 cross bars into disagreements. The held H4 cross also repeats a confirmation across later H1 hours. Phase 15B counted 128 confirmed bars and 83 distinct runs. Alignment stretches a confirmation. It does not create the missing crosses.

## Forward monitoring that already exists

Two read-only commands already use this classifier.

`npx tsx scripts/six-pair-scan.ts` reads the stored ledgers for all six pairs, classifies the latest H1 and H4 bars, and prints the official reason. It also prints an early reading. That early reading is advisory. It is not one of the five strategies and it is not a confirmation. The command does not poll, fetch, or write.

`npx tsx scripts/eurusd-signal-monitor.ts` does the same official classification for EUR/USD only. It compares the latest stored bar with the previous one and can write `output/signal-monitor/eurusd-last-alert.json` when the alert key changes. It accepts no arguments. It was not run in this phase, so that checkpoint was not touched.

Both commands see only candles that are already stored. A run at `2026-12-19T03:49:24Z` found every pair ready and none confirmed:

| Pair | Official result | Reason | Early reading, advisory only | Latest stored H1 |
| --- | --- | --- | --- | --- |
| EUR/USD | `NO_CONFIRMED_SIGNAL` | `ema_trend_only` | `EARLY_SELL` | `2026-12-18T13:00:00Z` |
| GBP/USD | `NO_CONFIRMED_SIGNAL` | `ema_trend_only` | `NO_TRADE` | `2026-12-18T12:00:00Z` |
| USD/JPY | `NO_CONFIRMED_SIGNAL` | `no_entries` | `EARLY_SELL` | `2026-12-18T13:00:00Z` |
| AUD/USD | `NO_CONFIRMED_SIGNAL` | `no_entries` | `NO_TRADE` | `2026-12-18T12:00:00Z` |
| USD/CHF | `NO_CONFIRMED_SIGNAL` | `no_entries` | `EARLY_BUY` | `2026-12-18T13:00:00Z` |
| USD/CAD | `NO_CONFIRMED_SIGNAL` | `ema_trend_only` | `NO_TRADE` | `2026-12-18T12:00:00Z` |

The latest stored H4 open is `2026-12-18T08:00:00Z` for every pair. The scan lists later H1 and H4 closes as completed but not stored, including the Friday H4 close at `2026-12-18T16:00:00Z`. Those candles were not collected. The next H1 close after the weekend is `2026-12-20T23:00:00Z`. Orders stayed disabled and `signalEligible` stayed false.

A new monitor would duplicate these commands. The historical 128 confirmations are already in the Phase 15A export. The live commands will not replay them. They report the latest stored bar only.

## Next action

Leave the five formulas, the 30/70 RSI levels, and the classifier as they are. The low confirmation rate is that design working on one-bar crosses. Loosening it to admit trend-only bars, or to ignore an opposing H4 trend, would change the definition that Phases 16 through 18 already found too small to trust.

Use `scripts/six-pair-scan.ts` for the forward check after a later, separately authorized store of new closed candles. Use the EUR/USD monitor only when writing its checkpoint is intended. Do not add a second watcher, and do not treat the early reading as a five-strategy confirmation.

## Limits

The counts cover about one month, from mid-November through 18 December 2026. GBP/USD, AUD/USD, and USD/CAD are missing the `13:00Z` H1 candle, and every pair is missing the H4 candle that opens at `12:00Z` on 18 December, plus the later closes named by the scan. Warm-up bars are excluded from the rejection table. H4 frequencies are counted on closed H4 candles so the four-hour reuse is not mistaken for four triggers.

## Files and checks

Created: `PHASE_19_SIGNAL_ENGINE_DIAGNOSTIC_REPORT.md` only.

Commands: a read of `PHASE_15A_PER_BAR_SIGNALS.csv`, and `npx tsx scripts/six-pair-scan.ts`. No test suite was run. No broker API was contacted. No execution flag, halt state, strategy, classifier, ledger, or database was changed.
