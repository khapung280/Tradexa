package com.tradexa.jforexdemo;

/** Structural check for one completed bid bar. A bar that has not closed is rejected. */
public final class CompletedBar {
    private CompletedBar() {}

    public static boolean accepted(
            long timeMs,
            double open,
            double high,
            double low,
            double close,
            double volume,
            long durationMs,
            long nowMs) {
        return reason(timeMs, open, high, low, close, volume, durationMs, nowMs).length() == 0;
    }

    /** Empty means the bar is complete. The code names the first failed check. */
    public static String reason(
            long timeMs,
            double open,
            double high,
            double low,
            double close,
            double volume,
            long durationMs,
            long nowMs) {
        if (timeMs <= 0L) {
            return "bar_time_missing";
        }
        if (durationMs <= 0L) {
            return "bar_duration_missing";
        }
        if (timeMs + durationMs > nowMs) {
            return "forming_bar";
        }
        if (!finite(open) || !finite(high) || !finite(low) || !finite(close) || !finite(volume)) {
            return "non_finite_ohlc";
        }
        if (open <= 0d || high <= 0d || low <= 0d || close <= 0d) {
            return "non_positive_price";
        }
        if (volume < 0d) {
            return "negative_volume";
        }
        if (!(high >= low && high >= open && high >= close && low <= open && low <= close)) {
            return "invalid_ohlc";
        }
        return "";
    }

    private static boolean finite(double value) {
        return !Double.isNaN(value) && !Double.isInfinite(value);
    }
}
