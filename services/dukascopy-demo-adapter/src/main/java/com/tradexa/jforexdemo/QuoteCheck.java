package com.tradexa.jforexdemo;

/** Validates one broker tick. Invalid ticks stay unavailable and are never replaced. */
public final class QuoteCheck {
    public final String symbol;
    public final Double bid;
    public final Double ask;
    public final Long timestamp;
    public final Long ageMs;
    public final boolean fresh;
    public final String reason;

    private QuoteCheck(String symbol, Double bid, Double ask, Long timestamp, Long ageMs, boolean fresh, String reason) {
        this.symbol = symbol;
        this.bid = bid;
        this.ask = ask;
        this.timestamp = timestamp;
        this.ageMs = ageMs;
        this.fresh = fresh;
        this.reason = reason;
    }

    public static QuoteCheck unavailable(String reason) {
        return new QuoteCheck("EURUSD", null, null, null, null, false, reason);
    }

    public static QuoteCheck evaluate(String symbol, Double bid, Double ask, Long timestamp, long nowMs, long maxAgeMs) {
        if (!"EURUSD".equals(symbol)) {
            return unavailable("subscription_failed");
        }
        if (bid == null || ask == null) {
            return unavailable(bid == null ? "missing_bid" : "missing_ask");
        }
        if (bid.isNaN() || ask.isNaN() || bid.isInfinite() || ask.isInfinite()) {
            return unavailable("invalid_price");
        }
        if (bid <= 0d || ask <= 0d) {
            return unavailable("non_positive_price");
        }
        if (ask <= bid) {
            return new QuoteCheck(symbol, bid, ask, timestamp, null, false, "crossed");
        }
        if (timestamp == null || timestamp.longValue() <= 0L) {
            return new QuoteCheck(symbol, bid, ask, timestamp, null, false, "invalid_timestamp");
        }
        long age = nowMs - timestamp.longValue();
        if (age < -2000L) {
            return new QuoteCheck(symbol, bid, ask, timestamp, Long.valueOf(age), false, "future_timestamp");
        }
        if (age > maxAgeMs) {
            return new QuoteCheck(symbol, bid, ask, timestamp, Long.valueOf(age), false, "stale");
        }
        return new QuoteCheck(symbol, bid, ask, timestamp, Long.valueOf(Math.max(0L, age)), true, "ok");
    }
}
