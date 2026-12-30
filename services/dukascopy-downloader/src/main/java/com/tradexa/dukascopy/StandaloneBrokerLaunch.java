package com.tradexa.dukascopy;

/**
 * Standalone historical tools are not the collector.
 * They do not receive DemoAdapterMain's startup authorization, and an environment
 * variable or a password is not a substitute. A same-user process is outside this check.
 */
public final class StandaloneBrokerLaunch {
    private StandaloneBrokerLaunch() {}

    public static boolean permitted() {
        return false;
    }

    public static void refuse() {
        if (!permitted()) {
            throw new IllegalStateException("standalone_broker_launch_not_authorized");
        }
    }
}
