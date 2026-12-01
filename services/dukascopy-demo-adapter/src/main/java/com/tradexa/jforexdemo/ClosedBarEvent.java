package com.tradexa.jforexdemo;

/**
 * One completed bar copied from {@code IStrategy.onBar}.
 * The origin label is process custody, not a Dukascopy signature.
 */
public final class ClosedBarEvent {
    public final String instrument;
    public final String timeframe;
    public final String offerSide;
    public final String origin;
    public final long timeMs;
    public final double open;
    public final double high;
    public final double low;
    public final double close;
    public final double volume;
    public final long receivedAtMs;

    public ClosedBarEvent(
            String instrument,
            String timeframe,
            String offerSide,
            String origin,
            long timeMs,
            double open,
            double high,
            double low,
            double close,
            double volume,
            long receivedAtMs) {
        this.instrument = instrument;
        this.timeframe = timeframe;
        this.offerSide = offerSide;
        this.origin = origin;
        this.timeMs = timeMs;
        this.open = open;
        this.high = high;
        this.low = low;
        this.close = close;
        this.volume = volume;
        this.receivedAtMs = receivedAtMs;
    }
}
