package com.tradexa.jforexdemo;

/** Decides whether an onBar call is a EURUSD H1/H4 bid bar. Other calls stay irrelevant. */
public final class ClosedBarRouting {
    public static final String IRRELEVANT = "irrelevant";
    public static final String MISSING_BID = "missing_bid";
    public static final String TARGET = "target";

    private ClosedBarRouting() {}

    public static String route(boolean eurusd, boolean targetPeriod, boolean bidPresent) {
        if (!eurusd || !targetPeriod) {
            return IRRELEVANT;
        }
        if (!bidPresent) {
            return MISSING_BID;
        }
        return TARGET;
    }
}
