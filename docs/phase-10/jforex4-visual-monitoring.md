# JForex4 visual monitoring

This is an operator checklist for watching EURUSD while Tradexa collects DEMO candles. It is not a Tradexa signal, and it is not wired into the evaluator.

This session did not open or log in to JForex4. Menu captions beyond the installed JForex API 2.13.99 were not re-read. Where a dialog label is not named below, do not guess one.

## What the installed API actually defines

JForex API 2.13.99, read from the local `JForex-API-2.13.99-sources.jar`:

- `IBarFeedListener.onBar(Instrument, Period, OfferSide, IBar)` is the H4 callback Tradexa subscribes with `Instrument.EURUSD`, `Period.FOUR_HOURS`, and `OfferSide.BID`.
- `MACD` optional inputs are named `Fast Period` (default 12), `Slow Period` (default 26), and `Signal Period` (default 9). Its price input is named `Price`.
- `RSI` has an optional input named `Time period` (default 14) and a price input named `Price`.
- `MA` has optional inputs named `Time period` and `MA type`. `IIndicators.MaType` includes the constant `EMA`. There is no separate `EMAIndicator` class in this jar. Add the MA indicator three times, set `MA type` to `EMA`, and set the periods to 20, 50, and 200.
- The jar does not contain an alert API. Nothing in this repository consumes platform alerts. An alert time is not a DEMO candle and cannot be written into the strategy store.

The completed mapping audit, not a new measurement, established the rest:

- EMA alerts can be set on one moving average against another.
- RSI alerts can be set on the fixed levels 30 and 70.
- A MACD line-versus-signal alert is not established. Plot MACD 12/26/9 for visual comparison only. Do not treat a MACD popup as support that was verified.
- Ten H1 decisions plus ten H4 decisions, and the Tradexa consensus rules, cannot be represented by ordinary chart alerts.
- JForex4 indicator values are not proven equal to Tradexa's DEMO callback series. A matching alert time is not numerical proof.

## Charts

Use two charts. Do not put H1 and H4 alerts on one chart and then treat them as the Tradexa pair.

1. EURUSD, one-hour period, bid prices.
2. EURUSD, four-hour period, bid prices.

The strategy series is EURUSD BID. The API price input is named `Price`, not `BID` and not `Close`. If the chart's own input control offers bid and close, choose bid and close. If that control is absent, leave the platform default and do not invent a value. This session did not open that dialog.

On each chart:

- MA, `MA type` `EMA`, `Time period` 20.
- MA, `MA type` `EMA`, `Time period` 50.
- MA, `MA type` `EMA`, `Time period` 200.
- RSI, `Time period` 14. The Tradexa thresholds are 30 and 70.
- MACD, `Fast Period` 12, `Slow Period` 26, `Signal Period` 9.

Set the alerts separately on the H1 chart and again on the H4 chart:

- EMA 20 crossing up through EMA 50.
- EMA 20 crossing down through EMA 50.
- RSI 14 crossing up through 30.
- RSI 14 crossing down through 70.

Where the alert dialog offers once per candle close, use that so a forming bar does not fire. The API sources do not define that caption. If the dialog does not show it, do not pick a different unverified option and call it the same thing.

Do not add a MACD cross alert. That behavior was not established.

## How to record an alert

Write the time the platform shows, the chart period (H1 or H4), and which of the four alerts fired. Convert the clock to UTC if the platform shows a local zone. Keep that note outside `output/demo-signal-candles/` and outside the historical production files.

An alert note is not submitted anywhere. Tradexa does not read it.

## What an alert is not

One alert is not a Tradexa BUY or SELL candidate. EMA 20/50, RSI 30/70, and a visual MACD are pieces of the five strategies. The candidate also requires EMA 20/50/200 alignment behavior, the EMA-and-RSI rule, both H1 and H4, 200 completed bars on each, and the existing ten-decision consensus. A standing EMA stack is not a candidate. Disagreement is not a candidate.

The only BUY or SELL display is the one the Tradexa evaluator produces from accepted DEMO callback candles: H1 from `onBar`, H4 from the bar feed. The dashboard DEMO signal page reads that store. It does not read these alerts, and it does not read the historical CSV chart.
