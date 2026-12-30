# PHASE 13 Root Cause Signal Audit

Diagnostic only. No trading rule, ledger, database, or execution setting was changed. Candle files were read. No broker request was made.

Evaluated at `2026-12-18T14:24:10Z` with the production strategy functions (`listStrategies()` defaults: RSI 30/70, EMA trend `continuous`) and `classifyStrategyDecisions`. A bar counts as evaluated once EMA 200 exists, which is the 200th candle (index 199). The classifier result is the real 10-decision result: five strategies on that H1 candle plus five on the latest H4 candle that had already closed.

## 1. Executive summary

Tradexa is not failing to calculate indicators, and it is not dropping completed candles. On the stored books it produces many raw strategy readings. The live screen stays on `NO_CONFIRMED_SIGNAL` because of three intentional rules working together:

1. Four of the five strategies fire only on a new cross. They return `hold` on almost every bar.
2. `EMA_TREND` in its default `continuous` mode returns `buy` or `sell` on roughly half of all evaluated bars, for as long as the EMA stack remains true.
3. `classifyStrategyDecisions` confirms a signal only when at least two of the ten readings are entries, they all point the same way, and they are not all `EMA_TREND`. One entry beside `hold` or `flat` is rejected. Any mix of buy and sell is rejected.

Across 1,833 aligned H1 closes, that function would have confirmed 128 bars (7.0%). The most common rejection is `ema_trend_only` (1,055 bars, 57.5%). The current bar on every pair is one of those rejections, which is why the scanner says `NO_CONFIRMED_SIGNAL` now. Earlier bars in the same files did confirm. The early-signal layer is a separate advisory rule and does not pass the five-strategy classifier.

No confirmed calculation bug was found. The restrictions are implemented where the tests describe them.

## 2. Six-pair H1/H4 diagnostic table

Warm-up skipped is the first 199 candles, before EMA 200 exists. Raw bars are evaluated candles where at least one strategy returned buy or sell. Confirmed is not a per-timeframe number. The classifier always sees both timeframes, so the confirmed count is in the second table.

| Pair | TF | Candles | Evaluated | Warm-up skipped | EMA cross buy/sell | EMA trend buy/sell | RSI buy/sell | MACD buy/sell | EMA+RSI buy/sell | Raw bars | Trend-only bars |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| EUR/USD | H1 | 525 | 326 | 199 | 2/1 | 0/179 | 11/2 | 13/14 | 0/0 | 192 | 150 |
| EUR/USD | H4 | 506 | 307 | 199 | 3/3 | 0/184 | 14/0 | 11/11 | 0/0 | 196 | 157 |
| GBP/USD | H1 | 500 | 301 | 199 | 1/1 | 4/160 | 10/1 | 12/12 | 0/0 | 178 | 142 |
| GBP/USD | H4 | 516 | 317 | 199 | 3/3 | 27/148 | 12/4 | 13/12 | 0/0 | 189 | 146 |
| USD/JPY | H1 | 501 | 302 | 199 | 1/2 | 174/0 | 2/5 | 11/11 | 0/0 | 186 | 156 |
| USD/JPY | H4 | 516 | 317 | 199 | 4/4 | 180/0 | 3/7 | 13/13 | 1/0 | 197 | 154 |
| AUD/USD | H1 | 500 | 301 | 199 | 3/2 | 0/174 | 6/1 | 12/12 | 0/0 | 186 | 152 |
| AUD/USD | H4 | 516 | 317 | 199 | 2/2 | 0/180 | 10/0 | 15/14 | 0/0 | 192 | 150 |
| USD/CHF | H1 | 501 | 302 | 199 | 1/2 | 208/0 | 0/7 | 15/15 | 0/0 | 216 | 176 |
| USD/CHF | H4 | 516 | 317 | 199 | 3/3 | 152/17 | 2/12 | 9/10 | 0/0 | 182 | 144 |
| USD/CAD | H1 | 500 | 301 | 199 | 2/3 | 112/39 | 2/7 | 14/14 | 0/0 | 168 | 126 |
| USD/CAD | H4 | 516 | 317 | 199 | 2/2 | 117/31 | 7/9 | 12/12 | 1/0 | 169 | 126 |

Aligned H1+H4 classification, one result per evaluated H1 close:

| Pair | Classified bars | Confirmed | `ema_trend_only` | Disagreement | No entries | Single entry |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| EUR/USD | 326 | 22 | 179 | 45 | 66 | 14 |
| GBP/USD | 301 | 17 | 183 | 37 | 56 | 8 |
| USD/JPY | 302 | 21 | 186 | 44 | 48 | 3 |
| AUD/USD | 301 | 25 | 173 | 46 | 48 | 9 |
| USD/CHF | 302 | 21 | 200 | 52 | 25 | 4 |
| USD/CAD | 301 | 22 | 134 | 38 | 85 | 22 |
| All six | 1,833 | 128 | 1,055 | 262 | 328 | 60 |

The latest stored bar, which is the only bar the live scanner classifies:

| Pair | H1 open | H4 open | Active raw entries | Classifier | Reason |
| --- | --- | --- | --- | --- | --- |
| EUR/USD | `2026-12-18T13:00:00Z` | `2026-12-18T08:00:00Z` | H4 EMA_TREND sell | NO VALID SIGNAL | `ema_trend_only` |
| GBP/USD | `2026-12-18T12:00:00Z` | `2026-12-18T08:00:00Z` | H4 EMA_TREND sell | NO VALID SIGNAL | `ema_trend_only` |
| USD/JPY | `2026-12-18T13:00:00Z` | `2026-12-18T08:00:00Z` | none | NO VALID SIGNAL | `no_entries` |
| AUD/USD | `2026-12-18T12:00:00Z` | `2026-12-18T08:00:00Z` | none | NO VALID SIGNAL | `no_entries` |
| USD/CHF | `2026-12-18T13:00:00Z` | `2026-12-18T08:00:00Z` | none | NO VALID SIGNAL | `no_entries` |
| USD/CAD | `2026-12-18T12:00:00Z` | `2026-12-18T08:00:00Z` | H4 EMA_TREND buy | NO VALID SIGNAL | `ema_trend_only` |

GBP, AUD, and CAD are missing the H1 candle that opened at `13:00Z`. That does not change their latest classification. Their stored `12:00Z` hour is still a completed candle.

## 3. Per-strategy signal frequency

Signals per 100 evaluated candles. Buy and sell are both counted.

| Strategy | Typical rate | What it measures |
| --- | ---: | --- |
| EMA_CROSSOVER | 0.7 to 2.5 | A new EMA 20/50 cross only. Hold between crosses. |
| EMA_TREND | 47 to 69 | The stack is true on this bar. It repeats every bar until the stack breaks. |
| RSI | 2.3 to 5.0 | A cross up through 30 or down through 70. Not the current RSI level. |
| MACD | 6.0 to 9.9 | A new cross of the MACD line through its signal line. |
| EMA_RSI | 0 to 0.3 | An RSI 30/70 cross that happens while EMA 20 is already on the matching side of EMA 50. |

`EMA_RSI` produced one buy on USD/JPY H4, one buy on USD/CAD H4, and zero signals on the other ten series. That is rare, and the condition did trigger, so the function is reachable.

Of the 128 confirmed bars, survival is about 7 per 100 classified H1 closes. The other 93 per 100 are rejected. `ema_trend_only` is the most common reason on every pair.

## 4. Classifier rejection breakdown

`classifyStrategyDecisions` in `src/jforex/liveCandles.ts`, lines 226–248, does all of the following, in order:

- If either series status is not `valid`, return `INSUFFICIENT DATA`.
- Collect only decisions whose value is `buy` or `sell`. `hold` and `flat` are not entries.
- If both directions are present, return `STRATEGY DISAGREEMENT`. One opposing strategy is enough.
- If there are no entries, return `NO VALID SIGNAL`.
- If there is exactly one entry and any other decision is `hold` or `flat`, return `NO VALID SIGNAL`.
- If every entry is `EMA_TREND`, return `NO VALID SIGNAL`.
- Otherwise return `BUY CANDIDATE` or `SELL CANDIDATE`.

`reasonFor` in `src/oanda/decisionAggregate.ts`, lines 99–107, names those outcomes `insufficient_data`, `strategy_disagreement`, `no_entries`, `ema_trend_only`, `single_entry`, or `confirmed`. The six-pair scanner copies that naming in `confirmPracticeDecisions` and runs it only on the latest H1 bar plus the latest H4 bar (`src/oanda/multiPairScan.ts`).

Answers to the specific questions:

- `EMA_TREND` is often the only active signal. On a single timeframe, 126 to 176 of the raw bars are trend-only.
- The other four strategies are event rules. `EMA_TREND` with the default `continuous` argument is a state rule (`src/backtest/strategies.ts`, lines 4–7 and 120–126).
- The classifier does not require every strategy to agree. Neutral `hold` and `flat` are ignored when counting direction. It does require every actual entry to share one direction.
- Neutral strategies are handled as designed. They do not vote. Their presence is what makes a lone entry fail the single-entry rule, because a lone entry is almost always surrounded by `hold` or `flat`.
- One opposing entry rejects the bar. That is `STRATEGY DISAGREEMENT`, and it accounted for 262 aligned bars.
- There is no separate H1/H4 agreement function. Both timeframes are placed in the same ten-decision list. A buy on one timeframe and a sell on the other is an ordinary disagreement. A sell on only one timeframe, with the other timeframe neutral, cannot confirm by itself.
- The rule text that operators do not see on a one-line summary is the single-entry rule and the all-`EMA_TREND` rule. Both return the same verdict, `NO VALID SIGNAL`.

`reasonFor` checks `entries.every(id === "EMA_TREND")` before it checks `entries.length === 1`. A single `EMA_TREND` entry is therefore labeled `ema_trend_only` even though `classifyStrategyDecisions` already rejected it one branch earlier as a single entry. The verdict does not change. This is a labeling quirk, not a missed confirmation.

## 5. Indicator and candle validation

No calculation failure showed up in these files.

- Non-finite indicator values after the series was built: 0 on every pair and timeframe.
- Candles whose close is still in the future: 0. The latest H4 open is `2026-12-18T08:00:00Z`, which closed at `12:00Z`. The H4 bar that opens at `12:00Z` is not stored.
- Candle order is the ledger order. Each bar uses its own close and the previous bar's indicator values. That is the same indexing as `oandaStrategyDecisions` in `src/oanda/readSignalReport.ts`, lines 65–100.
- Crossover detection is an event. `crossoverFromDiffs` (`src/analysis/indicators.ts`, lines 150–160) requires the previous difference to be on one side of zero and the current difference to be strictly on the other side. A trend that is already in place returns `hold`.
- RSI uses the same event test in `crossRsi` (`src/backtest/strategies.ts`, lines 198–208). RSI at 40, or RSI already below 30, is `hold`.
- MACD uses that same cross on `macd - signal`. A negative histogram that was already negative is `hold`.
- `EMA_RSI` needs the RSI cross and EMA 20 on the matching side of EMA 50. The OANDA path calls `onBar(bar, "flat")` (`readSignalReport.ts`, line 99), so the position-exit branch never runs. Entries can still fire. They almost never do on this sample because a 30/70 cross rarely lands while the EMA pair is already aligned.
- UTC timestamps are stored as epoch milliseconds. The audit did not find a timezone shift between H1 and H4. Alignment uses the OANDA session step already stored in the ledgers.
- The six-pair scanner does not hardcode EUR/USD when it classifies. `confirmPracticeDecisions` calls `classifyStrategyDecisions` directly. The EUR/USD-only check is `validProvenance` in `decisionAggregate.ts`, lines 110–115, and the practice order binding, which rejects any instrument other than EUR/USD. That blocks an order. It does not create these `NO_CONFIRMED_SIGNAL` results.
- Pip size is applied in the advisory scan. It is not an input to the five strategies or the classifier. USD/JPY's 0.01 pip did not suppress its strategy readings. USD/JPY H1 still produced 174 `EMA_TREND` buys.

The early rule is separate. `earlyLabelFromVotes` (`src/oanda/earlySignal.ts`, lines 78–84) asks for two agreeing directional conditions and zero opposing ones. ATR does not vote. A latest early buy or sell can appear while the five-strategy classifier is still `NO_CONFIRMED_SIGNAL`. That happened on the current EUR/USD, USD/JPY, and USD/CHF bars. It is not a second confirmation.

## 6. Recent signal timeline

Neutral bars in the last 50 completed candles are omitted. The live scanner does not use this history. It uses only the last row.

Latest bar:

| Pair | Time | Raw entries | Classifier | Reason |
| --- | --- | --- | --- | --- |
| EUR/USD | H1 `2026-12-18T13:00:00Z`, H4 `08:00Z` | H4 EMA_TREND sell | NO VALID SIGNAL | `ema_trend_only` |
| GBP/USD | H1 `2026-12-18T12:00:00Z`, H4 `08:00Z` | H4 EMA_TREND sell | NO VALID SIGNAL | `ema_trend_only` |
| USD/JPY | H1 `2026-12-18T13:00:00Z`, H4 `08:00Z` | none | NO VALID SIGNAL | `no_entries` |
| AUD/USD | H1 `2026-12-18T12:00:00Z`, H4 `08:00Z` | none | NO VALID SIGNAL | `no_entries` |
| USD/CHF | H1 `2026-12-18T13:00:00Z`, H4 `08:00Z` | none | NO VALID SIGNAL | `no_entries` |
| USD/CAD | H1 `2026-12-18T12:00:00Z`, H4 `08:00Z` | H4 EMA_TREND buy | NO VALID SIGNAL | `ema_trend_only` |

Examples from the same recent window, using the same function:

- EUR/USD H1 `2026-12-18T08:00:00Z` had H1 MACD sell and H4 EMA_TREND sell. Verdict `SELL CANDIDATE`. By `13:00Z` the MACD cross was gone, and the bar fell back to `ema_trend_only`.
- EUR/USD H1 `2026-12-18T01:00:00Z` had only EMA_CROSSOVER buy. Verdict `NO VALID SIGNAL`, reason `single_entry`.
- EUR/USD H1 `2026-12-17T01:00:00Z` had EMA_TREND sell and MACD buy. Verdict `STRATEGY DISAGREEMENT`.
- GBP/USD H1 `2026-12-18T09:00:00Z` had H1 MACD sell and H4 EMA_TREND sell. Verdict `SELL CANDIDATE`. The latest `12:00Z` bar no longer has the MACD cross.
- USD/JPY H1 `2026-12-17T14:00:00Z` had RSI buy and EMA_TREND buy. Verdict `BUY CANDIDATE`. The latest `13:00Z` bar on 18 December has no entries.
- USD/CAD H1 `2026-12-16T15:00:00Z` through `17:00Z` confirmed while EMA_TREND buy and H4 MACD buy overlapped. The latest bar is trend-only again.

The repeated "no signal" on the dashboard is the latest bar. The books do contain earlier bars that passed the same classifier.

## 7. Confirmed bugs versus design limits

Reachability was checked against the code and the existing tests, not by editing them.

- Buy, sell, and neutral paths exist for every strategy. `listStrategies()` is covered by `tests/jforex-strategy-signals.test.ts` and the live-candle tests. `tests/jforex-live-intelligence.test.ts` expects a crafted series to reach `BUY CANDIDATE`.
- `tests/oanda-decision-aggregate.test.ts` and `tests/multi-pair.test.ts` expect two `EMA_TREND` sells to stay `NO_CONFIRMED_SIGNAL` with reason `ema_trend_only`, and they expect a same-direction EMA crossover plus MACD pair to confirm.
- Boundary behavior of the cross is explicit: previous difference on one side, current difference strictly on the other. Equal values do not cross.

| Item | Verdict |
| --- | --- |
| Indicator math producing NaN or skipping valid candles | Not observed |
| Forming candle stored as complete | Not observed |
| H1/H4 timestamp shift or pair mix-up | Not observed |
| Six-pair scanner forced to EUR/USD | Not the case for classification |
| EUR/USD-only order provenance | Real, and separate from this signal result |
| `EMA_TREND` continuous mode flooding entries | Design, default in `listStrategies` |
| Cross strategies quiet between events | Design |
| Single entry rejected | Design, and the usual reason a fresh MACD or RSI cross does not confirm |
| All-`EMA_TREND` entries rejected | Design, tested |
| One opposite entry vetoes the bar | Design |
| Early signal presented beside a non-confirmed classifier | Design of the advisory layer |
| Single `EMA_TREND` labeled `ema_trend_only` instead of `single_entry` | Reporting quirk. Same verdict either way |

## 8. Root-cause ranking

1. Confirmed software bugs. None found that turn a qualifying bar into `NO_CONFIRMED_SIGNAL`. Severity: none for the missing confirmations. The `ema_trend_only` label on a one-entry trend bar is low severity and does not hide a valid candidate. Evidence: lines 242–246 of `classifyStrategyDecisions` and lines 102–105 of `reasonFor`.

2. Strategy design. `EMA_TREND` is state-based and the other four are event-based. Evidence: `strategies.ts` lines 56–77, 120–126, 145–165, and 198–208, plus the frequency table. This is intentional. A safe change would be a product decision to use the existing `transition` trend mode, not a threshold edit. That would cut repeated trend entries and should be tested against `tests/jforex-strategy-signals.test.ts` and the decision-aggregate tests before anyone relies on it. Expected effect: fewer `ema_trend_only` bars, not automatically more confirms.

3. Classifier restrictions. This is the direct reason the current bars are `NO_CONFIRMED_SIGNAL`. Evidence: the 1,055 `ema_trend_only` bars, 262 disagreements, 60 single entries, and 328 empty bars, against 128 confirms. File and function: `classifyStrategyDecisions`. Do not remove these rules just to raise the trade count. The smallest safe product change, if a later phase wants the quiet periods explained, is to show the last bar that did confirm, using this same function. Tests: the existing aggregate tests plus a fixture where one MACD cross beside `hold` stays `single_entry`.

4. Overlap. `EMA_RSI` largely restates an RSI cross plus an EMA 20/50 state, so it rarely adds a second vote. Evidence: two signals in the whole sample. Not a defect.

5. Current market state. On the latest bar the event strategies are genuinely quiet, or they point against the trend. Evidence: the latest-bar table. EUR/USD did confirm earlier on 18 December, at `08:00Z`, and that condition ended.

6. Data quality. No alignment, precision, or completeness defect was found in the stored completed candles. GBP, AUD, and CAD are one H1 candle behind the other three. That is a missing fetch, not a loader bug. The H4 candle opening `2026-12-18T12:00:00Z` is still forming and is correctly absent.

## 9. Minimal next steps

Do not loosen 30/70, the MACD periods, or the EMA lengths to force a signal.

- Keep the classifier. It is behaving as its tests require.
- Treat current early buy and sell readings as advisory. They are not failed confirmations.
- If a later phase changes anything, the smallest informative change is to display the timestamp of the last `BUY CANDIDATE` or `SELL CANDIDATE` from this same function. That does not create a new trade rule.
- Any change from `continuous` to `transition` for `EMA_TREND` needs an explicit product decision and the strategy tests run before and after.
- Fetching the forming H4 bar, or the missing GBP, AUD, and CAD H1 bar, will refresh the latest reading. It will not remove `ema_trend_only` unless a second strategy also crosses on that new bar.

## 10. What was not modified

No source file, test, configuration, strategy parameter, candle ledger, or SQLite database was modified by this audit. No package was installed. No collector was started. No OANDA or other network call was made. No order was submitted, and no execution flag or halt state was changed. The diagnostic counts were computed in a temporary script outside the repository and then discarded.
