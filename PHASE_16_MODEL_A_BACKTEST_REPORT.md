# PHASE 16 Model A Backtest

Model A is the production classifier. This run used its 83 distinct opportunities from Phase 15B and the existing `simulate` function in `src/backtest/engine.ts`. No strategy, threshold, candle, database, or execution setting was changed.

The closed-trade average on this window is positive. That is a description of 42 closed trades under the simulator's default 30-pip stop and 60-pip target. It is not evidence of a profitable strategy. The buy side is negative, two trades are still open, six exits are weekend-gap closes, and the sample is one short stretch of stored history.

## Compatibility

`runBacktest` in `src/backtest/run.ts` cannot load this history. It reads Dukascopy CSV files, and it rejects every symbol other than EURUSD. `simulate` does not read files. It accepts bid candles. The OANDA ledgers are bid OHLC with a UTC `timeMs`, so those four fields map onto `BacktestCandle` without inventing prices.

| Check | Result |
| --- | --- |
| Schema | Stored records have `timeMs`, `open`, `high`, `low`, `close`, and `priceComponent: "bid"`. The simulator uses the first five. Volume is unused. |
| Bid and ask | The files contain bids. The simulator builds ask as bid plus a constant spread. There is no stored ask and no stored spread. |
| Time | Timestamps are UTC epoch milliseconds on exact H1 boundaries. The simulator uses that same clock. |
| Entry | A non-hold decision at a candle close becomes a pending order and fills at the next H1 open. |
| Stop and target | Distances are fixed pips from the entry bid open. Long levels are bids. Short levels are asks. Model A does not define a stop or a target. The run used the simulator's own defaults: 30 pips and 60 pips. |
| Same-bar stop and target | If one H1 bar touches both, the stop is filled. No M1 candles exist here, so the H1 high and low are the path. |
| Size | Each pair has its own 10,000 USD account, risking 1 percent, with the simulator's 0.01 minimum and 2-lot maximum. `skippedEntries` was 0. |
| Overlap | `maxPositions` is 1. `onOpposite` is `reverse`. A new signal in the direction of an open trade is dropped. The engine does not count that drop in `skippedEntries`. |
| Gaps | The default classifier marks every hole unclassified, including the weekend. It does not treat the OANDA weekend as a verified closure. An open trade is closed at the next real open. A pending order is not carried across the hole. |

The caller passed the 83 first bars of each same-direction run. Later bars inside a run returned `hold`, so a repeated H4-held bar was not a second order. The `strategy.id` field has to be one of the five single-strategy ids; it was set only to satisfy that type. The bar decisions came from the Phase 15A classifier column.

## What was measured

Primary settings, taken from `runBacktest` defaults: spread 1 pip, slippage 0.2 pip, commission 0, stop 30 pips, target 60 pips, one position, reverse on an opposite signal. Two extra runs used the same signals with spread 0 and slippage 0, and with spread 2 pips and slippage 0.2. Those three settings were fixed before the results were read.

Expectancy in R is closed-trade `pnl / initialRisk`. With commission at 0, that ratio does not depend on the quote-to-USD rate. Net profit factor uses cash after spread and slippage. The simulator's own profit factor is bid-to-bid, before those costs, and is reported per pair. Win rate uses closed trades only. The two open trades are excluded from win rate, expectancy, and profit factor.

There are 83 opportunities and 128 signal bars. The 45 extra bars stayed inside an existing run and were not sent as new orders. The simulator opened 44 trades: 42 closed and 2 still open. It skipped 39 because a same-direction position was already open at the next bar's open.

### All closed trades

| | Trades | Win rate | Expectancy | Average win | Average loss | Net profit factor | Mean hold | Median hold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| All closed | 42 | 42.9% | +0.183 R | +1.692 R | −0.949 R | 1.33 | 28.8 hours | 19.5 hours |
| Buy | 21 | 38.1% | −0.039 R | +1.459 R | −0.960 R | 0.93 | 30.4 hours | 19 hours |
| Sell | 21 | 47.6% | +0.405 R | +1.879 R | −0.935 R | 1.81 | 27.1 hours | 22 hours |

Exit reasons: 21 stops, 15 targets, 6 gap closes. No trade was closed by an opposite signal.

### Spread and slippage

The same 42 trades closed for the same reasons at all three cost settings. Cost changed the R result. It did not move any trade across zero in this sample.

| Spread | Slippage | Expectancy | Net profit factor |
| --- | ---: | ---: | ---: |
| 0 | 0 | +0.217 R | 1.39 |
| 1 pip | 0.2 pip | +0.183 R | 1.33 |
| 2 pips | 0.2 pip | +0.167 R | 1.30 |

The default cost is about 0.033 R per closed trade against the zero-cost run.

### Pair accounts

Each row is a separate 10,000 USD simulation. The dollar drawdown is the simulator's adverse-path drawdown, which includes the worst bid or ask inside a bar and is not limited to closed trades. USD-quoted pairs use a conversion rate of 1. USD/JPY, USD/CHF, and USD/CAD have no stored conversion rate. Their dollar figures use one constant, `1 / first stored H1 bid close`: USD/JPY 0.006257, USD/CHF 1.185269, USD/CAD 0.698183. Their R figures do not use that assumption.

| Pair | Opportunities | Closed | Still open | Skipped | Closed win rate | Expectancy | Engine drawdown | Bid profit factor |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| EUR/USD | 14 (1 buy, 13 sell) | 8 | 1 sell | 5 | 25% | −0.146 R | 4.49% (459 USD) | 0.82 |
| GBP/USD | 10 (1 buy, 9 sell) | 7 | 1 sell | 2 | 57.1% | +0.621 R | 3.49% (356 USD) | 2.82 |
| USD/JPY | 14 buys | 7 | 0 | 7 | 28.6% | −0.389 R | 3.46% at the assumed rate | 0.49 |
| AUD/USD | 14 sells | 5 | 0 | 9 | 60% | +0.776 R | 2.48% (264 USD) | 3.09 |
| USD/CHF | 17 buys | 8 | 0 | 9 | 50% | +0.207 R | 3.68% at the assumed rate | 1.51 |
| USD/CAD | 14 (8 buy, 6 sell) | 7 | 0 | 7 | 42.9% | +0.242 R | 3.71% at the assumed rate | 1.50 |

EUR/USD buy: 1 gap loss, −0.799 R. EUR/USD sell: 7 closed, −0.052 R. GBP/USD buy: 1 gap loss, −0.682 R. GBP/USD sell: 6 closed, +0.838 R. USD/CAD buy: 4 closed, +0.433 R. USD/CAD sell: 3 closed, −0.013 R. USD/JPY and USD/CHF have no sells. AUD/USD has no buys.

The open EUR/USD sell was signaled at `2026-12-18T08:00:00Z` and filled at `09:00Z`. The open GBP/USD sell was signaled at `2026-12-18T09:00:00Z` and filled at `10:00Z`. Both are unrealized and are outside the table above.

## Assumptions, kept separate from the measurements

- The 30-pip stop and 60-pip target belong to the simulator defaults. The classifier does not emit them.
- Spread and slippage are constant. They are not OANDA's historical spread.
- The three non-USD dollar drawdowns use the constant conversion above. R does not.
- Each pair is its own account. There is no combined equity curve in `simulate`.
- A weekend hole closes an open trade at the next open. Four such holes appear in every pair, 192 missing H1 hours each. Six of the 42 exits used that rule.
- Risk compounds inside one pair's account because size is 1 percent of the current balance. The R of each trade is that trade's own risk.

## Limits

The stored window is roughly 18 November through 18 December 2026, and the 83 opportunities sit inside the warmed portion of it. Forty-two closed trades, split six ways, cannot support a claim that the classifier makes money. The positive pooled R is the sell side under a stop the classifier does not define. EUR/USD and USD/JPY are negative on the trades they did close. GBP/USD, AUD/USD, and USD/CAD are missing the `2026-12-18T13:00:00Z` H1 candle, and every pair is missing the H4 candle that opens at `2026-12-18T12:00:00Z`. Those hours were not filled in.

No broker request was made. No order was sent. No flag, halt, threshold, source file, test, ledger, or database was changed.

## Files

Created: `PHASE_16_MODEL_A_BACKTEST_REPORT.md` only.

No other file was modified.
