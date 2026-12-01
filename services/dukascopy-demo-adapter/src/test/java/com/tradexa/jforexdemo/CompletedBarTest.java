package com.tradexa.jforexdemo;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class CompletedBarTest {
    private static final long HOUR = 3_600_000L;
    private static final long NOW = 1_795_000_000_000L;

    @Test
    public void acceptsABarWhoseCloseIsNotAfterTheClock() {
        assertTrue(CompletedBar.accepted(NOW - HOUR, 1.1d, 1.1002d, 1.0998d, 1.1d, 4d, HOUR, NOW));
    }

    @Test
    public void rejectsAFormingBarAndAnInvalidOhlc() {
        assertFalse(CompletedBar.accepted(NOW, 1.1d, 1.1002d, 1.0998d, 1.1d, 4d, HOUR, NOW));
        assertFalse(CompletedBar.accepted(NOW - HOUR, 1.1d, 1.0d, 1.2d, 1.1d, 4d, HOUR, NOW));
        assertFalse(CompletedBar.accepted(0L, 1.1d, 1.1002d, 1.0998d, 1.1d, 4d, HOUR, NOW));
        assertFalse(CompletedBar.accepted(NOW - HOUR, 1.1d, 1.1002d, 1.0998d, 1.1d, -1d, HOUR, NOW));
    }
}
