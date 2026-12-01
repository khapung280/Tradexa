package com.tradexa.jforexdemo;

/**
 * Decides whether a USDCHF tick is a new observation.
 * A missing, non-positive, equal, or older broker time is not published again.
 */
public final class UsdChfSnapshotGate {
    private long publishedTime = 0L;

    public void observe(long tickTime) {
        if (tickTime > publishedTime) {
            publishedTime = tickTime;
        }
    }

    public boolean accept(long tickTime) {
        if (tickTime <= 0L || tickTime <= publishedTime) {
            return false;
        }
        publishedTime = tickTime;
        return true;
    }
}
