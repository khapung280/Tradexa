package com.tradexa.jforexdemo;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.TimeZone;

/**
 * Closed-bar checks for bars read from JForex. A forming bar is rejected.
 * A Friday-to-Sunday or Friday-to-Monday gap is the weekend closure.
 * Any other hole is not treated as continuous history.
 */
public final class ClosedBarSeries {
    /** Informational marker only. It is not live provenance and not a broker attestation. */
    public static final String SOURCE_LABEL = "untrusted_adapter_label";
    private static final long HOUR_MS = 3_600_000L;

    public static final class Bar {
        public final long timeMs;
        public final double open;
        public final double high;
        public final double low;
        public final double close;
        public final double volume;

        public Bar(long timeMs, double open, double high, double low, double close, double volume) {
            this.timeMs = timeMs;
            this.open = open;
            this.high = high;
            this.low = low;
            this.close = close;
            this.volume = volume;
        }
    }

    public static final class Series {
        public final String timeframe;
        public final String status;
        public final String sourceLabel;
        public final List<Bar> bars;

        Series(String timeframe, String status, List<Bar> bars) {
            this.timeframe = timeframe;
            this.status = status;
            this.sourceLabel = SOURCE_LABEL;
            this.bars = bars;
        }

        public String encode() {
            StringBuilder out = new StringBuilder();
            for (int i = 0; i < bars.size(); i++) {
                if (i > 0) {
                    out.append(';');
                }
                Bar bar = bars.get(i);
                out.append(bar.timeMs).append(',')
                        .append(bar.open).append(',')
                        .append(bar.high).append(',')
                        .append(bar.low).append(',')
                        .append(bar.close).append(',')
                        .append(bar.volume);
            }
            return out.toString();
        }
    }

    private ClosedBarSeries() {}

    public static Series unavailable(String timeframe) {
        return new Series(timeframe, "unavailable", new ArrayList<Bar>());
    }

    public static Series validate(String timeframe, long durationMs, List<Bar> input, long nowMs, int minimumBars) {
        if (input == null || input.isEmpty()) {
            return new Series(timeframe, "missing_bars", new ArrayList<Bar>());
        }
        List<Bar> bars = new ArrayList<Bar>();
        long previous = Long.MIN_VALUE;
        for (int i = 0; i < input.size(); i++) {
            Bar bar = input.get(i);
            if (bar == null) {
                return new Series(timeframe, "incomplete", new ArrayList<Bar>());
            }
            if (bar.timeMs <= 0L) {
                return new Series(timeframe, "invalid_timestamp", new ArrayList<Bar>());
            }
            if (bar.timeMs > nowMs) {
                return new Series(timeframe, "future_timestamp", new ArrayList<Bar>());
            }
            if (bar.timeMs + durationMs > nowMs) {
                return new Series(timeframe, "forming_bar", new ArrayList<Bar>());
            }
            if (!price(bar)) {
                return new Series(timeframe, "incomplete", new ArrayList<Bar>());
            }
            if (bar.volume == 0d) {
                continue;
            }
            if (previous != Long.MIN_VALUE) {
                if (bar.timeMs == previous) {
                    return new Series(timeframe, "duplicate", new ArrayList<Bar>());
                }
                if (bar.timeMs < previous) {
                    return new Series(timeframe, "out_of_order", new ArrayList<Bar>());
                }
                long step = bar.timeMs - previous;
                if (step != durationMs && !expectedClosure(previous, bar.timeMs)) {
                    return new Series(timeframe, "excessive_gap", new ArrayList<Bar>());
                }
            }
            previous = bar.timeMs;
            bars.add(bar);
        }
        if (bars.size() < minimumBars) {
            return new Series(timeframe, "insufficient_history", new ArrayList<Bar>());
        }
        return new Series(timeframe, "valid", bars);
    }

    static boolean expectedClosure(long previous, long current) {
        long span = current - previous;
        if (span < 20L * HOUR_MS || span > 72L * HOUR_MS) {
            return false;
        }
        int from = day(previous);
        int to = day(current);
        return from == Calendar.FRIDAY && (to == Calendar.SUNDAY || to == Calendar.MONDAY);
    }

    private static int day(long timeMs) {
        Calendar calendar = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        calendar.setTimeInMillis(timeMs);
        return calendar.get(Calendar.DAY_OF_WEEK);
    }

    private static boolean price(Bar bar) {
        if (!finite(bar.open) || !finite(bar.high) || !finite(bar.low) || !finite(bar.close) || !finite(bar.volume)) {
            return false;
        }
        if (bar.open <= 0d || bar.high <= 0d || bar.low <= 0d || bar.close <= 0d || bar.volume < 0d) {
            return false;
        }
        return bar.high >= bar.low && bar.high >= bar.open && bar.high >= bar.close && bar.low <= bar.open && bar.low <= bar.close;
    }

    private static boolean finite(double value) {
        return !Double.isNaN(value) && !Double.isInfinite(value);
    }
}
