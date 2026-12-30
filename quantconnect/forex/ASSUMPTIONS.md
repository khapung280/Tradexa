# QC3 EUR/USD EMA 20/50 baseline assumptions

This baseline is historical research only. It does not authorize orders.

## Instrument and data

- Symbol: `EURUSD` only
- Resolution: hourly completed QuoteBars
- Intended data source: QuantConnect FOREX Data by OANDA, `Market.OANDA`
- Dataset timezone: UTC
- Market hours: always open except Friday 5 PM EST to Sunday 5 PM EST
- Local Tradexa Dukascopy, JForex DEMO, and OANDA Practice candles are not inputs to this algorithm

## Signal

- Fast EMA: 20
- Slow EMA: 50
- Warmup: 50 hourly bars
- Decision time: after the hourly bar is complete
- Bullish cross: previous EMA20 - EMA50 <= 0 and current difference > 0, then target long
- Bearish cross: previous difference >= 0 and current difference < 0, then target short
- No trade during warmup
- No look-ahead: previous EMA values are stored from the prior completed bar
- Parameters are frozen. There is no optimizer in this baseline

## Position and costs

- Starting cash: 10,000 USD
- Target weight: +10% long or -10% short after a cross
- Brokerage model: `OandaBrokerage` margin model, used only as a backtest reality model
- OANDA model default fees: 0, because QuantConnect models the spread dataset
- OANDA model default slippage: none; this algorithm adds a fixed 0.2 pip slip
- Spread: taken from OANDA QuoteBar bid/ask when the cloud or licensed local dataset is actually used
- Fill model from the OANDA brokerage model: immediate fill
- Immediate fill on the completed signal bar is not the same as Tradexa's next-candle-open fill

## Evaluation windows

These windows are planned. QC3 did not run them.

- In-sample: 2023-11-16 through 2025-11-15
- Out-of-sample: 2025-11-16 through 2026-11-16
- Full window: 2023-11-16 through 2026-11-16
- Parameter `period` selects `in_sample`, `out_of_sample`, or `full`
- Default `config.json` period is `in_sample`
- QuantConnect Cloud ignores `config.json`. Set the Cloud project parameter `period` in the Project panel. If it is missing, the algorithm defaults to `in_sample`
- Cloud backtests stop at the organization holdout date if one is set

## Out of scope

- No live or practice brokerage connection
- No OANDA, JForex, or Alpaca credentials in this directory
- No stop-loss or take-profit overlay
- No claim of profitability
