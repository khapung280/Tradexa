package com.tradexa.jforexdemo;

import java.util.HashSet;
import java.util.Set;

/**
 * One admission per instrument, timeframe, offer side, and candle open.
 * A second callback for the same candle, from either path, is not emitted again.
 */
public final class CallbackBarDedup {
    public static final String ORIGIN_ON_BAR = "on_bar";
    public static final String ORIGIN_BAR_FEED = "bar_feed";

    private final Set<String> seen = new HashSet<String>();

    public static String key(String instrument, String timeframe, String offerSide, long openMs) {
        return instrument + "|" + timeframe + "|" + offerSide + "|" + openMs;
    }

    /** True only the first time this completed candle is admitted. */
    public boolean admit(String instrument, String timeframe, String offerSide, long openMs) {
        return seen.add(key(instrument, timeframe, offerSide, openMs));
    }
}
