package com.tradexa.jforexdemo;

/** Per-timeframe bar diagnostics. An acceptance does not clear another timeframe. */
public final class TimeframeBarRecord {
    public long callbacks;
    public long accepted;
    public long rejected;
    public String lastRejection = "";
    public long formingRejections;
    public long invalidOhlcRejections;
    public long otherRejections;
    public long lastOpen;
    public long lastClose;
    public long lastDelivery;
    public long lastAcceptedOpen;

    public void reject(String reason, long open, long close) {
        callbacks++;
        rejected++;
        lastRejection = reason;
        lastOpen = open;
        lastClose = close;
        if ("forming_bar".equals(reason)) {
            formingRejections++;
        } else if ("invalid_ohlc".equals(reason) || "non_finite_ohlc".equals(reason) || "non_positive_price".equals(reason) || "negative_volume".equals(reason)) {
            invalidOhlcRejections++;
        } else {
            otherRejections++;
        }
    }

    public void accept(long open, long close, long deliveredAt) {
        callbacks++;
        accepted++;
        lastOpen = open;
        lastClose = close;
        lastDelivery = deliveredAt;
        lastAcceptedOpen = open;
    }

    public String rejectionCounts() {
        return "forming_bar:" + formingRejections
                + ",invalid_ohlc:" + invalidOhlcRejections
                + ",other:" + otherRejections;
    }
}
