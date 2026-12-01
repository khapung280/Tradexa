package com.tradexa.jforexdemo;

import org.junit.Assert;
import org.junit.Test;

public class TimeframeBarRecordTest {
    private static final long HOUR = 3_600_000L;

    @Test
    public void h4AcceptanceKeepsTheH1Rejection() {
        TimeframeBarRecord hourly = new TimeframeBarRecord();
        TimeframeBarRecord fourHour = new TimeframeBarRecord();
        hourly.reject("forming_bar", 1_000L, 1_000L + HOUR);
        fourHour.accept(0L, 4 * HOUR, 4 * HOUR + 59L);
        Assert.assertEquals("forming_bar", hourly.lastRejection);
        Assert.assertEquals(1L, hourly.rejected);
        Assert.assertEquals(0L, hourly.accepted);
        Assert.assertEquals(1L, fourHour.accepted);
        Assert.assertEquals("", fourHour.lastRejection);
        Assert.assertEquals("forming_bar:1,invalid_ohlc:0,other:0", hourly.rejectionCounts());
    }

    @Test
    public void completedBarReasonsStaySpecific() {
        long now = 1_795_000_000_000L;
        Assert.assertEquals("", CompletedBar.reason(now - HOUR, 1.1d, 1.2d, 1.0d, 1.15d, 1d, HOUR, now));
        Assert.assertEquals("forming_bar", CompletedBar.reason(now, 1.1d, 1.2d, 1.0d, 1.15d, 1d, HOUR, now));
        Assert.assertEquals("invalid_ohlc", CompletedBar.reason(now - HOUR, 1.1d, 1.0d, 1.2d, 1.1d, 1d, HOUR, now));
        Assert.assertEquals("bar_time_missing", CompletedBar.reason(0L, 1.1d, 1.2d, 1.0d, 1.15d, 1d, HOUR, now));
    }
}
