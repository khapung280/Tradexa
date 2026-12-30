package com.tradexa.jforexdemo;

import java.time.Instant;

/** Prints the parent pid and start instant. It does not open a broker session. */
public final class ParentInstantProbe {
    private ParentInstantProbe() {}

    public static void main(String[] args) {
        ProcessHandle parent = ProcessHandle.current().parent().orElse(null);
        if (parent == null) {
            System.out.println("missing");
            return;
        }
        System.out.println(parent.pid());
        System.out.println(parent.info().startInstant().map(Instant::toString).orElse(""));
    }
}
