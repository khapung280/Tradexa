package com.tradexa.jforexdemo;

/** Flat read-only candle payload. It contains no order fields. */
public final class LiveBars {
    public final String sourceLabel;
    public final String h1Status;
    public final String h1Candles;
    public final int h1Count;
    public final String h4Status;
    public final String h4Candles;
    public final int h4Count;

    public LiveBars(ClosedBarFetch.Pair pair) {
        this.sourceLabel = ClosedBarSeries.SOURCE_LABEL;
        this.h1Status = pair.hourly.status;
        this.h1Candles = pair.hourly.encode();
        this.h1Count = pair.hourly.bars.size();
        this.h4Status = pair.fourHour.status;
        this.h4Candles = pair.fourHour.encode();
        this.h4Count = pair.fourHour.bars.size();
    }
}
