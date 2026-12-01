package com.tradexa.jforexdemo;

public final class RetryPolicy {
    private RetryPolicy() {}

    public static boolean mayRetry(String code) {
        return "timeout".equals(code) || "disconnect".equals(code) || "outage".equals(code);
    }

    public static long delayMs(int attempt) {
        long delay = 1000L;
        for (int i = 1; i < attempt; i++) {
            delay = delay * 2L;
            if (delay >= 8000L) {
                return 8000L;
            }
        }
        return delay;
    }
}
